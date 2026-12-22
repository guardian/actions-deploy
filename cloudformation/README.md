# CloudFormation deployment

Use `guardian/actions-deploy/cloudformation` to deploy a CloudFormation template. The calling job must have AWS OIDC permissions and a role that can deploy the stack. For example:

```yaml
permissions:
  contents: read
  id-token: write
  pull-requests: write

steps:
  - uses: actions/checkout@v4
  - uses: guardian/actions-deploy/cloudformation@<version>
    with:
      templateFile: path/to/template.yaml
      tags: |
        Stage:production
        App:my-app
        Stack:my-stack
      roleArn: ${{ secrets.AWS_DEPLOY_ROLE_ARN }}
      awsRegion: eu-west-1
```

After the deploy step succeeds, the action adds or updates a pull request comment with the stack name, region, status and last update time, linked commit, workflow run and an AWS CLI command to check the latest status and update time. Run the command with AWS credentials for the relevant account and permission to describe the stack. The status in the comment is a snapshot: the deploy step can succeed when there are no changes, or while an operation is still in progress after a timeout. If the status lookup fails, the comment reports it as unavailable without failing the deployment. For non-PR events, the action looks up open pull requests associated with the commit; if none is found, or multiple are found without a matching branch, it skips the comment. The default `GITHUB_TOKEN` needs `pull-requests: write`; commenting failures do not fail the deployment. Set `enableCommenting: 'false'` to disable comments.

Before deployment, the action finds an existing CloudFormation stack with all the supplied tags and deploys to it. Tags are required, one `key:value` pair per line; whitespace around keys and values is ignored. The action fails if no stack or multiple stacks match. Tags are used for lookup, not applied to the stack.

The deployment role needs `cloudformation:ListStacks` and `cloudformation:DescribeStacks` permissions to look up stacks across the account in the configured region.
