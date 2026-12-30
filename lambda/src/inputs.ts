import { parseArgs } from 'node:util'

export type Tag = { key: string; value: string }

export type Inputs = {
  upload: boolean
  update: boolean
  tags: Tag[]
  bucket: string
  zipFile: string | undefined
  s3Key: string
}

function required(name: string, value: string | undefined): string {
  if (!value) {
    throw new Error(`${name} is required and must not be empty.`)
  }
  return value
}

// One key:value pair per line, split on the first colon. Blank lines are ignored.
function parseTags(input: string): Tag[] {
  return input
    .split('\n')
    .map((line) => line.replace(/\r$/, ''))
    .filter((line) => line.trim() !== '')
    .map((line) => {
      const separator = line.indexOf(':')
      const key = separator === -1 ? '' : line.slice(0, separator).trim()
      const value = separator === -1 ? '' : line.slice(separator + 1).trim()
      if (!key || !value) {
        throw new Error(`Invalid tag "${line}". Each tag must be a non-empty key:value pair on its own line.`)
      }
      return { key, value }
    })
}

function tagValue(tags: Tag[], key: string): string {
  const tag = tags.find((t) => t.key === key)
  if (!tag) {
    throw new Error(`The ${key} tag is required.`)
  }
  return tag.value
}

function parseFlags(argv: string[]) {
  try {
    return parseArgs({
      args: argv,
      strict: true,
      allowPositionals: false,
      options: {
        upload: { type: 'boolean', default: false },
        update: { type: 'boolean', default: false },
        tags: { type: 'string' },
        bucket: { type: 'string' },
        'file-name': { type: 'string' },
        'zip-file': { type: 'string' },
      },
    }).values
  } catch (error) {
    throw new Error(`Invalid arguments: ${(error as Error).message}`)
  }
}

export function parseInputs(argv: string[]): Inputs {
  const flags = parseFlags(argv)
  if (!flags.upload && !flags.update) {
    throw new Error('Pass --upload and/or --update.')
  }

  const tagsInput = required('tags', flags.tags)
  const bucket = required('bucket', flags.bucket)
  const fileName = required('fileName', flags['file-name'])
  const tags = parseTags(tagsInput)

  const s3Key = [tagValue(tags, 'Stack'), tagValue(tags, 'Stage'), tagValue(tags, 'App'), fileName].join('/')

  return { upload: flags.upload, update: flags.update, tags, bucket, zipFile: flags['zip-file'], s3Key }
}
