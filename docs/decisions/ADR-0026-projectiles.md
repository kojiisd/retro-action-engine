# ADR-0026: 弾と砲台（M3-4c）

- Status: Accepted
- Date: 2026-12-13
- 論点: M3-4

## 背景

ADR-0024 で M3-4 の残りを分け、弾（`shootEvery`）と砲台を M3-4c にした（所有者の判断、2026-12-12）。ADR-0005 の `shootEvery{ticks, projectile, direction}` は、どの敵にも属さない新しい種類の物体（弾）を作る。

## 決定

### 弾のデータ（`enemies.json` の `projectiles`）

```jsonc
"projectiles": [
  {
    "id": "spore",
    "speed": 1.25,                 // px/tick
    "damage": 15,                  // 体に当たったときに減る HP
    "box": { "w": 6, "h": 6 },     // 当たり判定。弾の中心に置く
    "lifetimeTicks": 240,
    "sprite": { "atlas": "effects", "frames": [{ "frame": "spore/0", "ticks": 6 }, { "frame": "spore/1", "ticks": 6 }] }
  }
]
```

- `shootEvery{ticks, projectile, direction}`: 状態に入ってからの経過 tick が `ticks` の倍数（0 を除く）のときに、敵の箱の中心から弾を 1 つ出す。`projectile` は `projectiles` の id（無ければ読み込み時に拒否）。
  - `direction: "facing"`: 敵の向きへ横にまっすぐ。
  - `direction: "player"`: 体の中心へ向けて 8 方向のどれか。横と縦の差の大きい方が小さい方の 2 倍より大きければ横か縦だけ、そうでなければ斜め。斜めの速さは各軸 `speed × 181 / 256`（1/√2 の近似。`fx.mul`。平方根は使わない。ADR-0002）。

### 弾の動き（core）

- `World.projectiles`: 出した順。通し番号、弾の id、中心の位置、速さ（横と縦）、出した tick、消える tick。`World.nextProjectileSeq`。
- 重力は無く、まっすぐ進む。壁、床、天井に当たると消える（体と同じ当たり方。すり抜け床は通る）。閉じた仕掛けも壁（ADR-0021）。
- 体に当たると、敵に触れたときと同じ扱い（ADR-0022: HP が減り、はじかれ、点滅する間は無敵）。無敵の間は当たらずに通り抜ける。当たった弾は消える。
- 剣の当たり判定に重なると消える（剣で打ち消せる）。
- `lifetimeTicks` で消える。部屋に入ると消える。画面の外でも動く（敵と違い止めない。出たものは飛び続ける）。

### システムの中の位置（実行順は変えない）

- `behavior`: `shootEvery` が弾を出す。
- `movement`: 落としたものの後に弾を動かし、壁に当たったものを消す。
- `interaction`: 敵と体の後に、剣と弾、弾と体。
- `timers`: 弾の残り時間。

### World と hash（ADR-0002）

- hash は落としたもの（ADR-0024）の後に、弾の数、各々の上記フィールド、`nextProjectileSeq` を入れる。

### 描画

- `RenderSnapshot.sprites` に、落としたものの後で弾を並べる。id は `-4000000 - 通し番号`。コマは出してからの tick で繰り返す。横に進む弾は進む向きで左右を反転する。

### サンプルパック

- 砲台（`turret`）: 床に置く動かない敵。16×16、待機 1 コマと撃つ 1 コマ。HP 3、触れると 20 減り、5 割でハートを落とす。体が 160 px 以内に来るとそちらを向き、96 tick ごとに向きへ弾を撃つ（撃つ瞬間だけ撃つ絵）。絵は Claude のドット絵（所有者がプレビューで確認し、このまま使う。2026-12-13）。
- 弾（`orb`）: 8×8 の 2 コマ（Claude がドットで描く）。1.25 px/tick、当たると 15 減る、4 秒で消える。
- `hub` に 1 台（中段の棚の右側、左向き）。

## 結果

- 弾を撃つ敵が作れる。値と絵はすべてパックのデータ。
- ADR-0005 の Primitive と Condition の一覧はすべて動くようになる。

## 要確認

- なし（所有者が PR のプレビューで、砲台と弾の絵、砲台の置き場所と強さを確認した。2026-12-13）。
