# Receipts

Photograph grocery receipts; Claude reads them into lines, products and categories, and the app
shows what you spend, where, and how prices change. One user: you.

| Path | What it is |
|---|---|
| `web/` | Angular app, phone and desktop. Does all the sums in the browser (`src/app/analytics.ts`) |
| `infra/lib/` | CDK stack: CloudFront, S3 (site, photos), DynamoDB, Cognito, two Lambdas, alarms, budget |
| `infra/lambda/api/` | `/api/*` behind CloudFront |
| `infra/lambda/process/` | Reads a photo when it lands in S3 |
| `infra/lambda/shared/extract.ts` | The prompt, the schema, and the checks a reading has to pass |

## How a receipt goes in

1. The browser converts the photo to a JPEG (HEIC included) and hashes the original file.
2. `POST /api/uploads` refuses a hash it has seen (409), otherwise returns a presigned S3 upload URL.
3. The upload triggers `process`, which sends the photo to Claude (`claude-opus-5-5`, structured output).
4. The reading is checked against itself: the lines must add up to the total and to the printed
   item count. If not, the receipt is marked **review** and the app asks you to fix or confirm it.
5. The same sale photographed twice (same till reference, or same shop, minute and total) is
   marked **duplicate**.
6. Each printed line is linked to a product through an alias (shop + printed text). Claude suggests
   the product the first time; correct it once and every later receipt uses your correction.
   Renaming a product to another's name merges the two.

## Setup

The Claude API key lives in SSM, never in code. Create it once, in your own terminal:

```
aws ssm put-parameter --profile aws-admin --region eu-west-1 --type SecureString \
  --name /receipts/anthropic-api-key --value 'sk-ant-...'
```

Then `npm install` in `web/` and `infra/`, and `npm run deploy` from here. The first deploy
emails a temporary password to the address in `infra/cdk.json`.

## Locally

- `npm start` in `web/` serves the app on 4200 and proxies `/api` and `/config.json` to the deployed
  site (`web/proxy.conf.json`), so you sign in and use the real data.
- `ANTHROPIC_API_KEY=... npm run extract -- photo.jpg` reads photos with the app's prompt and
  prints the result, for trying prompt changes without deploying.
