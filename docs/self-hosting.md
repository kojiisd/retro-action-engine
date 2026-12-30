# 自分のパックでビルドして配備する

retro-action-engine のエンジンに自分のパックを入れてビルドし、自分の場所で配信する手順。設計の根拠は [ADR-0032](decisions/ADR-0032-build-with-own-pack.md)。

## 責任の範囲

- このリポジトリのコードは MIT ライセンス（[LICENSE](../LICENSE)）で、無保証のまま提供します。
- ビルドしたゲームの配備、配信、パックの中身、このリポジトリの更新の取り込みは、それを行う人の責任です。このリポジトリの作者は責任を負いません。
- パックに入れる素材の権利とライセンスは、パックの作者が確かめてください（`credits.json`、[pack-spec.md](pack-spec.md) の 11）。

## 要るもの

- Node 22（`.nvmrc`）と pnpm（`package.json` の `packageManager`）
- パック（作り方は [pack-spec.md](pack-spec.md)。サンプルは `packs/sample/`）

## 手順

1. 取得して依存を入れる。

   ```bash
   git clone https://github.com/kojiisd/retro-action-engine.git
   cd retro-action-engine
   pnpm install --frozen-lockfile
   ```

2. パックを検査する。

   ```bash
   pnpm pack:validate ../my-pack
   ```

   入れない部屋や届かない足場が無いかも確かめるなら（任意、時間がかかる。ADR-0031）:

   ```bash
   pnpm pack:reach ../my-pack
   ```

3. 開発サーバーで遊んで確かめる。パックはどこにも上がらない。

   ```bash
   PACK_DIR=../my-pack pnpm dev
   ```

4. 配備用にビルドする。`VITE_BASE` は置く場所のパス（`/` か `/mygame/` のように、`/` で始まり `/` で終わる）。

   ```bash
   PACK_DIR=../my-pack VITE_BASE=/mygame/ pnpm game:build
   ```

   ビルドの前にパックを検査し、誤りがあれば止まる。出来上がるのは `apps/player/dist/` の静的ファイル一式（パックは `packs/<pack.json の id>/` に入る）。

5. `apps/player/dist/` の中身を、静的ファイルを配信できる場所（GitHub Pages、Netlify、S3 など）に置く。

## 補足

- `PACK_DIR` は絶対パスか、リポジトリの直下からの相対パス。無ければ `packs/sample` を使う。
- ビルドに入るのはパックのデータ（`.json`、`.tmj`、`.png` と音の `.wav`、`.ogg`、`.m4a`、`.mp3`）だけ。解析の設定（`files.analysis`）はゲームが読まないので入らない。
- ゲームの名前はパックから付く（タイトルの名前か、`pack.json` の `name`）。
- ビルドには、ゲームのファイルをすべて端末に取っておく Service Worker（`sw.js`）が入る。一度開けばオフラインでも遊べ、新しい版を配備すると、タイトル画面と設定画面に「新しい版があります」が出る。ホーム画面に追加できるようにするには、`pack.json` に `app`（名前、色、アイコン）を書く（[pack-spec.md](pack-spec.md) 3、ADR-0010 の改訂履歴）。配信では `sw.js` と `index.html` をキャッシュさせない（`Cache-Control: no-cache`）。Service Worker は HTTPS（と `localhost`）でだけ動く。
- セーブと設定は、ブラウザの中の、配信した場所（オリジン）ごとに保存される。
- GitHub で fork した場合、このリポジトリのデプロイのワークフロー（`.github/workflows/deploy.yml`、`preview.yml`）は、設定値が無いので動かない。CI（`ci.yml`）は動く。要らなければ消してよい。
- このリポジトリの `infra/`、`apps/gallery`、`site.json` は作者のサイト用で、自分のゲームの配備には要らない。
