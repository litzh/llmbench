import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { POKER_COUNT, POKER_TASK_VERSION } from '../../packages/engine/poker.ts'

export const defaultState = join(import.meta.dirname, '../../runs/poker-dev')

// Only the operator selects the ledger and identity. Consume a contiguous seed
// range in one committed statement, before any observation reaches a client.
export function openQuota(state, model) {
  if (typeof model !== 'string' || model.length > 100 || !/^[a-z0-9]+(?:[.-][a-z0-9]+)*$/.test(model))
    throw Error('请指定 --model，使用小写字母和数字，可用中划线或点分隔')
  mkdirSync(state, { recursive: true, mode: 0o700 })
  // Keep the original pilot ledger intact. Rebuilding a ZIP or changing
  // workspaces never changes the allowance within a task version.
  const db = new DatabaseSync(join(state, 'quota-v' + POKER_TASK_VERSION + '.sqlite'))
  const limit = POKER_COUNT
  try {
    db.exec(`PRAGMA busy_timeout=5000;
      PRAGMA synchronous=FULL;
      CREATE TABLE IF NOT EXISTS usage (
        model TEXT PRIMARY KEY, used INTEGER NOT NULL DEFAULT 0 CHECK(used BETWEEN 0 AND ${limit})
      ) STRICT;`)
    db.prepare('INSERT OR IGNORE INTO usage(model) VALUES (?)').run(model)
    const query = db.prepare('SELECT used FROM usage WHERE model = ?')
    const debit = db.prepare(
      'UPDATE usage SET used = used + ? WHERE model = ? AND used <= ? RETURNING used',
    )
    const info = (used) => ({ limit, used, remaining: limit - used })
    return {
      status: () => info(query.get(model).used),
      reserve(games) {
        if (!Number.isSafeInteger(games) || games < 1 || games > limit)
          throw Error('开发额度每批允许 1 至 ' + limit + ' 局')
        const row = debit.get(games, model, limit - games)
        if (!row)
          throw Error('开发额度不足，剩余 ' + (limit - query.get(model).used) + ' 局，本次未扣除')
        return { offset: row.used - games, quota: info(row.used) }
      },
      close: () => db.close(),
    }
  } catch (error) {
    db.close()
    throw error
  }
}
