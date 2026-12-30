# Lambda deployment

Use `guardian/actions-deploy/lambda` to deploy a Lambda function. Like Riff-Raff, the action:

1. Uploads the zip to `s3://<bucket>/<Stack>/<Stage>/<App>/<fileName>`.
2. Deploys the CloudFormation stack using the [cloudformation action](../cloudformation/README.md).
3. Finds the function by its tags and points it at the uploaded zip with `UpdateFunctionCode`, then waits for the update to finish.

The calling job must have AWS OIDC permissions and a role that can deploy the stack and function. For example:

```yaml
permissions:
  contents: read
  id-token: write
  pull-requests: write

steps:
  - uses: actions/checkout@v4
  - run: zip my-lambda.zip handler.js
  - uses: guardian/actions-deploy/lambda@<version>
    with:
      tags: |
        Stack:my-stack
        Stage:CODE
        App:my-app
      bucket: my-artifact-bucket
      fileName: my-lambda.zip
      zipFile: my-lambda.zip
      templateFile: cdk/cdk.out/MyLambda-CODE.template.json
      roleArn: ${{ secrets.AWS_DEPLOY_ROLE_ARN }}
      awsRegion: eu-west-1
```

Tags use the same one-per-line `key:value` format as the cloudformation action and must include `Stack`, `Stage` and `App`, which are used to build the S3 key. All supplied tags are used to find both the stack and the function. The zip is uploaded with the tag `allow-deletion-by-lifecycle-rule=true` so the bucket's lifecycle rules can expire old artifacts. `enableCommenting` is passed through to the cloudformation action.

The deployment role needs the permissions listed for the cloudformation action, plus `s3:PutObject` and `s3:PutObjectTagging` on the bucket, `tag:GetResources`, and `lambda:UpdateFunctionCode` and `lambda:GetFunctionConfiguration` on the function.

## Development

The action runs `dist/deploy.cjs`, a bundle of the TypeScript CLI in `src/` and its dependencies. After changing `src/`, run the tests and rebuild the bundle, then commit both:

```sh
npm test
npm run bundle
```

CI fails if `dist/` doesn't match the source.
