import { describe, expect, it } from 'vitest';
import {
  DEFAULT_CONFIG,
  TICK_DT,
  computeThrow,
  freezeForCharge,
  predictTrajectory,
  throwSpeed,
} from '../src/index.ts';
import type { BallisticsWorld, HitTarget, Obstacle } from '../src/index.ts';
import { flatMap, fly, makeBall } from './helpers.ts';

const cfg = DEFAULT_CONFIG;
const SQRT_HALF = Math.SQRT1_2;

function world(obstacles: Obstacle[] = [], targets: HitTarget[] = []): BallisticsWorld {
  return { map: flatMap(obstacles), targets };
}

const dummy: HitTarget = { id: 7, x: 5, y: 0, z: 0, radius: 0.4, height: 1.6 };

describe('蓄力换算', () => {
  it('初速度随蓄力线性变化并在两端封顶', () => {
    expect(throwSpeed(0, cfg)).toBe(12);
    expect(throwSpeed(0.5, cfg)).toBe(19);
    expect(throwSpeed(1, cfg)).toBe(26);
    expect(throwSpeed(-1, cfg)).toBe(12);
    expect(throwSpeed(5, cfg)).toBe(26);
  });

  it('冻结值随蓄力从 30 到 50', () => {
    expect(freezeForCharge(0, cfg)).toBe(30);
    expect(freezeForCharge(1, cfg)).toBe(50);
  });
});

describe('出手', () => {
  it('朝向为 0 时向 -Z 扔出，并带有上抬角', () => {
    const t = computeThrow(0, 0, 0, 0, 0, 0, cfg);
    expect(t.vx).toBeCloseTo(0, 9);
    expect(t.vz).toBeLessThan(0);
    expect(t.vy).toBeGreaterThan(0);
    expect(Math.hypot(t.vx, t.vy, t.vz)).toBeCloseTo(12, 9);
    expect(t.x).toBeCloseTo(cfg.throwSide, 9);
    expect(t.y).toBeCloseTo(cfg.throwHeight, 9);
    expect(t.z).toBeCloseTo(-cfg.throwForward, 9);
  });
});

describe('飞行', () => {
  it('满蓄力 45 度的平地射程约 34 米', () => {
    const v = cfg.throwSpeedMax * SQRT_HALF;
    const hit = fly(makeBall({ y: 0.2, vx: v, vy: v }), world());
    expect(hit.kind).toBe('ground');
    expect(hit.x).toBeGreaterThan(32);
    expect(hit.x).toBeLessThan(35);
  });

  it('轻投 45 度的平地射程约 7 米', () => {
    const v = cfg.throwSpeedMin * SQRT_HALF;
    const hit = fly(makeBall({ y: 0.2, vx: v, vy: v }), world());
    expect(hit.kind).toBe('ground');
    expect(hit.x).toBeGreaterThan(6);
    expect(hit.x).toBeLessThan(8);
  });

  it('命中靶子并报告靶子编号', () => {
    const hit = fly(makeBall({ vx: 20 }), world([], [dummy]));
    expect(hit.kind).toBe('target');
    expect(hit.targetId).toBe(7);
    expect(hit.x).toBeLessThan(5);
  });

  it('不会命中投掷者自己', () => {
    const self: HitTarget = { ...dummy, id: 0, x: 0.3 };
    const hit = fly(makeBall({ ownerId: 0, vx: 20 }), world([], [self]));
    expect(hit.kind).toBe('ground');
  });

  it('从靶子头顶飞过时不算命中', () => {
    const hit = fly(makeBall({ y: 3, vx: 26 }), world([], [dummy]));
    expect(hit.kind).toBe('ground');
  });

  it('被障碍物挡住，靶子在掩体后不会被打到', () => {
    const wall: Obstacle = { kind: 'box', cx: 3, cz: 0, hx: 0.3, hz: 2, y0: 0, height: 2 };
    const hit = fly(makeBall({ vx: 20 }), world([wall], [dummy]));
    expect(hit.kind).toBe('obstacle');
    expect(hit.x).toBeLessThan(3);
  });

  it('最高速度下也不会穿过很薄的墙', () => {
    const thin: Obstacle = { kind: 'box', cx: 5, cz: 0, hx: 0.1, hz: 3, y0: 0, height: 3 };
    for (let offset = 0; offset < 1; offset += 0.07) {
      const hit = fly(makeBall({ x: offset, vx: cfg.throwSpeedMax }), world([thin]));
      expect(hit.kind).toBe('obstacle');
      expect(hit.x).toBeLessThan(5);
    }
  });

  it('被圆柱形的树干挡住', () => {
    const trunk: Obstacle = { kind: 'cylinder', cx: 4, cz: 0, radius: 0.35, y0: 0, height: 5 };
    expect(fly(makeBall({ vx: 20 }), world([trunk])).kind).toBe('obstacle');
    expect(fly(makeBall({ z: 1, vx: 20 }), world([trunk])).kind).toBe('ground');
  });

  it('飞出地图边界时结束', () => {
    const hit = fly(makeBall({ x: 95, y: 5, vx: 26, vy: 10 }), world());
    expect(hit.kind).toBe('ground');
    expect(hit.x).toBeLessThan(101);
  });
});

describe('轨迹预览', () => {
  it('与实际飞行的落点完全一致', () => {
    const w = world([], [dummy]);
    const spec = computeThrow(0, 0, 0, -Math.PI / 2, 0.1, 0.7, cfg);
    const traj = predictTrajectory(spec, w, cfg, TICK_DT);
    const hit = fly(makeBall({ ...spec, ownerId: -1 }), w);
    expect(traj.hit).toEqual(hit);
    const last = traj.points.at(-1)!;
    expect(last.x).toBe(hit.x);
    expect(last.y).toBe(hit.y);
    expect(last.z).toBe(hit.z);
  });

  it('重复计算结果相同', () => {
    const w = world();
    const spec = computeThrow(1, 0, 2, 0.8, 0.3, 1, cfg);
    expect(predictTrajectory(spec, w, cfg, TICK_DT)).toEqual(predictTrajectory(spec, w, cfg, TICK_DT));
  });
});
