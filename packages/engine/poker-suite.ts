// Shared metadata for CLI setup and usage records. No game build is required.
// Instructions and development quota can change independently of the public seed set.
export const POKER_TASK_VERSION = 1
export const POKER_SUITE = 'paired-1000-v1'
export const POKER_ENGINE = '0.1.0'
export const POKER_COUNT = 1000
const alphabet = '123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ'
export function pokerSeeds(development = false) {
  const digits = [...(development ? 'DEMO296' : 'TEST1234')].map((c) => alphabet.indexOf(c))
  return Array.from({ length: POKER_COUNT }, () => {
    const seed = digits.map((i) => alphabet[i]).join('')
    for (let i = digits.length - 1; i >= 0; i--) {
      digits[i] = (digits[i] + 1) % alphabet.length
      if (digits[i]) break
    }
    return seed
  })
}
