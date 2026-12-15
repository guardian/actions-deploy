import type * as core from '@actions/core'
import type * as github from '@actions/github'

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

export async function main({ core, context, github }: Payload): Promise<void> {
  const stackName = requiredEnv('STACK_NAME')
  const stackId = requiredEnv('STACK_ID')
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
  const marker = `<!-- guardian/actions-deploy cloudformation ${region}/${accountId}/${stackName} -->`
  const partition = roleArn.split(':')[1]
  const consoleDomain = partition === 'aws-cn'
    ? 'console.amazonaws.cn'
    : partition === 'aws-us-gov'
      ? 'console.amazonaws-us-gov.com'
      : 'console.aws.amazon.com'
  const consoleBase = `https://${region}.${consoleDomain}/cloudformation/home?region=${encodeURIComponent(region)}`
  const stackLink = stackId.startsWith('arn:')
    ? `${consoleBase}#/stacks/stackinfo?stackId=${encodeURIComponent(stackId)}`
    : `${consoleBase}#/stacks`
  const runLink = `${context.serverUrl}/${context.repo.owner}/${context.repo.repo}/actions/runs/${context.runId}`
  const body = [
    '### CloudFormation deployment',
    '',
    `- **Stack:** \`${stackName}\``,
    `- **Region:** \`${region}\``,
    `- **Commit:** \`${commitSha}\``,
    `- [View ${stackId.startsWith('arn:') ? 'stack' : 'CloudFormation stacks'} in AWS](${stackLink})`,
    `- [View workflow run](${runLink})`,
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
    (comment) => comment.user?.login === 'github-actions[bot]' && comment.body?.includes(marker),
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
