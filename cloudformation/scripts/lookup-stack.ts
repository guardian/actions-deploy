import { execFileSync } from 'node:child_process'
import type * as core from '@actions/core'

type Payload = {
    core: typeof core
}

export type Tag = {
    Key: string
    Value: string
}

export type Stack = {
    StackName: string
    Tags: Tag[]
}

export type StackDetails = {
    stackName: string
    Tags: Tag[]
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

function parseStacks(output: string): Stack[] {
    const response: unknown = JSON.parse(output)
    if (typeof response !== 'object' || response === null || !('Stacks' in response) || !Array.isArray(response.Stacks)) {
        throw new Error('AWS CloudFormation describe-stacks returned an invalid response')
    }

    return response.Stacks.map((stack: unknown) => {
        if (typeof stack !== 'object' || stack === null || !('StackName' in stack) || typeof stack.StackName !== 'string') {
            throw new Error('AWS CloudFormation describe-stacks returned a stack without a name')
        }
        const rawTags = 'Tags' in stack ? stack.Tags : undefined
        if (rawTags !== undefined && !Array.isArray(rawTags)) {
            throw new Error(`AWS CloudFormation returned invalid tags for stack "${stack.StackName}"`)
        }

        const Tags = (rawTags ?? []).map((tag: unknown) => {
            if (
                typeof tag !== 'object' ||
                tag === null ||
                !('Key' in tag) ||
                typeof tag.Key !== 'string' ||
                !('Value' in tag) ||
                typeof tag.Value !== 'string'
            ) {
                throw new Error(`AWS CloudFormation returned an invalid tag for stack "${stack.StackName}"`)
            }
            return { Key: tag.Key, Value: tag.Value }
        })

        return { StackName: stack.StackName, Tags }
    })
}

export function findMatchingStack(stacks: Stack[], requiredTags: Tag[]): StackDetails {
    const matches = stacks.filter((stack) =>
        requiredTags.every((requiredTag) =>
            stack.Tags.some((tag) => tag.Key === requiredTag.Key && tag.Value === requiredTag.Value),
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
    const output = execFileSync('aws', ['cloudformation', 'describe-stacks', '--output', 'json'], {
        encoding: 'utf8',
    })
    const stacks = parseStacks(output)
    const stackDetails = findMatchingStack(stacks, requiredTags)
    core.info(JSON.stringify(stackDetails, null, 2))
    core.setOutput('stack-name', stackDetails.stackName)
}
