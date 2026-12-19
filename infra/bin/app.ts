import * as cdk from 'aws-cdk-lib';
import { ReceiptsStack } from '../lib/receipts-stack';

const app = new cdk.App();
new ReceiptsStack(app, 'Receipts', {
  env: { account: '748046422545', region: 'eu-west-1' },
  email: app.node.getContext('email'),
  anthropicKeyParam: '/receipts/anthropic-api-key',
});
// Lets the budget count only this app's costs
cdk.Tags.of(app).add('app', 'receipts');
