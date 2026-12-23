import { beforeEach, describe, expect, it } from '@jest/globals'
import { main } from '../validate-inputs.ts'

describe('validate-inputs', () => {
    beforeEach(() => {
        process.env.TEMPLATE_FILE = 'template.yaml'
        process.env.ROLE_ARN = 'arn:aws:iam::123456789012:role/deploy'
        process.env.TAGS = 'Stage:CODE'
    })

    it('accepts non-empty key:value tags and ignores blank lines', () => {
        process.env.TAGS = 'Stage:CODE\r\n\nTeam:platform\n'

        expect(() => main()).not.toThrow()
    })

    it('requires a template file', () => {
        process.env.TEMPLATE_FILE = ''

        expect(() => main()).toThrow('templateFile is required and must not be empty.')
    })

    it('requires a role ARN', () => {
        process.env.ROLE_ARN = ''

        expect(() => main()).toThrow('roleArn is required and must not be empty.')
    })

    it('requires at least one tag', () => {
        process.env.TAGS = ' \r\n '

        expect(() => main()).toThrow('At least one tag is required to look up the stack.')
    })

    it.each(['Stage', 'Stage:', ':CODE'])('rejects invalid tag %j', (tag) => {
        process.env.TAGS = tag

        expect(() => main()).toThrow(
            `Invalid tag "${tag}". Each tag must be a non-empty key:value pair on its own line.`,
        )
    })
})
