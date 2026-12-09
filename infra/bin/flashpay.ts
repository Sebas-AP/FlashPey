#!/usr/bin/env node
import * as cdk from "aws-cdk-lib";
import { FlashPayStack } from "../lib/flashpay-stack";

const app = new cdk.App();
new FlashPayStack(app, "FlashPayStack", {
  env: {
    account: process.env.CDK_DEFAULT_ACCOUNT,
    region: process.env.CDK_DEFAULT_REGION ?? "us-east-1",
  },
});
