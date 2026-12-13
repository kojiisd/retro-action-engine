# ADR-0027: セーブポイント、セーブとロード（M3-5a）

- Status: Accepted
- Date: 2026-12-13
- 論点: M3-5

## 背景

ADR-0011 でセーブの形（部屋の入口から再開するチェックポイント型、3 枠 + オート、IndexedDB、`saveCompat`）を決めた。roadmap の M3-5 は、セーブに加えて HP と所持品のスコープ（`shared` / `perCharacter`）とゲームオーバーを含み大きいので、2 つに分ける。

- **M3-5a**（本 ADR）: セーブポイント、セーブとロード（3 枠 + オート）、タイトルの「つづきから」、`saveCompat`、全員倒れたら最後に触れたセーブポイントからやり直す。
- **M3-5b**: HP と所持品のスコープ、`onDeath` / `onAllDown` の `gameOver`。

所有者の確認（2026-12-13）:

- セーブはセーブポイントだけでできる（メニューからはできない）。
- 枠は 3 枠 + オート（部屋を移るたびに自動で上書き）。
- 保存先はブラウザの中（IndexedDB）だけ。書き出しと読み込み（ファイル）は作らない。

## 決定

### セーブポイント（core と pack）

- ギミックの種類 `savePoint`（ADR-0005、pack-spec 4.4。パラメータなし。絵は `sprite`）。
- 読み込み時に、置いたセーブポイントごとに部屋の出現位置 `save:<objectId>`（ギミックの箱の下端の中央）を足す。ロードも、全員倒れたときのやり直しも、ほかの出現位置と同じ仕組みで始める。
- 体が重なっている間:
  - パーティ全員の HP が最大になる（倒れていたメンバーも起きる）。
  - `World.respawn` をそのセーブポイント（部屋と出現位置）にする。
  - 地上で `up` を押すと、`StepOutput.notices` に `{ kind: 'savePoint', roomId, spawnId }` を出す。セーブの画面はアプリが出す（core はセーブを書かない）。
- `rules.hp.onAllDown: 'respawnAtSavePoint'`: `World.respawn` があればそこ（別の部屋でもよい）に全快で戻る。無ければこれまでどおり部屋に入った位置。

### 進み具合（core）

- `Progress`: セーブに書く進み具合。`activeIndex`、各メンバーの HP、所持品、フラグ、地図（`visited`）、`respawn`。`progressOf(world)` が World から作る。
- `StartState` に任意の `progress`。`createWorld` は出現位置に置いたあと、これを World に写す（リプレイの開始状態にも入るので、ロードから始めたリプレイも再生できる）。
- 部屋の途中の状態（敵、落としたもの、弾、tick）は保存しない（ADR-0011）。
- `World.respawn` は hash に入る（ADR-0002）。

### セーブのデータと保存先（アプリ）

- キーは `save:<packId>:<slot>`（`slot` は `1`、`2`、`3`、`auto`）。保存先は設定と同じ `idb-keyval`（ADR-0011）。
- 中身: `{ saveVersion: 1, packId, packVersion, slot, savedAt, playtimeTicks, roomId, spawnId, progress }`。`savedAt`（ISO 8601）は表示用で、core には渡さない。
- 読むとき: 形が壊れている、`packId` が違う、`packVersion` がパックの `saveCompat` の範囲の外、のどれかなら「使えない」として選べない（壊れた値は消さない）。`saveCompat` は `>=`、`>`、`<=`、`<`、`=` を空白で並べた範囲だけを読む（依存パッケージは足さない）。
- 初めてセーブするときに `navigator.storage.persist()` を頼む（ADR-0011）。結果は気にしない。

### 画面（アプリ）

- セーブポイントで `up`: ゲームを止めて「どこにセーブしますか？」の窓。1〜3 の枠（中身があれば遊んだ時間）と「やめる」。決めると書き、「セーブしました」を下に出す。
- オート: 部屋を移ったとき（`rules.save.autosave.onRoomTransition`）に `auto` 枠へ書く。知らせは出さない。
- タイトル: セーブが 1 つでもあれば「つづきから」を先頭に出す。選ぶと 1〜3 と オート の 4 枠を出し、選んだセーブの部屋と出現位置から、そのセーブの進み具合で始める。
- 窓の操作はメニューと同じ（上下、決定、もどる）。文言は `menu-strings.ts`（日英。公開情報）。足りない字はメニューのフォントに足す（`scripts/font`）。

### パックのデータ

- `rules.json` の `save: { slots: 3, autosave: { onRoomTransition: true } }`（ADR-0007）。`slots` は 1〜3。無ければセーブしない（セーブポイントは回復とやり直しの場所だけ）。

## 結果

- セーブポイントで回復とセーブができ、タイトルから続きを遊べる。部屋を移るたびにオートセーブされる。
- セーブのデータは端末のブラウザの中だけにある（消すとなくなる）。

## 要確認

- セーブポイントの絵、窓の文言（PR のプレビューで確認する）。
