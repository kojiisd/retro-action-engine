# ADR-0033: 音（効果音、部屋ごとの BGM、音量）（M4-3）

- Status: Accepted
- Date: 2026-12-21
- 論点: M4-3、ADR-0010 の「音声の解錠」、ADR-0011 の `audio`、pack-spec 4.9 の `audio.json`

## 背景

M4-3 は音を足すサブステップ（roadmap: SFX / BGM、iOS の解錠、ループ点、`audio.json`）。設計の下書きは次のとおりだった。

- pack-spec 4.9 の `audio.json`（`sfx`、`bgm` とループ点、`events`）。
- architecture.md の `StepOutput.audio: AudioCue[]`（`sfx`、`bgm`、`stopBgm`）。
- ADR-0010 の解錠（Phaser の `unlock` と `UNLOCKED`、解錠前の BGM の要求はためておく、`visibilitychange` で止める）。
- ADR-0011 の `audio: { master, bgm, sfx }`。

サンプルパックには音が無く、素材をどう作るか、形式、どこまで鳴らすか、既定で鳴らすかが決まっていなかった。

## 所有者の判断（2026-12-21）

- **素材**: スクリプトで合成する。`scripts/font` と同じく手で動かす道具（`scripts/sound`）で、矩形波などの単純な波から効果音と短い BGM を作る。音符と音色はデータとしてコミットし、所有者が聴いて確かめる。外部の素材と依存パッケージは使わない。ライセンスは CC0 で、`credits.json` に書く。
- **形式**: 今は WAV。形式は M4-5 の実機検証で決める。パックの `src` は配列のままにして、後から形式を足せるようにする。
- **範囲**: 効果音と部屋ごとの BGM。
  - core がゲームの出来事を音のきっかけとして出す（ジャンプ、振る、当たる、ダメージ、拾う、スイッチ、倒れる など）。
  - アプリがメニューの音を鳴らす。
  - BGM は部屋のプロパティで選び、ループ点を持つ。
  - 音量の設定も入れる。
- **音量**: 既定で鳴らす。設定画面に「全体 / BGM / 効果音」の 3 つの音量を置き（0 で消える）、パックをまたいで保存する。文言は公開情報なので PR で確認を取る。

## 決定

### core: 音のきっかけ（`SoundEvent`）

`StepOutput.sounds` と `FrameView.sounds` に、その tick（フレーム）に起きた出来事の名前を出す。

- 名前は `SOUND_EVENTS` の 17 個で、この順に並べる。
  - `jump`、`land`、`attack`、`enemyHit`、`enemyDefeat`、`shoot`、`hurt`、`heal`、`pickup`
  - `break`、`press`、`save`、`door`、`warp`、`partySwitch`、`down`、`gameOver`
- 1 tick に同じ名前は 1 回だけ。
- `step` が tick の前の `World` の一部（`SoundProbe`）を読み、tick の後の `World`、その tick の `notices`、`World` に残らない出来事（`TickFacts`: 敵に当たった、敵を倒した、操作中のキャラクターが倒れた）と比べて決める。
  - 各システムは音を知らない。`combatStep` は当たった、倒したを返し、`hpStep` は任意の引数で倒れたことを書く。
  - `sounds` は `World` を読むだけで書かない。`hashWorld`、リプレイ、golden は変わらない。音を読んでも読まなくても同じ結果になることをテストで確かめる。
- 部屋の移動、倒れる演出、スクロールの停止、ゲームオーバーの間はほかのシステムが動かないので、`gameOver` だけを見る。
- 各名前の決め方:

| 名前 | 決め方 |
| --- | --- |
| `jump` | `controller.jumpStartTick` がこの tick（地上、水中、はしごからのジャンプ） |
| `land` | 前は地上でなく、後は地上（同じ部屋、はしごにつかまっていない） |
| `attack` | `attackUntilTick` が変わり、この tick より後（振り始め。先行入力の振りも） |
| `enemyHit` / `enemyDefeat` | `combatStep` の結果 |
| `shoot` | `nextProjectileSeq` が増えた |
| `hurt` | `controller.invulnUntilTick` が変わり、この tick より後（敵か弾に当たった） |
| `heal` | 誰かの HP が増えた（回復のドロップ、セーブポイント。倒れた tick は除く） |
| `pickup` / `save` | `notices` の `pickup` / `savePoint` |
| `break` / `press` | 部屋の `breakable` / `switch` のフラグが立った |
| `door` / `warp` | この tick に部屋の移動が始まった（`transition.kind`。戻れるアイテムも `warp`） |
| `partySwitch` | 操作中のメンバーが替わった（倒れて替わったときは `down`） |
| `down` | `hpStep` が倒れたと判定した |
| `gameOver` | `World.gameOver` が立った |

- アプリの画面の音は `UI_SOUND_EVENTS`（`menuMove`、`menuConfirm`、`menuCancel`）。core は出さない。
- 移動に暗転の時間が無い部屋の移動（`lockTicks` が 0）は、同じ tick に終わって種類が残らないので音を出さない。
- 架空の値の Feel scenario とハッシュの比較は `packages/core/src/sim/sounds.test.ts`。

architecture.md の `AudioCue`（`sfx`、`bgm`、`stopBgm`）は使わない。

- core はパックの音のキーを知らずに、出来事の名前だけを出す。
- BGM は部屋のプロパティから描画層が決める。
- これでエンジンに固有値を書かずに済み、どの音を鳴らすかはパックのデータで決まる。

### pack: `audio.json` と部屋の `bgm`

- `pack.json` の `files.audio`（任意）。中身は pack-spec 4.9 のとおりで、時間は秒、`volume` は 0〜1。
  - `sfx`: キー → `{ src: string[], volume? }`
  - `bgm`: キー → `{ src: string[], volume?, loopStart?, loopEnd? }`
  - `events`: `SoundEvent` か `UiSoundEvent` → `sfx` のキー
- `loadPack` で検査する。
  - `events` の名前は既知のものだけ。
  - 指す `sfx` があること。
  - `loopEnd` は `loopStart` より後。
  - 音のファイルにはすべて `credits.json` の項目が要る。
- 部屋の BGM は Tiled のマップのプロパティ `bgm`（文字列。`returnBlocked` と同じ場所）。
  - `audio.json` の `bgm` に無い名前と、`files.audio` の無いパックではエラーにする。
  - `bgm` の無い部屋は無音。
- `PackRuntime.audio`（`AudioDef`）と `RoomData.bgm` に入る。core は使わない（`ui` と同じ）。
- 自分のパックでビルドするとき（ADR-0032）は `.wav`、`.ogg`、`.m4a`、`.mp3` もパックのデータとして配る。

### 描画層: 再生と解錠

- `renderer-phaser` の `AudioDirector`（Phaser に触れない。偽の `SoundBackend` でテストする）が毎フレーム次を決める。
  - 効果音: 出来事ごとに 1 フレーム 1 回。パックの `volume` × 設定の効果音。
  - BGM: いる部屋の `bgm`。ゲームオーバーの間は止める。部屋が替わっても同じ曲なら続ける。
- 解錠の前の扱い:
  - 効果音は捨てる。
  - BGM はいま要る曲を覚えておき、`UNLOCKED` の後に鳴らす。解錠の前に部屋が替われば、最後の曲を鳴らす。
- `PhaserSound` が Phaser の `WebAudioSoundManager` で鳴らす。
  - 効果音は `sound.play`。
  - BGM は同じ `AudioContext` の自前の `AudioBufferSourceNode`（`loop`、`loopStart`、`loopEnd`）と `GainNode` を、マネージャーの `destination` につなぐ。Phaser の `SoundConfig` にループ点が無いため。
  - 全体の音量は `sound.setVolume`。
- 解錠は Phaser に任せる。Phaser は `document.body` の `touchstart`、`touchend`、`mousedown`、`mouseup`、`keydown` で `context.resume()` を呼ぶ。
  - ゲームパッドだけではブラウザが音を許さない。画面に触れるかキーを押すまで鳴らない。設定画面に一文を添える。
- `visibilitychange` で隠れたら `context.suspend()`、戻ったら `resume()`（ADR-0010）。
- 音の無いパックとアプリが音を渡さないときは、これまでどおり `audio: { noAudio: true }` で `AudioContext` を作らない。
- 読めないファイルや再生できない形式は、その音だけが鳴らない（Phaser のローダーが飛ばす）。
- 確認した一次情報（Phaser 4.2.1）:
  - `types/phaser.d.ts` の `WebAudioSoundManager`: `context`、`destination`、`locked`、`unlock`、`setVolume`。
  - `Sound.Events.UNLOCKED`。
  - `skills/audio-and-sound/SKILL.md` の解錠の節。
  - `src/sound/webaudio/WebAudioSoundManager.js` の `unlock`（body のイベント）。

### アプリ: メニューの音と音量

- メニューの窓（ゲームのメニュー、タイトル、セーブとロード、ゲームオーバー）の操作が `menuMove`、`menuConfirm`、`menuCancel` を出す。
  - カーソルは、動いたときだけ `menuMove`。
  - ゲームのメニューを開くと `menuConfirm`、`menu` か歯車で閉じると `menuCancel`。
  - 純粋な関数は `apps/player/src/menu-sound.ts`。
- `settings:global` に `volume: { master, bgm, sfx }` を足した。
  - 整数で 0〜10。既定は全体 8、BGM 6、効果音 8 で、BGM を効果音より少し小さくした。
  - 範囲の外は警告を出して既定に戻す。
- 音量の段階から音の大きさへの換算は 2 乗（`volumeGain`）にした。段階の差が耳で均等に近くなるため。
- 設定画面の「音」の節に 3 つのスライダーを置く。パックに `audio.json` が無いときは出さない。
- 文言（公開情報。PR で確認を取る）:
  - 日本語: 「音」「全体」「BGM」「効果音」「0 で消えます。音は画面に触れるかキーを押すと鳴り始めます。」
  - 英語: "Sound" "Master" "Music" "Effects" "0 turns it off. Sound starts after you touch the screen or press a key."

### 道具: `scripts/sound`

- `node scripts/sound/src/build-sound.ts --spec <spec.json> --out <dir> --audio <audio.json>` が音を書き出す。
  - 効果音ごと、曲ごとに 16 bit モノラルの WAV を書く。
  - 曲のループ点を `audio.json` に書く。秒をミリ秒に切り捨てる。
  - Node の型除去で直接動かす。依存パッケージは無い。
- 仕様（`SoundSpec`）の形:
  - 効果音: 波形（`square`、`triangle`、`saw`、`noise`）と、矩形波のデューティー比。音の高さと大きさを始まりから終わりへ直線で変える部分を並べる。
  - 曲: テンポと、拍あたりのステップ数。トラックごとに波形と、`intro` と `loop` の音符の列（`C5:2`、休符 `-:1`、ノイズ `x:1`〜`x5:1`）を持つ。
  - 書き出す曲は「前奏 1 回 + ループ 1 回」。`loopStart` は前奏の長さ、`loopEnd` は終わり。
- 同じ仕様からは常に同じ音になる。ノイズは 15 bit のシフトレジスタで、乱数を使わない。
- 矩形波とのこぎり波は PolyBLEP で高い音の濁りを抑える。各ファイルの最大振幅は 0.9 にそろえ、音の大小はパックの `volume` で決める。
- 依存方向: どこからも import されず、何も import しない（`.dependency-cruiser.cjs` の `sound-tools`）。

### サンプルパック

- 仕様は `scripts/sound/sample.json`（パックの外。パックのディレクトリはそのまま配るため）。書き出した WAV は `packs/sample/audio/` にある。
  - 効果音は 20 個（17 個の出来事 + メニューの 3 つ）。
  - 曲は 2 つ。`hub` は明るい 4 拍子で 140 BPM。`cellar` は暗い 3 拍子のイ短調で 100 BPM。
  - 曲も効果音も、このパックのために書いた音符で、既存の曲を元にしていない。
- `credits.json` には作者 `kojiisd`、CC0-1.0、`source: original` と、合成した旨の注記を書く（公開情報。PR で確認を取る）。
- `scripts/sound/src/sample.test.ts` が、仕様から作った音とコミットした WAV、`audio.json` のループ点が一致することを確かめる。仕様を直したら書き出し直してコミットする。
- 大きさは WAV で約 1.6 MB（曲が 1.4 MB）。形式を M4-5 で決めるときに小さくする。

## 選択肢

core が音を伝える方法:

| 案 | 長所 | 短所 |
| --- | --- | --- |
| tick の前後の `World` を比べる + 残らない出来事だけ結果で受け取る（採用） | システムが音を知らない。`World` とハッシュが変わらない | 比べ方の規則を 1 か所に書いて保つ必要がある |
| 各システムに音の配列を渡す（`notices` と同じ） | 出来事の場所がはっきりする | ほぼ全部のシステムの引数が増える |
| `World` に毎 tick 消える音の欄を持つ | 引数が増えない | 状態でないものが `World` に入り、ハッシュと複製で除外が要る |
| パックの音のキーを core が出す（`AudioCue`） | 下書きのとおり | core が `audio.json` を読む必要があり、BGM の決め方まで core に入る |

素材（所有者の判断）:

| 案 | 長所 | 短所 |
| --- | --- | --- |
| 合成するスクリプト（採用） | 外部素材が無く、ライセンスがはっきりする。直すのが楽 | 音色が単純 |
| 所有者が別の道具で作る | 音色の自由度が高い | 作業が増える。ライセンスの確認が要る |
| フリー素材 | 早い | 出所とライセンスの管理が要る |

解錠:

| 案 | 長所 | 短所 |
| --- | --- | --- |
| Phaser に任せ、BGM の要求だけ覚える（採用） | ADR-0010 のとおり。コードが少ない | ゲームパッドだけでは鳴らない（ブラウザの制約で、どの案でも同じ） |
| 自前の `AudioContext` と解錠 | 細かく決められる | Phaser の音と二重になる |

## 結果

- サンプルパックで、ジャンプなどの効果音、部屋ごとの BGM（ループ）、メニューの音が鳴る。設定画面で音量を変えられる。
- core のハッシュ、リプレイ、golden は変わらない。
- 実機での確かめは M4-5 に残す: iOS の解錠とサイレントスイッチ、形式、遅れ。
- 所有者が聴いて確かめる。直すときは `scripts/sound/sample.json` を変えて書き出し直す。

## 改訂履歴

| 日付 | 内容 |
| --- | --- |
