import { readFileSync } from 'node:fs'
import { json } from 'node:stream/consumers'
import { QuickJS } from 'quickjs-wasi'

// Sandboxed QuickJS worker for BlackBox Forge (verify, reimpl, query).
// Executes only pure JS functions inside QuickJS with strict memory and wall-clock limits.
const req = await json(process.stdin)
const wasm = readFileSync(new URL(import.meta.resolve('quickjs-wasi/quickjs.wasm')))

const memoryLimit = req.op === 'verify' ? 16 * 1024 * 1024 : 8 * 1024 * 1024
const timeoutMs = req.op === 'verify' ? 3000 : req.op === 'reimpl' ? 2000 : 1000
const deadline = performance.now() + timeoutMs

const vm = await QuickJS.create({
  wasm,
  memoryLimit,
  interruptHandler: () => performance.now() > deadline,
})

function fail(error, detail) {
  process.stdout.write(
    JSON.stringify({
      ok: false,
      error: performance.now() > deadline ? 'timeout' : error,
      ...(detail ? { detail: String(detail).slice(0, 300) } : {}),
    }),
  )
}

function evalJson(code) {
  const handle = vm.evalCode(code)
  try {
    return JSON.parse(handle.toString())
  } finally {
    handle.dispose()
  }
}

try {
  if (req.op === 'verify') {
    vm.evalCode(req.validate + '\n;\n' + req.generate + '\n;\n' + req.solve).dispose()
    const types = evalJson(
      'JSON.stringify([typeof validate, typeof generate, typeof solve])',
    )
    if (types[0] !== 'function' || types[1] !== 'function' || types[2] !== 'function') {
      fail('missing_functions', '必须定义 validate(x)、generate(rand) 和 solve(x) 三个函数')
    } else {
      const helper = `
        function __canon(v) {
          if (Array.isArray(v)) return '[' + v.map(__canon).join(',') + ']';
          if (v && typeof v === 'object') {
            return '{' + Object.keys(v).sort().map(k => JSON.stringify(k) + ':' + __canon(v[k])).join(',') + '}';
          }
          return JSON.stringify(v);
        }
        function __clone(v) { return JSON.parse(JSON.stringify(v)); }
        function __checkValid(x) {
          const orig = __canon(x);
          const copy = __clone(x);
          const ok = Boolean(validate(copy));
          if (__canon(copy) !== orig) throw new Error('validate 不可修改输入');
          return ok;
        }
        function __runSolve(x) {
          const orig = __canon(x);
          const c1 = __clone(x);
          const o1 = solve(c1);
          if (__canon(c1) !== orig) throw new Error('solve 不可修改输入');
          const j1 = JSON.stringify(o1);
          if (typeof j1 !== 'string' || j1.length > 2048) throw new Error('solve 输出不可序列化或超过 2048 字节');
          const c2 = __clone(x);
          const o2 = solve(c2);
          if (__canon(o1) !== __canon(o2)) throw new Error('solve 结果不确定（两次调用输出不同）');
          return JSON.parse(j1);
        }
        function __verifyAll(payload) {
          let seed = (payload.seed >>> 0);
          function rand(max) {
            if (!Number.isSafeInteger(max) || max <= 0) throw new Error('rand 上界须为正整数');
            seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
            return Math.floor((seed * max) / 4294967296);
          }
          if (!__checkValid(payload.initial)) throw new Error('initial 未通过 validate 校验');
          const initialOut = __runSolve(payload.initial);

          for (const pair of payload.checks || []) {
            if (!__checkValid(pair[0])) throw new Error('checks 存在未通过 validate 的输入');
            const out = __runSolve(pair[0]);
            if (__canon(out) !== __canon(pair[1])) {
              throw new Error('checks 断言失败，输入 ' + JSON.stringify(pair[0]) + ' 实际输出 ' + JSON.stringify(out));
            }
          }

          const seen = new Set();
          function add(x, label) {
            if (!__checkValid(x)) throw new Error(label + ' 未通过 validate 校验：' + JSON.stringify(x));
            const key = __canon(x);
            if (seen.has(key)) throw new Error(label + ' 存在重复输入：' + JSON.stringify(x));
            seen.add(key);
            return { input: __clone(x), output: __runSolve(x) };
          }
          const examples = payload.samples.map(x => add(x, 'samples'));
          const tests = payload.tests.map(x => add(x, 'tests'));
          const hidden = [];
          const reserve = [];
          function fill(arr, target) {
            for (let i = 0; arr.length < target; i++) {
              if (i >= 4096) throw new Error('generate 无法在 4096 次内生成足够的不重复合法输入（已生成 ' + arr.length + '/' + target + '）');
              const x = generate(rand);
              if (x === undefined || !__checkValid(x)) throw new Error('generate 生成了未通过 validate 的输入');
              const key = __canon(x);
              if (!seen.has(key)) {
                seen.add(key);
                arr.push({ input: __clone(x), output: __runSolve(x) });
              }
            }
          }
          fill(hidden, 64);
          fill(reserve, 60);

          const probes = [];
          for (const p of payload.probeInputs || []) {
            try {
              if (__checkValid(p)) probes.push({ input: p, output: __runSolve(p) });
            } catch {}
          }
          return {
            ok: true,
            initial: { input: payload.initial, output: initialOut },
            examples,
            tests,
            hidden,
            reserve,
            probes,
          };
        }
      `
      vm.evalCode(helper).dispose()
      const payload = {
        seed: req.seed,
        initial: req.initial,
        samples: req.samples,
        tests: req.tests,
        checks: req.checks ?? [],
        probeInputs: req.probeInputs ?? [],
      }
      const res = evalJson('JSON.stringify(__verifyAll(' + JSON.stringify(payload) + '))')
      process.stdout.write(JSON.stringify(res))
    }
  } else if (req.op === 'reimpl') {
    vm.evalCode(req.solution).dispose()
    if (evalJson('JSON.stringify(typeof solve)') !== 'function') {
      fail('missing_solve', '必须定义 solve(x) 函数')
    } else {
      const outputs = []
      for (const x of req.inputs) {
        const handle = vm.evalCode('JSON.stringify(solve(' + JSON.stringify(x) + '))')
        try {
          const val = handle.toString()
          if (val.length > 2048 || performance.now() > deadline) throw Error('output_limit')
          outputs.push(val)
        } finally {
          handle.dispose()
        }
      }
      process.stdout.write(JSON.stringify({ ok: true, outputs }))
    }
  } else if (req.op === 'query') {
    vm.evalCode(req.validate + '\n;\n' + req.solve).dispose()
    const valid = evalJson('JSON.stringify(Boolean(validate(' + JSON.stringify(req.input) + ')))')
    if (!valid) {
      fail('invalid_input', '输入不符合题目格式要求')
    } else {
      const handle = vm.evalCode('JSON.stringify(solve(' + JSON.stringify(req.input) + '))')
      try {
        const val = handle.toString()
        if (val.length > 2048 || performance.now() > deadline) throw Error('output_limit')
        process.stdout.write(JSON.stringify({ ok: true, output: JSON.parse(val) }))
      } finally {
        handle.dispose()
      }
    }
  } else {
    fail('unknown_op')
  }
} catch (e) {
  fail('runtime_error', e?.message ?? String(e))
} finally {
  vm.dispose()
}
