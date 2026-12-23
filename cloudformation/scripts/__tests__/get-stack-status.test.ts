import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals'

jest.mock('node:child_process', () => ({ execFileSync: jest.fn() }))

const { execFileSync }: typeof import('node:child_process') = require('node:child_process')
const { main }: typeof import('../get-stack-status.ts') = require('../get-stack-status.ts')
const mockExec = jest.mocked(execFileSync)
const core = { setOutput: jest.fn() }
const originalEnv = process.env

beforeEach(() => {
    process.env = { ...originalEnv, STACK_NAME: 'test-stack', AWS_REGION: 'eu-west-1' }
    jest.clearAllMocks()
})

afterEach(() => {
    process.env = originalEnv
})

describe('get-stack-status', () => {
    it.each([
        ['2026-01-01T12:00:00Z'],
        [null],
    ])('sets the status output with last update %s', (lastUpdated) => {
        const status = { Status: 'UPDATE_COMPLETE', LastUpdated: lastUpdated }
        mockExec.mockReturnValue(JSON.stringify(status))

        main({ core })

        expect(mockExec).toHaveBeenCalledWith('aws', [
            'cloudformation', 'describe-stacks',
            '--stack-name', 'test-stack',
            '--region', 'eu-west-1',
            '--query', 'Stacks[0].{Status:StackStatus,LastUpdated:LastUpdatedTime}',
            '--output', 'json',
        ], { encoding: 'utf8' })
        expect(core.setOutput).toHaveBeenCalledWith('status', JSON.stringify(status))
    })

    it.each([
        'null',
        '{"Status":null,"LastUpdated":null}',
        '{"Status":"UPDATE_COMPLETE","LastUpdated":42}',
        'invalid json',
    ])('rejects invalid AWS output: %s', (output) => {
        mockExec.mockReturnValue(output)

        expect(() => main({ core })).toThrow()
        expect(core.setOutput).not.toHaveBeenCalled()
    })

    it('propagates AWS CLI errors without setting an output', () => {
        mockExec.mockImplementation(() => { throw new Error('AWS CLI failed') })

        expect(() => main({ core })).toThrow('AWS CLI failed')
        expect(core.setOutput).not.toHaveBeenCalled()
    })

    it('rejects missing stack details before calling AWS', () => {
        delete process.env.STACK_NAME

        expect(() => main({ core })).toThrow('STACK_NAME and AWS_REGION are required to get the stack status')
        expect(mockExec).not.toHaveBeenCalled()
    })
})
