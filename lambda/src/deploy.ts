import { readFile, stat } from 'node:fs/promises'
import { PutObjectCommand, S3Client } from '@aws-sdk/client-s3'
import {
  GetFunctionConfigurationCommand,
  LambdaClient,
  UpdateFunctionCodeCommand,
  waitUntilFunctionUpdated,
} from '@aws-sdk/client-lambda'
import {
  paginateGetResources,
  ResourceGroupsTaggingAPIClient,
} from '@aws-sdk/client-resource-groups-tagging-api'
import { parseInputs, type Tag } from './inputs.ts'

// Matches `aws lambda wait function-updated`: check every 5 seconds for up to 5 minutes.
const WAIT_DELAY_SECONDS = 5
const WAIT_MAX_SECONDS = 300

// Runs an AWS call, adding what we were trying to do to any error it throws.
async function aws<T>(action: string, call: () => Promise<T>): Promise<T> {
  try {
    return await call()
  } catch (error) {
    const { name, message } = error as Error
    const detail = name && name !== 'Error' ? `${name}: ${message}` : message
    throw new Error(`Failed to ${action}: ${detail}`, { cause: error })
  }
}

async function uploadZip(zipFile: string | undefined, bucket: string, s3Key: string): Promise<void> {
  if (!zipFile) {
    throw new Error('zipFile is required and must not be empty.')
  }
  const isFile = await stat(zipFile).then((s) => s.isFile(), () => false)
  if (!isFile) {
    throw new Error(`zipFile '${zipFile}' does not exist.`)
  }

  const body = await readFile(zipFile)
  const s3 = new S3Client({})
  await aws(`upload ${zipFile} to s3://${bucket}/${s3Key}`, () =>
    s3.send(
      new PutObjectCommand({
        Bucket: bucket,
        Key: s3Key,
        Body: body,
        // Lets the bucket's lifecycle rules expire old artifacts.
        Tagging: 'allow-deletion-by-lifecycle-rule=true',
      }),
    ),
  )
  console.log(`Uploaded ${zipFile} to s3://${bucket}/${s3Key}`)
}

async function findFunction(tags: Tag[]): Promise<string> {
  const tagging = new ResourceGroupsTaggingAPIClient({})
  const arns = await aws('find Lambda functions matching the supplied tags', async () => {
    const found: string[] = []
    const pages = paginateGetResources(
      { client: tagging },
      {
        ResourceTypeFilters: ['lambda:function'],
        TagFilters: tags.map(({ key, value }) => ({ Key: key, Values: [value] })),
      },
    )
    for await (const page of pages) {
      for (const resource of page.ResourceTagMappingList ?? []) {
        if (resource.ResourceARN) found.push(resource.ResourceARN)
      }
    }
    return found
  })

  if (arns.length !== 1) {
    throw new Error(`Expected exactly one Lambda function matching all supplied tags, but found ${arns.length}.`)
  }
  return arns[0]!
}

async function waitForUpdate(lambda: LambdaClient, functionArn: string): Promise<void> {
  try {
    // The waiter retries on every error, not just InProgress. If the role lacks lambda:GetFunctionConfiguration,
    // this hangs for the full WAIT_MAX_SECONDS before failing; the lookup in the catch block then reports the
    // AccessDenied error.
    await waitUntilFunctionUpdated(
      { client: lambda, minDelay: WAIT_DELAY_SECONDS, maxDelay: WAIT_DELAY_SECONDS, maxWaitTime: WAIT_MAX_SECONDS },
      { FunctionName: functionArn },
    )
  } catch {
    // The waiter's error is a JSON dump of the function configuration, including environment variable values,
    // so look up why it stopped instead of reporting that error.
    const { LastUpdateStatus, LastUpdateStatusReason } = await aws(`check the update status of ${functionArn}`, () =>
      lambda.send(new GetFunctionConfigurationCommand({ FunctionName: functionArn })),
    )
    if (LastUpdateStatus === 'Failed') {
      throw new Error(`Update of ${functionArn} failed: ${LastUpdateStatusReason ?? 'no reason given'}`)
    }
    throw new Error(`Timed out waiting for ${functionArn} to finish updating. Last status: ${LastUpdateStatus ?? 'unknown'}.`)
  }
}

async function updateFunction(tags: Tag[], bucket: string, s3Key: string): Promise<void> {
  const functionArn = await findFunction(tags)
  const lambda = new LambdaClient({})

  const { FunctionName, CodeSha256 } = await aws(`update ${functionArn} from s3://${bucket}/${s3Key}`, () =>
    lambda.send(new UpdateFunctionCodeCommand({ FunctionName: functionArn, S3Bucket: bucket, S3Key: s3Key })),
  )
  console.log(JSON.stringify({ FunctionName, CodeSha256 }, null, 4))

  await waitForUpdate(lambda, functionArn)
  console.log(`Updated ${functionArn} from s3://${bucket}/${s3Key}`)
}

export async function run(argv: string[]): Promise<void> {
  const inputs = parseInputs(argv)
  if (inputs.upload) {
    await uploadZip(inputs.zipFile, inputs.bucket, inputs.s3Key)
  }
  if (inputs.update) {
    await updateFunction(inputs.tags, inputs.bucket, inputs.s3Key)
  }
}
