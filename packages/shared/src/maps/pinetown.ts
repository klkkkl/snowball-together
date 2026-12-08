import type { MapDef, Obstacle, RectArea, SnowPile, Spawn } from '../types.ts';
import { groundFromAreas } from '../types.ts';

/*
 * 松林小镇：60 × 40 米，以 x = 0 为轴左右镜像。红队基地在左（x < 0），蓝队在右。
 *
 *   松林      雪堆        ░░░░░░░░        雪堆      松林
 *  [基地]  雪墙  木屋  石 ░ 冰湖 ░ 石  木屋  雪墙  [基地]
 *   松林      雪堆        ░░░░░░░░        雪堆      松林
 *
 * 下面只写左半边，右半边由镜像生成。
 */

const LAKE = { x: 0, z: 0, rx: 7, rz: 5 };

/** 缓坡：[|x|, z, 高度, 范围]，对 x 取绝对值所以天然左右对称 */
const BUMPS: ReadonlyArray<readonly [number, number, number, number]> = [
  [21, 12, 1.3, 4.5],
  [10, -13, 1.0, 4],
  [19, -12, 0.6, 3.5],
];

function heightAt(x: number, z: number): number {
  const ax = Math.abs(x);
  let h = 0;
  for (const [bx, bz, height, sigma] of BUMPS) {
    const dx = ax - bx;
    const dz = z - bz;
    h += height * Math.exp(-(dx * dx + dz * dz) / (2 * sigma * sigma));
  }
  return h;
}

export const CABIN = { hx: 2.2, hz: 2.8, wall: 2.6, roof: 1.3 };
export const TREE = { trunkRadius: 0.32, trunkHeight: 2 };
export const PILE_BODY_RADIUS = 0.9;

type Look = NonNullable<Obstacle['look']>;

function box(look: Look, cx: number, cz: number, hx: number, hz: number, height: number): Obstacle {
  return { kind: 'box', look, cx, cz, hx, hz, y0: heightAt(cx, cz), height };
}

function cyl(look: Look, cx: number, cz: number, radius: number, height: number): Obstacle {
  return { kind: 'cylinder', look, cx, cz, radius, y0: heightAt(cx, cz), height };
}

/** 一棵松树：树干挡人也挡雪球，两层树冠只挡雪球 */
function tree(cx: number, cz: number): Obstacle[] {
  const y = heightAt(cx, cz);
  return [
    cyl('tree', cx, cz, TREE.trunkRadius, TREE.trunkHeight),
    { kind: 'cylinder', look: 'foliage', ballOnly: true, cx, cz, radius: 1.2, y0: y + 1.6, height: 1.6 },
    { kind: 'cylinder', look: 'foliage', ballOnly: true, cx, cz, radius: 0.75, y0: y + 3.2, height: 1.5 },
  ];
}

/** 一座木屋：墙体是实心方块，屋脊部分只挡雪球 */
function cabin(cx: number, cz: number): Obstacle[] {
  const y = heightAt(cx, cz);
  return [
    box('cabin', cx, cz, CABIN.hx, CABIN.hz, CABIN.wall),
    {
      kind: 'box',
      look: 'roof',
      ballOnly: true,
      cx,
      cz,
      hx: CABIN.hx * 0.6,
      hz: CABIN.hz + 0.2,
      y0: y + CABIN.wall,
      height: CABIN.roof,
    },
  ];
}

const LEFT_TREES: ReadonlyArray<readonly [number, number]> = [
  [-26, 15],
  [-22, 17],
  [-18, 15.5],
  [-27, 10.5],
  [-9, 17],
  [-4, 16.5],
  [-26, -15],
  [-21.5, -17],
  [-17, -15],
  [-27.5, -10],
  [-8, -16.5],
  [-3.5, -17.5],
  [-19, 8],
  [-20, -7.5],
  [-7.5, 11.5],
  [-8, -10.5],
];

const LEFT_PILES: ReadonlyArray<readonly [number, number]> = [
  [-13, 11],
  [-13, -11],
];

const LEFT: Obstacle[] = [
  ...cabin(-14, 0),
  cyl('campfire', -26.5, 0, 0.55, 0.45),
  ...LEFT_PILES.map(([x, z]) => cyl('pile', x, z, PILE_BODY_RADIUS, 0.7)),
  ...LEFT_TREES.flatMap(([x, z]) => tree(x, z)),
  box('snowwall', -8.6, 5.6, 0.35, 1.3, 1.15),
  box('snowwall', -8.4, -6.6, 0.35, 1.3, 1.15),
  box('snowwall', -20.5, 3.2, 0.35, 1.2, 1.15),
  box('snowwall', -20.5, -3.2, 0.35, 1.2, 1.15),
  box('crate', -11, 4, 0.55, 0.55, 1.1),
  box('crate', -17, -3.6, 0.55, 0.55, 1.1),
  // 基地最里面的补给箱，让营火旁也有东西可躲
  box('crate', -28.4, -2.8, 0.55, 0.55, 1.1),
  box('crate', -28.4, 2.8, 0.55, 0.55, 1.1),
  cyl('rock', -9, -3.4, 0.8, 1),
  cyl('rock', -4.5, 7.8, 0.9, 1.1),
  cyl('rock', -5, -8, 0.8, 1),
  box('fence', -23, 9, 1.8, 0.12, 1),
  box('fence', -23, -9, 1.8, 0.12, 1),
  cyl('lamp', -17.6, 3.6, 0.14, 3.2),
];

/** 位于中轴线上的物体，不参与镜像 */
const CENTER: Obstacle[] = [...tree(0, 15.5), ...tree(0, -15)];

function mirror(o: Obstacle): Obstacle {
  return { ...o, cx: -o.cx };
}

const LEFT_HARD: RectArea[] = [{ x0: -11.8, x1: -10.2, z0: -1.6, z1: 1.6 }];
const HARD: RectArea[] = [...LEFT_HARD, ...LEFT_HARD.map((r) => ({ ...r, x0: -r.x1, x1: -r.x0 }))];

const RED_SPAWNS: Spawn[] = (
  [
    [-24.5, -4.5],
    [-24.5, 4.5],
    [-23.5, 0],
    [-27, -5.5],
    [-27, 5.5],
    [-25.5, -2],
    [-25.5, 2],
  ] as const
).map(([x, z]) => ({ x, z, yaw: -Math.PI / 2 }));

const BLUE_SPAWNS: Spawn[] = RED_SPAWNS.map((s) => ({ x: -s.x, z: s.z, yaw: Math.PI / 2 }));

const PILES: SnowPile[] = [...LEFT_PILES, ...LEFT_PILES.map(([x, z]) => [-x, z] as const)].map(
  ([x, z]) => ({ x, z, radius: 2.5 }),
);

export const PINE_TOWN: MapDef = {
  id: 'pinetown',
  name: '松林小镇',
  theme: 'day',
  halfX: 30,
  halfZ: 20,
  heightAt,
  groundAt: groundFromAreas([LAKE], HARD),
  iceAreas: [LAKE],
  iceRects: [],
  hardAreas: HARD,
  bridges: [],
  obstacles: [...LEFT, ...LEFT.map(mirror), ...CENTER],
  snowPiles: PILES,
  spawn: RED_SPAWNS[0]!,
  teamSpawns: [RED_SPAWNS, BLUE_SPAWNS],
  bases: [
    { x: -26.5, z: 0, radius: 7 },
    { x: 26.5, z: 0, radius: 7 },
  ],
  // 冰湖中央的最显眼也最危险；其余分布在南北两条路线上
  itemSpawns: [
    { x: 0, z: 0 },
    { x: 0, z: 10.5 },
    { x: 0, z: -10.5 },
    { x: -16.5, z: 11.5 },
    { x: 16.5, z: 11.5 },
    { x: -16.5, z: -11.5 },
    { x: 16.5, z: -11.5 },
  ],
  guardians: [
    { x: -18.3, z: 0 },
    { x: 18.3, z: 0 },
  ],
};
