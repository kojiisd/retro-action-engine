# ADR-0006: パック形式とスキーマ検証

- Status: Accepted
- Date: 2026-10-04
- 論点: D

## 背景

エンジンは固有名詞と調整値を持たず、すべてをパックから読む。パックは Tiled で作ったマップ、アトラス、音声、JSON のデータ群で構成され、リポジトリ外（URL、ローカルフォルダ）からも読めなければならない。作者が間違いにすぐ気付けるよう、スキーマ検証とエディタ補完が必要。

## 選択肢

### スキーマの単一ソース

| 案 | 長所 | 短所 |
| --- | --- | --- |
| zod 4（採用） | TypeScript 型を推論できる。`z.toJSONSchema`（draft 2020-12 既定）で JSON Schema を生成できる。エラーメッセージが読みやすい | 実行時にライブラリを含む（zod mini で縮小可） |
| JSON Schema + ajv | エディタ対応が広い | TypeScript 型は別途生成。検証ロジックの二重管理になりやすい |
| TypeScript 型のみ | 依存なし | 実行時検証がない。外部パックの誤りを検出できない |

### Tiled マップの取り込み時期

| 案 | 長所 | 短所 |
| --- | --- | --- |
| ビルド時に独自形式へコンパイル | 実行時が軽い | 私的パックに CLI の実行を強いる。コードパスが 2 本になる |
| 実行時に `.tmj` を直接読む（採用） | コードパスが 1 本。フォルダを置くだけで動く | 実行時のパース時間（部屋単位なら無視できる） |

## 決定

### 構成

```
pack-root/
├─ pack.json              # manifest
├─ rooms/*.tmj            # Tiled JSON（1.11 系）
├─ tilesets/*.json, *.png # Tiled の外部タイルセット（JSON）と画像
├─ atlases/*.json, *.png  # TexturePacker / free-tex-packer の JSON Hash、または Aseprite JSON
├─ audio/*                # SFX / BGM
├─ data/
│  ├─ characters.json, enemies.json, items.json, gimmicks.json
│  ├─ rules.json, feel.json, input.json, camera.json, audio.json
│  └─ strings.<lang>.json
├─ credits.json           # 素材の出所とライセンス
└─ LICENSE
```

### manifest と検証

- `pack.json` の `formatVersion` は `major.minor`。minor は後方互換の追加のみ。major の変更は `pack/src/migrate/` に migrate 関数を必須とする。エンジン本体の semver とは独立。
- すべてのデータファイルを zod 4 で検証する。ロード時に 1 回。エラーは `file#/json/pointer: message` の形式で集約して返す。
- `pnpm schema:emit`（M4）で `schemas/*.schema.json` を生成してコミットし、Tiled と VS Code の補完、CI 検証に使う。ajv は使わない。
- 参照整合性（存在しない `roomId`、`spawnId`、`atlas`、`frame`、`itemId` の参照）はスキーマの後段で `pack` が検査する。

### Tiled 連携（1.11 系 JSON）

- タイルレイヤ名: `bg`（背景）、`main`（衝突を持つ）、`fg`（前景）。衝突は `main` のタイルのクラスから生成する。
- タイルのクラス（Tiled の `class` / 旧 `type`）とカスタムプロパティ → `TileClass`。例: `class: "oneway"`、`class: "water"` + `requiresAnyTag: "move:swim"`。
- オブジェクトレイヤ: `entities`（敵、ギミック、spawn）、`zones`（イベント領域、カメラ領域）、`exits`（出口）。オブジェクトの `class` = 種別、プロパティ = パラメータ。
- Phaser の Tiled パーサは使わない。`pack` の importer（pure TS）が `RoomData` を作り、描画層は `renderLayers` から `make.tilemap({ data })` で描く。

### アセット

- アトラス: JSON Hash（`frames` がオブジェクト）を第一、Aseprite JSON を第二にサポート。アニメーションの frame 列、tick 長、hit/hurt box はパックの JSON で定義し、Phaser の Animation は使わない。
- 音: `audio.json` で SFX / BGM と、BGM の `loopStart / loopEnd`（秒）を定義。ファイル形式は要確認（M4 の実機検証で確定）。
- 文字列: `strings.<lang>.json` に集約し、他のデータからは `@strings:key` で参照する。

### 外部パックの読み込み

2026-12-20 に [ADR-0032](ADR-0032-build-with-own-pack.md) で置き換えた（`?pack=` の URL、フォルダ、キャッシュは作らず、パックを指定してビルドする）。以下は設計初版の記録。

- `PackSource` の 4 種: `builtin`（`/packs/sample/`）、`url`（`?pack=https://...`。CORS 必須）、`localDirectory`（File System Access API。未対応ブラウザは `<input webkitdirectory>`、iOS は zip 選択）、`cached`（IndexedDB に保存済み）。
- すべてのパスは `pack.json` からの相対パスに限定する。絶対 URL と `..` は拒否する。
- 外部パックはデータのみ（JSON、画像、音声）。コードは読み込まない（ADR-0005）。
- 初回読み込み時に出所を表示して確認を求め、読み込み後は IndexedDB に保存してオフラインでも使えるようにする。キャッシュのキーは `url + version`。

### CLI（M4 で `pack-cli` として分離）

- `validate <dir|url>`: スキーマと参照整合性の検査。M4-1 はディレクトリだけ（URL は M4-2 で外部パックの読み込みと合わせて足す）。
- `schema`: JSON Schema の出力。
- `bundle <dir>`: 配布用 zip の生成（任意）。

M4-1 の実装（2026-12-14、所有者の判断。下の改訂履歴）:

- `packages/pack-cli`（`core` と `pack` だけに依存。外部ライブラリは使わず、引数は `node:util` の `parseArgs`）。ワークスペースのパッケージは TypeScript のソースを公開していて Node でそのまま動かないので、Vite の SSR ビルドで 1 本の Node のスクリプト（`packages/pack-cli/dist/bin/main.js`、gitignore 済み）にまとめる。ルートの `pnpm pack:validate <dir>` と `pnpm schema:emit` はビルドしてから実行する。終了コードは 0（問題なし）、1（パックに問題がある）、2（引数の誤り）。
- `validate <dir>`: `loadPack` をファイルを読む `FetchLike` で回す（ブラウザと同じコードパス）。そのうえで `credits.json` に書いたファイルが実在するかを調べる（ファイルシステムが要るので CLI だけ）。
- `schema [--out <dir>]`: `pack` の `packJsonSchemas()`（ローダーの zod スキーマから `z.toJSONSchema` で作る。入力側（`io: 'input'`）なので既定値のあるフィールドは省略できる）を `<種類>.schema.json` に書く。種類は `pack`、`characters`、`rules`、`feel`、`input`、`camera`、`items`、`gimmicks`、`enemies`、`events`、`strings`、`ui`、`atlas`、`tileset`、`map`、`credits`。`$id` は付けない（公開する URL を決めていない）。JSON Schema に書けない `z.custom` はスキーマに使わない（正規表現の文字列にする）。
- リポジトリ直下の `schemas/` に生成物をコミットし、`pack-cli` のテストが最新かどうかを確かめる（CI の設定は変えない。`pnpm test` で落ちる）。生成物なので Biome の対象から外す。
- VS Code の補完は `.vscode/settings.json` の `json.schemas` でファイル名と結びつける（`**/packs/*/data/rules.json` など。`.tmj` は JSON として扱う）。パックの JSON に `$schema` は書かない。
- 素材の出所（`credits.json`）もスキーマで検査する（`path`、`author`、`license`、`source` が必須、`notes` は任意）。参照整合性として、パックが使う画像（アトラスの画像、タイルセットの画像、メニューのフォント画像）にはすべて項目が要り、同じパスを 2 度書けない。これは `loadPack` が調べる（ブラウザで読み込むときも同じ）。

## 結果

- 得られるもの: 1 本の読み込みコードパス、型とスキーマの単一ソース、作者向けの検証と補完、リポジトリ外からの読み込み。
- 失うもの: 実行時に zod を含む（数十 KB）。Tiled の機能のうち、規約外の使い方（無限マップ、isometric）は非対応。
- フォローアップ: サンプルパックは常に `validate` を通す（CI。`pack-cli` のテストがサンプルパックを `validate` で検査する）。pack-spec の変更は `formatVersion` の更新を伴う。

## 要確認

- 音声フォーマット（ogg + m4a の二重提供を仮置き）。M4 の実機検証で確定。
- 配布用 zip 形式を v1 で持つか（`bundle` は任意機能）。M4-2 の設計（iOS でフォルダを選べないときに zip を選んで読む案）と合わせて決める（所有者の判断、2026-12-15）。

## 改訂履歴

- 2026-12-14（M4-1）: 所有者の判断で、`pack-cli` を新しいパッケージにする（`core` と `pack` だけに依存）、`validate` はディレクトリだけ（URL は M4-2）、`schemas/` は生成物をコミットしてテストで最新を確かめる（`$id` なし、補完は `.vscode/settings.json` の対応づけ、パックの JSON に `$schema` を書かない）、`credits.json` はスキーマと実在の検査（パックが使う画像にはすべて項目が要る）とした。実装の要点は「CLI」の節。`bundle` は M4-1 では作らない（要確認のまま）。
- 2026-12-20（A-4）: 所有者の判断で、到達可能性の検査 `reach <dir>` を足す（ADR-0031）。`pack-cli` は `solver` にも依存する。パックの任意のファイル `data/analysis.json`（`files.analysis`。ゲームは読まず、`loadPack` は `{ analysis: true }` のときだけ読む）に、解析の設定と意図した例外を書く。`validate` もこのファイルを検査する。
- 2026-12-20（M4-2）: 所有者の判断で、「外部パックの読み込み」を ADR-0032 で置き換えた。他人のパックを所有者のサイトで読む（`?pack=`、キャッシュ）のをやめ、パックを `PACK_DIR` で指定してビルドし、受け取った人が自分の場所に配備する。`validate <url>` も作らない。
