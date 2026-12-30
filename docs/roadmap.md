# ロードマップ

- 版: 設計初版
- 更新日: 2026-10-04
- 進め方: 1 サブステップ = 1 PR。受け入れ条件はすべてテストまたは CI で確認できる形で書く。受け入れ条件を満たさない PR はマージしない。

## 進め方の規約

- 各 PR は `docs/roadmap.md` のサブステップ名をタイトルに含める（例 `feat(core): M1-2 Fx / World / tile collision`）。
- PR を出す前に `pnpm lint`、`pnpm typecheck`、`pnpm test`、`pnpm depcruise` を通す。
- 設計と異なる実装が必要になったら、先に ADR を追加または更新する。
- M1-1 以降、すべての PR にプレビュー URL が付く。実機確認は受け入れ条件に含めない（手動）が、PR 本文に確認した端末を書く。

## M0: リポジトリ骨格（1 PR）

| 項目 | 内容 |
| --- | --- |
| 内容 | pnpm workspaces、`.nvmrc`（22）、TypeScript 6.0.x + `tsconfig.base.json` + project references、Biome 2、Vitest 5（root の `projects`）、dependency-cruiser、`ci.yml`、6 パッケージの骨格（`core` / `pack` / `input` / `renderer-phaser` / `apps/player` / `packs/sample` に空の `index.ts` とダミーテスト 1 本ずつ）、`infra` の空ディレクトリと README |
| 受け入れ条件 | CI で `lint` / `typecheck` / `test` / `depcruise` / `build` が通る。`core` から `phaser` または DOM 型を import する変更を入れると `depcruise` または `tsc` が失敗する（PR 内で一度わざと失敗させて確認し、戻す）。`core` の tsconfig に `lib: ["ES2023"]` がある |

## M1: 1 画面の縦切り

### M1-1: インフラとプレビュー配備（実装 PR + 仕上げ PR + 記録 PR）

| 項目 | 内容 |
| --- | --- |
| 内容 | `infra/`（CDK TypeScript）。証明書スタック（us-east-1、ACM + DNS 検証）と、メインスタック（us-west-2）を作る。メインスタックの中身は次のとおり。<br>・非公開 S3<br>・CloudFront（OAC、`arcade.kojiisd.jp`、ディレクトリ index 補完の Function、セキュリティヘッダー、`pr-*` に `X-Robots-Tag: noindex`）<br>・既存ホストゾーンへの A / AAAA Alias<br>・GitHub OIDC プロバイダ（作成または参照）<br>・`deploy-production` と `deploy-preview` の 2 ロール<br>・出力値<br>仕上げとして、サイトの構成をトップ = ゲーム一覧（`apps/gallery`）、ゲーム = `/play/<slug>/`（初回 `2dsample`、`site.json` で一元管理）にし、HSTS を初回 1 日、既定ドメインからの 301 を加える。このほか `.github/workflows/preview.yml`（拒否確認ステップを含む）、`deploy.yml`、`ci.yml` への `cdk synth` 追加、`apps/player` のプレースホルダーページ（ビルド情報と PR 番号を表示） |
| 所有者の作業 | [infra/README.md](../infra/README.md) の手順書に従う。<br>1. `config/deploy.json` を作る。<br>2. us-east-1 と us-west-2 で `cdk bootstrap` する。<br>3. 証明書スタックを deploy し、ARN を転記する。<br>4. メインスタックを deploy する。<br>5. 出力値を repository variables（`AWS_REGION`、`AWS_ROLE_ARN_PRODUCTION`、`AWS_ROLE_ARN_PREVIEW`、`S3_BUCKET`、`CF_DISTRIBUTION_ID`、`SITE_DOMAIN`）に登録する。<br>6. Environment `production` のデプロイブランチが `main` のみであることを確認する。<br>7. `main` のブランチ保護を設定する。 |
| 受け入れ条件 | 自動（CI）: CDK テスト（本番ロールの trust が `environment:production`、プレビューロールの trust が `pull_request`、プレビューロールの S3 書き込みが `pr-*` に限定、両ビヘイビアのセキュリティヘッダー、`pr-*` のみ noindex、証明書スタックが us-east-1 でメインスタックが設定のリージョン、メインに us-east-1 を指定すると検証エラー）と、認証情報なしの `cdk synth` が通る。<br>手動（所有者、手順書の 9）:<br>・PR にプレビュー URL がコメントされ、`https://arcade.kojiisd.jp/pr-<n>/` に一覧、`/pr-<n>/play/2dsample/` にゲームのプレースホルダーが HTTPS で見える。<br>・プレビューの応答に `X-Robots-Tag: noindex` とセキュリティヘッダー（HSTS は max-age=86400）が付く。<br>・CloudFront の既定ドメインへのアクセスが `https://arcade.kojiisd.jp/` の同じパスへ 301 になる。<br>・Preview ワークフローの拒否確認ステップが AccessDenied を確認する。<br>・PR を close すると `pr-<n>/` が消え、reopen で復活する。<br>・`main` へのマージで `/` に一覧、`/play/2dsample/` にゲームが配備され、`pr-*` は消えない。本番には noindex が付かない。<br>・fork からの PR ではワークフローがスキップされる。 |

### M1-2: Fx / World / タイル衝突（1 PR）

| 項目 | 内容 |
| --- | --- |
| 内容 | `core`: `fx`（値域チェック付き）、xorshift32、`World` と `EntityStore`（SoA + tombstone）、`hash`、`TileClass` と `collision`（full / oneway、X→Y 軸分離、サブステップ、`CollisionContext`）、インライン fixture 部屋ビルダー |
| 受け入れ条件 | Unit: `fx.mul/div` の値域 assert、trunc と floor の規則（負値を含む）、`nextInt` の範囲。Property（fast-check）: ランダムな部屋とランダムな速度列で AABB が solid と重ならない、1 tick で複数タイル分動いても貫通しない、X 速度を反転した鏡像の部屋で軌道が鏡像になる、oneway は上からのみ衝突する。`hash` が同じ `World` で同じ値、1 フィールド違いで異なる値を返す |

### M1-3: キャラクター制御、2 人切替、能力タグ通行（1 PR）

| 項目 | 内容 |
| --- | --- |
| 内容 | `core`: `FeelProfile` の読み込みと `feelOverrides` の合成、`inputIntent`、`controller`（grounded / airborne、ジャンプ、可変ジャンプ、コヨーテ、先行入力、SOCD、すり抜け降下）、`party`（switch anywhere、cooldown、placement）、有効タグの計算、scenario DSL（`script().hold().tap()`） |
| 受け入れ条件 | Feel scenario（retro と modern、320×180 と 256×192 の両方）: 平地で `runSpeed` に達する、ジャンプの最高到達高さが導出式 ±1 px、崖から `coyoteTicks` 以内のジャンプは成功し `coyoteTicks + 1` では失敗、着地 `jumpBufferTicks` 前の押下で着地 tick にジャンプ、`jumpBufferTicks + 1` 前では跳ばない、壁に向かって走り続けても貫通しない、`requiresAnyTag` のタイルをタグ無しキャラは通れずタグ有りキャラは通れる、切替直後の位置が `placement` に従い cooldown 中の再切替は無視される、1 人構成では `UiState.canSwitch === false`。Property: 入力列を左右反転すると軌道が鏡像 |

### M1-4: InputBuffer、エッジ規則、リプレイ、Determinism（1 PR）

| 項目 | 内容 |
| --- | --- |
| 内容 | `core`: `loop.advance`、InputBuffer の純粋部分（キュー消費、エッジ規則、再同期）、`replay`（Recorder / Player / RLE / checkpoints）、`runReplayHeadless`。`input`: `InputBuffer` の DOM 側（物理状態の取得と再同期の配線） |
| 受け入れ条件 | Unit: input-and-feel.md 5.1 の例 1〜3 がそのまま通る、再同期トリガ (a)〜(d) それぞれで held が 1 tick 後に物理状態と一致する、`advance` の clamp と `dropped`。Property: ランダムな遷移列に対し「各遷移はちょうど 1 回消費される」「同一 tick に同一 action の pressed と released が立たない」「held は消費した遷移の累積と一致する」。Determinism: 同一リプレイを (a) 2 回実行して tick 毎 hash が一致、(b) 60Hz / 120Hz / 144Hz / スパイク入りのフレーム時間列でドライバ経由で実行して tick 毎 hash が一致 |

### M1-5: Phaser 描画、サンプルパック、キーボードとゲームパッド、Playwright smoke（1 PR）

| 項目 | 内容 |
| --- | --- |
| 内容 | `pack`: 最小スキーマ（manifest、characters、rules、feel、input、camera）と Tiled importer（`main` レイヤ、`spawn`、タイルクラス）。`packs/sample`: `hub` の 1 画面相当（320×160 プレイ領域）、2 キャラ、タグ付きタイル。`renderer-phaser`: Game 設定、Scene、ループドライバ、補間描画、`make.tilemap({ data })` によるタイル描画、HUD 帯。`input`: `KeyboardDevice`、`GamepadDevice`（標準マッピング）、ActionMap。`apps/player`: 配線、`window.__engine`、Playwright 設定 |
| 受け入れ条件 | Playwright（Chromium）: 起動してサンプルパックが読み込まれる、console error がない、`window.__engine.runReplay()` の hash が Node の `runReplayHeadless` と一致（Determinism (c)）。Golden: サンプル部屋 × retro / modern の代表リプレイ 2 本の終端 hash。`GamepadDevice` のフェイクによる Unit（標準マッピングの変換、デッドゾーンのヒステリシス、切断時の解放）。プレビュー URL で PC ブラウザ（キーボード）と Android または iPhone + Bluetooth ゲームパッドで移動・ジャンプ・切替ができる（手動、PR 本文に記録） |

M1 完了時の状態: 1 画面で、2 人パーティの切替、移動、ジャンプ、タイル衝突、能力タグによる通行判定が動き、リプレイテストで検証できる。

## M2: 入力の完成と操作感の切替

| サブステップ | 内容 | 受け入れ条件 |
| --- | --- | --- |
| M2-1 | `TouchPadDevice` と既定レイアウト、表示条件、セーフエリア | Pointer Events のフェイクで D-pad の 8 方向とヒステリシス、ボタンのスライド、マルチタッチを Unit。Playwright でタッチエミュレーション時にパッドが表示される |
| M2-2 | キーコンフィグ UI、非標準ゲームパッドの割当、`Settings` の保存（IndexedDB + フォールバック） | Settings の往復テスト、割当 UI の e2e（キー割当 → 反映 → 既定に戻す） |
| M2-3 | 操作感プロファイル切替 UI、`interpolation` の on/off、デバッグ表示（AABB、遅延オーバーレイ）、`desynchronized` の実測 | プロファイル切替後の Feel scenario が両プロファイルで通る。Determinism (b) を補間 on/off の両方で実行 |
| M2-4 | 仮想パッドのレイアウト編集 | レイアウト保存の往復テスト |
| M2-5 | HP、HUD の HP 表示、触れると HP が減るタイル（水。全員が入れて、減る速さを能力タグで変える）、攻撃モーション。M3-4 と M3-5 の一部を前倒しする（所有者の判断、2026-11-20）。HP が 0 になったときの扱い、敵、セーブは M3 のまま | ADR を追加してから決める |
| M2-6 | スマホの操作の見直し（所有者の要望、2026-12-23。ADR-0008 の改訂履歴）: 仮想パッドのメニューボタン（`menu` のアイコン、HUD の歯車はメニューを開くときは三本線）、浮動のスティックはレバー側の半分のどこからでも出て、輪の外へ出た指を追う。サンプルパックは浮動 | 浮動のスティックの Unit（半分のどこでも、ボタンが先、指を追う、左利き）。e2e で離れた位置から動かせ、パッドのメニューボタンで開閉できる |

## M3: ワールド

| サブステップ | 内容 | 受け入れ条件 |
| --- | --- | --- |
| M3-1 | 複数部屋、`exits`（edge / door / warp）、部屋遷移、`transitionLockTicks`。設計は ADR-0018 | 部屋遷移を含むリプレイの Determinism (a)(b)(c)。遷移中は入力が無視される scenario |
| M3-2 | カメラ 2 モード（screenFlip / scroll）、活性化判定。サンプルパックは横 5 × 縦 3 画面の部屋をスクロール（所有者の判断、2026-11-23。ADR-0009 の改訂履歴） | カメラ scenario を 2 モード × 2 解像度。端数スクリーンのクランプ |
| M3-2b | 梯子、`climb` 状態（M5-2 を前倒し。所有者の判断、2026-11-23）。部屋の上端の出口へ梯子で上がれる。設計は ADR-0019 | 梯子の昇降と上端の oneway scenario。梯子で上端の出口から上の部屋へ移るリプレイ |
| M3-2c | 攻撃の連打（所有者の要望、2026-11-23）。先行入力で振りの後半の押下を覚えて次の振りにつなぎ（`attackBufferTicks`）、サンプルパックの振りを 15 tick から 10 tick に速くする（所有者の判断）。設計は ADR-0017 の改訂 | 連打で途切れずに振り続ける scenario。押しっぱなしでは振り続けない（押下だけで振る）。決めた受付の境目ちょうどと 1 tick 前の押下の scenario |
| M3-6a | ゲーム内のメニュー（所有者の要望と判断、2026-11-24。所持品とセーブより先に作り、後から足す）。ドット絵の窓、M+ の 12 px フォント、`menu` と歯車で開閉、パーティ（選んで交代。入力のコマンドとリプレイの version 2）、設定への入口、キャラクターの名前（`strings` と 6 文字まで）。設計は ADR-0020 | メニューの開閉で tick が止まり、閉じたあと入力が「すべて離した」状態から始まる e2e。メニューの操作（方向、決定、戻る）をキーボード、ゲームパッド、タッチで行える e2e。メニューからの交代のリプレイがブラウザと Node で一致する。サンプルパックのフォントがメニューの文言と名前の文字をすべて含む |
| M3-6b | メニューの地図。行ったことのある画面を部屋ごとに覚え（`World`）、地図のアイテム（M3-3）で行っていない画面も見せる。画面ごとのマス、出口の印、地図のアイテム「ちず」は上段の右の棚（所有者の判断、2026-11-28）。設計は ADR-0020 の改訂 | 行った画面だけが塗られる scenario。部屋を移ると別の地図。地図のアイテムで全体が見える（M3-3 の後） |
| M3-7 | タイトル画面（所有者の要望、2026-12-12）。パックのロゴと背景の部屋、「はじめる」と「せってい」。設計は ADR-0023 | タイトルで「はじめる」を選ぶとパックの入口から始まる e2e。キーボード、ゲームパッド、タッチで選べる。パックのデータでロゴと背景を変えられる（読み込みの Unit） |
| M3-3 | フラグ、イベント（トリガ / Condition / Action）、アイテムと `grants`、ゲートギミック。サンプルパックはつるはし（岩を壊す）、剣で叩くスイッチと格子の扉、メニューの「もちもの」（所有者の判断、2026-11-25）。設計は ADR-0021 | 「タグ無しで通れない → アイテム取得で通れる」「スイッチでフラグ → 扉が開く」の scenario。`gating.subject` の 2 値。サンプルパックの流れ（つるはし → 岩 → 扉 → スイッチ → 格子 → ワープ）の scenario。拾うリプレイがブラウザと Node で一致する e2e |
| M3-4 | 敵の宣言的振る舞い（全 Primitive / Condition）、hit / hurt、ダメージ、無敵、ノックバック、ドロップ。所有者の判断（2026-11-29）で M3-4a（歩く敵 1 種類、触れるとダメージ、剣で倒す、無敵とノックバック）と M3-4b（残りの Primitive と Condition、ドロップ）に分ける。設計は ADR-0022 | 各 Primitive の Unit、`walker` の scenario、被弾からの復帰 |
| M3-4b | 残りの Primitive（`flee`、`jumpEvery`、`bounce`、`sineFloat`、`emit`）、Condition の `flag`、名前のついたイベント（`events.json`）、ドロップ（回復のハート）。サンプルパックにコウモリ（所有者の判断、2026-12-12）。設計は ADR-0024 | 各 Primitive の Unit。コウモリの scenario。ドロップの判定が `World.rng` で決まり、同じ種で同じ結果になる。拾うと HP が増え、時間で消える scenario |
| M3-4c | 弾（`shootEvery`、`projectiles`）と砲台（所有者の判断、2026-12-12）。設計は ADR-0026 | 一定の間隔で向きへ撃つ scenario。体へ 8 方向に撃つ。体に当たると敵と同じ扱いで、無敵の間は通り抜ける。壁と剣と時間で消える。hash に入る |
| M3-4d | 倒れたときの演出（所有者の要望と判断、2026-12-13）。止まって点滅し、倒れた絵で魂が昇り、終わってから交代かやり直し。1 人倒れるたびに出し、演出の間はゲームを止める。設計は ADR-0025 | 演出の長さだけ止まって入力が捨てられ、その後に交代する scenario。全員倒れたときは演出の後に入口から全快。hash に入る |
| M3-5 | HP と所持品のスコープ、`onDeath` / `onAllDown`、セーブポイント、セーブ / ロード（3 + auto）、オートセーブ | スコープ 2 × 2 の組合せ scenario。セーブ往復（保存 → 読込 → 同じリプレイで同じ hash）。`saveCompat` 外の拒否 |
| M3-5a | セーブポイント（回復、戻る場所、`up` でセーブ）、セーブ / ロード（3 + auto）、オートセーブ、タイトルの「つづきから」、`saveCompat`（所有者の判断、2026-12-13: セーブはセーブポイントだけ、3 枠 + オート、保存先はブラウザの中だけ）。設計は ADR-0027 | セーブ往復（同じセーブから 2 回読み込み、同じ入力で同じ hash）。全員倒れたら最後のセーブポイント（別の部屋も）に戻る。`saveCompat` 外と壊れたセーブは使えない。セーブポイントでセーブしてリロードし、「つづきから」で続く e2e |
| M3-5b | `onDeath` / `onAllDown` の `gameOver` と、ゲームオーバーの窓（「つづきから / タイトルへ」）。所有者の判断（2026-12-13）で、HP の共有と、キャラクターごとの所持品は作らない。設計は ADR-0028 | `onDeath` 3 種 × `onAllDown` 2 種の組合せ scenario。ゲームオーバーの後は入力を捨てて何も動かない。hash に入る。`rules.json` を差し替えたパックで、ゲームオーバーの窓から「つづきから」と「タイトルへ」へ進む e2e |
| M3-8 | 戻れるアイテム（所有者の判断、2026-12-15。ADR-0029）。メニューの「もちもの」から使い、最後に触れたセーブポイントへ戻る。回数の制限なし、ボスと戦っている間は使えない（その間をパックのデータで書ける形にする）。サンプルパックでは序盤の、すぐ手に入る場所に置く。設計は ADR-0030（所有者の判断、2026-12-16: まだセーブポイントに触れていなければ使えない、HP はセーブポイントに触れたときと同じでセーブポイントごとに `heals`、使えない部屋は部屋の印 `returnBlocked`、サンプルの名前は「リターンリング」） | 使うと最後のセーブポイントの位置に移る scenario（別の部屋も）。使えない間は使えない scenario。メニューから使う e2e。リプレイがブラウザと Node で一致する |

## M4: パック基盤と配布

| サブステップ | 内容 | 受け入れ条件 |
| --- | --- | --- |
| M4-1 | zod スキーマの完成、`z.toJSONSchema` で `schemas/` 生成、参照整合性検査、`pack-cli` の分離（`validate` / `schema`）。所有者の判断（2026-12-14）: `pack-cli` は新しいパッケージ、`validate` はディレクトリだけ（URL は M4-2）、`schemas/` はコミットしてテストで最新を確かめる、`credits.json` はスキーマと実在の検査。設計は ADR-0006 | サンプルパックが `validate` を通る。壊したサンプルが期待どおりのパスでエラーになる Unit。生成した JSON Schema で VS Code 補完が効く（手動） |
| M4-2 | 自分のパックでビルドして配備する（所有者の判断、2026-12-20。ADR-0032）。`PACK_DIR` で指定したパックで開発サーバーとビルドが動き、ビルドの前に検査する。パックは `packs/<id>/`。手順書 `docs/self-hosting.md`。設計初版の外部パック読み込み（`?pack=`、フォルダ、キャッシュ）は作らない | 別の id と名前のパックでビルドしたゲームが、そのパックを `packs/<id>/` から読んで起動する e2e。誤りのあるパックでビルドが止まる。パックの外と、データ以外と、`analysis.json` は配らない Unit |
| M4-3 | 音（SFX / BGM、iOS 解錠、ループ点）、`audio.json`。所有者の判断（2026-12-21。ADR-0033）: 素材は `scripts/sound` で合成（音符と音色はデータ、CC0）、形式は今は WAV（M4-5 で確定）、効果音（core の出来事 + メニュー）と部屋ごとの BGM、既定で鳴らし設定画面に全体 / BGM / 効果音の音量 | 解錠前の BGM 要求がキューされ `UNLOCKED` 後に再生される Unit（Sound のフェイク）。出来事の音が決まった tick に 1 回出て、`World` のハッシュを変えない scenario。コミットした WAV が仕様と一致する Unit |
| M4-4 | PWA（precache、更新の知らせ）、`base` 配下のスコープ。所有者の判断（2026-12-29。ADR-0010 の改訂履歴）: Service Worker は自前の小さなもの（依存を足さない）、新しい版はタイトル画面と設定画面で知らせる、ホーム画面のアイコンは既存のドット絵から、範囲は各ゲームだけでビルドの全部を precache | Playwright でプレビュー URL 配下に SW が登録され、オフラインで再読み込みできる |
| M4-6 | Content-Security-Policy の検討と導入（Phaser の WebGL とシェーダ、Service Worker、外部パックの URL 読み込みとの兼ね合い）。CloudFront の ResponseHeadersPolicy に追加する。外部ゲームの `/play/pocket-crown/`（Flutter Web。`script-src 'wasm-unsafe-eval'` などが要る）も確認の対象にする（ADR-0014 の 2026-11-30 の改訂） | CSP を付けた状態でプレビューの Playwright smoke（パック読込、SW 登録、外部パック読込）が通る。CDK テストで両ビヘイビアの CSP を検証 |
| M4-5 | 実機検証 | チェックリスト（音の解錠、サイレントスイッチ、音声フォーマット、向き、セーフエリア、フルスクリーン）を iPhone / Android / PC で実施し結果を docs に記録。音声フォーマットを確定して pack-spec を更新 |

## M5: 拡張

| サブステップ | 内容 | 受け入れ条件 |
| --- | --- | --- |
| M5-1 | 坂（`heights`）、`slopeSnapPx` | 坂の昇降 scenario、坂上での鏡像 Property |
| M5-2 | （M3-2b に前倒し） | |
| M5-3 | 移動床（carrier / rider）、`movingPlatform` | 乗ったまま運ばれる scenario、床から落ちる scenario |
| M5-4 | ボス（`bossDoor`、複数フェーズの BehaviorSpec）、`cave-boss` 部屋 | ボス撃破 → フラグ → 扉のリプレイ |
| M5-5 | パック同梱コードの再検討（ADR-0005 の Deferred を解除するか判断） | ADR の更新 |
| M5-6 | Capacitor スパイク（`SaveStorage` の差し替え、ビルド確認） | Android ビルドが起動する（手動） |

## A: 解析ツール（M1〜M5 と並行）

エンジン本体の進行とは独立の系列。`core` だけに依存し、エンジンの実行時には含めない。根拠は [ADR-0015](decisions/ADR-0015-reachability-solver.md)。

| サブステップ | 内容 | 受け入れ条件 | 時期 |
| --- | --- | --- | --- |
| A-1 | `solver`: 部屋 1 つ、キャラクター 1 人ずつの到達可能性。着地状態を節点にした探索、マクロ入力、量子化による同一視、証拠の `ReplayFile` と再生による検証、統計と上限 | 答えの分かっている fixture の部屋: タグ無しでは越えられない壁、最高到達高さちょうどの足場は届き 1px 高い足場は届かない、oneway（下からは抜けられ、降りたら高さが足りず戻れない配置）、コヨーテタイムでしか届かない足場。到達と報告した足場の証拠が、すべて `runReplayHeadless` の再生で足場の上に着く。上限を超えると `complete: false` になる。同じ入力で同じ報告になる | M1-4 の後（M1-5 と独立） |
| A-2 | 2 人の切替とパーティ全体のグラフ、戻れない領域の検出、到達できない理由（証明と推定）、操作感を変えたときの Property テスト、M3 への拡張設計の詳細化。実装済み。A-3 への引き継ぎは [solver-handoff.md](solver-handoff.md) | 片方のキャラクターだけが届く足場（1 人ずつでは片方だけ、パーティでは届く）。落ちたら戻れない領域を検出する。戻れると報告した経路は再生で検証済み。Property: 操作感を変えると、届く足場が操作感から導いた高さどおりに変わる | A-1 の後 |
| A-3a | 部屋をまたぐ探索（`solveWorld`、[ADR-0029](decisions/ADR-0029-world-solver.md)）。出口（`edge`、`warp`、上を押す `door`）、拾う仕掛け、イベントのゾーン、セーブポイント、HP のルール。鍵の状態が変わったら次の段。証拠はゲームの開始からの 1 本のリプレイ。実装済み | 扉、端、ワープで部屋をたどる。拾ったアイテムのタグで通れる場所、フラグで開く出口。2 つの出現位置から入る部屋は、それぞれから解く。HP が減って倒れる経路は、ルールどおりに復帰するかゲームオーバー（行き止まり）になる。到達と報告した足場と段の証拠は、すべてゲームの開始からの再生で検証済み。上限で `complete: false` | M3-5 の後 |
| A-3b | 剣を振るマクロ（`breakable`、`switch`）とはしごのマクロ（つかむ、昇る、降りる、離れる）。段の順序（新しい特徴を先に）。サンプルパックの流れ（つるはし → 岩 → 地下の格子 → ワープ）を最後まで解く。実装済み（[ADR-0029](decisions/ADR-0029-world-solver.md) の「剣とはしご」） | サンプルパックの全部の部屋に入り、流れの最後まで証拠が付く | A-3a の後 |
| A-3c1 | 部屋をまたぐ「不可能」の証明（[ADR-0029](decisions/ADR-0029-world-solver.md) の「部屋をまたぐ「不可能」の証明」）。全部のタグ、開いた仕掛け、要件を無視した出口で広げた見積もりから、入れない部屋（`noEntry`）、閉じた領域（`enclosed`）、高すぎる足場（`tooHigh`、はしごを含む）。敵、媒体、`edge` から入る部屋では高さの証明を出さない（所有者の判断）。実装済み | 入れない部屋、別の部屋からの入り口で決まる閉じた領域、アイテムのタグで開く壁、開いた仕掛けとその上の高さ、はしごと離れるジャンプで上がる高さ。証明が付いた足場に検証済みの証拠で立ったら `ProofError`。高さの証明を出さない部屋とその理由を報告する | A-3b の後 |
| A-3c2 | 詰み（戻れない段）の検出（[ADR-0029](decisions/ADR-0029-world-solver.md) の「詰みの検出（A-3c2）」）。詰みは「開始の部屋に戻れない段」。戻れるアイテム（M3-8、[ADR-0030](decisions/ADR-0030-return-item.md)）は探索で実際に使い、倒れて戻る場所に戻るのも数える。報告は検証済みの経路と「見つからない」まで（所有者の判断、2026-12-19）。実装済み | 段から開始の部屋へ戻る経路を、ゲームの開始からの 1 本のリプレイで検証する（`stages[].return` の `verified`）。出口の無い部屋の段は `notFound` で `stuck` に入る。リングを持つ段はリングで戻れ（`usesItem`）、`returnBlocked` の部屋では使わない。アイテムなしの経路があればそちらを報告する。別の経路で同じ段に着いた `World` から、保存した入力を流し直すか、段を探索し直して経路をつなぐ。サンプルパックに詰みは無い | M3-8 の後 |
| A-4 | `pack-cli reach`（`validate` とは別のコマンド、ADR-0031）と、サンプルパックの CI 検査 | サンプルパックに、到達できない足場と戻れない領域が意図したもの以外に無い | M4 |

## 後続で判断する事項

| 事項 | 判断時期 |
| --- | --- |
| 音声フォーマット、iOS サイレントスイッチ | M4-5 |
| Content-Security-Policy | M4-6 |
| 外部パックのコード実行 | M5-5 |
| TypeScript 7 への移行 | 周辺ツール対応後 |

## リスクと緩和

| リスク | 緩和 |
| --- | --- |
| Phaser 4 の API が記憶と異なる | 実装前に `node_modules/phaser/types/phaser.d.ts` と `skills/` で確認する（CLAUDE.md） |
| 固定小数点の値域超過 | テストで `fx.setChecks(true)` を常時有効化。Property テストで大きな値域を含める |
| iOS 固有の挙動 | M4-5 の実機チェックリスト。プレビュー配備で早期から実機確認 |
| 操作感調整でテストが壊れる | 閾値をプロファイルから導出。golden は 2〜3 本に限定 |
| プレビューの権限事故 | ロール 2 本と `pr-*` 限定の権限。CDK テストで静的に、Preview ワークフローの拒否確認で毎 PR 動的に検証 |
