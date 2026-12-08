import type { MapDef, Obstacle, RectArea } from '../types.ts';
import { clamp, groundFromAreas } from '../types.ts';
import { bumps, makeKit, mirrorAll, mirrorPiles, mirrorPoints, teamSpawns } from './kit.ts';

/*
 * 冰河峡谷：68 × 32 米的长条形地图，黄昏。一条结冰的河从中间穿过，把两队隔开。
 *
 *   松林   冰屋        ║ 冰 ║        冰屋   松林
 *  [基地]  雪墙   ═════╬ 桥 ╬═════   雪墙  [基地]
 *          雪堆        ║ 河 ║        雪堆
 *                 ═════╬ 桥 ╬═════
 *
 * 过河有两种走法：走桥，桥面窄、是硬地不能搓雪，但两侧有栏杆；
 * 或者下到河床踩着冰面过去，地势低、打滑、只有几根冰柱可以躲。
 */

const RIVER_HALF = 4.6;
const BANK = 1.6;
const RIVER_DEPTH = 0.7;
const DECK_HEIGHT = 0.12;
const HALF_X = 34;
const HALF_Z = 16;

const BRIDGES: RectArea[] = [
  { x0: -6.4, x1: 6.4, z0: 6.6, z1: 9.4 },
  { x0: -6.4, x1: 6.4, z0: -9.4, z1: -6.6 },
];
const RIVER: RectArea[] = [{ x0: -RIVER_HALF, x1: RIVER_HALF, z0: -HALF_Z - 40, z1: HALF_Z + 40 }];

const hills = bumps([
  [13, -1, 1.0, 4],
  [24, 11, 0.9, 4],
  [22, -12, 0.7, 3.5],
]);

/** 不含桥面的地形：两岸的缓坡在靠近河道时平滑地降到河床 */
function terrainAt(x: number, z: number): number {
  const t = clamp((RIVER_HALF + BANK - Math.abs(x)) / BANK, 0, 1);
  const k = t * t * (3 - 2 * t);
  return hills(x, z) * (1 - k) - RIVER_DEPTH * k;
}

function heightAt(x: number, z: number): number {
  for (const b of BRIDGES) {
    if (x >= b.x0 && x <= b.x1 && z >= b.z0 && z <= b.z1) return DECK_HEIGHT;
  }
  return terrainAt(x, z);
}

const { box, cyl, tree } = makeKit(heightAt);

const LEFT_PILES: ReadonlyArray<readonly [number, number]> = [
  [-17.5, -9.5],
  [-13.5, 10.8],
];

const LEFT: Obstacle[] = [
  cyl('campfire', -30.5, 0, 0.55, 0.45),
  box('crate', -32.6, -2.8, 0.55, 0.55, 1.1),
  box('crate', -32.6, 2.8, 0.55, 0.55, 1.1),
  box('snowwall', -24.6, 3.3, 0.35, 1.2, 1.15),
  box('snowwall', -24.6, -3.3, 0.35, 1.2, 1.15),
  ...LEFT_PILES.map(([x, z]) => cyl('pile', x, z, 0.9, 0.7)),
  cyl('igloo', -16, 3.4, 1.7, 1.6),
  cyl('igloo', -10.5, -7.6, 1.5, 1.45),
  // 河岸上的冰柱
  cyl('icespike', -7.2, 0.8, 0.7, 2.4),
  cyl('icespike', -7.5, -3.8, 0.55, 1.9),
  cyl('icespike', -7.4, 12.8, 0.6, 2.2),
  cyl('icespike', -7.6, -13, 0.6, 2),
  // 河床里的冰柱，是踩冰过河时仅有的掩体
  cyl('icespike', -2.4, 3.4, 0.6, 1.7),
  cyl('icespike', -2.2, -12.6, 0.55, 1.6),
  cyl('icespike', -2.6, 13.2, 0.55, 1.6),
  cyl('rock', -10.8, 3.6, 0.8, 1),
  cyl('rock', -20.5, -4.8, 0.9, 1.1),
  cyl('rock', -21, 8.8, 0.8, 1),
  cyl('rock', -12.5, -13.2, 0.8, 1),
  box('crate', -19.4, -1.2, 0.55, 0.55, 1.1),
  box('crate', -9.6, 10.6, 0.55, 0.55, 1.1),
  box('snowwall', -12.6, -3, 0.35, 1.2, 1.15),
  cyl('lamp', -7.4, 10.3, 0.14, 3.2),
  cyl('lamp', -7.4, -10.3, 0.14, 3.2),
  ...(
    [
      [-27, 12.6],
      [-31.5, 9.5],
      [-22.5, 13.6],
      [-17.5, 13.8],
      [-27, -12.6],
      [-22, -13.7],
      [-31.5, -9.5],
      [-16.5, -13.8],
      [-26, 6.9],
      [-26, -6.9],
      [-15, -3.2],
    ] as const
  ).flatMap(([x, z]) => tree(x, z)),
];

function rail(z: number): Obstacle {
  return { kind: 'box', look: 'fence', cx: 0, cz: z, hx: 6.4, hz: 0.08, y0: DECK_HEIGHT, height: 0.95 };
}

/** 位于中轴线上的物体，不参与镜像 */
const CENTER: Obstacle[] = [
  ...BRIDGES.flatMap((b) => [rail(b.z0 + 0.08), rail(b.z1 - 0.08)]),
  cyl('icespike', 0, 3.2, 0.7, 1.8),
  cyl('icespike', 0, -3.2, 0.7, 1.8),
];

const SPAWNS = teamSpawns([
  [-28.5, -4.5],
  [-28.5, 4.5],
  [-27.5, 0],
  [-31, -5.5],
  [-31, 5.5],
  [-29.5, -2],
  [-29.5, 2],
]);

export const ICE_VALLEY: MapDef = {
  id: 'icevalley',
  name: '冰河峡谷',
  theme: 'dusk',
  halfX: HALF_X,
  halfZ: HALF_Z,
  heightAt,
  terrainAt,
  groundAt: groundFromAreas([], BRIDGES, RIVER),
  iceAreas: [],
  iceRects: RIVER,
  hardAreas: BRIDGES,
  bridges: BRIDGES,
  obstacles: mirrorAll(LEFT, CENTER),
  snowPiles: mirrorPiles(LEFT_PILES),
  spawn: SPAWNS[0][0]!,
  teamSpawns: SPAWNS,
  bases: [
    { x: -30.5, z: 0, radius: 7 },
    { x: 30.5, z: 0, radius: 7 },
  ],
  // 两座桥中间和河心的最抢手
  itemSpawns: mirrorPoints([
    [0, 0],
    [0, 8],
    [0, -8],
    [-12.5, -5.2],
    [-19.5, 5.8],
  ]),
  guardians: [
    { x: -22.3, z: 0 },
    { x: 22.3, z: 0 },
  ],
};
