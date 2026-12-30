import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { it } from 'node:test'
import * as core from '@actions/core'
import * as actionsGithub from '@actions/github'
import { CloudFormationClient, DescribeStacksCommand } from '@aws-sdk/client-cloudformation'
import { main } from '../pr-comments.ts'

for (const scenario of ['create', 'update', 'never-updated', 'unavailable'] as const) {
    it(`posts a PR comment with status ${scenario}`, async (t) => {
        const originalEnv = process.env
        process.env = {
            ...originalEnv,
            STACK_NAME: 'test-stack',
            AWS_REGION: 'eu-west-1',
            COMMENT_TAGS: JSON.stringify(['deploy', 'CODE', 'my-app']),
            COMMIT_SHA: 'abc123',
            GITHUB_REPOSITORY: 'owner/repo',
        }

        t.after(() => { process.env = originalEnv })

        const send = t.mock.method(CloudFormationClient.prototype, 'send', async () => {
            if (scenario === 'unavailable') throw new Error('AWS unavailable')
            return { Stacks: [{
                StackStatus: 'UPDATE_COMPLETE',
                LastUpdatedTime: scenario === 'never-updated' ? undefined : new Date('2026-01-01T12:00:00Z'),
            }] }
        })
        const marker = createHash('sha256').update(JSON.stringify(['eu-west-1', 'deploy', 'CODE', 'my-app'])).digest('hex')
        const requests: { method: string, url: string, body?: string }[] = []
        const fetch: typeof globalThis.fetch = async (input, init) => {
            const url = input.toString()
            const method = init?.method ?? 'GET'
            requests.push({ method, url, body: typeof init?.body === 'string' ? init.body : undefined })
            if (method === 'GET') {
                const comments = scenario === 'update'
                    ? [{ id: 17, user: { login: 'github-actions[bot]' }, body: `<!-- guardian/actions-deploy cloudformation ${marker} -->` }]
                    : []
                return new Response(JSON.stringify(comments), { headers: { 'content-type': 'application/json' } })
            }
            return new Response('{}', { status: 201, headers: { 'content-type': 'application/json' } })
        }
        const github = actionsGithub.getOctokit('test-token', { request: { fetch } })
        const context = actionsGithub.context
        const originalPayload = context.payload
        context.payload = { pull_request: { number: 42 } }
        t.after(() => { context.payload = originalPayload })
        const warnings: string[] = []
        const actionCore = { ...core, warning: (message: string | Error) => { warnings.push(String(message)) } }

        await main({ core: actionCore, context, github })

        assert.equal(send.mock.callCount(), 1)
        const command = send.mock.calls[0].arguments[0]
        assert.ok(command instanceof DescribeStacksCommand)
        assert.equal(command.input.StackName, 'test-stack')
        const request = requests.find(({ method }) => method === (scenario === 'update' ? 'PATCH' : 'POST'))
        assert.ok(request?.body)
        assert.match(request.url, scenario === 'update' ? /\/issues\/comments\/17$/ : /\/issues\/42\/comments$/)
        const body: { body: string } = JSON.parse(request.body)
        assert.ok(body.body.includes(`<!-- guardian/actions-deploy cloudformation ${marker} -->`))
        if (scenario === 'unavailable') {
            assert.match(body.body, /Status:\*\* Unavailable/)
            assert.match(warnings[0], /AWS unavailable/)
        } else {
            assert.match(body.body, /UPDATE_COMPLETE/)
            assert.match(body.body, scenario === 'never-updated'
                ? /Not available \(stack has not been updated\)/
                : /2026-01-01T12:00:00\.000Z/)
            assert.deepEqual(warnings, [])
        }
    })
}

for (const missingTags of [[null, 'CODE', 'my-app'], ['deploy', '', 'my-app'], ['deploy', 'CODE', '  ']]) {
    it(`skips commenting when an identity tag is missing: ${JSON.stringify(missingTags)}`, async (t) => {
        const originalEnv = process.env
        process.env = {
            ...originalEnv,
            STACK_NAME: 'test-stack',
            AWS_REGION: 'eu-west-1',
            COMMENT_TAGS: JSON.stringify(missingTags),
            COMMIT_SHA: 'abc123',
        }
        t.after(() => { process.env = originalEnv })
        const send = t.mock.method(CloudFormationClient.prototype, 'send', async () => {
            throw new Error('AWS must not be called')
        })
        const fetch: typeof globalThis.fetch = async () => { throw new Error('GitHub must not be called') }
        const github = actionsGithub.getOctokit('test-token', { request: { fetch } })
        const warnings: string[] = []
        const actionCore = { ...core, warning: (message: string | Error) => { warnings.push(String(message)) } }

        await main({ core: actionCore, context: actionsGithub.context, github })

        assert.equal(send.mock.callCount(), 0)
        assert.deepEqual(warnings, ['Skipping the PR comment: the matched stack must have non-empty Stack, Stage and App tags.'])
    })
}
