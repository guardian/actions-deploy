import * as core from '@actions/core'
import { run } from './deploy.ts'

run(process.argv.slice(2)).catch((error: unknown) => {
  core.setFailed(error instanceof Error ? error.message : String(error))
})
