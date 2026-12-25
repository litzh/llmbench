import { strFromU8, zipSync, unzipSync } from 'fflate'
import type { Context } from '@llmbench/engine/project'
import { pokerKit, pokerCatalogCounts } from './poker.ts'
import { withSubmission, type Submission } from './poker-runner.ts'

export const kit = unzipSync(pokerKit())
export const catalog = Object.keys(pokerCatalogCounts).flatMap(
  (group) => JSON.parse(strFromU8(kit['catalog/' + group + '.json'])) as { id: string }[],
)
export const zip = (files: Record<string, Uint8Array>) =>
  zipSync(files, { mtime: new Date(2000, 0, 1), level: 6 })
export const demo = zip({
  'agent.json': kit['examples/agent.json'],
  'main.mjs': kit['examples/main.mjs'],
})

export function withCheckedPlayer<T>(
  ctx: Pick<Context, 'dir' | 'mode' | 'signal'>,
  bytes: Buffer,
  run: (submission: Submission) => Promise<T>,
) {
  return withSubmission(ctx, bytes, demo, async (submission) => {
    await submission.check(kit)
    return run(submission)
  })
}
