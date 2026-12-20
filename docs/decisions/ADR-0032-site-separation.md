# ADR-0032: サイトとエンジンの分離

- Status: Accepted
- Date: 2026-12-20
- 論点: J（デプロイ）

## 背景

[ADR-0014](ADR-0014-deploy-and-infra.md) の「サイトとエンジンの分離（方針）」で、サイト（`arcade.kojiisd.jp` の一覧、配信基盤、デプロイ）をエンジンとは別のリポジトリに分ける方針を決めた。所有者の判断で、その移行を行う。

この ADR は ADR-0014 のうち、リポジトリの置き場所に関わる部分を置き換える。

- スタックの持ち主
- ロールの信頼先
- ワークフロー
- パス設計

配信の仕組みは ADR-0014 のまま変えない。

- S3 + CloudFront、OIDC の不変 ID 形式の `sub`
- セキュリティヘッダー、キャッシュの方針、プレビューの `noindex`

## 決定

### 持ち主

| もの | 置き場所 |
| --- | --- |
| CDK のスタック（`RetroActionEngineCertificate`、`RetroActionEngineSite`。名前と construct ID は変えない） | 所有者の別リポジトリ（非公開） |
| トップの一覧、一覧の画像と OGP 画像、一覧に載せるゲームの登録 | 同上。一覧は `cdk deploy` がバケットのルートに置く |
| ゲームごとのデプロイロール（`play/<slug>/*` だけに書ける） | 同上 |
| エンジン、`apps/player`、サンプルパック | このリポジトリ |
| サンプルゲームのビルドとアップロード（本番と PR プレビュー） | このリポジトリ（`deploy.yml`、`preview.yml`） |

このリポジトリから消したもの: `infra/`、`apps/gallery`、`scripts/site`、`scripts/ogp`、`site.json`、`pnpm site:build`、CI の `cdk synth`。

### ロール

| ロール | trust（OIDC の `sub`） | 書ける場所 |
| --- | --- | --- |
| production（サンプルゲーム） | `repo:kojiisd@<ownerId>/retro-action-engine@<repoId>:environment:production` | `play/2dsample/*` のみ（`s3:ListBucket` は `s3:prefix` の条件付き） |
| preview | `repo:kojiisd@<ownerId>/retro-action-engine@<repoId>:pull_request` | `pr-*` のみ（変更なし） |

- バケット全体に書けるロールは無くす。どのリポジトリの CI も、自分の場所の外を消せない。
- production ロールは、ほかの外部ゲーム（Pocket Crown）のロールと同じ仕組みで作る。repository variable の名前（`AWS_ROLE_ARN_PRODUCTION`）は変えず、値をこのロールの ARN にする。

### ワークフロー

| ファイル | 内容 |
| --- | --- |
| `deploy.yml` | `apps/player` を `VITE_BASE=/play/2dsample/` でビルド → Environment `production` で production ロールを assume → `play/2dsample/` へ sync → invalidation `/play/2dsample/*` |
| `preview.yml` | `apps/player` を `VITE_BASE=/pr-<n>/` でビルド → preview ロールを assume → 拒否確認 → `pr-<n>/` へ sync → invalidation `/pr-<n>/*` → URL をコメント。closed で削除（変更なし） |
| `ci.yml` | サイトの組み立てと `cdk synth` を外す。ほかは変えない |

- アップロードは `.github/scripts/sync-game.sh`。キャッシュの方針と順序は ADR-0014 のまま。
  - `assets/` は immutable、それ以外は `no-cache`。
  - 新しいアセット → それ以外 → 古いアセットの削除の順。
- 送り先は `pr-<n>` か `play/<slug>` の形だけを受け付ける。
- slug（`2dsample`）は `deploy.yml` の `GAME_PATH` に書く。
  - ロールが `play/2dsample/*` に固定されているので、slug を変えるときは別リポジトリのロールと一覧も合わせて変える。

### パス設計

| パス | 内容 | 配信するリポジトリ |
| --- | --- | --- |
| `/` | ゲーム一覧 | 別リポジトリ（`cdk deploy`） |
| `/play/2dsample/` | サンプルゲーム | このリポジトリ |
| `/play/<slug>/`（ほかのゲーム） | 各ゲーム | それぞれのリポジトリ |
| `/pr-<n>/` | このリポジトリの PR のプレビュー（ゲームだけ） | このリポジトリ |

- プレビューは一覧を含まない。一覧の見た目は別リポジトリで確かめる。
- ADR-0014 の要確認にあった案では、プレビューの接頭辞をリポジトリごとに分けることにしていた（`pr-site-<n>`、`pr-engine-<n>`）。この ADR では分けない。
  - 別リポジトリの一覧にはプレビューが無く（`cdk deploy` で直接置く）、`pr-*` に書くのはこのリポジトリだけなので、番号は重ならない。
  - 分けると preview ロールの権限と CloudFront のビヘイビア（`pr-*`）の両方を変えることになり、得るものが無い。
  - 別リポジトリにもプレビューが要るようになったときに、接頭辞を分ける。

## 移行の順序

本番を同期するリポジトリは常に 1 つにする（ADR-0014 の方針）。

1. 別リポジトリから `cdk deploy` する。
   - 一覧を置く。
   - バケット全体に書けるロールを消す。
   - `play/2dsample/*` だけに書けるロールを作る。

   ここから手順 3 までの間は、このリポジトリの旧 `deploy.yml` は権限が無くて失敗する（何も消せない）。
2. repository variable `AWS_ROLE_ARN_PRODUCTION` を、新しいロールの ARN に変える。
3. この変更を `main` にマージし、`deploy.yml` の成功と `/play/2dsample/` の表示を確かめる。

## 結果

- エンジンの CI から、サイトの文言・画像・配信基盤の変更が無くなる。
- 公開リポジトリから、特定のドメインの配信基盤と、ほかのリポジトリに配信を許すロールの定義が無くなる。
- PR プレビューでは一覧からゲームを開けなくなる。ゲームの URL（`/pr-<n>/`）を直接開く。
- 移行前の本番デプロイがルートに置いた一覧のハッシュ付きファイル（`assets/index-*.js`）は残る。新しい一覧は参照しないので表示には影響しない。

## 要確認

- なし。
