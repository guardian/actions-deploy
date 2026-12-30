import { CloudFormationClient, paginateDescribeStacks, type Stack, type Tag } from '@aws-sdk/client-cloudformation'
import type * as core from '@actions/core'

type Payload = {
    core: typeof core
}

function requiredEnv(name: string): string {
    const value = process.env[name]
    if (!value) {
        throw new Error(`${name} is required to look up a CloudFormation stack`)
    }
    return value
}

function parseTags(input: string): Tag[] {
    const lines = input.split(/\r?\n/).filter((line) => line.trim() !== '')
    return lines.map((line) => {
        const separator = line.indexOf(':')
        const Key = separator === -1 ? '' : line.slice(0, separator).trim()
        const Value = separator === -1 ? '' : line.slice(separator + 1).trim()
        if (!Key || !Value) {
            throw new Error(`Invalid tag "${line}". Each tag must be a non-empty key:value pair on its own line.`)
        }
        return { Key, Value }
    })
}

export function findMatchingStack(stacks: Stack[], requiredTags: Tag[]) {
    const matches = stacks.filter((stack) =>
        requiredTags.every((requiredTag) =>
            stack.Tags?.some((tag) => tag.Key === requiredTag.Key && tag.Value === requiredTag.Value),
        ),
    )

    if (matches.length !== 1) {
        throw new Error(
            `Expected exactly one CloudFormation stack matching all supplied tags, but found ${matches.length}.`,
        )
    }

    return {
        stackName: matches[0].StackName,
        Tags: matches[0].Tags,
    }
}

export async function main({ core }: Payload): Promise<void> {
    const requiredTags = parseTags(requiredEnv('TAGS'))
    const stacks: Stack[] = []
    for await (const page of paginateDescribeStacks({ client: new CloudFormationClient() }, {})) {
        stacks.push(...(page.Stacks ?? []))
    }
    const stackDetails = findMatchingStack(stacks, requiredTags)
    core.info(JSON.stringify(stackDetails, null, 2))
    core.setOutput('stack-name', stackDetails.stackName)
    const commentTags = ['Stack', 'Stage', 'App'].map(
        (key) => stackDetails.Tags?.find((tag) => tag.Key === key)?.Value ?? null,
    )
    core.setOutput('comment-tags', JSON.stringify(commentTags))
}
