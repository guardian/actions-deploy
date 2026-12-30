import type * as core from '@actions/core'
import type * as github from '@actions/github'
import { CloudFormationClient, DescribeStacksCommand } from '@aws-sdk/client-cloudformation'
import { createHash } from 'node:crypto'

type Payload = {
    core: typeof core
    context: typeof github.context
    github: ReturnType<typeof github.getOctokit>
}

function requiredEnv(name: string): string {
    const value = process.env[name]
    if (!value) {
        throw new Error(`${name} is required to comment on the deployment`)
    }
    return value
}

function shellQuote(value: string): string {
    return `'${value.replace(/'/g, "'\\''")}'`
}

export async function main({ core, context, github }: Payload): Promise<void> {
    const stackName = requiredEnv('STACK_NAME')
    const region = requiredEnv('AWS_REGION')
    const roleArn = requiredEnv('ROLE_ARN')
    const commitSha = requiredEnv('COMMIT_SHA')

    let prNumber = context.payload.pull_request?.number
    if (!prNumber) {
        const prs = await github.paginate(github.rest.repos.listPullRequestsAssociatedWithCommit, {
            ...context.repo,
            commit_sha: commitSha,
            per_page: 100,
        })
        const openPrs = prs.filter((pr) => pr.state === 'open')
        const matchingPr = openPrs.find((pr) => context.ref === `refs/heads/${pr.head.ref}`)
        if (!matchingPr && openPrs.length > 1) {
            core.warning(`Multiple open pull requests found for commit ${commitSha}; skipping the PR comment.`)
            return
        }
        prNumber = matchingPr?.number ?? openPrs[0]?.number
    }

    if (!prNumber) {
        core.info(`No open pull request found for commit ${commitSha}; skipping the PR comment.`)
        return
    }

    const accountId = roleArn.split(':')[4]
    if (!accountId) {
        throw new Error('roleArn must contain an AWS account ID to identify the deployment')
    }
    const identity = createHash('sha256').update(`${region}/${accountId}/${stackName}`).digest('hex')
    const marker = `<!-- guardian/actions-deploy cloudformation ${identity} -->`
    const legacyMarker = `<!-- guardian/actions-deploy cloudformation ${region}/${accountId}/${stackName} -->`
    const repoUrl = `${context.serverUrl}/${context.repo.owner}/${context.repo.repo}`
    const commitLink = `${repoUrl}/commit/${encodeURIComponent(commitSha)}`
    const runLink = `${repoUrl}/actions/runs/${context.runId}`
    let statusLines: string[]
    try {
        const client = new CloudFormationClient({ region })
        const { Stacks } = await client.send(new DescribeStacksCommand({ StackName: stackName }))
        const stack = Stacks?.[0]
        if (!stack?.StackStatus) {
            throw new Error(`CloudFormation returned no status for stack "${stackName}".`)
        }
        const lastUpdated = stack.LastUpdatedTime?.toISOString()
        statusLines = [
            `- **Status:** \`${stack.StackStatus}\``,
            `- **Last updated:** ${lastUpdated ? `\`${lastUpdated}\`` : 'Not available (stack has not been updated)'}`,
        ]
    } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        core.warning(`CloudFormation stack status could not be retrieved for the PR comment: ${message}`)
        statusLines = ['- **Status:** Unavailable; check AWS for the current status.']
    }
    const body = [
        '### CloudFormation deployment',
        '',
        `- **Stack:** \`${stackName}\``,
        `- **Region:** \`${region}\``,
        ...statusLines,
        `- **Commit:** [\`${commitSha}\`](${commitLink})`,
        `- [View workflow run](${runLink})`,
        '',
        'To check the stack status and last update time with the AWS CLI:',
        '',
        '```sh',
        'aws cloudformation describe-stacks \\',
        `  --stack-name ${shellQuote(stackName)} \\`,
        `  --region ${shellQuote(region)} \\`,
        "  --query 'Stacks[0].{Status:StackStatus,LastUpdated:LastUpdatedTime}' \\",
        '  --output table',
        '```',
        '',
        "_Links open in the current tab by default; use your browser's open-in-new-tab shortcut to keep this page open._",
        '',
        '_The deploy step succeeded. The stack may still be in progress or may have had no changes; check AWS for its current status._',
        marker,
    ].join('\n')

    const comments = await github.paginate(github.rest.issues.listComments, {
        ...context.repo,
        issue_number: prNumber,
        per_page: 100,
    })
    const previousComment = comments.find(
        (comment) => comment.user?.login === 'github-actions[bot]' &&
            (comment.body?.includes(marker) || comment.body?.includes(legacyMarker)),
    )

    if (previousComment) {
        await github.rest.issues.updateComment({
            ...context.repo,
            comment_id: previousComment.id,
            body,
        })
    } else {
        await github.rest.issues.createComment({
            ...context.repo,
            issue_number: prNumber,
            body,
        })
    }
}