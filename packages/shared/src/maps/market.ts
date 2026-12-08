import type { MapDef, Obstacle, RectArea } from '../types.ts';
import { groundFromAreas } from '../types.ts';
import { bumps, makeKit, mirrorAll, mirrorPiles, mirrorPoints, teamSpawns } from './kit.ts';

/*
 * 圣诞集市：52 × 36 米，夜晚。地图小、掩体密，交火距离近，节奏比另外两张图快。
 *
 *   松树   摊位    雪堆  ░ 溜冰场 ░  雪堆    摊位   松树
 *  [基地] 雪墙  摊位  礼物 ▓▓ 圣诞树 ▓▓ 礼物  摊位  雪墙 [基地]
 *   松树   摊位    雪堆    摊位  摊位    雪堆    摊位   松树
 *
 * 正中是一棵大圣诞树，树下是一圈石板广场（硬地，不能搓雪）。北边有一小块溜冰场。
 */

const RINK = { x: 0, z: 12.2, rx: 5.5, rz: 3.2 };
const PLAZA: RectArea[] = [{ x0: -5, x1: 5, z0: -5, z1: 5 }];

const heightAt = bumps([
  [20, 13, 0.8, 4],
  [19, -13, 0.7, 4],
]);

const { box, cyl, tree, stall } = makeKit(heightAt);

export const XMAS_TREE = { trunkRadius: 0.6, trunkHeight: 2.4, height: 8 };

const LEFT_PILES: ReadonlyArray<readonly [number, number]> = [
  [-10.2, 11.6],
  [-10.6, -12.8],
];

const LEFT: Obstacle[] = [
  cyl('campfire', -22.5, 0, 0.55, 0.45),
  box('gift', -24.6, -2.8, 0.55, 0.55, 1.1),
  box('gift', -24.6, 2.8, 0.55, 0.55, 1.1),
  box('snowwall', -17.4, 3.4, 0.35, 1.2, 1.15),
  box('snowwall', -17.4, -3.4, 0.35, 1.2, 1.15),
  ...LEFT_PILES.map(([x, z]) => cyl('pile', x, z, 0.9, 0.7)),
  ...stall(-11.5, 5.2, 1.7, 1),
  ...stall(-11.5, -5.2, 1.7, 1),
  ...stall(-6.6, -10.2, 1, 1.7),
  ...stall(-17.5, 10.6, 1.7, 1),
  ...stall(-17.5, -10.6, 1.7, 1),
  box('gift', -6.4, 2.5, 0.55, 0.55, 1.1),
  box('gift', -6.4, -2.5, 0.55, 0.55, 1.1),
  box('gift', -8.9, 0, 0.6, 0.6, 1.25),
  box('gift', -14, 14, 0.55, 0.55, 1.1),
  box('gift', -14.6, -14.2, 0.55, 0.55, 1.1),
  box('gift', -3.2, -8, 0.5, 0.5, 1),
  box('gift', -3.4, 7.4, 0.5, 0.5, 1),
  cyl('candy', -5.5, 5.6, 0.16, 2.6),
  cyl('candy', -5.5, -5.6, 0.16, 2.6),
  cyl('candy', -19.6, 6.4, 0.16, 2.6),
  cyl('candy', -19.6, -6.4, 0.16, 2.6),
  cyl('lamp', -14.6, 8, 0.14, 3.2),
  cyl('lamp', -14.6, -8, 0.14, 3.2),
  ...(
    [
      [-23.5, 15],
      [-19, 16],
      [-23.5, -15],
      [-19, -16],
      [-24.6, 9],
      [-24.6, -9],
      [-8, 16.2],
      [-9.4, -16.4],
    ] as const
  ).flatMap(([x, z]) => tree(x, z)),
];

/** 位于中轴线上的物体，不参与镜像 */
const CENTER: Obstacle[] = [
  cyl('xmastree', 0, 0, XMAS_TREE.trunkRadius, XMAS_TREE.trunkHeight),
  { kind: 'cylinder', look: 'foliage', ballOnly: true, cx: 0, cz: 0, radius: 2.4, y0: 1.7, height: 2 },
  { kind: 'cylinder', look: 'foliage', ballOnly: true, cx: 0, cz: 0, radius: 1.7, y0: 3.7, height: 2 },
  { kind: 'cylinder', look: 'foliage', ballOnly: true, cx: 0, cz: 0, radius: 1, y0: 5.7, height: 2 },
  box('gift', 0, -11.6, 1.1, 1.1, 1.5),
  ...tree(0, -16.6),
];

const SPAWNS = teamSpawns([
  [-20.5, -4.2],
  [-20.5, 4.2],
  [-19.6, 0],
  [-23, -5.2],
  [-23, 5.2],
  [-21.5, -2],
  [-21.5, 2],
]);

export const XMAS_MARKET: MapDef = {
  id: 'market',
  name: '圣诞集市',
  theme: 'night',
  halfX: 26,
  halfZ: 18,
  heightAt,
  groundAt: groundFromAreas([RINK], PLAZA),
  iceAreas: [RINK],
  iceRects: [],
  hardAreas: PLAZA,
  bridges: [],
  obstacles: mirrorAll(LEFT, CENTER),
  snowPiles: mirrorPiles(LEFT_PILES),
  spawn: SPAWNS[0][0]!,
  teamSpawns: SPAWNS,
  bases: [
    { x: -22.5, z: 0, radius: 6.5 },
    { x: 22.5, z: 0, radius: 6.5 },
  ],
  itemSpawns: mirrorPoints([
    [0, 6.8],
    [0, -6.8],
    [0, 12.2],
    [-8.8, -3.8],
    [-15.2, -5.4],
  ]),
  guardians: [
    { x: -14.6, z: 0 },
    { x: 14.6, z: 0 },
  ],
};
