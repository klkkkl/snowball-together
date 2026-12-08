import { describe, expect, it } from 'vitest';
import {
  DEFAULT_CONFIG,
  ICE_VALLEY,
  MAPS,
  PINE_TOWN,
  RANGE_MAP,
  XMAS_MARKET,
  circleBlocked,
  distanceToObstacle,
} from '../src/index.ts';
import type { MapDef } from '../src/index.ts';

const r = DEFAULT_CONFIG.playerRadius;

describe.each([RANGE_MAP, ...MAPS].map((m) => [m.name, m] as [string, MapDef]))('地图：%s', (_name, map) => {
  it('出生点都在雪地上，周围没有障碍物', () => {
    for (const s of [map.spawn, ...map.teamSpawns[0], ...map.teamSpawns[1]]) {
      expect(map.groundAt(s.x, s.z)).toBe('snow');
      expect(circleBlocked(map, s.x, s.z, r + 0.3)).toBe(false);
    }
  });

  it('障碍物都在地图范围内，并且贴着地面或悬在地面之上', () => {
    for (const o of map.obstacles) {
      expect(Math.abs(o.cx)).toBeLessThan(map.halfX);
      expect(Math.abs(o.cz)).toBeLessThan(map.halfZ);
      expect(o.y0).toBeGreaterThanOrEqual(map.heightAt(o.cx, o.cz) - 1e-9);
      expect(o.height).toBeGreaterThan(0);
    }
  });

  it('雪堆的加速范围落在可以搓雪的地面上', () => {
    for (const p of map.snowPiles) {
      expect(map.groundAt(p.x + p.radius * 0.8, p.z)).toBe('snow');
      expect(map.groundAt(p.x - p.radius * 0.8, p.z)).toBe('snow');
    }
  });

  it('大雪人的位置没有被障碍物占着，而且在基地范围之外', () => {
    map.guardians.forEach((g, team) => {
      expect(circleBlocked(map, g.x, g.z, DEFAULT_CONFIG.guardianRadius + 0.2)).toBe(false);
      for (const base of map.bases) {
        expect(Math.hypot(g.x - base.x, g.z - base.z)).toBeGreaterThan(base.radius + DEFAULT_CONFIG.guardianRadius);
      }
      // 在自己这半边
      expect(Math.sign(g.x)).toBe(team === 0 ? -1 : 1);
    });
  });
});

describe.each(MAPS.map((m) => [m.name, m] as [string, MapDef]))('对战地图：%s', (_name, map) => {
  it('地形和地面类型左右镜像', () => {
    for (let x = 0.5; x < map.halfX; x += 1.7) {
      for (let z = -map.halfZ + 0.5; z < map.halfZ; z += 1.3) {
        expect(map.heightAt(-x, z)).toBe(map.heightAt(x, z));
        expect(map.groundAt(-x, z)).toBe(map.groundAt(x, z));
      }
    }
  });

  it('障碍物、出生点、基地、道具刷新点、大雪人都左右镜像', () => {
    const key = (o: { cx: number; cz: number; look?: string }) =>
      `${o.look}:${Math.abs(o.cx).toFixed(2)}:${o.cz.toFixed(2)}`;
    const left = map.obstacles.filter((o) => o.cx < 0).map(key).sort();
    const right = map.obstacles.filter((o) => o.cx > 0).map(key).sort();
    expect(left.length).toBeGreaterThan(20);
    expect(right).toEqual(left);
    expect(map.teamSpawns[1].map((s) => [-s.x, s.z])).toEqual(map.teamSpawns[0].map((s) => [s.x, s.z]));
    expect(map.bases[1]).toEqual({ ...map.bases[0], x: -map.bases[0].x });
    expect(map.guardians[1]).toEqual({ x: -map.guardians[0].x, z: map.guardians[0].z });
    const points = (side: number) =>
      map.itemSpawns
        .filter((p) => Math.sign(p.x) === side)
        .map((p) => `${Math.abs(p.x)}:${p.z}`)
        .sort();
    expect(points(1)).toEqual(points(-1));
  });

  it('挡人的障碍物互不重叠', () => {
    const solid = map.obstacles.filter((o) => !o.ballOnly);
    for (let i = 0; i < solid.length; i++) {
      for (let j = i + 1; j < solid.length; j++) {
        const a = solid[i]!;
        const b = solid[j]!;
        let gap: number;
        if (a.kind === 'box' && b.kind === 'box') {
          gap = Math.max(Math.abs(a.cx - b.cx) - a.hx - b.hx, Math.abs(a.cz - b.cz) - a.hz - b.hz);
        } else if (a.kind === 'cylinder') {
          gap = distanceToObstacle(b, a.cx, a.cz) - a.radius;
        } else {
          gap = distanceToObstacle(a, b.cx, b.cz) - (b.kind === 'cylinder' ? b.radius : 0);
        }
        expect(gap, `${a.look} (${a.cx}, ${a.cz}) 与 ${b.look} (${b.cx}, ${b.cz})`).toBeGreaterThan(0);
      }
    }
  });

  it('除冰面外，任何位置到最近掩体不超过 8 米', () => {
    const cover = map.obstacles.filter((o) => !o.ballOnly && o.height >= 0.9);
    let worst = 0;
    let where = '';
    for (let x = -map.halfX + 1; x < map.halfX; x += 1) {
      for (let z = -map.halfZ + 1; z < map.halfZ; z += 1) {
        if (map.groundAt(x, z) === 'ice') continue;
        const nearest = Math.min(...cover.map((o) => distanceToObstacle(o, x, z)));
        if (nearest > worst) {
          worst = nearest;
          where = `(${x}, ${z})`;
        }
      }
    }
    expect(worst, where).toBeLessThan(8);
  });

  it('每队 7 个出生点，都在自己的基地范围内；营火在基地中心', () => {
    map.teamSpawns.forEach((spawns, team) => {
      const base = map.bases[team]!;
      expect(spawns).toHaveLength(7);
      for (const s of spawns) expect(Math.hypot(s.x - base.x, s.z - base.z)).toBeLessThan(base.radius);
      const fire = map.obstacles.find((o) => o.look === 'campfire' && Math.sign(o.cx) === Math.sign(base.x));
      expect(fire).toMatchObject({ cx: base.x, cz: base.z });
    });
  });

  it('道具刷新点至少 5 个，都走得到，而且不在基地里', () => {
    expect(map.itemSpawns.length).toBeGreaterThanOrEqual(5);
    for (const p of map.itemSpawns) {
      expect(circleBlocked(map, p.x, p.z, r + 0.3), `(${p.x}, ${p.z})`).toBe(false);
      for (const base of map.bases) expect(Math.hypot(p.x - base.x, p.z - base.z)).toBeGreaterThan(base.radius + 2);
    }
  });

  it('从基地到中场的南、中、北三条路线上都有能搓雪的地面', () => {
    const z0 = map.halfZ * 0.6;
    for (const z of [-z0, 0, z0]) {
      let snow = 0;
      for (let x = -map.halfX + 6; x <= -6; x += 0.5) if (map.groundAt(x, z) === 'snow') snow++;
      expect(snow).toBeGreaterThan(20);
    }
  });
});

describe('松林小镇', () => {
  it('冰湖在正中央，上面不能搓雪', () => {
    expect(PINE_TOWN.groundAt(0, 0)).toBe('ice');
    expect(PINE_TOWN.groundAt(6, 0)).toBe('ice');
    expect(PINE_TOWN.theme).toBe('day');
  });
});

describe('冰河峡谷', () => {
  const map = ICE_VALLEY;

  it('河道是冰面，比两岸低；两岸是雪地', () => {
    expect(map.groundAt(0, 0)).toBe('ice');
    expect(map.groundAt(4, -14)).toBe('ice');
    expect(map.heightAt(0, 0)).toBeCloseTo(-0.7, 5);
    expect(map.groundAt(8, 0)).toBe('snow');
    expect(map.heightAt(7, 3)).toBeGreaterThan(-0.01);
  });

  it('两座桥横跨河道：桥面是硬地，高出河床，两侧有栏杆，中间走得通', () => {
    expect(map.bridges).toHaveLength(2);
    for (const b of map.bridges) {
      const z = (b.z0 + b.z1) / 2;
      expect(b.x0).toBeLessThan(-4.6 - 1.6);
      expect(b.x1).toBeGreaterThan(4.6 + 1.6);
      for (let x = b.x0 + 0.5; x < b.x1; x += 0.5) {
        expect(map.groundAt(x, z)).toBe('hard');
        expect(map.heightAt(x, z)).toBeGreaterThan(0);
        expect(circleBlocked(map, x, z, r)).toBe(false);
      }
      // 桥面两侧被栏杆挡住，不能从河床直接走上桥
      expect(circleBlocked(map, 0, b.z0, r)).toBe(true);
      expect(circleBlocked(map, 0, b.z1, r)).toBe(true);
      // 桥头和岸上的地面基本齐平
      expect(Math.abs(map.heightAt(b.x0 + 0.01, z) - map.heightAt(b.x0 - 0.01, z))).toBeLessThan(0.2);
    }
    // 给客户端画地面用的地形不含桥面
    expect(map.terrainAt!(0, 8)).toBeCloseTo(-0.7, 5);
  });
});

describe('圣诞集市', () => {
  const map = XMAS_MARKET;

  it('正中是圣诞树，树下一圈石板不能搓雪，北边有溜冰场', () => {
    expect(map.theme).toBe('night');
    expect(map.obstacles.some((o) => o.look === 'xmastree' && o.cx === 0 && o.cz === 0)).toBe(true);
    expect(map.groundAt(3, 3)).toBe('hard');
    expect(map.groundAt(0, 12)).toBe('ice');
    expect(map.groundAt(8, 0)).toBe('snow');
  });

  it('比松林小镇小，掩体更密', () => {
    const density = (m: MapDef) =>
      m.obstacles.filter((o) => !o.ballOnly && o.height >= 0.9).length / (m.halfX * m.halfZ * 4);
    expect(map.halfX * map.halfZ).toBeLessThan(PINE_TOWN.halfX * PINE_TOWN.halfZ);
    expect(density(map)).toBeGreaterThan(density(PINE_TOWN));
  });
});
