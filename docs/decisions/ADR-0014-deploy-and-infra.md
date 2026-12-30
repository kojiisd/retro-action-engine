# ADR-0014: 配信基盤（S3 + CloudFront、独自ドメイン、OIDC、CDK）

- Status: Accepted（リポジトリの置き場所に関わる部分（スタックの持ち主、ロールの信頼先、ワークフロー、パス設計）は [ADR-0034](ADR-0034-site-separation.md) で置き換え）
- Date: 2026-10-04（改訂 2026-10-05、2026-11-03、2026-11-14、2026-11-21、2026-11-30、2026-12-13）
- 論点: J（デプロイ）

## 改訂履歴

| 日付 | 内容 |
| --- | --- |
| 2026-10-04 | 初版 |
| 2026-10-05 | M1-1 の実装に合わせて追記した。追記内容は次のとおり。<br>・独自ドメイン `arcade.kojiisd.jp` と、証明書のリージョン戦略（案 C）<br>・セキュリティヘッダーとプレビューの noindex<br>・OIDC プロバイダの作成と参照の切替<br>・設定ファイルとプレースホルダー検証<br>・repository variables の変更（`CF_DOMAIN` を `SITE_DOMAIN` に変更、`AWS_REGION` を追加）<br>・拒否確認の方法とパス設計の方針<br>初版の要確認「カスタムドメイン」を解消した。初版の決定を覆す変更ではなく、要確認の解消と追加なので、ADR の README の規約に対して同一 ADR への追記とした |
| 2026-11-03 | AWS 適用前に、所有者の確認を受けて次を決めた。<br>・パス設計の確定: トップ（`/`）はゲーム一覧、各ゲームは `/play/<slug>/`。slug はリポジトリ直下の `site.json` で一元管理する（初回は `2dsample`）<br>・HSTS の max-age を初回 1 日にし、運用が安定してから延ばす<br>・CloudFront の既定ドメイン（`*.cloudfront.net`）への要求を独自ドメインへ 301 で転送する<br>いずれも「将来のパス設計」の具体化と、適用前の設定値の変更で、既存の決定を覆すものではないため同一 ADR に追記した |
| 2026-11-14 | 初回の適用後、所有者の確認を受けて次を変えた。<br>・OIDC の `sub` を不変 ID 形式（`repo:<owner>@<ownerId>/<repo>@<repoId>:...`）で照合する。このリポジトリは GitHub が不変 ID 形式で `sub` を発行しており（`actions/oidc/customization/sub` の `use_immutable_subject: true`）、名前だけの形式では assume が拒否された。ID も照合するので、名前の変更や同名での作り直しで別のリポジトリが信頼されることも防げる。ID は `config/deploy.json` の `github.ownerId` と `github.repoId` で渡す<br>・CloudFront Function の `for...of` を使わない書き方に直した（`cloudfront-js-2.0` が SyntaxError で拒否し、全リクエストが 503 になった） |
| 2026-11-21 | ゲームのビルドで、外部ライブラリ（Phaser、zod、idb-keyval）を別のハッシュ付きファイル（`play/<slug>/assets/vendor-*.js`）に分けた（`apps/player/vite.config.ts`）。ゲームのコードだけが変わるデプロイでは外部ライブラリのファイル名が変わらず、キャッシュがそのまま使われる（取り直すのは圧縮後でおよそ 30 KB。分ける前はおよそ 400 KB）。キャッシュの方針（上の `Cache-Control`）は変えていない |
| 2026-11-30 | 所有者の依頼（2026-11-30）で、別のリポジトリでビルドするゲーム（外部ゲーム）を同じサイトに置けるようにした。最初は Pocket Crown（`kojiisd/pocketcrown`、Flutter Web）を `/play/pocket-crown/` に置く。<br>・`site.json` のゲームに `"external": true`（`app` の代わり）を足した。外部ゲームはこのリポジトリでビルドせず、`pnpm site:build` も `play/<slug>/` を作らない（作られたらビルドを失敗させる）。slug は内部と外部を合わせて一意<br>・本番の `sync-site.sh` は、外部ゲームの `play/<slug>/*` を 3 回の `s3 sync` のすべてで除外する（除外は `site.json` から組み立てる。ワークフローに slug を書かない）。除外しないと、本番デプロイの `--delete` が外部ゲームを消す（moto の S3 で、変更前のスクリプトが消すこと、変更後は残ることを確かめた）<br>・外部ゲームごとに、`play/<slug>/*` だけに書けるデプロイロールを作る（`infra/src/external-games.ts`）。信頼するのは、そのリポジトリの Environment `production` の OIDC `sub`（不変 ID 形式）だけ。権限は `play/<slug>/*` への `s3:PutObject` と `s3:DeleteObject`、`s3:prefix` が `play/<slug>/*` のときの `s3:ListBucket`、この distribution の `cloudfront:CreateInvalidation`（パスでは絞れない。プレビュー用ロールと同じく許容）。信頼先の名前と ID は秘密ではないので、差分でレビューできるようソースに書く<br>・一覧のカードは `"listed": false` で隠せる。外部ゲームは、最初のアップロードを確かめてから一覧に出す（壊れたリンクを公開しない）。画像（`image` と `imageAlt`）は省ける<br>・外部ゲームは本番のルートにしか無いので、一覧からのリンクはルートからのパス（`/play/<slug>/`）にする。プレビューの一覧からも本番のゲームが開く<br>・順序: この変更（除外）を本番に反映してから、外部ゲームのリポジトリにデプロイ用の Variables を登録する。逆にすると、外部ゲームのアップロードの後の本番デプロイで消える |
| 2026-12-13 | 所有者の判断（2026-12-13）で、サイト（`arcade.kojiisd.jp`）とエンジンを将来、別のリポジトリに分ける方針を決めた（下の「サイトとエンジンの分離（方針）」）。いまの構成とその決定は変えず、移行はしない。方針の追加で既存の決定を覆すものではないため同一 ADR に追記した。実際に分けるときは新しい ADR を追加し、この ADR のうちリポジトリの置き場所に関わる部分（スタックの持ち主、ロールの信頼先、ワークフロー）を置き換える（ADR の README の規約） |
| 2026-12-15 | 所有者の判断（2026-12-15）で、HSTS の max-age を 1 日から 2 年（63,072,000 秒）に延ばした（`infra/src/site-stack.ts` の `HSTS_MAX_AGE`）。本番は 2026-11-14 から HTTPS で問題なく動いている。`includeSubDomains` と `preload` は付けないまま（`kojiisd.jp` のほかのサブドメインに広げない）。同じドメインの外部ゲーム（Pocket Crown）にも同じ値が付く。ブラウザは最後に受け取った値を覚えるので、適用した後は 2 年間、HTTPS をやめられない。適用は所有者が手元で `cdk deploy` する。初版の「運用が安定してから延ばす」の実施で、既存の決定を覆すものではないため同一 ADR に追記した |

## 背景

本番と PR プレビューを早い段階から実機とゲームパッドで触れるようにしたい。配信は S3 + CloudFront。AWS リソースは CDK（TypeScript）で `infra/` に置き、適用はリポジトリ所有者が手元で行う。GitHub Actions からは OIDC で認証する。公開ドメインは `arcade.kojiisd.jp`。`kojiisd.jp` はデプロイ先と同じ AWS アカウントの Route 53 ホストゾーンで管理している。

## 選択肢

| 論点 | 案 | 採用 |
| --- | --- | --- |
| プレビューの置き場所 | 別バケット / 同一バケットの `pr-<n>/` プレフィックス / 外部 PaaS | 同一バケットのプレフィックス。本番と同じ経路で確認できる |
| 認証 | 長期キー / OIDC | OIDC |
| IAM ロール | 1 本 / 本番用とプレビュー用の 2 本 | 2 本。trust と権限を分ける |
| 適用方法 | CI から `cdk deploy` / 所有者が手元で実行 | 所有者が手元で実行。CI にインフラ変更権限を持たせない |

### 証明書（us-east-1 必須）とメインスタックのリージョン

CloudFront に付ける ACM 証明書は us-east-1 に置く必要がある。

| 案 | 概要 | 長所 | 短所 |
| --- | --- | --- | --- |
| A | 全リソースを us-east-1 の 1 スタックに置く | 最も単純。リージョンをまたぐ参照が無く、bootstrap も 1 リージョン | リージョン指定が漏れても us-east-1 の既定値で「偶然」動いてしまい、設定ミスに気付けない |
| B | 証明書スタック（us-east-1）+ メインスタック、`crossRegionReferences: true` | 自動で参照できる | 両リージョンに SSM パラメータと参照用のカスタムリソース（Lambda）ができる。証明書を差し替えると参照が固定され、2 段階の deploy が要る |
| **C（採用）** | 証明書スタック（us-east-1）を先に deploy し、出力の ARN を設定ファイルへ転記してからメインスタック（us-west-2）を deploy | 仕組みが単純で、カスタムリソースが無い。メインのリージョンを意図的に us-east-1 以外にできる | deploy が 2 回になり、ARN の転記という手作業が入る |
| D | deprecated の `DnsValidatedCertificate`（`region` 指定） | 1 スタック | 非推奨。カスタムリソース依存 |

計画段階では案 A を推奨したが、所有者の判断で案 C に変更した。理由は、メインスタックを意図的に us-east-1 以外（us-west-2）に置くことで、リージョン指定の漏れが us-east-1 の既定値で偶然動く事故を防ぐためである。転記の誤りは設定検証で止める（下記）。

### 「プレビュー用ロールで `pr-*` 以外へ書けない」の確認方法

プレビュー用ロールは GitHub の `pull_request` トークンしか信頼しないため、手元の認証情報からは assume できない。

| 案 | 採用 | 理由 |
| --- | --- | --- |
| (1) `preview.yml` に拒否確認ステップを入れる | 採用 | 実際のロールで毎 PR 検証でき、将来ポリシーを広げたら即座に赤くなる。実行ログが証跡になる |
| (2) 手元で IAM ポリシーシミュレータ（`simulate-principal-policy`） | 補助として手順書に記載 | assume 不要で副作用が無い。アイデンティティポリシーだけの評価 |
| (3) `workflow_dispatch` の専用ワークフロー | 不採用 | `pull_request` 以外のイベントでは OIDC の `sub` が変わり、プレビュー用ロールを assume できない |

加えて、ポリシーの形は CDK のテスト（aws-cdk-lib/assertions）で静的に担保する。

## 決定

### スタック構成（`infra/`、CDK v2、TypeScript）

| スタック | リージョン | リソース |
| --- | --- | --- |
| `RetroActionEngineCertificate` | us-east-1（コード上の定数） | ACM 証明書（`arcade.kojiisd.jp`、DNS 検証。検証 CNAME は既存ゾーンに自動作成） |
| `RetroActionEngineSite` | 設定の `region`（us-west-2） | S3、CloudFront、Route 53 レコード、OIDC プロバイダ、IAM ロール 2 本 |

- S3 バケット: 非公開（Block Public Access）、SSL 必須、SSE-S3、バージョニングなし、`RETAIN`。CloudFront の OAC からのみ読める。
- CloudFront Distribution: 1 つ。オリジンはバケット（OAC）。代替ドメイン `arcade.kojiisd.jp`、証明書は設定の ARN を参照、`TLSv1.2_2021`、HTTP/2 と HTTP/3、`PriceClass_200`（日本を含む。設定可）、`defaultRootObject: index.html`、HTTPS へリダイレクト。
- CloudFront Function（viewer-request、JS 2.0）:
  - Host が独自ドメイン以外（`*.cloudfront.net` など）なら、`https://<独自ドメイン>` の同じパスとクエリへ 301 で転送する。既定ドメインで同じ内容が公開され、検索されるのを防ぐため。ドメインは synth 時に関数コードへ埋め込む（`infra/src/viewer-request-code.ts`）。
  - `/pr-12/` のようなディレクトリ要求に `index.html` を補完し、拡張子の無いパスは末尾 `/` へ 301（クエリ保持）。
- ResponseHeadersPolicy を 2 つ作る。
  - 既定ビヘイビア: `Strict-Transport-Security`（max-age は 2 年。初回は 1 日にし、HTTPS の運用が安定したので 2026-12-15 に延ばした。ブラウザは最後に受け取った値を保持するため、長い値は後から取り消せない。`includeSubDomains` なし。`kojiisd.jp` の他のサブドメインへ波及させないため）、`X-Content-Type-Options: nosniff`、`Referrer-Policy: strict-origin-when-cross-origin`、`X-Frame-Options: DENY`。
  - `pr-*` ビヘイビア: 上記と同じセキュリティヘッダーに加え `X-Robots-Tag: noindex`。プレビューを検索エンジンにインデックスさせない。
  - `Content-Security-Policy` は Phaser と Service Worker との兼ね合いがあるため M4 で検討する（roadmap）。
- Route 53: 既存ホストゾーンを `fromHostedZoneAttributes`（ID とゾーン名）で参照し、`arcade.kojiisd.jp` の A / AAAA Alias を作る。ホストゾーンは作らず、ルックアップもしない。
- GitHub OIDC プロバイダ（`token.actions.githubusercontent.com`）: 設定 `github.oidcProvider` で切り替える。
  - `create`: `OidcProviderNative` で作成する（`RETAIN`）。
  - `import`: `arn:aws:iam::<account>:oidc-provider/token.actions.githubusercontent.com` を組み立てて参照する。
- IAM ロール 2 本。信頼ポリシーは `aud = sts.amazonaws.com` と `sub` を `StringEquals`（ワイルドカードなし）で固定する。

| ロール | trust（OIDC の `sub`） | 権限 |
| --- | --- | --- |
| production | `repo:kojiisd@<ownerId>/retro-action-engine@<repoId>:environment:production` | バケット全体の `s3:PutObject`、`s3:DeleteObject`、`s3:ListBucket`。対象 Distribution の `cloudfront:CreateInvalidation` |
| preview | `repo:kojiisd@<ownerId>/retro-action-engine@<repoId>:pull_request` | `s3:PutObject`、`s3:DeleteObject` を `arn:aws:s3:::<bucket>/pr-*` のみ。`s3:ListBucket` は `s3:prefix` が `pr-*` の条件付き。対象 Distribution の `cloudfront:CreateInvalidation` |

- 既知の制約: `cloudfront:CreateInvalidation` はパスで IAM 制限できないため、プレビュー用ロールでも `/` の無効化は技術的に可能。影響はキャッシュ破棄のみでコンテンツは書けないため許容する。
- 既知の制約: 同一リポジトリの PR は `pr-*` 全体へ書けるので、他の PR のプレビューも上書きできる。個人リポジトリのため許容する。

### 設定ファイルと検証

- `infra/config/deploy.example.json`（プレースホルダー入り、コミット）を、所有者が手元で `infra/config/deploy.json`（gitignore）にコピーして埋める。アカウント由来の値をリポジトリに置かない方針（CLAUDE.md）に合わせる。
- 検証（`infra/src/config.ts`）は、問題を項目ごとにまとめて表示して止める。主なルールは次のとおり。
  - `region` は必須で既定値を持たない。`us-east-1` は拒否する。
  - `certificateArn` は ACM の ARN 形式で、リージョンが us-east-1、アカウントが `account` と一致すること。
  - `domainName` は `hostedZone.name` の配下。
  - `hostedZone.id` は `Z...` 形式（`/hostedzone/` を含めない）。
  - `account` と `hostedZone.id` のプレースホルダーは、context `allowPlaceholders=true`（CI とテストの synth）のときだけ許す。
- `certificateArn` がプレースホルダーの間は、メインスタックを synth しない。これにより証明書スタックだけを先に deploy できる。
- これにより `cdk synth` とテストは AWS の認証情報なしで通る（ルックアップを使わない）。

### ワークフロー

| ファイル | トリガ | 内容 |
| --- | --- | --- |
| `preview.yml` | `pull_request`（opened, synchronize, reopened, closed） | 同一リポジトリの PR のみ（fork はスキップ）。`deploy` ジョブ: サイト全体を build（`SITE_BASE=/pr-<n>/ pnpm site:build`）→ preview ロールを assume → 拒否確認 → `pr-<n>/` へ sync → invalidation `/pr-<n>/*` → プレビュー URL を 1 件のコメントに upsert。`cleanup` ジョブ（closed）: `pr-<n>/` を削除 → invalidation → コメントを更新 |
| `deploy.yml` | `push` to `main`、`workflow_dispatch` | サイト全体を build（`SITE_BASE=/`）→ Environment `production` で production ロールを assume → `/` へ sync（`pr-*` と `_deny-check/` は除外）→ invalidation `/*` |
| `ci.yml` | `pull_request`、`push` to `main` | 既存の検査に加え、サイト全体の build（`pnpm site:build`）と `cdk synth`（プレースホルダー、認証情報なし） |

- 拒否確認: プレビュー用ロールで `_deny-check/pr-<n>-<run>.txt` への `put-object` を試し、AccessDenied なら成功とする。書けてしまったら削除を試みてジョブを失敗させる（`.github/scripts/check-preview-deny.sh`）。
- repository variables: `AWS_REGION`、`AWS_ROLE_ARN_PRODUCTION`、`AWS_ROLE_ARN_PREVIEW`、`S3_BUCKET`、`CF_DISTRIBUTION_ID`、`SITE_DOMAIN`。
  - ロール ARN が未登録の間はジョブをスキップする（インフラ適用前の PR を赤くしない）。
  - ロール ARN があって他が欠けている場合は失敗させる。リージョンも明示的に渡し、既定値に頼らない。
- `permissions`: preview は `id-token: write, contents: read, pull-requests: write`、deploy は `id-token: write, contents: read`。
- キャッシュヘッダ（`.github/scripts/sync-site.sh`）:
  - Vite のハッシュ付きファイル（一覧の `assets/` と、各ゲームの `play/<slug>/assets/`）は `Cache-Control: public, max-age=31536000, immutable`。それ以外（`index.html`、一覧の画像、`sw.js`、`manifest.json`、パックデータ）は `no-cache`。
  - 新しいアセットを先に上げ、HTML を差し替えてから古いアセットを消す。
- Environment `production` の Deployment branches を `main` に限定する（必須）。PR のワークフローは PR ブランチ側の YAML で動くため、制限が無いと PR が `environment: production` を指定して本番ロールの `sub` を得られてしまう。
- Vite の `base` と Service Worker のスコープがプレフィックスに追従することは、M4-4 の e2e（`apps/player/e2e/pwa.e2e.ts`）で確認する。Service Worker は自前で、vite-plugin-pwa は使わない（ADR-0010 の 2026-12-29 の改訂）。

### パス設計（サイトの構成）

| パス | 内容 |
| --- | --- |
| `/` | ゲーム一覧（`apps/gallery`）。キャプチャと説明のカードを並べる |
| `/play/<slug>/` | 各ゲーム（今は `apps/player`）。初回の slug は `2dsample` |
| `/play/<slug>/`（外部ゲーム） | 別のリポジトリが自分の CI でビルドしてアップロードするゲーム（`site.json` の `"external": true`）。本番のルートだけに置く。いまは `pocket-crown`（2026-11-30 の改訂） |
| `/pr-<n>/` | PR プレビュー。上の構成全体を `/pr-<n>/` 配下に複製する（`/pr-<n>/play/<slug>/`） |

- 一覧とゲームの対応は、リポジトリ直下の `site.json` で一元管理する。slug を変えるときはこのファイルだけを書き換える。ワークフローやスクリプトに slug を書かない。
- サイト全体は `pnpm site:build`（`scripts/site/`）で `dist-site/` に組み立てる。一覧はルートに、ゲームは `play/<slug>/` にビルドする。
- slug は小文字英数字とハイフンのみで、`pr-` で始めてはならない（`scripts/site/src/site-config.ts` で検証）。
- 一覧のリンクと画像は相対パスにする。プレビューのプレフィックス配下でもそのまま動く。
- 本番 deploy の `s3 sync --delete` は常に `pr-*` と `_deny-check/`、外部ゲームの `play/<slug>/` を除外する。slug を変えた場合、古い `play/<旧 slug>/` は次の本番 deploy で削除される（リダイレクトは用意しない）。
- 一覧に載せる文言と画像は公開情報なので、変更のたびに所有者の確認を取る（CLAUDE.md の進め方のポリシー）。

### サイトとエンジンの分離（方針、2026-12-13）

- 方針: サイト（`arcade.kojiisd.jp` の一覧、配信基盤、デプロイ）を、エンジンとは別のリポジトリに分ける。いまは移行せず、上の構成のまま運用する。
- 理由: 当初のサイトはエンジンのサンプルゲームを実機で触るためのもので、このリポジトリに置くのが自然だった。外部ゲーム（2026-11-30 の改訂）を受け入れてから、このリポジトリはエンジンと関係の無い、サイトとしての役割を持つようになった。
  - 一覧の文言、OGP、`site.json`（外部ゲームの名前と説明も含む）の変更が、エンジンの CI（テスト、golden、依存方向の検査）と roadmap の流れを通る。
  - 外部ゲームのリポジトリにデプロイを許すロール（`infra/src/external-games.ts`）を、エンジンのリポジトリが持っている。
  - 公開しているエンジンのリポジトリに、特定のドメインの配信基盤が含まれる。
- 分けた後の形:

| リポジトリ | 持つもの |
| --- | --- |
| サイト（新規。名前は未定） | `apps/gallery`、`site.json`、`scripts/site`、`infra/`、`preview.yml` と `deploy.yml`、`.github/scripts/` の配信用スクリプト |
| エンジン（このリポジトリ） | エンジンのパッケージ、`apps/player`、サンプルパック。2D Retro Sample は外部ゲームとして、自分の CI で本番の `play/2dsample/` にアップロードする（Pocket Crown と同じ仕組みのロール） |

- 移すとき（新しい ADR で手順を決める）に守ること:
  - CDK のスタック名（`RetroActionEngineCertificate`、`RetroActionEngineSite`）と construct ID を変えない。変えるとバケット（`RETAIN`）や distribution、証明書が作り直される。新しいリポジトリから最初に適用する前に、`cdk diff` で置き換えが無いことを確かめる。
  - 本番を同期するリポジトリは常に 1 つにする。2 つのリポジトリの `deploy.yml` が同時に `--delete` で本番を同期すると、互いの配信物を消す。順序の例: サイトのリポジトリで `2dsample` を外部ゲームとして除外する → このリポジトリの `deploy.yml` を止める → サイトのリポジトリから本番を配信する → このリポジトリにゲームだけを上げるロールとワークフローを用意する。
  - production ロールの信頼先（OIDC の `sub`）を新しいリポジトリに付け替える。このリポジトリには `play/2dsample/*` だけに書けるロールを残す。
- 移す時期の目安: 次のどれかに取りかかるとき。
  - 英語用の URL（`/en/` など）や表示言語の切替など、サイト側の作業が増えるとき。
  - 3 本目のゲームを一覧に載せるとき。
  - 一覧のデザインを作り込むとき。
- それまでの間: サイト側のファイルがエンジンに依存しない状態を保つ（`apps/gallery` は `scripts/site` だけに依存し、エンジンのパッケージを import しない。`.dependency-cruiser.cjs` の規則のとおり）。サイトだけの新しい機能は、移しやすいように `apps/gallery` と `scripts/site` の中に閉じる。

### 準備手順

所有者が手元で行う手順は [infra/README.md](../../infra/README.md) にまとめた。

1. 設定値を調べる。
2. bootstrap を us-east-1 と us-west-2 の両方で行う。
3. 証明書スタックを deploy する。
4. ARN を転記する。
5. メインスタックを deploy する。
6. repository variables を登録する。
7. GitHub 側の確認項目（Environment のブランチ制限、ブランチ保護）を確かめる。
8. 動作を確認する。

## 結果

- 得られるもの:
  - 独自ドメインでの PR ごとの実機確認。
  - 最小権限の 2 ロールと、その継続的な検証（毎 PR の拒否確認と CDK テスト）。
  - 本番と同じ配信経路のプレビュー。
  - 認証情報なしで synth とテストができる構成。
  - インフラ変更権限を CI に渡さない運用。
- 失うもの:
  - fork からの PR はプレビューなし（個人リポジトリのため許容）。
  - 証明書とメインスタックの 2 段階 deploy と ARN の転記。
  - メインスタックが us-west-2 のため、キャッシュミス時のオリジン往復が日本から遠い（静的配信で長期キャッシュのため影響は小さい）。
- コスト: S3 と CloudFront の最小利用。プレビューの prefix は PR close で削除する。

## 要確認

- Content-Security-Policy は M4 の検討事項として roadmap に記載。
- サイトとエンジンの分離（2026-12-13 の方針）で、移行のときに決めること: サイトのリポジトリの名前、移す時期、PR プレビューの置き場所（2 つのリポジトリの PR 番号が `pr-<n>/` で重ならないようにする。例: リポジトリごとにプレフィックスを分ける）、2D Retro Sample のプレビューを一覧と一緒に見る方法。
  - 提案（2026-12-15、所有者の合意済み。移すときに新しい ADR で確定させ、ロールと公開する URL はそこでもう一度確認を取る）:
    - サイトのリポジトリは `arcade-site`（非公開）。ドメイン名と配信基盤を持つので、公開する理由が無い。
    - 移す時期は、上の目安のどれかが来たとき。来なければ M4 の後（M4-6 の CSP の後）。M4-4 の PWA（Service Worker の範囲）と M4-6 の CSP（CloudFront のヘッダー）はゲームと配信の両方にまたがるので、1 つのリポジトリの 1 つのプレビューで確かめる。
    - PR プレビューは、サイトが `/pr-site-<n>/`、エンジンが `/pr-engine-<n>/`。プレビュー用のロールはリポジトリごとに分け、それぞれの接頭辞（`pr-site-*`、`pr-engine-*`）だけに書けるようにする（片方の PR を閉じても、もう片方のプレビューは消えない）。本番の同期の除外と `noindex` は `pr-*` のままで両方に効く。
    - 2D Retro Sample のプレビューは一覧と一緒には見ない。エンジンのプレビューはゲームだけ（`/pr-engine-<n>/`）。サイトのプレビューは一覧だけで、カードのリンク先を本番のゲーム（`/play/<slug>/`）にする（プレビューのときだけリンクを絶対パスにする）。
