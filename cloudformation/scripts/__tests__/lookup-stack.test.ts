import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import type { Stack, Tag } from '@aws-sdk/client-cloudformation'
import { findMatchingStack } from '../lookup-stack.ts'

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
