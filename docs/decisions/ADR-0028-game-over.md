# ADR-0028: ゲームオーバー（M3-5b）と、HP と所持品のスコープの取り下げ

- Status: Accepted
- Date: 2026-12-13
- 論点: M3-5

## 背景

ADR-0027 で M3-5 を 2 つに分け、M3-5b に HP と所持品のスコープ（`shared` / `perCharacter`）と、`onDeath` / `onAllDown` の `gameOver` を残した（ADR-0007 の `RulesDef`）。

所有者の判断（2026-12-13）:

- HP の共有（`hp.scope: 'shared'`）は作らない。難しく、いまは要らない。
- 所持品はパーティで 1 つ（`inventory.scope: 'shared'`）だけにする。キャラクターごとに持つ形（`perCharacter`）は作らない。
- ゲームオーバーになったら、窓で「つづきから / タイトルへ」を選ぶ。
- サンプルパックのルールは変えない（HP はキャラクターごと、全員倒れたらセーブポイントへ）。

## 決定

### スコープ

- `rules.hp.scope` は `perCharacter` だけ、`rules.inventory.scope` は `shared` だけ。ほかの値は読み込み時に拒否する（これまでの「まだ使えない」ではなく「使えない」）。ADR-0007 の `RulesDef` から `shared`（HP）と `perCharacter`（所持品）を外す。
- ADR-0011 の `SaveData.inventory` のキャラクターごとの形も使わない（ADR-0027 の `Progress.inventory` はパーティで 1 つ）。

### `onDeath` と `onAllDown`（core）

- `onDeath: 'switchToAlive' | 'respawnAtSavePoint' | 'gameOver'`、`onAllDown: 'respawnAtSavePoint' | 'gameOver'`。
- 操作中のキャラクターの HP が 0 になったとき（`rules.hp.down` があれば演出が終わったとき）:
  - `onDeath: 'switchToAlive'`: 生きているメンバーへ交代する。いなければ `onAllDown` に従う。
  - `onDeath: 'respawnAtSavePoint'`: 全員を全快にして戻る場所へ（ADR-0027。これまでと同じ）。
  - `onDeath: 'gameOver'`: ゲームオーバー。
  - `onAllDown: 'respawnAtSavePoint'` はこれまでと同じ。`onAllDown: 'gameOver'` はゲームオーバー。
- ゲームオーバーは `World.gameOver: boolean`（hash に入る。ADR-0002）。立つと `step` はほかのシステムを止め、tick だけを進める（入力は捨てる。部屋の移動や倒れたときの演出と同じ）。倒れたときの演出があれば、倒れた段階（`fallen`）のまま止まる。魂は描かない（昇り続けると位置が際限なく伸びるため）。
- `UiState.gameOver` でアプリに知らせる。ゲームオーバーから先へは進めない。続けるにはアプリが新しい `World` を作る（ロードかやり直し）。

### 窓（アプリ）

- `UiState.gameOver` が立つと、ゲームを止めて画面を暗くし、「ゲームオーバー」の見出しと項目を出す。操作はメニューと同じ（上下、決定）。もどる（`cancel`）では閉じない。
- 項目:
  - 「つづきから」: 読み込めるセーブがあるときだけ、先頭に出す。選ぶとタイトルと同じ 4 枠の窓を出し、選んだセーブから始める。窓で「やめる」を選ぶとゲームオーバーの窓に戻る。
  - 「タイトルへ」: タイトルのあるパック（ADR-0023）。タイトルに戻る。
  - 「はじめから」: タイトルの無いパック。パックの入口から新しく始める。
- `menu` と歯車はタイトルと同じく設定を開く（ゲームのメニューは開かない）。
- `ui.json` の無いパック（メニューの絵が無い）は窓を出せないので、すぐにパックの入口から新しく始める。
- ゲームオーバーではオートセーブしない。
- 文言は `menu-strings.ts`（日英。公開情報）。足りない字はメニューのフォントに足す（`scripts/font`）。

## 結果

- パックは、倒れたら終わるゲーム（`onDeath: 'gameOver'`）や、全員倒れたら終わるゲーム（`onAllDown: 'gameOver'`）を作れる。
- HP の共有とキャラクターごとの所持品は無くなる。要るパックが出てきたら、ADR を足して作る。
- サンプルパックはゲームオーバーにならない。窓は e2e で `rules.json` を差し替えて確かめる。

## 要確認

なし。

## 改訂履歴

- 2026-12-13: 窓の文言（日英。「ゲームオーバー」/ GAME OVER、「つづきから」/ Continue、「タイトルへ」/ Back to title、「はじめから」/ Start over）を所有者がスクリーンショットで確認した。
