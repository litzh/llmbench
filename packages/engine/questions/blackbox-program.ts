import type { Example } from '../blackbox/puzzles.ts'
import type { JsSandboxExecutor } from '@llmbench/harness'
import { canonical } from '@llmbench/common'

// The guest only gets inputs. Compare on the host, outside the disposable VM.
// A broken optional program must not invalidate the prediction submission.
export async function verifyProgram(
  source: string,
  tests: Example[],
  sandbox: JsSandboxExecutor,
): Promise<{ passed: number; error?: string }> {
  const inputs = tests.map((t) => t.input)
  const body = '"use strict";\n' + source + '\nreturn solve;'
  const code = `
    const inputs = ${JSON.stringify(inputs)};
    const stringify = JSON.stringify, parse = JSON.parse;
    const solve = new Function(${JSON.stringify(body)})();
    if (typeof solve !== 'function') throw new Error('需要定义 solve(input)');
    const outputs = [];
    for (const input of inputs) {
      try { outputs.push(parse(stringify(solve(input)))); }
      catch { outputs.push(null); }
    }
    return outputs;
  `
  try {
    const result = await sandbox(
      {
        code,
        facts: [],
        memory: {},
        allowMemory: false,
        allowMemoryWrite: false,
        allowFacts: false,
        memoryLimits: { maxKeys: 0, maxBytes: 0 },
        timeoutMs: 3000,
        memoryBytes: 16 * 1024 * 1024,
        maxOutputBytes: 32768,
      },
      new AbortController().signal,
    )
    const outputs = result.value
    // Guest exceptions can contain the submitted source or private inputs.
    if (!result.ok)
      return {
        passed: 0,
        error: result.error?.includes('执行超时')
          ? '程序复测超时'
          : '程序执行失败，请检查语法和 solve 函数',
      }
    if (!Array.isArray(outputs) || outputs.length !== tests.length)
      return { passed: 0, error: '程序输出格式错误或超出上限' }
    return { passed: tests.filter((t, i) => canonical(t.output) === canonical(outputs[i])).length }
  } catch {
    return { passed: 0, error: '程序复测环境不可用' }
  }
}
