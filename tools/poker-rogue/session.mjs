import { engineAt as connect } from 'poker-rogue-engine/runner'
import { resolveEngine } from './engine.mjs'

export { engineRoot } from './engine.mjs'
export { game, limits } from 'poker-rogue-engine/runner'

// LLMBench selects the compatible server. The game owns JSON Lines and decisions.
export const engineAt = (value) => connect(resolveEngine(value))
