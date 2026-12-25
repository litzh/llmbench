import * as chat from './openai-chat.ts'
import * as responses from './openai-responses.ts'
import * as gemini from './gemini.ts'
import * as anthropic from './anthropic.ts'

export const protocols = { 'openai-chat': chat, 'openai-responses': responses, gemini, anthropic }
