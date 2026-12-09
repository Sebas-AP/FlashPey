import * as path from "path";
import * as cdk from "aws-cdk-lib";
import { Construct } from "constructs";
import * as dynamodb from "aws-cdk-lib/aws-dynamodb";
import * as lambda from "aws-cdk-lib/aws-lambda";
import * as lambdaNode from "aws-cdk-lib/aws-lambda-nodejs";
import * as apigwv2 from "aws-cdk-lib/aws-apigatewayv2";
import * as apigwIntegrations from "aws-cdk-lib/aws-apigatewayv2-integrations";
import * as s3 from "aws-cdk-lib/aws-s3";
import * as s3deploy from "aws-cdk-lib/aws-s3-deployment";
import * as cloudfront from "aws-cdk-lib/aws-cloudfront";
import * as origins from "aws-cdk-lib/aws-cloudfront-origins";
import * as iam from "aws-cdk-lib/aws-iam";
import * as cloudwatch from "aws-cdk-lib/aws-cloudwatch";

// Nombres de los parámetros SSM. Los valores se crean a mano con
// `aws ssm put-parameter --type SecureString ...` después de desplegar
// (ver README) — este stack solo referencia los nombres, nunca los valores.
const PEY_API_KEY_PARAM = "/flashpay/pey/apiKey";
const PEY_WEBHOOK_SECRET_PARAM = "/flashpay/pey/webhookSecret";
const AUTH_SECRET_PARAM = "/flashpay/merchant/authSecret";

const API_SRC = path.join(__dirname, "..", "..", "services", "api", "src", "handlers");
const WEB_DIST = path.join(__dirname, "..", "..", "web", "dist");

export class FlashPayStack extends cdk.Stack {
  constructor(scope: Construct, id: string, props?: cdk.StackProps) {
    super(scope, id, props);

    const table = new dynamodb.Table(this, "Table", {
      tableName: "FlashPay",
      partitionKey: { name: "PK", type: dynamodb.AttributeType.STRING },
      sortKey: { name: "SK", type: dynamodb.AttributeType.STRING },
      billingMode: dynamodb.BillingMode.PAY_PER_REQUEST,
      timeToLiveAttribute: "expiresAt",
      removalPolicy: cdk.RemovalPolicy.RETAIN,
    });

    const ssmParamArns = [PEY_API_KEY_PARAM, PEY_WEBHOOK_SECRET_PARAM, AUTH_SECRET_PARAM].map(
      (name) => cdk.Stack.of(this).formatArn({ service: "ssm", resource: "parameter", resourceName: name.slice(1) })
    );

    const commonEnv = {
      TABLE_NAME: table.tableName,
      PEY_API_KEY_PARAM,
      PEY_WEBHOOK_SECRET_PARAM,
      AUTH_SECRET_PARAM,
      PEY_BASE_URL: "https://api.pey.mx",
    };

    const fn = (name: string, entryFile: string, extraEnv: Record<string, string> = {}) => {
      const f = new lambdaNode.NodejsFunction(this, name, {
        runtime: lambda.Runtime.NODEJS_24_X,
        entry: path.join(API_SRC, entryFile),
        handler: "handler",
        memorySize: 256,
        timeout: cdk.Duration.seconds(10),
        bundling: { minify: true, sourceMap: true },
        environment: { ...commonEnv, ...extraEnv },
      });
      table.grantReadWriteData(f);
      f.addToRolePolicy(
        new iam.PolicyStatement({
          actions: ["ssm:GetParameter"],
          resources: ssmParamArns,
        })
      );
      return f;
    };

    const healthFn = fn("HealthFn", "health.ts");
    const webhookFn = fn("WebhookFn", "webhook.ts");
    const platePublicFn = fn("PlatePublicFn", "plate-public.ts");
    const codiPushFn = fn("CodiPushFn", "codi-push.ts");
    const paymentLinkFn = fn("PaymentLinkFn", "payment-link.ts");
    const chargeStatusFn = fn("ChargeStatusFn", "charges-status.ts");
    const chargesCreateFn = fn("ChargesCreateFn", "charges-create.ts");
    const chargesListFn = fn("ChargesListFn", "charges-list.ts");
    const chargesReconcileFn = fn("ChargesReconcileFn", "charges-reconcile.ts");
    const chargesCancelFn = fn("ChargesCancelFn", "charges-cancel.ts");
    const merchantAuthFn = fn("MerchantAuthFn", "merchant-auth.ts");

    // Alarma básica: cualquier error en el webhook de pey (fuente única de verdad de los pagos).
    new cloudwatch.Alarm(this, "WebhookErrorsAlarm", {
      metric: webhookFn.metricErrors({ period: cdk.Duration.minutes(5) }),
      threshold: 1,
      evaluationPeriods: 1,
      alarmDescription: "Errores en la Lambda del webhook de pey (revisar CloudWatch Logs)",
    });

    const httpApi = new apigwv2.HttpApi(this, "HttpApi", {
      apiName: "flashpay-api",
      corsPreflight: {
        allowOrigins: ["*"],
        allowMethods: [apigwv2.CorsHttpMethod.ANY],
        allowHeaders: ["*"],
      },
    });

    const integ = (f: lambda.IFunction) => new apigwIntegrations.HttpLambdaIntegration(`${f.node.id}Integration`, f);

    httpApi.addRoutes({ path: "/health", methods: [apigwv2.HttpMethod.GET], integration: integ(healthFn) });
    httpApi.addRoutes({ path: "/webhooks/pey", methods: [apigwv2.HttpMethod.POST], integration: integ(webhookFn) });
    httpApi.addRoutes({ path: "/p/{slug}", methods: [apigwv2.HttpMethod.GET], integration: integ(platePublicFn) });
    httpApi.addRoutes({ path: "/p/{slug}/codi-push", methods: [apigwv2.HttpMethod.POST], integration: integ(codiPushFn) });
    httpApi.addRoutes({ path: "/p/{slug}/payment-link", methods: [apigwv2.HttpMethod.POST], integration: integ(paymentLinkFn) });
    httpApi.addRoutes({ path: "/charges/{id}/status", methods: [apigwv2.HttpMethod.GET], integration: integ(chargeStatusFn) });
    httpApi.addRoutes({ path: "/merchant/auth/login", methods: [apigwv2.HttpMethod.POST], integration: integ(merchantAuthFn) });
    httpApi.addRoutes({ path: "/merchant/charges", methods: [apigwv2.HttpMethod.POST], integration: integ(chargesCreateFn) });
    httpApi.addRoutes({ path: "/merchant/charges", methods: [apigwv2.HttpMethod.GET], integration: integ(chargesListFn) });
    httpApi.addRoutes({
      path: "/merchant/charges/{id}/reconcile",
      methods: [apigwv2.HttpMethod.POST],
      integration: integ(chargesReconcileFn),
    });
    httpApi.addRoutes({
      path: "/merchant/charges/{id}/cancel",
      methods: [apigwv2.HttpMethod.POST],
      integration: integ(chargesCancelFn),
    });

    const webBucket = new s3.Bucket(this, "WebBucket", {
      removalPolicy: cdk.RemovalPolicy.RETAIN,
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
    });

    const distribution = new cloudfront.Distribution(this, "WebDistribution", {
      defaultRootObject: "index.html",
      defaultBehavior: {
        origin: origins.S3BucketOrigin.withOriginAccessControl(webBucket),
        viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
      },
      errorResponses: [
        // SPA: cualquier ruta (ej. /p/demo) la resuelve React Router del lado del cliente.
        { httpStatus: 403, responseHttpStatus: 200, responsePagePath: "/index.html" },
        { httpStatus: 404, responseHttpStatus: 200, responsePagePath: "/index.html" },
      ],
    });

    new s3deploy.BucketDeployment(this, "WebDeployment", {
      sources: [s3deploy.Source.asset(WEB_DIST)],
      destinationBucket: webBucket,
      distribution,
      distributionPaths: ["/*"],
    });

    paymentLinkFn.addEnvironment("WEB_BASE_URL", `https://${distribution.distributionDomainName}`);

    new cdk.CfnOutput(this, "ApiUrl", { value: httpApi.apiEndpoint });
    new cdk.CfnOutput(this, "CloudFrontUrl", { value: `https://${distribution.distributionDomainName}` });
    new cdk.CfnOutput(this, "TableName", { value: table.tableName });
  }
}
