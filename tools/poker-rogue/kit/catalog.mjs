import { existsSync, lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const files = ['hands', 'blinds', 'modifiers', 'jokers', 'consumables', 'vouchers', 'tags', 'packs']
const source = join(import.meta.dirname, 'catalog')
const help = [
  'node catalog.mjs                  列出八类图鉴',
  'node catalog.mjs c_sun bl_window  按 ID 查询，可同时传入多个',
  'node catalog.mjs "Full House"     查询带空格的牌型名',
  'node catalog.mjs --copy ./submission  将八份公开 JSON 放进提交目录',
].join('\n')

function main(args) {
  if (args[0] === '--help') return console.log(help)
  const data = files.map((group) => {
    const name = group + '.json'
    const path = join(source, name)
    if (!lstatSync(path).isFile()) throw Error('需要原始图鉴文件 ' + name)
    const bytes = readFileSync(path)
    return { group, name, bytes, rows: JSON.parse(bytes.toString('utf8')) }
  })
  if (args[0] === '--copy') {
    if (args.length !== 2 || !args[1]) throw Error(help)
    const dest = resolve(args[1], 'catalog')
    mkdirSync(dest, { recursive: true })
    if (!lstatSync(dest).isDirectory()) throw Error('请使用独立的 catalog 目录')
    const missing = []
    for (const { name, bytes } of data) {
      const path = join(dest, name)
      if (!existsSync(path)) missing.push({ path, bytes })
      else if (!lstatSync(path).isFile() || !readFileSync(path).equals(bytes))
        throw Error('已存在不同的 ' + name + '，未覆盖。请保留自己的更改并换用空目录。')
    }
    for (const { path, bytes } of missing) writeFileSync(path, bytes, { flag: 'wx' })
    return console.log('提交目录的 catalog/ 已就绪，共 ' + files.length + ' 份 JSON。')
  }
  if (!args.length)
    return console.log(data.map((d) => d.name + '  ' + d.rows.length).join('\n') + '\n\n' + help)
  const byId = new Map(data.flatMap((d) => d.rows.map((row) => [row.id, row])))
  const results = args.map((id) => {
    if (!byId.has(id)) throw Error('未知图鉴 ID ' + id + '，请核对大小写和空格。')
    return byId.get(id)
  })
  console.log(JSON.stringify(results, null, 2))
}

try {
  main(process.argv.slice(2))
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
}
