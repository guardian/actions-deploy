import assert from 'node:assert/strict'
import { beforeEach, describe, it } from 'node:test'
import { main } from '../validate-inputs.ts'

describe('validate-inputs', () => {
    beforeEach(() => {
        process.env.TEMPLATE_FILE = 'template.yaml'
        process.env.ROLE_ARN = 'arn:aws:iam::123456789012:role/deploy'
        process.env.TAGS = 'Stage:CODE'
    })

    it('accepts non-empty key:value tags and ignores blank lines', () => {
        process.env.TAGS = 'Stage:CODE\r\n\nTeam:platform\n'

        assert.doesNotThrow(() => main())
    })

    it('requires a template file', () => {
        process.env.TEMPLATE_FILE = ''

        assert.throws(() => main(), { message: 'templateFile is required and must not be empty.' })
    })

    it('requires a role ARN', () => {
        process.env.ROLE_ARN = ''

        assert.throws(() => main(), { message: 'roleArn is required and must not be empty.' })
    })

    it('requires at least one tag', () => {
        process.env.TAGS = ' \r\n '

        assert.throws(() => main(), { message: 'At least one tag is required to look up the stack.' })
    })

    for (const tag of ['Stage', 'Stage:', ':CODE']) {
        it(`rejects invalid tag "${tag}"`, () => {
            process.env.TAGS = tag

            assert.throws(() => main(), {
                message: `Invalid tag "${tag}". Each tag must be a non-empty key:value pair on its own line.`,
            })
        })
    }
})
