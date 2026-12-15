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
      stackName: my-stack
      roleArn: ${{ secrets.AWS_DEPLOY_ROLE_ARN }}
      awsRegion: eu-west-1
```

After the deploy step succeeds, the action adds or updates a pull request comment with the stack name, region, commit, AWS console link and workflow run. Check AWS for the current stack status: the deploy step can succeed when there are no changes, or while an operation is still in progress after a timeout. For non-PR events, it looks up open pull requests associated with the commit; if none is found, or multiple are found without a matching branch, it skips the comment. The default `GITHUB_TOKEN` needs `pull-requests: write`; commenting failures do not fail the deployment. Set `commentingEnabled: 'false'` to disable comments.

The AWS console link requires the reader to sign in with access to the relevant account. If the deploy action does not return a stack ARN, the link opens the CloudFormation stacks page instead of the stack details.
