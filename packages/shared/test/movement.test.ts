import { describe, expect, it } from 'vitest';
import { DEFAULT_CONFIG, RANGE_MAP, TICK_DT, createPlayerState, stepPlayer } from '../src/index.ts';
import type { PlayerInput, PlayerState } from '../src/index.ts';
import { makeInput, run } from './helpers.ts';

const cfg = DEFAULT_CONFIG;
const map = RANGE_MAP;
/** 出生点的朝向：面向 +X */
const EAST = map.spawn.yaw;
const WEST = Math.PI / 2;

function spawnAt(x: number, z: number, ammo = 0): PlayerState {
  return { ...createPlayerState(map, ammo), x, z, y: map.heightAt(x, z) };
}

describe('移动', () => {
  it('在雪地上加速到设定的移动速度，并朝视线方向前进', () => {
    const { state } = run(createPlayerState(map), makeInput(EAST, { moveZ: 1 }), 60, map);
    expect(Math.hypot(state.vx, state.vz)).toBeCloseTo(cfg.moveSpeed, 5);
    expect(state.x).toBeGreaterThan(map.spawn.x + 8);
    expect(state.z).toBeCloseTo(map.spawn.z, 5);
  });

  it('向右平移时朝视线的右手方向移动', () => {
    const { state } = run(createPlayerState(map), makeInput(EAST, { moveX: 1 }), 30, map);
    expect(state.z).toBeGreaterThan(map.spawn.z + 3);
    expect(state.x).toBeCloseTo(map.spawn.x, 5);
  });

  it('斜向移动不会比直线更快', () => {
    const { state } = run(createPlayerState(map), makeInput(EAST, { moveX: 1, moveZ: 1 }), 30, map);
    expect(Math.hypot(state.vx, state.vz)).toBeCloseTo(cfg.moveSpeed, 5);
  });

  it('冰面上加速明显变慢', () => {
    const { state } = run(spawnAt(-3, 10), makeInput(EAST, { moveZ: 1 }), 3, map);
    expect(Math.hypot(state.vx, state.vz)).toBeLessThan(1);
  });

  it('被方块挡住而不会穿进去', () => {
    const { state } = run(spawnAt(-15, 4), makeInput(EAST, { moveZ: 1 }), 90, map);
    expect(state.x).toBeLessThanOrEqual(-13 + 1e-6);
    expect(state.x).toBeGreaterThan(-13.1);
  });

  it('斜着撞上方块时沿表面滑动', () => {
    const { state } = run(spawnAt(-15, 4), makeInput(EAST, { moveX: 1, moveZ: 1 }), 30, map);
    expect(state.z).toBeGreaterThan(4.5);
  });

  it('不会走出地图边界', () => {
    const { state } = run(createPlayerState(map), makeInput(WEST, { moveZ: 1 }), 150, map);
    expect(state.x).toBeCloseTo(-map.halfX + cfg.playerRadius, 5);
  });
});

describe('搓雪', () => {
  it('每 0.8 秒得到一个雪球', () => {
    const scoop = makeInput(EAST, { scoop: true });
    const before = run(createPlayerState(map), scoop, 23, map);
    expect(before.state.ammo).toBe(0);
    const after = run(before.state, scoop, 1, map);
    expect(after.state.ammo).toBe(1);
    expect(after.events[0]!.scooped).toBe(true);
    expect(after.state.action).toBe('scooping');
  });

  it('不会超过携带上限', () => {
    const { state } = run(createPlayerState(map), makeInput(EAST, { scoop: true }), 200, map);
    expect(state.ammo).toBe(cfg.maxAmmo);
    expect(state.action).toBe('normal');
  });

  it('搓雪时移动速度减半', () => {
    const { state } = run(createPlayerState(map), makeInput(EAST, { scoop: true, moveZ: 1 }), 20, map);
    expect(Math.hypot(state.vx, state.vz)).toBeCloseTo(cfg.moveSpeed * cfg.scoopMoveMult, 5);
  });

  it('雪堆旁速度翻倍', () => {
    const { state } = run(spawnAt(-12, -4), makeInput(EAST, { scoop: true }), 12, map);
    expect(state.ammo).toBe(1);
  });

  it('冰面和硬地上不能搓雪', () => {
    const scoop = makeInput(EAST, { scoop: true });
    expect(run(spawnAt(-3, 10), scoop, 60, map).state.ammo).toBe(0);
    expect(run(spawnAt(-24, 11), scoop, 60, map).state.ammo).toBe(0);
  });

  it('搓雪时不能蓄力', () => {
    const { state } = run(spawnAt(-18, 0, 2), makeInput(EAST, { scoop: true, charge: true }), 10, map);
    expect(state.charging).toBe(false);
    expect(state.ammo).toBe(2);
  });
});

describe('投掷', () => {
  const hold = makeInput(EAST, { charge: true });
  const idle = makeInput(EAST);

  it('松开时扔出雪球，蓄力比例与按住时长成正比', () => {
    const charged = run(spawnAt(-18, 0, 1), hold, 16, map);
    expect(charged.state.charging).toBe(true);
    const released = run(charged.state, idle, 1, map);
    const thrown = released.events[0]!.thrown;
    expect(thrown).not.toBeNull();
    expect(thrown!.charge).toBeCloseTo(0.5, 5);
    expect(Math.hypot(thrown!.vx, thrown!.vy, thrown!.vz)).toBeCloseTo(19, 4);
    expect(thrown!.vx).toBeGreaterThan(0);
    expect(released.state.ammo).toBe(0);
  });

  it('蓄力在 1 秒封顶', () => {
    const charged = run(spawnAt(-18, 0, 1), hold, 90, map);
    const thrown = run(charged.state, idle, 1, map).events[0]!.thrown;
    expect(thrown!.charge).toBe(1);
  });

  it('没有雪球时不能投掷', () => {
    const charged = run(spawnAt(-18, 0, 0), hold, 10, map);
    expect(charged.state.charging).toBe(false);
    expect(run(charged.state, idle, 1, map).events[0]!.thrown).toBeNull();
  });

  it('两次投掷之间有间隔', () => {
    const quickThrow = (s: PlayerState) => {
      const a = run(s, hold, 1, map);
      return run(a.state, idle, 1, map);
    };
    const first = quickThrow(spawnAt(-18, 0, 3));
    expect(first.events[0]!.thrown).not.toBeNull();
    const tooSoon = quickThrow(first.state);
    expect(tooSoon.events[0]!.thrown).toBeNull();
    expect(tooSoon.state.ammo).toBe(2);
    const waited = run(tooSoon.state, idle, 15, map);
    const second = quickThrow(waited.state);
    expect(second.events[0]!.thrown).not.toBeNull();
    expect(second.state.ammo).toBe(1);
  });
});

describe('扑倒闪避', () => {
  const dodge = makeInput(EAST, { dodge: true, moveZ: 1 });
  const idle = makeInput(EAST);

  it('在 0.4 秒内扑出约 4 米，然后进入起身动作', () => {
    const r = run(createPlayerState(map), dodge, 12, map);
    expect(r.state.x).toBeCloseTo(map.spawn.x + cfg.dodgeDistance, 3);
    expect(r.state.action).toBe('recovering');
    expect(r.events.filter((e) => e.dodged).length).toBe(1);
    const up = run(r.state, idle, 8, map);
    expect(up.state.action).toBe('normal');
  });

  it('冷却期间不能再次闪避，冷却结束后可以', () => {
    const first = run(createPlayerState(map), dodge, 12, map);
    const rest = run(first.state, idle, 10, map);
    const early = run(rest.state, dodge, 1, map);
    expect(early.events[0]!.dodged).toBe(false);
    const cooled = run(early.state, idle, 95, map);
    const again = run(cooled.state, dodge, 1, map);
    expect(again.events[0]!.dodged).toBe(true);
  });

  it('闪避会打断蓄力且不扔出雪球', () => {
    const charged = run(spawnAt(-18, 0, 2), makeInput(EAST, { charge: true }), 10, map);
    const r = run(charged.state, makeInput(EAST, { dodge: true }), 1, map);
    expect(r.state.charging).toBe(false);
    expect(r.events[0]!.thrown).toBeNull();
    expect(r.state.ammo).toBe(2);
  });
});

describe('确定性', () => {
  it('不修改传入的状态', () => {
    const prev = Object.freeze(createPlayerState(map, 3));
    const input = makeInput(EAST, { moveZ: 1, charge: true });
    expect(() => stepPlayer(prev, input, map, cfg, TICK_DT)).not.toThrow();
    expect(prev.x).toBe(map.spawn.x);
  });

  it('相同的输入序列得到完全相同的结果', () => {
    const script = (): PlayerInput[] => {
      let seed = 12345;
      const rnd = () => {
        seed = (seed * 1103515245 + 12345) % 2147483648;
        return seed / 2147483648;
      };
      // 按键保持一段时间再变化，像真人操作那样，才能搓出雪球并扔出去
      const inputs: PlayerInput[] = [];
      while (inputs.length < 1800) {
        const hold = 10 + Math.floor(rnd() * 40);
        const buttons = {
          moveX: rnd() * 2 - 1,
          moveZ: rnd() * 2 - 1,
          scoop: rnd() < 0.4,
          charge: rnd() < 0.5,
          dodge: rnd() < 0.1,
          interact: false,
          build: false,
        };
        for (let i = 0; i < hold; i++) {
          inputs.push({ seq: inputs.length, yaw: rnd() * Math.PI * 2, pitch: rnd() - 0.5, ...buttons });
        }
      }
      return inputs;
    };
    const play = () => {
      let s = createPlayerState(map);
      const thrown: unknown[] = [];
      for (const input of script()) {
        const r = stepPlayer(s, input, map, cfg, TICK_DT);
        s = r.state;
        if (r.events.thrown) thrown.push(r.events.thrown);
      }
      return { s, thrown };
    };
    const a = play();
    const b = play();
    expect(a).toEqual(b);
    expect(a.thrown.length).toBeGreaterThan(0);
  });
});
