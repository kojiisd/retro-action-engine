import type { Fx } from '../fx/fx';
import type { ColliderFx } from '../world/entity-store';
import type { FeelMotion, FeelProfile } from './feel';
import type { InputDefaults } from './input-bindings';
import type { TileClass } from './tile';

/** One animation of a sprite (docs/pack-spec.md 4.1). Core advances it tick by tick. */
export interface AnimationDef {
  readonly frames: ReadonlyArray<{
    readonly frame: string;
    readonly ticks: number;
    /**
     * Attack hitbox on this frame (ADR-0017), from the feet center, for a character facing
     * right; mirrored when facing left. Fx.
     */
    readonly hitbox?: { readonly x: Fx; readonly y: Fx; readonly w: Fx; readonly h: Fx };
  }>;
  readonly loop: boolean;
}

export interface SpriteDef {
  /** Atlas key (`files.atlases` in pack.json). */
  readonly atlas: string;
  /**
   * By name. Core picks `idle`, `run`, `jump` and `fall` from the movement state; a missing one
   * falls back to `idle`.
   */
  readonly animations: Readonly<Record<string, AnimationDef>>;
}

/**
 * The part of `PackRuntime` (docs/architecture.md 6) that core reads. `pack` builds it; core
 * tests build it inline. Enemies, items, gimmicks and camera are added with the systems that
 * use them.
 */
export interface CharacterDef {
  readonly id: string;
  /** Display name (`@strings:` keys come with M3). */
  readonly name?: string;
  /** e.g. `move:swim`. Core only does set operations on them (ADR-0007). */
  readonly abilityTags: readonly string[];
  readonly collider: ColliderFx;
  readonly feelOverrides?: Partial<FeelMotion>;
  /** How it is drawn. Without it, the character has no sprite in the render snapshot. */
  readonly sprite?: SpriteDef;
  /** Required for every party member when `rules.hp` is set (ADR-0016). */
  readonly hp?: { readonly max: number };
}

export interface PartyRules {
  readonly members: readonly string[];
  readonly switch: {
    /** `atPoints` needs zones (M3); until then it behaves like `never`. */
    readonly mode: 'anywhere' | 'atPoints' | 'never';
    readonly cooldownTicks: number;
    readonly requireGrounded: boolean;
    /** Position after a switch: the same position, or the room's entry spawn. */
    readonly placement: 'same' | 'spawn';
  };
}

/**
 * HP rules (ADR-0007, ADR-0016, ADR-0028). Without them there is no HP. HP is kept per character
 * (a shared HP is not made, ADR-0028).
 */
export interface HpRules {
  readonly scope: 'perCharacter';
  /** When the active character's HP reaches 0. */
  readonly onDeath: 'switchToAlive' | 'respawnAtSavePoint' | 'gameOver';
  /**
   * When no member is left with `switchToAlive`: back at the save point last touched (else where
   * the party entered the room, ADR-0027), or the game is over (ADR-0028).
   */
  readonly onAllDown: 'respawnAtSavePoint' | 'gameOver';
  /** The going-down effect (ADR-0025). Without it the switch or the restart comes at once. */
  readonly down?: DownRules;
}

/** `rules.hp.down` (ADR-0025): ticks for the phases, Fx per tick for the soul. */
export interface DownRules {
  readonly blinkTicks: number;
  readonly fallTicks: number;
  readonly soul?: {
    readonly atlas: string;
    readonly frames: ReadonlyArray<{ readonly frame: string; readonly ticks: number }>;
    readonly riseSpeed: Fx;
  };
}

/** One kind of HP-draining tile (ADR-0016). */
export interface HazardDef {
  readonly damage: number;
  readonly intervalTicks: number;
  /** The first entry whose tags the active character has (any of them) replaces the values. */
  readonly byTag?: ReadonlyArray<{
    readonly anyTag: readonly string[];
    readonly damage?: number;
    readonly intervalTicks?: number;
  }>;
}

export interface RulesDef {
  readonly party: PartyRules;
  readonly hp?: HpRules;
  /** By name (a tile's `hazard`). Needs `hp`. */
  readonly hazards?: Readonly<Record<string, HazardDef>>;
  /** Whose tags the tag conditions of gimmicks and exits look at (ADR-0021). Absent: `active`. */
  readonly gating?: { readonly subject: 'active' | 'anyInParty' };
  /** ADR-0022 (M3-4). Needed by packs with enemies. */
  readonly combat?: CombatRules;
  /** What beaten enemies drop (ADR-0024). Needed by packs with enemy `drops`. */
  readonly drops?: DropRules;
  /** Saves (ADR-0027): slots and autosave. Filled by `pack`; core does not use it. */
  readonly save?: {
    readonly slots: number;
    readonly autosave: { readonly onRoomTransition: boolean };
  };
}

/** `rules.drops` (ADR-0024): Fx per tick, Fx for the box, ticks for the times. */
export interface DropRules {
  readonly gravity: Fx;
  readonly maxFallSpeed: Fx;
  readonly box: { readonly w: Fx; readonly h: Fx };
  readonly lifetimeTicks: number;
  /** The last ticks of the lifetime, when it blinks. */
  readonly blinkTicks: number;
}

/** An item (docs/pack-spec.md 4.3, ADR-0021). The inventory is shared by the party. */
export interface ItemDef {
  readonly id: string;
  /** Display name (`@strings:` keys allowed); core does not use it. */
  readonly name?: string;
  readonly kind: 'key' | 'consumable' | 'equipment' | 'upgrade';
  /** Ability tags every member has while the party holds one or more. */
  readonly grants?: readonly string[];
  /** The most the party can hold. */
  readonly stack: number;
  readonly sprite?: { readonly atlas: string; readonly frame: string };
  /** While held, the map shows the screens not visited too, in every room (ADR-0020, M3-6b). */
  readonly revealsMap?: boolean;
  /**
   * HP the active character gains on picking it up (ADR-0024). Such an item is used at once and
   * never held.
   */
  readonly heal?: number;
  /**
   * Used from the menu, it takes the party back to the save point last touched (ADR-0030). It is
   * never used up.
   */
  readonly returnsToSavePoint?: boolean;
}

/** One step of an enemy's state (ADR-0005, ADR-0022). Speeds in Fx per tick, distances in px. */
export type BehaviorAction =
  | { readonly type: 'idle' }
  | { readonly type: 'patrol'; readonly speed: Fx }
  | { readonly type: 'turnAtEdge' }
  | { readonly type: 'turnAtWall' }
  /** `axis: 'both'` (ADR-0024) also moves up and down: for enemies that do not fall. */
  | {
      readonly type: 'chase';
      readonly speed: Fx;
      readonly range: number;
      readonly axis?: 'x' | 'both';
    }
  | { readonly type: 'faceTarget' }
  | { readonly type: 'setAnim'; readonly name: string }
  // ADR-0024 (M3-4b)
  | { readonly type: 'flee'; readonly speed: Fx; readonly range: number }
  | { readonly type: 'jumpEvery'; readonly ticks: number; readonly velocity: Fx }
  | { readonly type: 'bounce'; readonly velocity: Fx }
  /** `table`: one period, -256..256 for -1..1 times `amplitude`. Adds to the vertical speed. */
  | {
      readonly type: 'sineFloat';
      readonly amplitude: Fx;
      readonly periodTicks: number;
      readonly table: readonly number[];
    }
  /** Fires a named event of `events.json`, on the tick the state is entered. */
  | { readonly type: 'emit'; readonly event: string }
  /** ADR-0026: a projectile every `ticks` of the state, ahead or towards the player. */
  | {
      readonly type: 'shootEvery';
      readonly ticks: number;
      readonly projectile: string;
      readonly direction: 'facing' | 'player';
    };

/** When an enemy moves to another state (ADR-0005, ADR-0022). */
export type BehaviorCondition =
  | { readonly type: 'always' }
  | { readonly type: 'playerWithin'; readonly px: number }
  | { readonly type: 'playerBeyond'; readonly px: number }
  | { readonly type: 'timer'; readonly ticks: number }
  | { readonly type: 'onGround' }
  | { readonly type: 'touchingWall' }
  | { readonly type: 'hit' }
  /** HP below `permille` thousandths of the maximum. */
  | { readonly type: 'hpBelow'; readonly permille: number }
  /** ADR-0024: a flag equals a value, compared as event conditions do (ADR-0021). */
  | { readonly type: 'flag'; readonly key: string; readonly equals: boolean | number }
  | { readonly type: 'not'; readonly condition: BehaviorCondition }
  | { readonly type: 'all'; readonly conditions: readonly BehaviorCondition[] }
  | { readonly type: 'any'; readonly conditions: readonly BehaviorCondition[] };

/** An enemy's state machine (ADR-0005). */
export interface BehaviorSpec {
  readonly initial: string;
  readonly states: Readonly<
    Record<
      string,
      {
        readonly actions: readonly BehaviorAction[];
        readonly transitions: ReadonlyArray<{
          readonly when: BehaviorCondition;
          readonly to: string;
        }>;
      }
    >
  >;
}

/** An enemy (docs/pack-spec.md 4.2, ADR-0022). */
export interface EnemyDef {
  readonly id: string;
  readonly hp: number;
  /** HP the active character loses on touching it. */
  readonly damage: number;
  readonly collider: { readonly w: Fx; readonly h: Fx; readonly ox: Fx; readonly oy: Fx };
  /** `idle` is required; `setAnim` picks others. */
  readonly sprite: SpriteDef;
  readonly behavior: BehaviorSpec;
  /** Falls with this gravity, Fx per tick; without it the enemy does not fall. */
  readonly fall?: { readonly gravity: Fx; readonly maxFallSpeed: Fx };
  /**
   * Tried in order when beaten (ADR-0024); the first that comes up is dropped. `chance` out of
   * 65536.
   */
  readonly drops?: ReadonlyArray<{ readonly itemId: string; readonly chance: number }>;
  /** Shown at its feet when beaten, once through (ADR-0022 revision); none: it just vanishes. */
  readonly defeatEffect?: {
    readonly atlas: string;
    readonly frames: ReadonlyArray<{ readonly frame: string; readonly ticks: number }>;
  };
}

/** A projectile (`enemies.json` `projectiles`, ADR-0026): Fx per tick and Fx for the box. */
export interface ProjectileDef {
  readonly id: string;
  readonly speed: Fx;
  /** HP the active character loses when it is hit. */
  readonly damage: number;
  /** Centered on the projectile. */
  readonly box: { readonly w: Fx; readonly h: Fx };
  readonly lifetimeTicks: number;
  readonly sprite: {
    readonly atlas: string;
    readonly frames: ReadonlyArray<{ readonly frame: string; readonly ticks: number }>;
  };
}

/** An enemy placed in a room (`entities` layer, class `enemy`): its feet, Fx. */
export interface EnemyPlacement {
  readonly enemyId: string;
  readonly x: Fx;
  readonly y: Fx;
  /** -1 left, 1 right. */
  readonly facing: number;
}

/** Being hit (ADR-0022): Fx per tick for the knockback, ticks for the rest. */
export interface HurtRules {
  readonly invulnTicks: number;
  readonly stunTicks: number;
  readonly knockback: { readonly x: Fx; readonly y: Fx };
}

/** `rules.combat` (ADR-0022). */
export interface CombatRules {
  readonly swordDamage: number;
  readonly player: HurtRules;
  readonly enemy: HurtRules;
}

/** A gimmick placed in a room (docs/pack-spec.md 4.4, 5.4, ADR-0021). */
export interface GimmickPlacement {
  /** The Tiled object id: stable within the room. */
  readonly objectId: number;
  /** `savePoint`: heals, marks where to come back, and offers to save (ADR-0027). */
  readonly type: 'pickup' | 'breakable' | 'switch' | 'gate' | 'savePoint';
  /** Top-left and size, Fx. Tile-aligned for `breakable` and `gate`. */
  readonly rect: { readonly x: Fx; readonly y: Fx; readonly w: Fx; readonly h: Fx };
  /**
   * The flag that holds its state: picked up (`pickup`), broken (`breakable`), pressed
   * (`switch`, its `setsFlag`), open (`gate`, its `requiresFlag`).
   */
  readonly flag: string;
  /** `pickup`: what and how many. */
  readonly itemId?: string;
  readonly count?: number;
  /** `breakable`: who can break it (by the gating subject's tags). */
  readonly requiresAnyTag?: readonly string[];
  /**
   * Drawing only: the picture (for `pickup`, `pack` puts the item's sprite here), and a pressed
   * switch's.
   */
  readonly sprite?: { readonly atlas: string; readonly frame: string };
  readonly spriteOn?: { readonly atlas: string; readonly frame: string };
  /** `savePoint`: false when touching it leaves HP as it is (ADR-0030). Absent is true. */
  readonly heals?: boolean;
}

export type EventCondition =
  | { readonly flag: string; readonly is: boolean | number }
  | { readonly hasItem: string; readonly count?: number }
  | { readonly notItem: string };

export type EventAction =
  | { readonly setFlag: string; readonly value?: boolean | number }
  | { readonly giveItem: string; readonly count?: number }
  | { readonly takeItem: string; readonly count?: number };

/** A named event (`events.json`, ADR-0024), fired by an enemy's `emit`. */
export interface NamedEvent {
  readonly conditions: readonly EventCondition[];
  readonly actions: readonly EventAction[];
}

/** An event zone (`zones` layer, class `event`; ADR-0021). */
export interface EventZone {
  readonly objectId: number;
  readonly rect: { readonly x: Fx; readonly y: Fx; readonly w: Fx; readonly h: Fx };
  readonly trigger: 'onZoneEnter' | 'onZoneExit';
  readonly conditions: readonly EventCondition[];
  readonly actions: readonly EventAction[];
}

/** A tile layer for drawing only (`bg`, `main`, `fg`). Core never reads it. */
export interface RenderLayerData {
  readonly name: string;
  /** Tileset key. */
  readonly tileset: string;
  /** Tile index in the tileset per cell, rows of `widthTiles`; -1 is empty. */
  readonly data: ReadonlyArray<ReadonlyArray<number>>;
}

/** A way out of a room (ADR-0018). */
export interface ExitDef {
  /** `edge`: on the room's border; `door`: `up` on the ground; `warp`: on touch. */
  readonly kind: 'edge' | 'door' | 'warp';
  /** Top-left and size, Fx. */
  readonly rect: { readonly x: Fx; readonly y: Fx; readonly w: Fx; readonly h: Fx };
  readonly toRoomId: string;
  readonly spawnId: string;
  readonly effect: 'cut' | 'fade';
  /** Only a character with one of these effective tags can go through. */
  readonly requiresAnyTag?: readonly string[];
  /** Closed until this flag is set (ADR-0021). */
  readonly requiresFlag?: string;
}

/** Scroll camera (ADR-0009). Values in px. */
export interface ScrollCameraDef {
  readonly deadzone: { readonly w: number; readonly h: number };
  readonly lookahead: { readonly x: number; readonly y: number };
  /** Each tick the camera moves by (target - now) / 2^lerpShift, toward zero; 0 is at once. */
  readonly lerpShift: number;
  readonly lockY: boolean;
  /** `grounded`: vertical follows on the ground only, and in the air out of the deadzone. */
  readonly followY: 'always' | 'grounded';
}

/** Screen-by-screen camera (ADR-0009). */
export interface ScreenFlipCameraDef {
  readonly transition: 'cut' | 'scroll';
  readonly transitionTicks: number;
  /** Stop the simulation (and drop the input) while the camera scrolls to the next screen. */
  readonly pauseSimulation: boolean;
  /** How far past a screen's edge (px) the followed point goes before the screen changes. */
  readonly triggerInsetPx: number;
}

/** `camera.json` (ADR-0009). */
export interface CameraDef {
  readonly mode: 'scroll' | 'screenFlip';
  readonly scroll?: ScrollCameraDef;
  readonly screenFlip?: ScreenFlipCameraDef;
  /** Margin around the view within which enemies and gimmicks are active (M3-4). */
  readonly activationMarginPx: number;
}

/** How rooms change (ADR-0018): `camera.json`'s `roomTransition`. */
export interface RoomTransitionDef {
  readonly effect: 'cut' | 'fade';
  /** Ticks the simulation stops for (fade: half dark, half light). */
  readonly lockTicks: number;
}

export interface RoomData {
  readonly id: string;
  readonly widthTiles: number;
  readonly heightTiles: number;
  /** tileClassId per tile, row-major. */
  readonly collision: Uint16Array;
  readonly tileClasses: readonly TileClass[];
  /** Bottom-center positions. */
  readonly spawns: Readonly<Record<string, { readonly x: Fx; readonly y: Fx }>>;
  /** Drawing only; `pack` fills it from the Tiled layers. */
  readonly renderLayers?: readonly RenderLayerData[];
  /** Ways out, in the order they are checked (ADR-0018). */
  readonly exits?: readonly ExitDef[];
  /** Gimmicks, in the order they are handled (ADR-0021). */
  readonly gimmicks?: readonly GimmickPlacement[];
  /** Event zones, in the order they run (ADR-0021). */
  readonly zones?: readonly EventZone[];
  /** Enemies placed in the room (ADR-0022), in the map's order. */
  readonly enemies?: readonly EnemyPlacement[];
  /** Items that return to a save point cannot be used in the room (a boss's, ADR-0030). */
  readonly returnBlocked?: boolean;
  /** The music of the room (ADR-0033): an `audio.json` `bgm` key. Silent without it. */
  readonly bgm?: string;
}

/** Images the renderer loads (`pack` resolves the paths). Core never reads them. */
export interface AssetManifest {
  /** Atlas key -> JSON Hash atlas and its image. */
  readonly atlases: Readonly<Record<string, { readonly json: string; readonly image: string }>>;
  /** Tileset key -> image, with the tile size and the number of columns in the image. */
  readonly tilesets: Readonly<
    Record<string, { readonly image: string; readonly columns: number; readonly tileCount: number }>
  >;
}

/** Screen layout (docs/pack-spec.md 3). Core reads only the play area, for the camera (M3-2). */
export interface DisplayDef {
  readonly width: number;
  readonly height: number;
  readonly hudReserve: { readonly top: number; readonly bottom: number };
  readonly orientation: 'landscape' | 'portrait' | 'any';
}

export interface PackRuntime {
  readonly id: string;
  readonly version: string;
  /** The save versions this pack reads (`pack.json` `saveCompat`, ADR-0027); core does not use it. */
  readonly saveCompat?: string;
  /** Display name. The fields from here to `assets` are filled by `pack`; core does not use them. */
  readonly name?: string;
  /** Where a new game starts. */
  readonly entry?: { readonly roomId: string; readonly spawnId: string };
  /** The feel profile a new game uses. */
  readonly feelDefault?: string;
  readonly display?: DisplayDef;
  /** Default key and gamepad bindings (docs/pack-spec.md 4.7). */
  readonly input?: InputDefaults;
  readonly assets?: AssetManifest;
  readonly tileSize: number;
  readonly rooms: Readonly<Record<string, RoomData>>;
  readonly characters: Readonly<Record<string, CharacterDef>>;
  /** Items by id, in the order of `items.json` (ADR-0021). */
  readonly items?: Readonly<Record<string, ItemDef>>;
  /** Enemies by id (ADR-0022). */
  readonly enemies?: Readonly<Record<string, EnemyDef>>;
  /** Projectiles by id (ADR-0026). */
  readonly projectiles?: Readonly<Record<string, ProjectileDef>>;
  /** Named events by name (ADR-0024). */
  readonly events?: Readonly<Record<string, NamedEvent>>;
  readonly feel: Readonly<Record<string, FeelProfile>>;
  readonly rules: RulesDef;
  /** Room changes (ADR-0018). Without it: `cut` with no stop. */
  readonly roomTransition?: RoomTransitionDef;
  /** The camera (ADR-0009). Without it, or without `display`, the view stays at 0, 0. */
  readonly camera?: CameraDef;
  /**
   * Texts by language, then key (docs/pack-spec.md 4.10). The first language is the pack's
   * default. Filled by `pack`; core does not use them.
   */
  readonly strings?: Readonly<Record<string, Readonly<Record<string, string>>>>;
  /** The menu's font and colors (ADR-0020). Without it there is no in-game menu. */
  readonly ui?: UiDef;
  /** The sounds (ADR-0033). Filled by `pack` for the renderer; core does not use them. */
  readonly audio?: AudioDef;
}

/** A sound file (ADR-0033): URLs of the same sound in the formats offered, in that order. */
export interface SoundDef {
  readonly src: readonly string[];
  /** 0 to 1; 1 when absent. */
  readonly volume?: number;
}

/** Music (ADR-0033): played over and over, from `loopEnd` back to `loopStart` (seconds). */
export interface MusicDef extends SoundDef {
  readonly loopStart?: number;
  readonly loopEnd?: number;
}

/** `audio.json` as read (docs/pack-spec.md 4.9, ADR-0033). */
export interface AudioDef {
  readonly sfx: Readonly<Record<string, SoundDef>>;
  readonly bgm: Readonly<Record<string, MusicDef>>;
  /** The effect each engine event plays (`SoundEvent` and `UiSoundEvent` names). */
  readonly events: Readonly<Record<string, string>>;
}

/** The menu's font (ADR-0020): fixed cells in one image, in reading order. */
export interface UiFontDef {
  /** URL of the image. */
  readonly image: string;
  readonly cellW: number;
  readonly cellH: number;
  /** From the top of a cell to the baseline. */
  readonly ascent: number;
  /** Each glyph's character and drawing width, in the order of the cells. */
  readonly glyphs: ReadonlyArray<readonly [string, number]>;
}

/** The menu's look (docs/pack-spec.md 4.11, ADR-0020). Colors are `#rrggbb`. */
export interface UiDef {
  readonly font: UiFontDef;
  readonly colors: {
    readonly border: string;
    readonly fill: string;
    readonly text: string;
    readonly accent: string;
    readonly dim: string;
    readonly cursor: string;
    readonly gauge: string;
    readonly gaugeBack: string;
    /** The map's colors (M3-6b). Without them the map uses text, dim, accent and cursor. */
    readonly map?: {
      readonly visited: string;
      readonly revealed: string;
      readonly here: string;
      readonly exit: string;
    };
  };
  /**
   * The title screen (ADR-0023). Without it the game starts right away. Filled by `pack`; core
   * does not use it.
   */
  readonly title?: UiTitleDef;
}

/** The title screen of a pack (ADR-0023). */
export interface UiTitleDef {
  /** The game's name (`@strings:` keys allowed), for the page title. */
  readonly name: string;
  /** The logo: one atlas frame, with its size in px (from the atlas). */
  readonly logo: {
    readonly atlas: string;
    readonly frame: string;
    readonly w: number;
    readonly h: number;
  };
  /** Where the game stands still behind the title. */
  readonly background: { readonly roomId: string; readonly spawnId: string };
}

export interface StartState {
  readonly roomId: string;
  readonly spawnId: string;
  /** Overrides `rules.party.members`. */
  readonly party?: readonly string[];
  readonly seed: number;
  readonly feelProfile: string;
  /** Where a saved game left off (ADR-0027); absent for a new game. */
  readonly progress?: Progress;
}

/**
 * What a save keeps besides where it starts (ADR-0027, ADR-0011): the party's state, items,
 * flags, the map and the save point to come back to. Plain JSON.
 */
export interface Progress {
  readonly activeIndex: number;
  /** One per member, in `party` order (empty without HP rules). */
  readonly hp: readonly number[];
  readonly inventory: Readonly<Record<string, number>>;
  readonly flags: Readonly<Record<string, boolean | number>>;
  readonly visited: Readonly<Record<string, readonly number[]>>;
  readonly respawn: { readonly roomId: string; readonly spawnId: string } | null;
}
