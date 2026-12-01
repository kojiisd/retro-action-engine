# ADR-0022: 敵と、攻撃が当たったときの処理（M3-4a）

- Status: Accepted
- Date: 2026-11-29
- 論点: M3-4

## 背景

roadmap の M3-4 は「敵の宣言的振る舞い（全 Primitive / Condition）、hit / hurt、ダメージ、無敵、ノックバック、ドロップ」。振る舞いの形は ADR-0005（状態機械の `BehaviorSpec`）、データの形は pack-spec 4.2 にある。剣の当たり判定（ADR-0017）、HP と倒れたときの扱い（ADR-0016）、活性化判定 `isActive`（ADR-0009）はすでにある。

所有者の確認（2026-11-29）:

- PR を 2 つに分ける。**M3-4a**: 歩く敵 1 種類（巡回、崖と壁で反転、近づくと追う）、触れるとダメージ、剣で倒す、無敵とノックバック。**M3-4b**: 残りの Primitive と Condition（跳ぶ、弾を撃つ、浮く、逃げるなど）とドロップ。
- サンプルの最初の敵は「甲羅のある虫」。絵は 16×16、歩き 2 コマ。所有者が Gemini で作り、届くまでは仮の絵。当たり判定は 12×14（剣の当たり判定は足元から 10〜19 px の高さにあるので、低い敵でも振れば当たる高さにする）。
- 当たったときは定番の形: 触れると HP が減り、少し後ろにはじかれ、約 1 秒点滅して無敵。敵は剣 2 回で倒れ、当たるたびに少しはじかれて光る。倒した敵は部屋に入り直すと復活する。
- 置き場所: `hub` の床に 2 体（始めてすぐの床を少し進んだところ、岩の手前の床）、中段の棚に 1 体。地下には置かない。

## 決定

### 敵のデータ（`enemies.json`、pack-spec 4.2）

- `id`、`hp`、`damage`（触れたときのダメージ）、`collider`（体の箱。当たり判定にも使う）、`sprite`（`idle` は必須。ほかは `setAnim` で切り替える）、`behavior`（ADR-0005 の `BehaviorSpec`）、`fall?`（`{ gravity, maxFallSpeed }`、px/tick。無ければ落ちない）。pack-spec のスケッチの `gravity: boolean` は、値を持つ `fall` に変える（エンジンに重力の値を書かないため）。
- `drops` は M3-4b（いまは読み込み時に拒否する）。
- 部屋の `entities` レイヤの `enemy` オブジェクト（`enemyId`、`facing?: "left" | "right"`、既定は左）。位置は矩形の底辺中央（spawn と同じ）。

### 戦いの値（`rules.json` の `combat`）

```jsonc
"combat": {
  "swordDamage": 1,
  "player": { "invulnTicks": 60, "stunTicks": 12, "knockback": { "x": 1.5, "y": 2.5 } },
  "enemy":  { "invulnTicks": 12, "stunTicks": 12, "knockback": { "x": 1.5, "y": 1.0 } }
}
```

- 値はすべてパックのデータ（px/tick、tick）。敵を置くパックは `combat` と `rules.hp` が要る（読み込み時に検査する）。

### 振る舞い（M3-4a で動くもの）

- Primitive: `idle`、`patrol{speed}`、`turnAtEdge`、`turnAtWall`、`chase{speed, range}`、`faceTarget`、`setAnim{name}`。
- Condition: `always`、`playerWithin{px}`、`playerBeyond{px}`、`timer{ticks}`、`onGround`、`touchingWall`、`hit`、`hpBelow{ratio}`、`not`、`all`、`any`。
- ほかは M3-4b（読み込み時に「まだ使えない」と拒否する）。
- 距離は体の中心どうしの、横と縦の差の大きい方（チェビシェフ距離。平方根を使わない）。`chase` は横だけ動く。
- 1 tick の評価: その状態の `transitions` を先頭から見て、最初に真になったものへ移る（移ったらその tick は移った先の `actions` を行う。状態の経過 tick は 0 から）。次に `actions` を順に行う。`hit` は前の tick に剣が当たったとき真。
- 動かない状態: 画面の外（`isActive` の範囲外）の敵は、振る舞いと移動をしない（止まっている）。はじかれている間（`stunTicks`）は振る舞いをしない（落ちたりはじかれたりは続ける）。

### 当たったとき（`interaction`）

順は、仕掛け（ADR-0021）→ **剣と敵** → **敵と体** → HP（ADR-0016）→ 出口（ADR-0018）。

- **剣と敵**: その tick の剣の当たり判定（ADR-0017）が敵の箱に重なり、敵が無敵でなく、その振りでまだ当てていなければ、`swordDamage` を与える。敵ははじかれ（操作中のキャラクターから離れる向きに `knockback.x`、上に `knockback.y`）、`invulnTicks` の間は無敵で光り、`stunTicks` の間は振る舞いを止める。HP が 0 以下になったら消える（M3-4a では消えるだけ。倒れる演出とドロップは M3-4b）。
- **敵と体**: 操作中のキャラクターが無敵でなく、体の箱が敵の箱に重なれば、その敵の `damage` を受ける（操作中のキャラクターの HP）。敵から離れる向きにはじかれ、`stunTicks` の間は操作できず（はしごからも離れる）、`invulnTicks` の間は無敵で点滅する。重なった敵が複数なら id の小さい方。
- 無敵と点滅はパーティで 1 つ（交代しても続く）。HP が 0 になったときの扱いは ADR-0016 のまま（交代、全員なら入口から全快）。

### 部屋に入ったとき

- 部屋に入るたび（開始、出口、入口からのやり直し）に、前の部屋の敵を消して、入った部屋の敵を置き直す（倒した敵も戻る）。エンティティは部屋ごとに作り直し、id は部屋の中で単調に増える（ADR-0005）。パーティのエンティティはそのまま。

### World と hash（ADR-0002）

- `World.enemies`: 敵のエンティティ id から、種類の id、状態の名前、状態に入った tick、HP、向き、無敵が終わる tick、はじかれが終わる tick、最後に当たった振りの開始 tick、前の tick に当たったか、アニメーション（名前、コマ、コマ内の tick）。位置と速度と接触は `EntityStore`。
- `World.controller` に `hurtUntilTick`（操作できない）と `invulnUntilTick`（無敵）。
- hash は `visited` の後に、敵を id の順に上のフィールドの順で入れる。`controller` の 2 つは `controller` の最後に足す。

### 描画

- `RenderSnapshot.sprites` に敵（id の順。仕掛けの後、キャラクターと同じ奥行き）。
- 無敵の間の点滅は core が決める（`visible` を 4 tick ごとに切り替える）。敵の光は `RenderSprite.flash`（描画は白く塗る）。

### ソルバー（ADR-0015）

- 解く部屋から敵を取り除く（敵との戦いは探索に入れない。A-3 以降）。

## 結果

- 敵がいて、剣で倒せる。触れると HP が減り、はじかれる。値はすべてパックのデータ。
- 振る舞いは状態機械のまま、Primitive と Condition を足していける（M3-4b）。

## 要確認

- なし（敵の絵は 2026-12-01 に解消。改訂履歴）。

## 改訂履歴

- 2026-12-01: 甲羅の虫の仮の絵を、所有者の Gemini の絵を見本に決めた大きさ（16×16、歩き 2 コマ）で描き直した絵に差し替えた。所有者が見た目を確認済み。見本の形（頂上が平らな丸い甲羅、右上のハイライト、黒い頭と白い目、茶色のお腹）を残し、色を縁取りを含めて 9 色にまとめ、脚 3 本の位置を 2 コマで変えた。高さは足元から 13 px で、当たり判定（12×14）は変えていない。
