# Architecture Decision Records

設計上の主要な判断を ADR として記録する。1 ファイル 1 判断。判断を変える場合は既存の ADR を書き換えず、新しい ADR を追加して旧 ADR の Status を `Superseded by ADR-XXXX` にする。

## 一覧

| ADR | タイトル | 論点 | Status |
| --- | --- | --- | --- |
| [ADR-0001](ADR-0001-core-render-boundary.md) | コアと描画の境界 | A-2, A-4 | Accepted |
| [ADR-0002](ADR-0002-fixed-point-determinism.md) | 8.8 固定小数点と決定論の規則 | A-1 | Accepted |
| [ADR-0003](ADR-0003-fixed-timestep-interpolation.md) | 固定タイムステップと補間描画 | A-3 | Accepted |
| [ADR-0004](ADR-0004-collision-in-core.md) | コア内の自前タイル衝突 | B | Accepted |
| [ADR-0005](ADR-0005-entity-model-and-pack-code.md) | エンティティモデルとパック同梱コード | C | Accepted（外部パックのコード実行は Deferred） |
| [ADR-0006](ADR-0006-pack-format-and-schema.md) | パック形式とスキーマ検証 | D | Accepted |
| [ADR-0007](ADR-0007-party-gating-world.md) | パーティ、能力ゲーティング、ワールド構造 | E | Accepted |
| [ADR-0008](ADR-0008-input-architecture.md) | 入力アーキテクチャ（エッジ規則と再同期を含む） | F | Accepted |
| [ADR-0009](ADR-0009-camera-modes.md) | カメラの 2 モード | 必須要件 4 | Accepted |
| [ADR-0010](ADR-0010-pwa-mobile.md) | PWA とモバイルの制約 | G | Accepted |
| [ADR-0011](ADR-0011-save-storage.md) | セーブ方式と保存先 | H | Accepted |
| [ADR-0012](ADR-0012-test-strategy.md) | テスト戦略 | I | Accepted |
| [ADR-0013](ADR-0013-monorepo-tooling.md) | モノレポ構成とツール | J | Accepted |
| [ADR-0014](ADR-0014-deploy-and-infra.md) | 配信基盤（S3 + CloudFront、OIDC、CDK） | J | Accepted（リポジトリの置き場所に関わる部分は ADR-0034 で置き換え） |
| [ADR-0015](ADR-0015-reachability-solver.md) | 到達可能性ソルバー（健全性、探索の近似、完全性の範囲） | 解析ツール | Accepted |
| [ADR-0016](ADR-0016-hp-hazards-media.md) | HP、触れると HP が減るタイル、水中の動き | M2-5 | Accepted |
| [ADR-0017](ADR-0017-melee-attack.md) | 剣を振る攻撃（攻撃の動きと当たり判定の箱） | M2-5 | Accepted |
| [ADR-0018](ADR-0018-room-transitions.md) | 部屋の出口と部屋の移動 | M3-1 | Accepted |
| [ADR-0019](ADR-0019-ladders.md) | はしご（つかむ、昇り降り、離れる） | M3-2b | Accepted |
| [ADR-0020](ADR-0020-game-menu.md) | ゲーム内のメニュー（交代のコマンド、名前、フォント） | M3-6 | Accepted |
| [ADR-0021](ADR-0021-items-gimmicks-events.md) | フラグ、所持品とアイテムの能力、仕掛け、イベント | M3-3 | Accepted |
| [ADR-0022](ADR-0022-enemies-and-combat.md) | 敵と、攻撃が当たったときの処理 | M3-4 | Accepted |
| [ADR-0023](ADR-0023-title-screen.md) | タイトル画面 | M3-7 | Accepted |
| [ADR-0024](ADR-0024-enemy-behaviors-and-drops.md) | 敵の残りの動き、フラグの条件、イベント、ドロップ | M3-4b | Accepted |
| [ADR-0025](ADR-0025-down-effect.md) | 倒れたときの演出 | M3-4d | Accepted |
| [ADR-0026](ADR-0026-projectiles.md) | 弾と砲台 | M3-4c | Accepted |
| [ADR-0027](ADR-0027-save-points.md) | セーブポイント、セーブとロード | M3-5a | Accepted |
| [ADR-0028](ADR-0028-game-over.md) | ゲームオーバーと、HP と所持品のスコープの取り下げ | M3-5b | Accepted |
| [ADR-0029](ADR-0029-world-solver.md) | 部屋をまたぐ到達可能性（段の探索） | A-3 | Accepted |
| [ADR-0030](ADR-0030-return-item.md) | 戻れるアイテム | M3-8 | Accepted |
| [ADR-0031](ADR-0031-reach-check.md) | パックの到達可能性の検査 | A-4 | Accepted |
| [ADR-0032](ADR-0032-build-with-own-pack.md) | 自分のパックでビルドして配備する | M4-2 | Accepted |
| [ADR-0033](ADR-0033-sound.md) | 音（効果音、部屋ごとの BGM、音量） | M4-3 | Accepted |
| [ADR-0034](ADR-0034-site-separation.md) | サイトとエンジンの分離 | J | Accepted |

## 書式

```markdown
# ADR-XXXX: タイトル

- Status: Proposed | Accepted | Deferred | Superseded by ADR-YYYY
- Date: YYYY-MM-DD
- 論点: 設計依頼の論点記号（A-1 など）

## 背景
なぜ判断が必要か。制約と前提。

## 選択肢
比較表または箇条書き。長所と短所。

## 決定
採用した案と、その具体的な規則。

## 結果
得られるもの、失うもの、フォローアップ、他 ADR への影響。

## 要確認
確信が持てない点、実装時または実機で確定させる点。無ければ「なし」。
```

## Status の意味

| Status | 意味 |
| --- | --- |
| Proposed | 提案中。実装の根拠にしてはいけない |
| Accepted | 採用。実装はこれに従う |
| Deferred | 判断を先送り。再検討のマイルストーンを本文に書く |
| Superseded | 新しい ADR に置き換えられた。履歴として残す |
