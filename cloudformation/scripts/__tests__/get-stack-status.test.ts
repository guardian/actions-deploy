import assert from 'node:assert/strict'
import childProcess from 'node:child_process'
import { syncBuiltinESMExports } from 'node:module'
import { afterEach, beforeEach, describe, it, mock } from 'node:test'
import { main } from '../get-stack-status.ts'

// Narrowed type: `execFileSync` overloads would otherwise require mocks to return a Buffer
const mockExec = mock.method(
    childProcess as unknown as { execFileSync: (...args: unknown[]) => string },
    'execFileSync',
    () => '',
)
// Makes the script's named `execFileSync` import see the mock
syncBuiltinESMExports()

const core = { setOutput: mock.fn() }
const originalEnv = process.env

beforeEach(() => {
    process.env = { ...originalEnv, STACK_NAME: 'test-stack', AWS_REGION: 'eu-west-1' }
    mockExec.mock.resetCalls()
    core.setOutput.mock.resetCalls()
})

afterEach(() => {
    process.env = originalEnv
})

describe('get-stack-status', () => {
    for (const lastUpdated of ['2026-01-01T12:00:00Z', null]) {
        it(`sets the status output with last update ${lastUpdated}`, () => {
            const status = { Status: 'UPDATE_COMPLETE', LastUpdated: lastUpdated }
            mockExec.mock.mockImplementation(() => JSON.stringify(status))

            main({ core })

            assert.deepEqual(mockExec.mock.calls[0].arguments, ['aws', [
                'cloudformation', 'describe-stacks',
                '--stack-name', 'test-stack',
                '--region', 'eu-west-1',
                '--query', 'Stacks[0].{Status:StackStatus,LastUpdated:LastUpdatedTime}',
                '--output', 'json',
            ], { encoding: 'utf8' }])
            assert.deepEqual(core.setOutput.mock.calls[0].arguments, ['status', JSON.stringify(status)])
        })
    }

    for (const output of [
        'null',
        '{"Status":null,"LastUpdated":null}',
        '{"Status":"UPDATE_COMPLETE","LastUpdated":42}',
        'invalid json',
    ]) {
        it(`rejects invalid AWS output: ${output}`, () => {
            mockExec.mock.mockImplementation(() => output)

            assert.throws(() => main({ core }))
            assert.equal(core.setOutput.mock.callCount(), 0)
        })
    }

    it('propagates AWS CLI errors without setting an output', () => {
        mockExec.mock.mockImplementation(() => { throw new Error('AWS CLI failed') })

        assert.throws(() => main({ core }), { message: 'AWS CLI failed' })
        assert.equal(core.setOutput.mock.callCount(), 0)
    })

    it('rejects missing stack details before calling AWS', () => {
        delete process.env.STACK_NAME

        assert.throws(() => main({ core }), {
            message: 'STACK_NAME and AWS_REGION are required to get the stack status',
        })
        assert.equal(mockExec.mock.callCount(), 0)
    })
})
