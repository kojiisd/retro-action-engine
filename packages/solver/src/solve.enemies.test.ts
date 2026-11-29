// Enemies in the solver (ADR-0022): the solved room's enemies are left out, so a room is solved
// as its terrain alone. Names and values are fictional test data.
import {
  type CombatRules,
  type EnemyDef,
  FX_ONE,
  type PackRuntime,
} from '@retro-action-engine/core';
import { describe, expect, it } from 'vitest';
import { solveRoom } from './solve';
import { emptyRows, fill, roomRuntime, START } from './test-support';

const T = 16;

// An enemy that stands still; touching it knocks the body back.
const BLOCKER: EnemyDef = {
  id: 'blocker',
  hp: 2,
  damage: 1,
  collider: { w: 12 * FX_ONE, h: 16 * FX_ONE, ox: -6 * FX_ONE, oy: -16 * FX_ONE },
  sprite: { atlas: 'e', animations: { idle: { frames: [{ frame: 'f', ticks: 1 }], loop: true } } },
  behavior: {
    initial: 'stand',
    states: { stand: { actions: [{ type: 'idle' }], transitions: [] } },
  },
};
const COMBAT: CombatRules = {
  swordDamage: 1,
  player: { invulnTicks: 30, stunTicks: 10, knockback: { x: 2 * FX_ONE, y: 2 * FX_ONE } },
  enemy: { invulnTicks: 8, stunTicks: 8, knockback: { x: FX_ONE, y: FX_ONE } },
};

function withEnemy(runtime: PackRuntime, col: number, row: number): PackRuntime {
  const room = runtime.rooms.room;
  if (room === undefined) throw new Error('no room');
  return {
    ...runtime,
    enemies: { blocker: BLOCKER },
    rules: { ...runtime.rules, combat: COMBAT },
    rooms: {
      room: {
        ...room,
        enemies: [
          {
            enemyId: 'blocker',
            x: (col * T + T / 2) * FX_ONE,
            y: (row + 1) * T * FX_ONE,
            facing: -1,
          },
        ],
      },
    },
  };
}

describe('solveRoom: enemies (ADR-0022)', () => {
  it('solves the room as if its enemies were not there', () => {
    // A floor and a low step; the enemy stands in the way on the floor.
    const rows = emptyRows(14, 6);
    fill(rows, '#', 0, 13, 5);
    fill(rows, '#', 10, 13, 4);
    const base = roomRuntime({ rows, tileSize: T, spawn: [1, 4] });
    const solve = (runtime: PackRuntime) =>
      solveRoom(runtime, { ...START, feelProfile: 'retro' }).scopes.map((s) => s.footholds);
    expect(solve(withEnemy(base, 5, 4))).toEqual(solve(base));
  });
});
