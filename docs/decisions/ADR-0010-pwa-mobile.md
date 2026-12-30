# ADR-0010: PWA とモバイルの制約

- Status: Accepted
- Date: 2026-10-04
- 論点: G

## 背景

Web・PWA ファースト（PC ブラウザ、Android、iPhone）。iOS Safari には音声の解錠、フルスクリーン、画面向きのロック、ストレージ消去に固有の制約がある。将来の Capacitor 配布はオプション。

## 選択肢と決定

| 論点 | 選択肢 | 決定 |
| --- | --- | --- |
| 音声の解錠（iOS） | Phaser の解錠に任せる / 自前 | Phaser の `WebAudioSoundManager.unlock()` と `Sound.Events.UNLOCKED` を使い、最初の `pointerup / touchend / keydown` で解錠。解錠前の BGM 要求はキューに溜め、`UNLOCKED` 後に再生。`visibilitychange` で `AudioContext` を suspend / resume |
| フルスクリーン | Fullscreen API / PWA standalone | Android と PC は `scale.startFullscreen()`。iPhone は Fullscreen API が使えないため `FULLSCREEN_UNSUPPORTED` を受けて「ホーム画面に追加」を案内。manifest の `display` は `standalone` |
| 画面向き | `lockOrientation` / CSS オーバーレイ | `lockOrientation` は Android のフルスクリーン時のみ有効。iOS では不可のため、パックの `orientation` と異なる向きのときは「回転してください」オーバーレイを表示 |
| セーフエリア | 無視 / `env()` | `viewport-fit=cover` と `env(safe-area-inset-*)`。仮想パッドと DOM の UI はセーフエリア内に置く |
| スケーリング | FIT / 整数倍 | 整数倍（`ScaleManager.getMaxZoom()` + `setZoom()`）を優先し、入らなければ `Scale.FIT`。設定で切替可。`pixelArt: true`, `antialias: false` |
| オフライン | 手書き SW / vite-plugin-pwa | ビルドが書き出す自前の小さな Service Worker（2026-12-29 の改訂。当初は vite-plugin-pwa 2 だった）。ビルドの全ファイル（アプリとパック）を precache。新しい版はタイトル画面と設定画面で知らせる。外部パックは読まない（2026-12-20 の改訂） |
| ストレージ消去 | 無視 / 対策 | iOS の未インストール Web アプリは 7 日間未使用でストレージが消去され得る。`navigator.storage.persist()` を要求し、インストールを促し、セーブのエクスポートを提供する（ADR-0011） |
| 性能 | Canvas / WebGL | WebGL 前提（v4 で Canvas は非推奨）。1 タイルセットのレイヤは `TilemapGPULayer`。DPR の上限を設定可 |
| ハプティクス | なし / `navigator.vibrate` | 任意。Android のみ有効。設定で切替 |

### プレビュー配備との関係

- `base` が `/pr-<n>/` のときも Service Worker のスコープがプレフィックス配下になることを smoke テストで確認する（M4-4 で実装。`e2e/pwa.e2e.ts` が `/pr-1/play/2dsample/` でビルドしたゲームで確かめる）。

## 結果

- 得られるもの: 3 プラットフォームで動く PWA、オフライン動作、モバイル固有の制約への対処。
- 失うもの: iPhone でのブラウザ内フルスクリーンと向きロックは諦め、PWA インストールで代替する。
- フォローアップ: 実機チェックリスト（音の解錠、サイレントスイッチ、向き、セーフエリア、音声フォーマット）を M4 の受け入れ条件にする。

## 要確認

- iOS のサイレントスイッチと WebAudio の関係（HTML5 Audio 要素の併用で挙動が変わる報告がある）。M4 実機検証。
- 音声フォーマット（ogg + m4a 二重提供の仮置き）。M4 実機検証。

## 改訂履歴

| 日付 | 内容 |
| --- | --- |
| 2026-11-21 | スケーリングを実装した（それまでは常に `Scale.FIT` で、PC の大きなウィンドウでは画面いっぱいに広がっていた）。所有者の確認を取って次を決めた。<br>・**PC（`pointer: coarse` でない端末）**: 整数倍で、上限は 3 倍（320×180 のパックで 960×540）。ウィンドウが小さければ入る最大の整数倍（1 倍未満にはしない）。ウィンドウの大きさが変わるたびに付け直す（`Scale.NONE` と `setZoom`。Phaser の `MAX_ZOOM` は起動時に一度だけ決まるため使わない）<br>・**タッチ画面（`pointer: coarse`）**: これまでどおり `Scale.FIT`（小さな画面を使い切る。整数倍にならないことがある）<br>・設定の歯車は、ゲーム画面の右上（HUD 帯）に置く（画面がウィンドウより小さく中央に置かれても、ウィンドウの隅に離れない）<br>・上の表の「設定で切替可」は、まだ実装していない（必要になったら設定画面に足す。文言は所有者の確認を取る）。上限の 3 倍はアプリ（`apps/player`）の表示の方針で、エンジンとパックのデータには持たせない |
| 2026-12-20 | 外部パックを所有者のサイトで読む機能は作らないことになった（ADR-0032）。上の表の「外部パックは Cache API + IndexedDB に保存」は不要で、M4-4 の precache はビルドに入ったパック（`packs/<id>/`）だけを考えればよい |
| 2026-12-21（M4-3） | 音を実装した（ADR-0033）。解錠は上の表のとおり Phaser に任せる（Phaser は `document.body` の `touchstart`、`touchend`、`mousedown`、`mouseup`、`keydown` で解錠する）。解錠前の BGM の要求は覚えておき、`UNLOCKED` の後に鳴らす。効果音は捨てる。`visibilitychange` で `AudioContext` を suspend / resume する。ゲームパッドだけでは解錠されない（ブラウザが音を許さない）。音声フォーマットは今は WAV で、M4-5 で決める |
| 2026-12-29（M4-4） | PWA を実装した。所有者の確認を取って次を決めた。<br>・**Service Worker は自前の小さなもの**: vite-plugin-pwa（Workbox）をやめ、ビルドが自分で `sw.js` を書き出す（`apps/player/tools/pwa.ts`、`vite.config.ts` の `pwa()`）。理由: workbox-build だけで直接の依存が 37 個（Babel、Rollup などを含め、合わせて数百個）あり、本番の配信ジョブは `id-token: write` を持ったままビルドするので、ビルドで動く他人のコードが増えるほど本番のロールに届きうるコードが増える。このゲームに要るのは precache と更新の検出だけで、Workbox の機能の大半は使わない<br>・**Service Worker の動き**: ビルドの全ファイル（`sw.js` 以外）の一覧と中身の SHA-256 を埋め込む。インストールで全部を取り込み（キーに版を付けるので、次の版では変わったファイルだけを取る）、取ったファイルの SHA-256 が一覧と違えば（配備の途中など）インストールを失敗させて古い版を残す。ゲームの要求にはキャッシュから答え、スコープの中の画面遷移は `index.html` を返す。新しい版は待たせ、ページが頼んだとき（`SKIP_WAITING`）だけ入れ替わる。入れ替わると古いファイルを消す。キャッシュはスコープごと（同じオリジンのほかのゲームとプレビューと混ざらない）<br>・**新しい版の知らせ方**: タイトル画面と設定画面の上だけに「新しい版があります。」と「更新する」を出す（英語は「A new version is available.」と「Update」。公開の文言）。プレイ中は出さない（読み直すと、セーブしていない進みが消えるため）。押さなければ、次に全部のページを閉じて開いたときに新しい版になる。ページが見えるようになるたびに新しい版を確かめる<br>・**範囲**: スコープは各ゲームの `play/<slug>/`（プレビューは `pr-<n>/play/<slug>/`）。一覧（`apps/gallery`）は PWA にしない。初めて開いたときに、パックと音を含めてビルドの全部を取り込む（サンプルで 54 ファイル、約 3.4 MB）。一度開けば、オフラインで最後まで遊べる<br>・**ホーム画面のゲーム**: パックの `pack.json` の `app`（名前、短い名前、色、アイコン 3 つ。pack-spec 3）から `manifest.json`（`display: standalone`、`start_url` と `scope` は `./`、向きは `display.orientation`）と、`index.html` の `link rel="manifest"`、`theme-color`、`apple-touch-icon` を作る。アイコンの大きさはビルドが確かめる。`app` の無いパックは manifest を作らない。サンプルは名前「2D Retro Sample」、短い名前「2D Retro」、アイコンは主人公の待機の絵を壁と床のタイルに置いて整数倍にしたもの（Claude が既存のドット絵から作った。CC0、`credits.json`）<br>・**テスト**: Service Worker の中身は、ブラウザの代わりの偽物の上で動かして確かめる（`tools/pwa.test.ts`）。e2e は `/pr-1/play/2dsample/` でビルドしたゲームで、スコープ、オフラインでの読み直し、新しい版の知らせと入れ替わりを確かめる（`e2e/pwa.e2e.ts`）。ほかの e2e は Service Worker を止めて動かす（`page.route` でパックのファイルを差し替えるため）<br>・配信の設定は変えない: `sw.js`、`manifest.json`、`index.html` はハッシュの無いファイルなので、もとから `no-cache`（ADR-0014）。CloudFront Function も、ドットのあるファイル名はそのまま通す |
