import assert from 'node:assert/strict'
import { describe, it, mock } from 'node:test'
import * as core from '@actions/core'
import { CloudFormationClient, type Stack, type Tag } from '@aws-sdk/client-cloudformation'
import { findMatchingStack, main } from '../lookup-stack.ts'

const required = { CreationTime: new Date(0), StackStatus: 'CREATE_COMPLETE' } as const

const stacks: Stack[] = [
    {
        ...required,
        StackName: 'test-stack',
        Tags: [
            { Key: 'App', Value: 'my-app' },
            { Key: 'Stage', Value: 'CODE' },
            { Key: 'Stack', Value: 'deploy' },
        ],
    },
    {
        ...required,
        StackName: 'other',
        Tags: [{ Key: 'Environment', Value: 'staging' }],
    },
]

describe('findMatchingStack', () => {
    it('returns the matched stack name and all of its tags', () => {
        const requiredTags: Tag[] = [{ Key: 'App', Value: 'my-app' }]

        assert.deepEqual(findMatchingStack(stacks, requiredTags), {
            stackName: 'test-stack',
            Tags: [
                { Key: 'App', Value: 'my-app' },
                { Key: 'Stage', Value: 'CODE' },
                { Key: 'Stack', Value: 'deploy' },
            ],
        })
    })

    it('requires every requested tag to match', () => {
        const requiredTags: Tag[] = [
            { Key: 'App', Value: 'my-app' },
            { Key: 'Stage', Value: 'PROD' },
            { Key: 'Stack', Value: 'deploy' },
        ]

        assert.throws(() => findMatchingStack(stacks, requiredTags), {
            message: 'Expected exactly one CloudFormation stack matching all supplied tags, but found 0.',
        })
    })

    it('passes the matched stack identity tags to the comment step', async (t) => {
        const originalEnv = process.env
        process.env = { ...originalEnv, TAGS: 'App:my-app' }
        t.after(() => { process.env = originalEnv })
        t.mock.method(CloudFormationClient.prototype, 'send', async () => ({ Stacks: stacks }))
        const setOutput = mock.fn()
        const actionCore = { ...core, info: mock.fn(), setOutput }

        await main({ core: actionCore })

        assert.deepEqual(setOutput.mock.calls.map((call) => call.arguments), [
            ['stack-name', 'test-stack'],
            ['comment-tags', JSON.stringify(['deploy', 'CODE', 'my-app'])],
        ])
    })

    it('rejects multiple matching stacks', () => {
        const multipleMatches: Stack[] = [
            ...stacks,
            { ...required, StackName: 'another-test-stack', Tags: [{ Key: 'App', Value: 'my-app' }] },
        ]

        assert.throws(() => findMatchingStack(multipleMatches, [{ Key: 'App', Value: 'my-app' }]), {
            message: 'Expected exactly one CloudFormation stack matching all supplied tags, but found 2.',
        })
    })
})
