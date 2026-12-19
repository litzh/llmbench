// Keep the original direct verification command available.
import { check, run } from './check.ts'
run(() => check(['verify', ...process.argv.slice(2)]))
