# infra

`arcade.kojiisd.jp` の配信基盤を AWS CDK（TypeScript）で定義するパッケージです。設計の根拠は [ADR-0014](../docs/decisions/ADR-0014-deploy-and-infra.md) にあります。この README は、リポジトリ所有者が手元で実行する手順書を兼ねます。

## 構成

| スタック | リージョン | 中身 |
| --- | --- | --- |
| `RetroActionEngineCertificate` | us-east-1（固定） | ACM 証明書（DNS 検証。検証用 CNAME は既存ホストゾーンに自動作成） |
| `RetroActionEngineSite` | 設定の `region`（us-west-2。us-east-1 は不可） | 非公開 S3、CloudFront（OAC、セキュリティヘッダー、`pr-*` に noindex、既定ドメインから独自ドメインへの 301）、Route 53 の A / AAAA Alias、GitHub OIDC プロバイダ（作成または参照）、IAM ロール 2 本 |

- 証明書スタックを先に deploy し、出力された証明書 ARN を設定ファイルへ転記してから、メインスタックを deploy します。リージョンをまたぐ自動参照は使いません。
- CloudFront Function（`functions/viewer-request.js`）は、Host が独自ドメイン以外なら独自ドメインへ 301 で転送し、`/pr-12/` に `index.html` を補い、`/pr-12` を `/pr-12/` へ 301 で転送します。
- `cdk synth` とテストは AWS の認証情報なしで動きます。ホストゾーンなどの値はルックアップせず、設定ファイルから読みます。

| ファイル | 内容 |
| --- | --- |
| `bin/app.ts` | エントリ。設定を読み、2 つのスタックを定義する |
| `src/config.ts` | 設定の型と検証 |
| `src/certificate-stack.ts` / `src/site-stack.ts` | スタック本体 |
| `src/*.test.ts` | aws-cdk-lib/assertions と関数ロジックのテスト |
| `config/deploy.example.json` | 設定の見本（プレースホルダー入り、コミット対象） |
| `config/deploy.json` | 実際の設定（gitignore。手元でだけ作る） |

## 開発時のコマンド

```sh
pnpm --filter @retro-action-engine/infra synth   # プレースホルダーのまま両スタックを synth（CI と同じ）
pnpm test                                          # infra のテストも含めて実行
pnpm typecheck
```

`bin/app.ts` は Node の型除去でそのまま実行します（tsx などは使いません）。このため相対 import には `.ts` 拡張子を付け、enum などの型除去できない構文は使いません（`erasableSyntaxOnly`）。

---

## 手順書: 初回のデプロイ

### 0. 前提

- AWS CLI v2 と、デプロイ先アカウントの管理者相当の認証情報（`aws sts get-caller-identity` が通ること）
- Node 22、pnpm 12（リポジトリの `packageManager` に従う）
- GitHub CLI `gh`（repository variables の登録に使う。Web UI でも可）
- リポジトリを clone し、ルートで `pnpm install` 済みであること

以降のコマンドは、特に断りがなければ `infra/` ディレクトリで実行します。

```sh
cd infra
```

### 1. 設定値を調べる

```sh
# アカウント ID
aws sts get-caller-identity --query Account --output text

# ホストゾーン ID（出力の "/hostedzone/" より後ろの Z... だけを使う）
aws route53 list-hosted-zones-by-name --dns-name kojiisd.jp \
  --query "HostedZones[?Name=='kojiisd.jp.'].Id" --output text

# GitHub の OIDC プロバイダが既にあるか
aws iam list-open-id-connect-providers --output text | grep token.actions.githubusercontent.com \
  && echo "-> oidcProvider: import" || echo "-> oidcProvider: create"
```

### 2. 事前チェック

```sh
# arcade.kojiisd.jp に既存のレコードが無いこと（何も出なければ OK）
aws route53 list-resource-record-sets --hosted-zone-id <ホストゾーンID> \
  --query "ResourceRecordSets[?Name=='arcade.kojiisd.jp.']"

# CAA レコードがある場合、ACM（amazon.com など）が許可されていること（何も出なければ制限なし）
aws route53 list-resource-record-sets --hosted-zone-id <ホストゾーンID> \
  --query "ResourceRecordSets[?Type=='CAA']"
```

CAA がある場合は、`amazon.com`、`amazontrust.com`、`awstrust.com`、`amazonaws.com` のいずれかが許可されている必要があります。

### 3. 設定ファイルを作る

```sh
cp config/deploy.example.json config/deploy.json
```

`config/deploy.json` を編集します。この時点では `certificateArn` はプレースホルダーのままで構いません。

| キー | 値 |
| --- | --- |
| `account` | 手順 1 のアカウント ID |
| `region` | `us-west-2`（必須。既定値は無く、`us-east-1` は受け付けない） |
| `hostedZone.id` | 手順 1 のホストゾーン ID（`Z...`） |
| `hostedZone.name` | `kojiisd.jp` |
| `domainName` | `arcade.kojiisd.jp` |
| `certificateArn` | 手順 5 で転記する。今はプレースホルダーのまま |
| `github.ownerId` / `github.repoId` | オーナーとリポジトリの数値 ID（文字列で書く）。下のコマンドで調べる |
| `github.oidcProvider` | 手順 1 の結果に従い `create` または `import` |
| `priceClass` | `PriceClass_200`（日本を含む。全エッジを使うなら `PriceClass_All`） |

設定に誤りがあると、synth の時点で項目ごとのエラーが表示されて止まります。

`github.ownerId` と `github.repoId` は、ロールの信頼ポリシーが OIDC の `sub` を不変 ID 形式（`repo:<owner>@<ownerId>/<repo>@<repoId>:...`）で照合するために使います。リポジトリの設定で確認できます。

```sh
gh api repos/kojiisd/retro-action-engine/actions/oidc/customization/sub
# {"use_default":true,"use_immutable_subject":true,"sub_claim_prefix":"repo:kojiisd@<ownerId>/retro-action-engine@<repoId>"}
```

`sub_claim_prefix` が上の形でない場合（`use_immutable_subject` が無い、または `false`）は、信頼ポリシーと一致しないため assume が拒否されます。その場合は先に相談してください。

### 4. CDK bootstrap（初回のみ、2 リージョン）

証明書スタックは us-east-1、メインスタックは us-west-2 なので、両方を bootstrap します。

```sh
pnpm exec cdk bootstrap aws://<アカウントID>/us-east-1 aws://<アカウントID>/us-west-2
```

`AutomaticImportNeedsRetain`（`Automatic import of existing resource ... needs a DeletionPolicy of 'Retain'`）で失敗した場合は、以前に削除した bootstrap スタックのリソース（`cdk-hnb659fds-...-<リージョン>` のロールなど）が残っています。

1. 残っているリソースを確認する（ロール、`cdk-hnb659fds-assets-...` バケット、ECR リポジトリ、SSM パラメータ `/cdk-bootstrap/hnb659fds/version`）。
2. 各リソースがどのスタックにも属さず、使われていないことを確認する（`aws cloudformation describe-stack-resources --physical-resource-id <名前>`、ロールの `RoleLastUsed`）。
3. 削除してから、そのリージョンだけ bootstrap し直す。失敗時に残る `REVIEW_IN_PROGRESS` の空の `CDKToolkit` スタックは、そのまま再利用されます。

別の qualifier で bootstrap したスタック（`cdk-<別の qualifier>-...`）は無関係なので触りません。

### 5. 証明書スタックを deploy し、ARN を転記する

```sh
pnpm exec cdk deploy RetroActionEngineCertificate
```

- `certificateArn` がプレースホルダーの間は、メインスタックは synth されません（その旨のメッセージが出ます）。
- DNS 検証の完了まで数分かかります。
- 完了すると `RetroActionEngineCertificate.CertificateArn` が出力されます。この値を `config/deploy.json` の `certificateArn` に貼り付けます。us-east-1 以外の ARN や、別アカウントの ARN はエラーになります。

あとから出力を確認する場合:

```sh
aws cloudformation describe-stacks --region us-east-1 --stack-name RetroActionEngineCertificate \
  --query "Stacks[0].Outputs[?OutputKey=='CertificateArn'].OutputValue" --output text
```

### 6. メインスタックを deploy する

```sh
pnpm exec cdk diff RetroActionEngineSite
pnpm exec cdk deploy RetroActionEngineSite
```

IAM の変更を含むため、確認を求められたら内容を見て承認します。CloudFront の作成に数分かかります。

### 7. 出力値を GitHub の repository variables に登録する

| 変数 | スタック出力 |
| --- | --- |
| `AWS_REGION` | `Region` |
| `S3_BUCKET` | `BucketName` |
| `CF_DISTRIBUTION_ID` | `DistributionId` |
| `SITE_DOMAIN` | `SiteDomain` |
| `AWS_ROLE_ARN_PRODUCTION` | `ProductionRoleArn` |
| `AWS_ROLE_ARN_PREVIEW` | `PreviewRoleArn` |

`gh` でまとめて登録する例（リポジトリのルートで実行）:

```sh
outputs() {
  aws cloudformation describe-stacks --region us-west-2 --stack-name RetroActionEngineSite \
    --query "Stacks[0].Outputs[?OutputKey=='$1'].OutputValue" --output text
}
gh variable set AWS_REGION              --body "$(outputs Region)"
gh variable set S3_BUCKET               --body "$(outputs BucketName)"
gh variable set CF_DISTRIBUTION_ID      --body "$(outputs DistributionId)"
gh variable set SITE_DOMAIN             --body "$(outputs SiteDomain)"
gh variable set AWS_ROLE_ARN_PRODUCTION --body "$(outputs ProductionRoleArn)"
gh variable set AWS_ROLE_ARN_PREVIEW    --body "$(outputs PreviewRoleArn)"
gh variable list
```

- ワークフローは `AWS_ROLE_ARN_PREVIEW`（本番は `AWS_ROLE_ARN_PRODUCTION`）が未登録の間はジョブをスキップします。
- ロール ARN が登録済みで、他の変数（`AWS_REGION` など）が欠けている場合は、ジョブを失敗させます。

### 8. GitHub 側の確認項目

- [ ] Environment `production` が存在し、Deployment branches が `main` のみに限定されている（Settings → Environments → production）。本番ロールは `environment:production` の OIDC トークンだけを信頼するため、この制限が本番への唯一の関門になる。
- [ ] `main` のブランチ保護（PR 必須、CI 必須）が設定されている。
- [ ] Actions の権限で、ワークフローが `id-token: write` を要求できる（既定で可）。

### 9. 動作確認

サイトの構成は、トップ（`/`）がゲーム一覧、各ゲームが `/play/<slug>/`（今は `/play/2dsample/`）、PR プレビューが `/pr-<番号>/` 配下です。

0. **CloudFront Function の実行確認**: Function の構文エラーや実行時エラーは、全リクエストが `503`（`X-Cache: FunctionExecutionError`）になる形で現れます。メインスタックを deploy したら、公開中（LIVE）の関数をテスト実行します。関数名は長いと切り詰められるため（例: `us-west-2RetroActionEnginrRequestFunction...`）、一覧で名前を確かめてから指定します。

   ```sh
   aws cloudfront list-functions --query "FunctionList.Items[].Name" --output text
   FN=<上で確認した名前>
   ETAG=$(aws cloudfront describe-function --name "$FN" --stage LIVE --query ETag --output text)
   echo '{"version":"1.0","context":{"eventType":"viewer-request"},"viewer":{"ip":"192.0.2.1"},"request":{"method":"GET","uri":"/","querystring":{},"headers":{"host":{"value":"arcade.kojiisd.jp"}},"cookies":{}}}' > event.json
   aws cloudfront test-function --name "$FN" --if-match "$ETAG" --stage LIVE --event-object fileb://event.json \
     --query "TestResult.{error:FunctionErrorMessage,output:FunctionOutput}" --output json
   ```

   `error` が空で、`output` の `request.uri` が `/index.html` なら期待どおりです。PowerShell では、イベントのファイルを `[IO.File]::WriteAllText` で書きます（`Set-Content` は BOM を付けるため読み込めない）。

1. **プレビュー**: M1-1 の PR を close してから reopen します（変数登録後に Preview を動かすため。受け入れ条件の確認も兼ねる）。
   - Preview ワークフローが実行され、PR に `https://arcade.kojiisd.jp/pr-<番号>/` のコメントが付くこと。
   - ブラウザで `/pr-<番号>/` に一覧が表示され、カードから `/pr-<番号>/play/2dsample/` に移動すると「Preview of PR #<番号>」が表示されること。
2. **ヘッダー**:

   ```sh
   for path in "pr-<番号>/" "pr-<番号>/play/2dsample/"; do
     curl -sI "https://arcade.kojiisd.jp/$path" | grep -iE 'x-robots-tag|strict-transport|x-content-type|referrer-policy|x-frame'
   done
   ```

   - `x-robots-tag: noindex` と 4 つのセキュリティヘッダーが出ること。`strict-transport-security` は `max-age=63072000`（2 年。2026-12-15 に 1 日から延ばした。ADR-0014）。
   - マージ後、`curl -sI https://arcade.kojiisd.jp/` と `https://arcade.kojiisd.jp/play/2dsample/` ではセキュリティヘッダーだけが出て、`x-robots-tag` は出ないこと。
3. **既定ドメインからの転送**:

   ```sh
   CF=$(aws cloudformation describe-stacks --region us-west-2 --stack-name RetroActionEngineSite \
     --query "Stacks[0].Outputs[?OutputKey=='DistributionDomainName'].OutputValue" --output text)
   curl -sI "https://$CF/play/2dsample/?a=1" | grep -iE '^HTTP|^location'
   ```

   `301` と `location: https://arcade.kojiisd.jp/play/2dsample/?a=1` が出ること。
4. **プレビュー用ロールの権限**:
   - Preview ワークフローの「Check that the preview role cannot write outside pr-*」ステップのログに `OK: ... was denied (AccessDenied)` が出ること。
   - 補助として、手元で IAM ポリシーシミュレータでも確認できます（assume は不要）。

   ```sh
   ROLE=$(gh variable get AWS_ROLE_ARN_PREVIEW); BUCKET=$(gh variable get S3_BUCKET)
   aws iam simulate-principal-policy --policy-source-arn "$ROLE" --action-names s3:PutObject \
     --resource-arns "arn:aws:s3:::$BUCKET/index.html" "arn:aws:s3:::$BUCKET/pr-1/index.html" \
     --query 'EvaluationResults[].[EvalResourceName,EvalDecision]' --output table
   ```

   `index.html` が `implicitDeny`、`pr-1/index.html` が `allowed` なら期待どおりです。
5. **削除と復活**: PR を close すると、Preview ワークフローの cleanup ジョブが `pr-<番号>/` を削除し、URL が 403 を返すこと。reopen で復活すること。
6. **本番**: PR をマージすると Deploy ワークフローが実行され、`https://arcade.kojiisd.jp/` に一覧、`/play/2dsample/` に「Production build」が表示されること。既存の `pr-*` は消えないこと。

## 手順書: 外部ゲームを置く（Pocket Crown）

別のリポジトリが自分の CI でビルドし、本番の `play/<slug>/` にアップロードするゲームです（ADR-0014 の 2026-11-30 の改訂）。最初は Pocket Crown（`kojiisd/pocketcrown`）を `/play/pocket-crown/` に置きます。**順序を守ってください。** 除外が本番に入る前に pocketcrown がアップロードすると、次の arcade の本番デプロイで消えます。

1. **除外を本番に入れる**: `site.json` に `pocket-crown`（`"external": true`、`"listed": false`）が入った PR を `main` にマージします。`deploy.yml` の Upload のログに次の行が出ていることを確かめます。

   ```text
   Leaving s3://<bucket>/play/pocket-crown/* alone (external game)
   ```

2. **ロールを作る**（手元で実行）: 追加されるのは `DeployPocketCrownRole`、その権限、出力 `PocketCrownRoleArn` だけです。`cdk diff` でほかが変わらないことを確かめてから deploy します。

   ```sh
   pnpm exec cdk diff RetroActionEngineSite
   pnpm exec cdk deploy RetroActionEngineSite
   ```

3. **pocketcrown の Environment を確かめる**: `kojiisd/pocketcrown` の Settings → Environments → `production` の Deployment branches を `main` だけに限定します（ロールはこの Environment の OIDC `sub` だけを信頼します）。
4. **pocketcrown に Variables を登録する**（Settings → Secrets and variables → Actions → Variables）:

   | 変数 | スタック出力 |
   | --- | --- |
   | `AWS_ROLE_ARN` | `PocketCrownRoleArn` |
   | `AWS_REGION` | `Region` |
   | `S3_BUCKET` | `BucketName` |
   | `CF_DISTRIBUTION_ID` | `DistributionId` |
   | `SITE_DOMAIN` | `SiteDomain` |

   ```sh
   outputs() {
     aws cloudformation describe-stacks --region us-west-2 --stack-name RetroActionEngineSite \
       --query "Stacks[0].Outputs[?OutputKey=='$1'].OutputValue" --output text
   }
   R=kojiisd/pocketcrown
   gh variable set AWS_ROLE_ARN       --repo "$R" --body "$(outputs PocketCrownRoleArn)"
   gh variable set AWS_REGION         --repo "$R" --body "$(outputs Region)"
   gh variable set S3_BUCKET          --repo "$R" --body "$(outputs BucketName)"
   gh variable set CF_DISTRIBUTION_ID --repo "$R" --body "$(outputs DistributionId)"
   gh variable set SITE_DOMAIN        --repo "$R" --body "$(outputs SiteDomain)"
   ```

5. **アップロードと確認**: pocketcrown の `deploy-web` を動かし、`https://arcade.kojiisd.jp/play/pocket-crown/` で遊べることを確かめます。`.wasm` は `Content-Type: application/wasm` で届く必要があります（`X-Content-Type-Options: nosniff` を付けているため）。

   ```sh
   curl -sI https://arcade.kojiisd.jp/play/pocket-crown/ | head -1
   curl -sI https://arcade.kojiisd.jp/play/pocket-crown/canvaskit/canvaskit.wasm | grep -i content-type
   ```

6. **一覧に出す**: このリポジトリで `site.json` の `pocket-crown` を `"listed": true` にする PR を出します（一覧の文言と画像は公開情報なので、所有者が確認します）。

外部ゲームをやめるときは、pocketcrown の Variables を消してから `site.json` のエントリと `src/external-games.ts` の定義を消します。`play/<slug>/` に残ったファイルは、次の本番デプロイの `--delete` で消えます。

## 運用メモ

- **証明書の更新**: ACM が自動で更新するため作業は不要です（DNS 検証の CNAME を消さないこと）。
- **ドメインを変える場合**:
  1. 証明書スタックを再 deploy する（証明書が作り直され ARN が変わる）。
  2. 新しい ARN を `config/deploy.json` に転記する。
  3. メインスタックを deploy する。
  4. 古い証明書は CloudFront から外れた後に CloudFormation が削除する。
- **片付け**: `pnpm exec cdk destroy RetroActionEngineSite RetroActionEngineCertificate`。
  - S3 バケットは中身ごと残ります（`RETAIN`）。不要なら手動で空にして削除します。
  - `oidcProvider: create` で作った OIDC プロバイダも残ります（`RETAIN`。他の用途で使われ始めている可能性があるため）。
- **パス設計**: トップ（`/`）は一覧、各ゲームは `/play/<slug>/`、`pr-*` はプレビュー専用です（ADR-0014）。slug や一覧の内容はリポジトリ直下の `site.json` で変えます。外部ゲーム（`"external": true`）の `play/<slug>/` は、本番デプロイが触りません。
- **HSTS**: max-age は 2 年です（初回は 1 日にし、HTTPS の運用が安定したので 2026-12-15 に延ばしました。ADR-0014）。ブラウザは最後に受け取った値を覚えるので、2 年間は HTTPS をやめられません。
