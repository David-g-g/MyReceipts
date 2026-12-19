import * as path from 'node:path';
import * as cdk from 'aws-cdk-lib';
import { Construct } from 'constructs';
import * as budgets from 'aws-cdk-lib/aws-budgets';
import * as cloudfront from 'aws-cdk-lib/aws-cloudfront';
import * as origins from 'aws-cdk-lib/aws-cloudfront-origins';
import * as cloudwatch from 'aws-cdk-lib/aws-cloudwatch';
import * as cwActions from 'aws-cdk-lib/aws-cloudwatch-actions';
import * as cognito from 'aws-cdk-lib/aws-cognito';
import * as dynamodb from 'aws-cdk-lib/aws-dynamodb';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import { NodejsFunction } from 'aws-cdk-lib/aws-lambda-nodejs';
import * as logs from 'aws-cdk-lib/aws-logs';
import * as s3 from 'aws-cdk-lib/aws-s3';
import * as s3n from 'aws-cdk-lib/aws-s3-notifications';
import * as s3deploy from 'aws-cdk-lib/aws-s3-deployment';
import * as sns from 'aws-cdk-lib/aws-sns';
import * as subscriptions from 'aws-cdk-lib/aws-sns-subscriptions';

export interface ReceiptsStackProps extends cdk.StackProps {
  /** The only login, and where alerts go */
  email: string;
  /** SSM SecureString holding the Claude API key (created by hand, never in code) */
  anthropicKeyParam: string;
}

export class ReceiptsStack extends cdk.Stack {
  constructor(scope: Construct, id: string, props: ReceiptsStackProps) {
    super(scope, id, props);

    // ---------- Storage ----------

    const siteBucket = new s3.Bucket(this, 'Site', {
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      enforceSSL: true,
      removalPolicy: cdk.RemovalPolicy.DESTROY,
      autoDeleteObjects: true,
    });

    // Receipt photos. Kept if the stack is ever deleted: they are the only copy of the evidence
    const imagesBucket = new s3.Bucket(this, 'Images', {
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      enforceSSL: true,
      removalPolicy: cdk.RemovalPolicy.RETAIN,
      // The browser uploads and views photos straight from S3 with presigned URLs. Any origin is
      // fine: the URL itself is the credential (naming the CloudFront origin would be a cycle)
      cors: [{ allowedMethods: [s3.HttpMethods.GET, s3.HttpMethods.PUT], allowedOrigins: ['*'], allowedHeaders: ['*'], maxAge: 3600 }],
    });

    // On demand: a few thousand items costs pennies, and loading every receipt at once would
    // throttle a small provisioned table
    const table = new dynamodb.Table(this, 'Data', {
      partitionKey: { name: 'pk', type: dynamodb.AttributeType.STRING },
      sortKey: { name: 'sk', type: dynamodb.AttributeType.STRING },
      billingMode: dynamodb.BillingMode.PAY_PER_REQUEST,
      pointInTimeRecoverySpecification: { pointInTimeRecoveryEnabled: true },
      removalPolicy: cdk.RemovalPolicy.RETAIN,
    });

    // ---------- Auth ----------

    const userPool = new cognito.UserPool(this, 'Users', {
      selfSignUpEnabled: false,
      signInAliases: { email: true },
      autoVerify: { email: true },
      accountRecovery: cognito.AccountRecovery.EMAIL_ONLY,
      featurePlan: cognito.FeaturePlan.LITE,
      removalPolicy: cdk.RemovalPolicy.DESTROY,
    });
    const userPoolDomain = userPool.addDomain('Domain', {
      cognitoDomain: { domainPrefix: `receipts-${this.account}` },
      managedLoginVersion: cognito.ManagedLoginVersion.CLASSIC_HOSTED_UI,
    });
    // Cognito emails a temporary password to this address on first deploy
    new cognito.CfnUserPoolUser(this, 'Owner', {
      userPoolId: userPool.userPoolId,
      username: props.email,
      userAttributes: [
        { name: 'email', value: props.email },
        { name: 'email_verified', value: 'true' },
      ],
      desiredDeliveryMediums: ['EMAIL'],
    });

    // ---------- Lambdas ----------

    const lambdaDefaults = {
      runtime: lambda.Runtime.NODEJS_24_X,
      architecture: lambda.Architecture.ARM_64,
      // Bundle the whole AWS SDK so the S3 presigner matches the S3 client version
      bundling: { minify: true, sourceMap: true, externalModules: [] },
    };

    const processFn = new NodejsFunction(this, 'Process', {
      ...lambdaDefaults,
      entry: path.join(__dirname, '../lambda/process/index.ts'),
      memorySize: 512,
      timeout: cdk.Duration.minutes(3),
      // A failed read is marked failed and can be retried from the app; an automatic retry
      // would only pay for the same failure twice
      retryAttempts: 0,
      environment: {
        NODE_OPTIONS: '--enable-source-maps',
        TABLE_NAME: table.tableName,
        IMAGES_BUCKET: imagesBucket.bucketName,
        ANTHROPIC_KEY_PARAM: props.anthropicKeyParam,
      },
      logGroup: new logs.LogGroup(this, 'ProcessLogs', {
        retention: logs.RetentionDays.ONE_MONTH,
        removalPolicy: cdk.RemovalPolicy.DESTROY,
      }),
    });
    table.grantReadWriteData(processFn);
    imagesBucket.grantRead(processFn, 'images/*');
    processFn.addToRolePolicy(new iam.PolicyStatement({
      actions: ['ssm:GetParameter'],
      resources: [this.formatArn({ service: 'ssm', resource: 'parameter', resourceName: props.anthropicKeyParam.replace(/^\//, '') })],
    }));
    imagesBucket.addEventNotification(s3.EventType.OBJECT_CREATED, new s3n.LambdaDestination(processFn), { prefix: 'images/' });

    const apiFn = new NodejsFunction(this, 'Api', {
      ...lambdaDefaults,
      entry: path.join(__dirname, '../lambda/api/index.ts'),
      memorySize: 512,
      timeout: cdk.Duration.seconds(20),
      environment: {
        NODE_OPTIONS: '--enable-source-maps',
        TABLE_NAME: table.tableName,
        IMAGES_BUCKET: imagesBucket.bucketName,
        USER_POOL_ID: userPool.userPoolId,
        PROCESS_FUNCTION: processFn.functionName,
      },
      logGroup: new logs.LogGroup(this, 'ApiLogs', {
        retention: logs.RetentionDays.ONE_MONTH,
        removalPolicy: cdk.RemovalPolicy.DESTROY,
      }),
    });
    table.grantReadWriteData(apiFn);
    imagesBucket.grantReadWrite(apiFn, 'images/*');
    imagesBucket.grantDelete(apiFn, 'images/*');
    processFn.grantInvoke(apiFn);
    // Auth is the Cognito JWT check inside the function
    const apiUrl = apiFn.addFunctionUrl({ authType: lambda.FunctionUrlAuthType.NONE });

    // ---------- CDN ----------

    const distribution = new cloudfront.Distribution(this, 'Cdn', {
      defaultRootObject: 'index.html',
      priceClass: cloudfront.PriceClass.PRICE_CLASS_100,
      defaultBehavior: {
        origin: origins.S3BucketOrigin.withOriginAccessControl(siteBucket),
        viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
      },
      additionalBehaviors: {
        'api/*': {
          origin: new origins.FunctionUrlOrigin(apiUrl),
          viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
          allowedMethods: cloudfront.AllowedMethods.ALLOW_ALL,
          cachePolicy: cloudfront.CachePolicy.CACHING_DISABLED,
          originRequestPolicy: cloudfront.OriginRequestPolicy.ALL_VIEWER_EXCEPT_HOST_HEADER,
        },
      },
      // The app has routes (/receipts/abc); S3 answers 403 for paths it doesn't hold
      errorResponses: [
        { httpStatus: 403, responseHttpStatus: 200, responsePagePath: '/index.html', ttl: cdk.Duration.seconds(0) },
        { httpStatus: 404, responseHttpStatus: 200, responsePagePath: '/index.html', ttl: cdk.Duration.seconds(0) },
      ],
    });
    const siteUrl = `https://${distribution.distributionDomainName}/`;

    const webClient = userPool.addClient('Web', {
      generateSecret: false,
      oAuth: {
        flows: { authorizationCodeGrant: true },
        scopes: [cognito.OAuthScope.OPENID, cognito.OAuthScope.EMAIL],
        callbackUrls: [siteUrl, 'http://localhost:4200/'],
        logoutUrls: [siteUrl, 'http://localhost:4200/'],
      },
      accessTokenValidity: cdk.Duration.hours(1),
      idTokenValidity: cdk.Duration.hours(1),
      refreshTokenValidity: cdk.Duration.days(90),
      preventUserExistenceErrors: true,
    });

    new s3deploy.BucketDeployment(this, 'DeploySite', {
      destinationBucket: siteBucket,
      sources: [
        s3deploy.Source.asset(path.join(__dirname, '../../web/dist/web/browser')),
        s3deploy.Source.jsonData('config.json', {
          authDomain: userPoolDomain.baseUrl(),
          clientId: webClient.userPoolClientId,
        }),
      ],
      distribution,
      distributionPaths: ['/*'],
      memoryLimit: 256,
    });

    // ---------- Alerts & cost guard ----------

    const alerts = new sns.Topic(this, 'Alerts');
    alerts.addSubscription(new subscriptions.EmailSubscription(props.email));
    new cloudwatch.Alarm(this, 'ProcessFailed', {
      alarmDescription: 'A receipt could not be read; it is marked failed in the app',
      metric: processFn.metricErrors({ period: cdk.Duration.hours(1), statistic: 'Sum' }),
      threshold: 1,
      evaluationPeriods: 1,
      treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
    }).addAlarmAction(new cwActions.SnsAction(alerts));

    // AWS only: Claude's usage is billed by Anthropic, with its own limits in the Console
    new budgets.CfnBudget(this, 'Budget', {
      budget: {
        budgetName: 'receipts-monthly',
        budgetType: 'COST',
        timeUnit: 'MONTHLY',
        budgetLimit: { amount: 2, unit: 'USD' },
        // Only resources tagged app=receipts (the tag must be activated as a cost allocation tag)
        costFilters: { TagKeyValue: ['user:app$receipts'] },
      },
      notificationsWithSubscribers: [
        {
          notification: { notificationType: 'ACTUAL', comparisonOperator: 'GREATER_THAN', threshold: 80, thresholdType: 'PERCENTAGE' },
          subscribers: [{ subscriptionType: 'EMAIL', address: props.email }],
        },
        {
          notification: { notificationType: 'FORECASTED', comparisonOperator: 'GREATER_THAN', threshold: 100, thresholdType: 'PERCENTAGE' },
          subscribers: [{ subscriptionType: 'EMAIL', address: props.email }],
        },
      ],
    });

    new cdk.CfnOutput(this, 'SiteUrl', { value: siteUrl });
  }
}
