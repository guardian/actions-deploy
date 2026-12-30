import assert from 'node:assert/strict'
import { describe, it, mock } from 'node:test'
import { CloudFormationClient } from '@aws-sdk/client-cloudformation'
import { main } from '../get-stack-status.ts'

describe('get-stack-status', () => {
    for (const [updated, expected] of [
        [new Date('2026-01-01T12:00:00Z'), '2026-01-01T12:00:00.000Z'],
        [undefined, null],
    ] as const) {
        it(`sets the status output with last update ${expected}`, async (t) => {
            process.env.STACK_NAME = 'test-stack'
            process.env.AWS_REGION = 'eu-west-1'
            t.mock.method(CloudFormationClient.prototype, 'send', async () => ({
                Stacks: [{ StackStatus: 'UPDATE_COMPLETE', LastUpdatedTime: updated }],
            }))
            const core = { setOutput: mock.fn() }

            await main({ core })

            assert.deepEqual(core.setOutput.mock.calls[0].arguments, [
                'status',
                JSON.stringify({ Status: 'UPDATE_COMPLETE', LastUpdated: expected }),
            ])
        })
    }
})
