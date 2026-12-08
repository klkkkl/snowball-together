import type { MapDef, Obstacle } from '../types.ts';
import { groundFromAreas } from '../types.ts';

const HILL = { x: 8, z: -10, height: 2.2, sigma: 4.5 };
const ICE = [{ x: -3, z: 10, rx: 6, rz: 4 }];
const DECK = [{ x0: -27, x1: -22, z0: 8, z1: 14 }];

function heightAt(x: number, z: number): number {
  const dx = x - HILL.x;
  const dz = z - HILL.z;
  return HILL.height * Math.exp(-(dx * dx + dz * dz) / (2 * HILL.sigma * HILL.sigma));
}

function box(cx: number, cz: number, hx: number, hz: number, height: number): Obstacle {
  return { kind: 'box', cx, cz, hx, hz, y0: heightAt(cx, cz), height };
}

function cylinder(cx: number, cz: number, radius: number, height: number): Obstacle {
  return { kind: 'cylinder', cx, cz, radius, y0: heightAt(cx, cz), height };
}

export const SNOW_PILE_BODY_RADIUS = 0.9;
export const TREE_TRUNK_RADIUS = 0.35;

const PILE = { x: -12, z: -6 };

/** 最早的打靶场：平地、一个小山包、一片冰面、一块木平台和若干障碍物。现在主要给单元测试用。 */
export const RANGE_MAP: MapDef = {
  id: 'range',
  name: '打靶场',
  theme: 'day',
  halfX: 30,
  halfZ: 20,
  heightAt,
  groundAt: groundFromAreas(ICE, DECK),
  iceAreas: ICE,
  iceRects: [],
  hardAreas: DECK,
  bridges: [],
  obstacles: [
    box(-12, 4, 0.6, 0.6, 1.2),
    box(4, 8, 0.3, 2, 1.6),
    box(14, 13, 3, 2.5, 3),
    box(-2, -5, 1.5, 0.3, 1.2),
    cylinder(-14, -12, TREE_TRUNK_RADIUS, 5),
    cylinder(-4, -15, TREE_TRUNK_RADIUS, 5),
    cylinder(2, 16, TREE_TRUNK_RADIUS, 5),
    cylinder(20, -14, TREE_TRUNK_RADIUS, 5),
    cylinder(23, 6, TREE_TRUNK_RADIUS, 5),
    cylinder(-23, -9, TREE_TRUNK_RADIUS, 5),
    cylinder(PILE.x, PILE.z, SNOW_PILE_BODY_RADIUS, 0.7),
  ],
  snowPiles: [{ x: PILE.x, z: PILE.z, radius: 2.5 }],
  spawn: { x: -18, z: 0, yaw: -Math.PI / 2 },
  teamSpawns: [
    [{ x: -18, z: 0, yaw: -Math.PI / 2 }],
    [{ x: 18, z: 0, yaw: Math.PI / 2 }],
  ],
  bases: [
    { x: -27, z: 0, radius: 3 },
    { x: 27, z: 0, radius: 3 },
  ],
  itemSpawns: [],
  guardians: [
    { x: -22, z: 0 },
    { x: 22, z: 0 },
  ],
};
