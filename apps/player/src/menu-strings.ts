import type { ItemCheck, SwitchCheck } from '@retro-action-engine/core';

/**
 * Text of the in-game menu (ADR-0020), drawn with the pack's pixel font: every character here
 * must be in the font (scripts/font reads this file to make it, and a test checks the sample
 * pack). Public text: changes need the owner's confirmation. The language follows the other
 * screens (`uiStrings`).
 */
export interface MenuStrings {
  readonly items: {
    readonly party: string;
    readonly items: string;
    readonly map: string;
    readonly settings: string;
    readonly close: string;
  };
  /** The one-line help under the window, for each top item. */
  readonly help: {
    readonly party: string;
    readonly items: string;
    readonly map: string;
    readonly settings: string;
    readonly close: string;
  };
  readonly hp: string;
  /** The items page with nothing held (ADR-0021). */
  readonly noItems: string;
  /** The message when the party gets an item (ADR-0021); `name` is the item's name. */
  readonly got: (name: string) => string;
  /** The title screen's items (ADR-0023; `continue` ADR-0027). */
  readonly title: { readonly continue: string; readonly start: string; readonly settings: string };
  /** The save and load windows (ADR-0027). */
  readonly save: {
    /** The save window's heading, at a save point. */
    readonly question: string;
    /** The load window's heading, from the title. */
    readonly load: string;
    readonly slot: (n: number) => string;
    readonly auto: string;
    readonly empty: string;
    /** A slot this pack cannot load. */
    readonly unusable: string;
    readonly cancel: string;
    /** The message after saving. */
    readonly done: string;
  };
  /**
   * The game over window (ADR-0028): `title` in a pack with a title screen, `restart` (a new
   * game from the entry) in one without.
   */
  readonly gameOver: {
    readonly heading: string;
    readonly continue: string;
    readonly title: string;
    readonly restart: string;
  };
  /** The help line for a party member, by what a switch to them would do now. */
  readonly switch: Readonly<Record<SwitchCheck, string>>;
  /** The help line for an item in the items list, by whether it can be used now (ADR-0030). */
  readonly use: Readonly<Record<ItemCheck, string>>;
}

const JA: MenuStrings = {
  items: {
    party: 'パーティ',
    items: 'もちもの',
    map: 'ちず',
    settings: 'せってい',
    close: 'とじる',
  },
  help: {
    party: 'なかまを みる・こうたい する',
    items: 'もっている ものを みる・つかう',
    map: 'いま いる へやの ちず',
    settings: 'そうさや がめんを かえる',
    close: 'ゲームに もどる',
  },
  hp: 'HP',
  noItems: 'なにも もって いない',
  got: (name) => `${name} を てにいれた`,
  title: { continue: 'つづきから', start: 'はじめる', settings: 'せってい' },
  save: {
    question: 'どこに セーブ しますか',
    load: 'どれから はじめますか',
    slot: (n) => `セーブ ${n}`,
    auto: 'オート',
    empty: 'からっぽ',
    unusable: 'つかえません',
    cancel: 'やめる',
    done: 'セーブ しました',
  },
  gameOver: {
    heading: 'ゲームオーバー',
    continue: 'つづきから',
    title: 'タイトルへ',
    restart: 'はじめから',
  },
  switch: {
    ok: 'えらぶと こうたい します',
    active: 'いま うごかして います',
    down: 'たおれて います',
    never: 'こうたい できません',
    airborne: 'じめんで こうたい できます',
    cooldown: 'すこし まって ください',
  },
  use: {
    ok: 'えらぶと つかいます',
    noUse: 'みる だけの ものです',
    notHeld: 'もって いません',
    noSavePoint: 'セーブポイントに ふれると つかえます',
    blocked: 'ここでは つかえません',
    busy: 'いまは つかえません',
  },
};

const EN: MenuStrings = {
  items: { party: 'Party', items: 'Items', map: 'Map', settings: 'Settings', close: 'Close' },
  help: {
    party: 'See the party and switch',
    items: 'See and use what you carry',
    map: 'Map of this room',
    settings: 'Controls and display',
    close: 'Back to the game',
  },
  hp: 'HP',
  noItems: 'Nothing yet',
  got: (name) => `Got the ${name}`,
  title: { continue: 'Continue', start: 'Start', settings: 'Settings' },
  save: {
    question: 'Save to which slot?',
    load: 'Continue from which save?',
    slot: (n) => `Slot ${n}`,
    auto: 'Auto',
    empty: 'Empty',
    unusable: 'Cannot load',
    cancel: 'Cancel',
    done: 'Saved',
  },
  gameOver: {
    heading: 'GAME OVER',
    continue: 'Continue',
    title: 'Back to title',
    restart: 'Start over',
  },
  switch: {
    ok: 'Select to switch',
    active: 'In control now',
    down: 'Knocked out',
    never: 'Cannot switch',
    airborne: 'Switch on the ground',
    cooldown: 'Wait a moment',
  },
  use: {
    ok: 'Select to use',
    noUse: 'Only to look at',
    notHeld: 'Not carried',
    noSavePoint: 'Touch a save point first',
    blocked: 'Cannot use it here',
    busy: 'Cannot use it now',
  },
};

export const MENU_STRINGS = { ja: JA, en: EN } as const;

/** The menu text in the language of the other screens. */
export function menuStrings(lang: 'ja' | 'en'): MenuStrings {
  return MENU_STRINGS[lang];
}
