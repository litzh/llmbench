import { createNodeSandbox } from 'web-harness/node'
import { exercise } from './exercise.ts'

console.log(JSON.stringify(await exercise(createNodeSandbox())))
