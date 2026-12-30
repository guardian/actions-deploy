import { afterEach, beforeEach, describe, it, mock } from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { mockClient } from 'aws-sdk-client-mock'
import { NoSuchBucket, PutObjectCommand, S3Client, S3ServiceException } from '@aws-sdk/client-s3'
import {
  GetFunctionConfigurationCommand,
  LambdaClient,
  ResourceNotFoundException,
  UpdateFunctionCodeCommand,
} from '@aws-sdk/client-lambda'
import {
  GetResourcesCommand,
  ResourceGroupsTaggingAPIClient,
  ResourceGroupsTaggingAPIServiceException,
} from '@aws-sdk/client-resource-groups-tagging-api'
import { run } from '../src/deploy.ts'

const s3 = mockClient(S3Client)
const lambda = mockClient(LambdaClient)
const tagging = mockClient(ResourceGroupsTaggingAPIClient)

const TAGS = 'Stack:my-stack\nStage:CODE\nApp:my-app'
const KEY = 'my-stack/CODE/my-app/my-lambda.zip'
const ARN = 'arn:aws:lambda:eu-west-1:123456789012:function:my-function'
const ARN_2 = 'arn:aws:lambda:eu-west-1:123456789012:function:my-other-function'

let tmp: string
let zipFile: string
let logs: string[]

function args(overrides: Record<string, string | undefined> = {}, ...phases: string[]): string[] {
  const flags: Record<string, string | undefined> = {
    tags: TAGS,
    bucket: 'my-bucket',
    'file-name': 'my-lambda.zip',
    'zip-file': zipFile,
    ...overrides,
  }
  return [
    ...phases,
    ...Object.entries(flags).flatMap(([name, value]) => (value === undefined ? [] : [`--${name}=${value}`])),
  ]
}

function functionsFound(...arns: string[]) {
  tagging.on(GetResourcesCommand).resolves({ ResourceTagMappingList: arns.map((ResourceARN) => ({ ResourceARN })) })
}

function updateSucceeds() {
  lambda.on(UpdateFunctionCodeCommand).resolves({ FunctionName: 'my-function', CodeSha256: 'abc123' })
  lambda.on(GetFunctionConfigurationCommand).resolves({ LastUpdateStatus: 'Successful' })
}

beforeEach(async () => {
  s3.reset()
  lambda.reset()
  tagging.reset()
  tmp = await mkdtemp(join(tmpdir(), 'lambda-deploy-'))
  zipFile = join(tmp, 'my-lambda.zip')
  await writeFile(zipFile, 'zip contents')
  logs = []
  mock.method(console, 'log', (message: string) => logs.push(message))
})

afterEach(async () => {
  mock.restoreAll()
  await rm(tmp, { recursive: true, force: true })
})

describe('arguments', () => {
  it('requires --upload and/or --update', async () => {
    await assert.rejects(run(args()), { message: 'Pass --upload and/or --update.' })
  })

  it('rejects unknown flags', async () => {
    await assert.rejects(run(['--upload', '--bogus']), { message: /^Invalid arguments: Unknown option '--bogus'/ })
  })

  it('rejects positional arguments', async () => {
    await assert.rejects(run(['--upload', 'extra']), { message: /^Invalid arguments: .*'extra'/ })
  })

  it('rejects a flag with no value', async () => {
    await assert.rejects(run(['--update', '--bucket']), { message: /^Invalid arguments: Option '--bucket <value>'/ })
  })

  for (const [flag, input] of [
    ['tags', 'tags'],
    ['bucket', 'bucket'],
    ['file-name', 'fileName'],
  ]) {
    it(`requires --${flag}`, async () => {
      await assert.rejects(run(args({ [flag]: undefined }, '--update')), {
        message: `${input} is required and must not be empty.`,
      })
    })

    it(`rejects an empty --${flag}`, async () => {
      await assert.rejects(run(args({ [flag]: '' }, '--update')), {
        message: `${input} is required and must not be empty.`,
      })
    })
  }

  it('requires --zip-file when uploading', async () => {
    await assert.rejects(run(args({ 'zip-file': undefined }, '--upload')), {
      message: 'zipFile is required and must not be empty.',
    })
  })

  it('does not require --zip-file when only updating', async () => {
    functionsFound(ARN)
    updateSucceeds()
    await run(args({ 'zip-file': undefined }, '--update'))
  })

  it('rejects a zip file that does not exist', async () => {
    const missing = join(tmp, 'missing.zip')
    await assert.rejects(run(args({ 'zip-file': missing }, '--upload')), {
      message: `zipFile '${missing}' does not exist.`,
    })
  })

  it('rejects a zip file that is a directory', async () => {
    const dir = join(tmp, 'dir.zip')
    await mkdir(dir)
    await assert.rejects(run(args({ 'zip-file': dir }, '--upload')), { message: `zipFile '${dir}' does not exist.` })
  })
})

describe('tags', () => {
  for (const line of ['no-separator', ':value', 'key:', '  :  ']) {
    it(`rejects the malformed tag "${line}"`, async () => {
      await assert.rejects(run(args({ tags: `${TAGS}\n${line}` }, '--upload')), {
        message: `Invalid tag "${line}". Each tag must be a non-empty key:value pair on its own line.`,
      })
    })
  }

  for (const tag of ['Stack', 'Stage', 'App']) {
    it(`requires the ${tag} tag`, async () => {
      const tags = TAGS.split('\n').filter((line) => !line.startsWith(`${tag}:`)).join('\n')
      await assert.rejects(run(args({ tags }, '--upload')), { message: `The ${tag} tag is required.` })
    })
  }

  it('rejects whitespace-only tags as missing Stack', async () => {
    await assert.rejects(run(args({ tags: ' \n ' }, '--upload')), { message: 'The Stack tag is required.' })
  })

  it('ignores blank lines, CRLF line endings and surrounding whitespace', async () => {
    functionsFound(ARN)
    updateSucceeds()
    await run(args({ tags: '\r\n  Stack : my-stack \r\n\r\nStage:CODE\r\n\tApp:\tmy-app\r\n' }, '--upload', '--update'))

    assert.equal(s3.commandCalls(PutObjectCommand)[0]!.args[0].input.Key, KEY)
    assert.deepEqual(tagging.commandCalls(GetResourcesCommand)[0]!.args[0].input.TagFilters, [
      { Key: 'Stack', Values: ['my-stack'] },
      { Key: 'Stage', Values: ['CODE'] },
      { Key: 'App', Values: ['my-app'] },
    ])
  })

  it('splits on the first colon only', async () => {
    functionsFound(ARN)
    updateSucceeds()
    await run(args({ tags: `${TAGS}\ngu:repo:guardian/my-repo` }, '--update'))

    assert.deepEqual(tagging.commandCalls(GetResourcesCommand)[0]!.args[0].input.TagFilters?.at(-1), {
      Key: 'gu',
      Values: ['repo:guardian/my-repo'],
    })
  })

  it('uses the first value of a duplicated tag for the S3 key but filters on all of them', async () => {
    functionsFound(ARN)
    updateSucceeds()
    await run(args({ tags: `${TAGS}\nApp:other-app` }, '--upload', '--update'))

    assert.equal(s3.commandCalls(PutObjectCommand)[0]!.args[0].input.Key, KEY)
    assert.deepEqual(tagging.commandCalls(GetResourcesCommand)[0]!.args[0].input.TagFilters?.slice(2), [
      { Key: 'App', Values: ['my-app'] },
      { Key: 'App', Values: ['other-app'] },
    ])
  })
})

describe('--upload', () => {
  it('uploads the zip to <Stack>/<Stage>/<App>/<fileName> with the lifecycle tag', async () => {
    await run(args({}, '--upload'))

    const calls = s3.commandCalls(PutObjectCommand)
    assert.equal(calls.length, 1)
    const { Body, ...input } = calls[0]!.args[0].input
    assert.deepEqual(input, {
      Bucket: 'my-bucket',
      Key: KEY,
      Tagging: 'allow-deletion-by-lifecycle-rule=true',
    })
    assert.equal(Buffer.from(Body as Uint8Array).toString(), 'zip contents')
    assert.deepEqual(logs, [`Uploaded ${zipFile} to s3://my-bucket/${KEY}`])
  })

  it('does not touch Lambda', async () => {
    await run(args({}, '--upload'))
    assert.equal(tagging.calls().length, 0)
    assert.equal(lambda.calls().length, 0)
  })

  it('reports a missing bucket', async () => {
    s3.on(PutObjectCommand).rejects(
      new NoSuchBucket({ message: 'The specified bucket does not exist', $metadata: {} }),
    )
    await assert.rejects(run(args({}, '--upload')), {
      message: `Failed to upload ${zipFile} to s3://my-bucket/${KEY}: NoSuchBucket: The specified bucket does not exist`,
    })
  })

  it('reports access denied', async () => {
    s3.on(PutObjectCommand).rejects(
      new S3ServiceException({ name: 'AccessDenied', $fault: 'client', message: 'Access Denied', $metadata: {} }),
    )
    await assert.rejects(run(args({}, '--upload')), {
      message: `Failed to upload ${zipFile} to s3://my-bucket/${KEY}: AccessDenied: Access Denied`,
    })
  })

  it('reports non-AWS errors without a generic name', async () => {
    s3.on(PutObjectCommand).rejects(new Error('socket hang up'))
    await assert.rejects(run(args({}, '--upload')), {
      message: `Failed to upload ${zipFile} to s3://my-bucket/${KEY}: socket hang up`,
    })
  })
})

describe('--update', () => {
  it('finds the function by its tags, updates it from S3 and waits for the update', async () => {
    functionsFound(ARN)
    updateSucceeds()
    await run(args({}, '--update'))

    const { ResourceTypeFilters, TagFilters } = tagging.commandCalls(GetResourcesCommand)[0]!.args[0].input
    assert.deepEqual({ ResourceTypeFilters, TagFilters }, {
      ResourceTypeFilters: ['lambda:function'],
      TagFilters: [
        { Key: 'Stack', Values: ['my-stack'] },
        { Key: 'Stage', Values: ['CODE'] },
        { Key: 'App', Values: ['my-app'] },
      ],
    })
    assert.deepEqual(lambda.commandCalls(UpdateFunctionCodeCommand)[0]!.args[0].input, {
      FunctionName: ARN,
      S3Bucket: 'my-bucket',
      S3Key: KEY,
    })
    assert.deepEqual(lambda.commandCalls(GetFunctionConfigurationCommand)[0]!.args[0].input, { FunctionName: ARN })
    assert.deepEqual(logs, [
      JSON.stringify({ FunctionName: 'my-function', CodeSha256: 'abc123' }, null, 4),
      `Updated ${ARN} from s3://my-bucket/${KEY}`,
    ])
  })

  it('does not upload', async () => {
    functionsFound(ARN)
    updateSucceeds()
    await run(args({}, '--update'))
    assert.equal(s3.calls().length, 0)
  })

  it('fails when no function matches', async () => {
    functionsFound()
    await assert.rejects(run(args({}, '--update')), {
      message: 'Expected exactly one Lambda function matching all supplied tags, but found 0.',
    })
    assert.equal(lambda.calls().length, 0)
  })

  it('fails when more than one function matches', async () => {
    functionsFound(ARN, ARN_2)
    await assert.rejects(run(args({}, '--update')), {
      message: 'Expected exactly one Lambda function matching all supplied tags, but found 2.',
    })
    assert.equal(lambda.calls().length, 0)
  })

  it('counts matches across every page of results', async () => {
    tagging
      .on(GetResourcesCommand)
      .resolvesOnce({ ResourceTagMappingList: [], PaginationToken: 'page-2' })
      .resolvesOnce({ ResourceTagMappingList: [{ ResourceARN: ARN }], PaginationToken: 'page-3' })
      .resolvesOnce({ ResourceTagMappingList: [{ ResourceARN: ARN_2 }] })
    await assert.rejects(run(args({}, '--update')), {
      message: 'Expected exactly one Lambda function matching all supplied tags, but found 2.',
    })
    assert.equal(tagging.commandCalls(GetResourcesCommand).length, 3)
  })

  it('finds a single match on a later page', async () => {
    tagging
      .on(GetResourcesCommand)
      .resolvesOnce({ ResourceTagMappingList: [], PaginationToken: 'page-2' })
      .resolvesOnce({ ResourceTagMappingList: [{ ResourceARN: ARN }] })
    updateSucceeds()
    await run(args({}, '--update'))
    assert.equal(lambda.commandCalls(UpdateFunctionCodeCommand)[0]!.args[0].input.FunctionName, ARN)
  })

  it('reports errors finding the function', async () => {
    tagging.on(GetResourcesCommand).rejects(
      new ResourceGroupsTaggingAPIServiceException({ name: 'AccessDeniedException', $fault: 'client', message: 'nope', $metadata: {} }),
    )
    await assert.rejects(run(args({}, '--update')), {
      message: 'Failed to find Lambda functions matching the supplied tags: AccessDeniedException: nope',
    })
  })

  it('reports errors updating the function', async () => {
    functionsFound(ARN)
    lambda
      .on(UpdateFunctionCodeCommand)
      .rejects(new ResourceNotFoundException({ message: 'Function not found', $metadata: {} }))
    await assert.rejects(run(args({}, '--update')), {
      message: `Failed to update ${ARN} from s3://my-bucket/${KEY}: ResourceNotFoundException: Function not found`,
    })
  })

  it('fails when the update fails', async () => {
    functionsFound(ARN)
    updateSucceeds()
    lambda
      .on(GetFunctionConfigurationCommand)
      .resolves({
        LastUpdateStatus: 'Failed',
        LastUpdateStatusReason: 'Unzipped size must be smaller than 262144000 bytes',
        Environment: { Variables: { API_KEY: 'super-secret' } },
      })
    await assert.rejects(run(args({}, '--update')), {
      message: `Update of ${ARN} failed: Unzipped size must be smaller than 262144000 bytes`,
    })
    assert.equal(logs.length, 1)
    assert.ok(!logs.some((log) => log.includes('super-secret')))
  })
})

describe('--upload --update', () => {
  it('uploads before updating the function from the same key', async () => {
    functionsFound(ARN)
    updateSucceeds()
    await run(args({}, '--upload', '--update'))

    assert.equal(s3.commandCalls(PutObjectCommand)[0]!.args[0].input.Key, KEY)
    assert.equal(lambda.commandCalls(UpdateFunctionCodeCommand)[0]!.args[0].input.S3Key, KEY)
    assert.equal(logs[0], `Uploaded ${zipFile} to s3://my-bucket/${KEY}`)
    assert.equal(logs.at(-1), `Updated ${ARN} from s3://my-bucket/${KEY}`)
  })

  it('does not update the function when the upload fails', async () => {
    s3.on(PutObjectCommand).rejects(new NoSuchBucket({ message: 'nope', $metadata: {} }))
    await assert.rejects(run(args({}, '--upload', '--update')))
    assert.equal(tagging.calls().length, 0)
    assert.equal(lambda.calls().length, 0)
  })
})
