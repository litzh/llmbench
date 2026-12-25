import { createNodeSandbox } from '@llmbench/harness/node'
import { exercise } from './exercise.ts'

console.log(JSON.stringify(await exercise(createNodeSandbox())))
