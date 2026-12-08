import { describe, expect, it } from 'vitest';
import { DEFAULT_CONFIG, TICK_DT, addActor, createWorld, spawnBall, stepWorld } from '../src/index.ts';
import type { Actor, PlayerInput, SimEvent, SimWorld } from '../src/index.ts';
import { flatMap, makeInput } from './helpers.ts';

const cfg = DEFAULT_CONFIG;

function place(actor: Actor, x: number, z: number): void {
  actor.state = { ...actor.state, x, z, y: 0 };
  actor.prev = actor.state;
}

function setup(): { world: SimWorld; red: Actor; blue: Actor } {
  const world = createWorld(flatMap(), cfg);
  const red = addActor(world, 0, '红', false);
  const blue = addActor(world, 1, '蓝', false);
  place(red, 0, 0);
  place(blue, 6, 0);
  return { world, red, blue };
}

function run(
  world: SimWorld,
  seconds: number,
  inputs: Map<number, Partial<PlayerInput>> = new Map(),
): SimEvent[] {
  const events: SimEvent[] = [];
  const ticks = Math.round(seconds / TICK_DT);
  for (let i = 0; i < ticks; i++) {
    events.push(...stepWorld(world, (a) => makeInput(a.state.yaw, inputs.get(a.id))));
  }
  return events;
}

/** 从 from 朝 +X 方向平直地扔出一个雪球 */
function shoot(world: SimWorld, from: Actor, charge = 1, y = 1.2, vy = 1): void {
  spawnBall(world, from, { x: from.state.x + 0.5, y, z: from.state.z, vx: 20, vy, vz: 0, charge });
}

const impacts = (events: SimEvent[]) => events.filter((e) => e.type === 'impact');

describe('命中与冻结值', () => {
  it('满蓄力命中增加 50，轻投增加 30，并记录是谁打的', () => {
    const { world, red, blue } = setup();
    shoot(world, red, 1);
    const first = impacts(run(world, 1));
    expect(first).toHaveLength(1);
    expect(first[0]).toMatchObject({ freezeAdded: 50, blocked: false, ownerId: red.id });
    expect(blue.freeze).toBe(50);
    expect(blue.lastHitBy).toBe(red.id);
    expect(red.stats.hits).toBe(1);

    const b = setup();
    shoot(b.world, b.red, 0);
    run(b.world, 1);
    expect(b.blue.freeze).toBe(30);
  });

  it('被命中时会被雪球推一下', () => {
    const { world, red, blue } = setup();
    shoot(world, red);
    for (let i = 0; i < 30 && blue.freeze === 0; i++) run(world, TICK_DT);
    expect(blue.state.vx).toBeGreaterThan(0.5);
  });

  it('雪球会穿过队友，只打对手', () => {
    const { world, red, blue } = setup();
    const mate = addActor(world, 0, '队友', false);
    place(mate, 3, 0);
    shoot(world, red);
    run(world, 1);
    expect(mate.freeze).toBe(0);
    expect(blue.freeze).toBe(50);
  });

  it('4 秒没被打之后冻结值每秒消退 10', () => {
    const { world, red, blue } = setup();
    shoot(world, red);
    run(world, 0.5);
    expect(blue.freeze).toBe(50);
    run(world, 3.4);
    expect(blue.freeze).toBe(50);
    run(world, 2);
    expect(blue.freeze).toBeGreaterThan(28);
    expect(blue.freeze).toBeLessThan(34);
  });

  it('扑倒时受击判定变矮，瞄准上半身的雪球打不到', () => {
    const standing = setup();
    shoot(standing.world, standing.red, 1, 1.5, 2);
    run(standing.world, 1);
    expect(standing.blue.freeze).toBe(50);

    const diving = setup();
    diving.blue.state = { ...diving.blue.state, action: 'dodging', actionTime: cfg.dodgeDuration };
    shoot(diving.world, diving.red, 1, 1.5, 2);
    run(diving.world, 0.5);
    expect(diving.blue.freeze).toBe(0);
  });
});

describe('雪人与重生', () => {
  function freezeBlue() {
    const s = setup();
    shoot(s.world, s.red);
    run(s.world, 0.6);
    shoot(s.world, s.red);
    const events = run(s.world, 0.6);
    return { ...s, events };
  }

  it('冻结值满了变成雪人，对方得 1 分', () => {
    const { world, red, blue, events } = freezeBlue();
    expect(events.some((e) => e.type === 'snowman' && e.actorId === blue.id && e.byId === red.id)).toBe(true);
    expect(blue.snowmanTime).toBeGreaterThan(cfg.snowmanTime - 1);
    expect(world.scores).toEqual([1, 0]);
    expect(red.stats.knockouts).toBe(1);
    expect(blue.stats.timesFrozen).toBe(1);
  });

  it('雪人不能移动和投掷，但可以转动视角；再被打也没有效果', () => {
    const { world, red, blue } = freezeBlue();
    const x = blue.state.x;
    const events = run(world, 1, new Map([[blue.id, { moveZ: 1, charge: true, yaw: 1.5 }]]));
    expect(blue.state.x).toBe(x);
    expect(blue.state.charging).toBe(false);
    expect(blue.state.yaw).toBe(1.5);
    expect(events.some((e) => e.type === 'throw')).toBe(false);

    shoot(world, red);
    const more = impacts(run(world, 1));
    expect(more[0]).toMatchObject({ blocked: true, freezeAdded: 0 });
    expect(world.scores).toEqual([1, 0]);
  });

  it('8 秒后在己方出生点重生：冻结值清零、带 2 个雪球、有保护时间', () => {
    const { world, red, blue } = freezeBlue();
    const events = run(world, cfg.snowmanTime);
    expect(events.some((e) => e.type === 'respawn' && e.actorId === blue.id)).toBe(true);
    expect(blue.snowmanTime).toBe(0);
    expect(blue.freeze).toBe(0);
    expect(blue.state.ammo).toBe(cfg.respawnAmmo);
    expect(blue.state.x).toBe(20);
    expect(blue.protectTime).toBeGreaterThan(0);

    // 保护期间打不动
    place(red, 14, 0);
    shoot(world, red);
    const hit = impacts(run(world, 1));
    expect(hit[0]).toMatchObject({ blocked: true });
    expect(blue.freeze).toBe(0);
  });

  it('主动投掷会提前结束重生保护', () => {
    const { world, blue } = freezeBlue();
    run(world, cfg.snowmanTime);
    expect(blue.protectTime).toBeGreaterThan(1);
    run(world, 0.2, new Map([[blue.id, { charge: true }]]));
    const events = run(world, TICK_DT);
    expect(events.some((e) => e.type === 'throw' && e.actorId === blue.id)).toBe(true);
    expect(blue.protectTime).toBe(0);
  });

  it('保护时间在 3 秒后自然结束', () => {
    const { world, red, blue } = freezeBlue();
    run(world, cfg.snowmanTime + cfg.respawnProtect + 0.1);
    place(red, 14, 0);
    shoot(world, red);
    run(world, 1);
    expect(blue.freeze).toBe(50);
  });
});
