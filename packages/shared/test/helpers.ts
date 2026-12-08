import { DEFAULT_CONFIG, TICK_DT, stepPlayer, stepSnowball } from '../src/index.ts';
import type {
  BallisticsWorld,
  MapDef,
  Obstacle,
  PlayerInput,
  PlayerState,
  Snowball,
  SnowballHit,
  StepEvents,
} from '../src/index.ts';

export function flatMap(obstacles: Obstacle[] = []): MapDef {
  return {
    id: 'flat',
    name: 'flat',
    theme: 'day',
    halfX: 100,
    halfZ: 100,
    heightAt: () => 0,
    groundAt: () => 'snow',
    iceAreas: [],
    iceRects: [],
    hardAreas: [],
    bridges: [],
    obstacles,
    snowPiles: [],
    spawn: { x: 0, z: 0, yaw: 0 },
    teamSpawns: [
      [{ x: -20, z: 0, yaw: -Math.PI / 2 }],
      [{ x: 20, z: 0, yaw: Math.PI / 2 }],
    ],
    // 基地放在很远的地方并且半径为 0，默认不影响测试；需要时由测试自己改
    bases: [
      { x: -90, z: 0, radius: 0 },
      { x: 90, z: 0, radius: 0 },
    ],
    itemSpawns: [],
    guardians: [
      { x: -30, z: 0 },
      { x: 30, z: 0 },
    ],
  };
}

export function makeInput(yaw: number, over: Partial<PlayerInput> = {}): PlayerInput {
  return {
    seq: 0,
    moveX: 0,
    moveZ: 0,
    yaw,
    pitch: 0,
    scoop: false,
    charge: false,
    dodge: false,
    interact: false,
    build: false,
    ...over,
  };
}

export interface RunResult {
  state: PlayerState;
  events: StepEvents[];
}

export function run(state: PlayerState, input: PlayerInput, ticks: number, map: MapDef): RunResult {
  const events: StepEvents[] = [];
  let s = state;
  for (let i = 0; i < ticks; i++) {
    const r = stepPlayer(s, input, map, DEFAULT_CONFIG, TICK_DT);
    s = r.state;
    events.push(r.events);
  }
  return { state: s, events };
}

export function makeBall(over: Partial<Snowball> = {}): Snowball {
  return { id: 1, ownerId: 0, age: 0, x: 0, y: 1.2, z: 0, vx: 0, vy: 0, vz: 0, charge: 1, ...over };
}

export function fly(ball: Snowball, world: BallisticsWorld): SnowballHit {
  for (let i = 0; i < 1000; i++) {
    const hit = stepSnowball(ball, world, DEFAULT_CONFIG, TICK_DT);
    if (hit) return hit;
  }
  throw new Error('snowball never ended');
}
