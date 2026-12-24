import { execFileSync } from 'node:child_process'
import type * as core from '@actions/core'

type Payload = {
    core: Pick<typeof core, 'setOutput'>
}

export function main({ core }: Payload): void {
    const stackName = process.env.STACK_NAME
    const region = process.env.AWS_REGION
    if (!stackName || !region) {
        throw new Error('STACK_NAME and AWS_REGION are required to get the stack status')
    }

    const output = execFileSync('aws', [
        'cloudformation', 'describe-stacks',
        '--stack-name', stackName,
        '--region', region,
        '--query', 'Stacks[0].{Status:StackStatus,LastUpdated:LastUpdatedTime}',
        '--output', 'json',
    ], { encoding: 'utf8' })
    const status: unknown = JSON.parse(output)
    if (
        typeof status !== 'object' ||
        status === null ||
        !('Status' in status) ||
        typeof status.Status !== 'string' ||
        !('LastUpdated' in status) ||
        (typeof status.LastUpdated !== 'string' && status.LastUpdated !== null)
    ) {
        throw new Error('AWS CloudFormation returned an invalid stack status')
    }

    core.setOutput('status', JSON.stringify(status))
}
