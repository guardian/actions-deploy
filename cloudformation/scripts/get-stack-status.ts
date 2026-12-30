import { CloudFormationClient, DescribeStacksCommand } from '@aws-sdk/client-cloudformation'
import type * as core from '@actions/core'

type Payload = {
    core: Pick<typeof core, 'setOutput'>
}

export async function main({ core }: Payload): Promise<void> {
    const stackName = process.env.STACK_NAME
    const region = process.env.AWS_REGION
    if (!stackName || !region) {
        throw new Error('STACK_NAME and AWS_REGION are required to get the stack status')
    }

    const client = new CloudFormationClient({ region })
    const { Stacks } = await client.send(new DescribeStacksCommand({ StackName: stackName }))
    const stack = Stacks?.[0]
    if (!stack) {
        throw new Error(`CloudFormation stack "${stackName}" was not found`)
    }

    core.setOutput('status', JSON.stringify({
        Status: stack.StackStatus,
        LastUpdated: stack.LastUpdatedTime?.toISOString() ?? null,
    }))
}
