import { describe, expect, it } from 'vitest';
import {
  DEFAULT_CONFIG,
  ITEM_KINDS,
  PINE_TOWN,
  TICK_DT,
  addActor,
  botThink,
  checkWall,
  circleBlocked,
  collideCircle,
  createBot,
  createWorld,
  distanceToObstacle,
  findGuardian,
  rescueTarget,
  skillForDifficulty,
  spawnBall,
  specialThrow,
  sphereHitsObstacle,
  stepWorld,
  targetScore,
} from '../src/index.ts';
import type {
  Actor,
  BallKind,
  BotBrain,
  BoxObstacle,
  ItemKind,
  MapDef,
  PlayerInput,
  SimEvent,
  SimWorld,
  WorldOptions,
} from '../src/index.ts';
import { flatMap, makeInput } from './helpers.ts';

const cfg = DEFAULT_CONFIG;

function place(actor: Actor, x: number, z: number, ammo = actor.state.ammo): void {
  actor.state = { ...actor.state, x, z, y: 0, ammo };
  actor.prev = actor.state;
}

function setup(map: MapDef = flatMap(), options: WorldOptions = {}): { world: SimWorld; red: Actor; blue: Actor } {
  const world = createWorld(map, cfg, options);
  const red = addActor(world, 0, '红', false);
  const blue = addActor(world, 1, '蓝', false);
  place(red, 0, 0);
  place(blue, 6, 0);
  return { world, red, blue };
}

function run(world: SimWorld, seconds: number, inputs: Map<number, Partial<PlayerInput>> = new Map()): SimEvent[] {
  const events: SimEvent[] = [];
  const ticks = Math.round(seconds / TICK_DT);
  for (let i = 0; i < ticks; i++) {
    events.push(...stepWorld(world, (a) => makeInput(a.state.yaw, inputs.get(a.id))));
  }
  return events;
}

/** 从 from 朝 +X 方向平直地扔出一个雪球 */
function shoot(world: SimWorld, from: Actor, charge = 1, kind: BallKind = 'normal', y = 1.2, vy = 1): void {
  spawnBall(world, from, { x: from.state.x + 0.5, y, z: from.state.z, vx: 20, vy, vz: 0, charge }, kind);
}

/** 在指定位置放一个礼物盒 */
function drop(world: SimWorld, kind: ItemKind, x: number, z: number): void {
  world.pickups.push({ id: world.nextPickupId++, kind, x, y: 0, z, point: 99 });
}

const ofType = <T extends SimEvent['type']>(events: SimEvent[], type: T) =>
  events.filter((e): e is Extract<SimEvent, { type: T }> => e.type === type);

describe('带旋转的盒子碰撞', () => {
  const wall: BoxObstacle = { kind: 'box', cx: 0, cz: 0, hx: 2, hz: 0.3, yaw: Math.PI / 4, y0: 0, height: 1.2 };
  // yaw = 45° 时，盒子的长边沿 (cos, -sin) 方向，也就是 (0.707, -0.707)
  const along = { x: Math.SQRT1_2, z: -Math.SQRT1_2 };
  const across = { x: Math.SQRT1_2, z: Math.SQRT1_2 };

  it('沿长边方向 1.5 米处仍在盒子里，垂直方向 1 米处已经在外面', () => {
    expect(distanceToObstacle(wall, along.x * 1.5, along.z * 1.5)).toBe(0);
    expect(distanceToObstacle(wall, across.x * 1, across.z * 1)).toBeCloseTo(0.7, 5);
    expect(sphereHitsObstacle(along.x * 1.5, 0.6, along.z * 1.5, 0.2, wall)).toBe(true);
    expect(sphereHitsObstacle(across.x, 0.6, across.z, 0.2, wall)).toBe(false);
    expect(sphereHitsObstacle(along.x * 1.5, 1.6, along.z * 1.5, 0.2, wall)).toBe(false);
  });

  it('角色撞上去会被沿盒子表面的法线推出来', () => {
    const map = flatMap([wall]);
    const body = { x: across.x * 0.5, z: across.z * 0.5, vx: -1, vz: -1 };
    collideCircle(body, 0.4, map);
    expect(distanceToObstacle(wall, body.x, body.z)).toBeCloseTo(0.4, 5);
    // 推出方向是盒子的厚度方向
    expect(body.x).toBeCloseTo(across.x * 0.7, 5);
    expect(body.z).toBeCloseTo(across.z * 0.7, 5);
    expect(Math.hypot(body.vx, body.vz)).toBeLessThan(1e-9);
    expect(circleBlocked(map, across.x * 0.5, across.z * 0.5, 0.4)).toBe(true);
    expect(circleBlocked(map, across.x * 1.2, across.z * 1.2, 0.4)).toBe(false);
  });
});

describe('道具', () => {
  it('礼物盒按时在刷新点出现，被捡走后过一段时间重新刷出', () => {
    const map = { ...flatMap(), itemSpawns: [{ x: 3, z: 0 }] };
    const { world, red } = setup(map);
    expect(world.pickups).toHaveLength(0);
    const spawned = ofType(run(world, cfg.itemFirstSpawn + 0.2), 'itemSpawn');
    expect(spawned).toHaveLength(1);
    expect(ITEM_KINDS).toContain(spawned[0]!.kind);
    expect(world.pickups).toHaveLength(1);

    place(red, 3, 0.3);
    const picked = ofType(run(world, 0.1), 'pickup');
    expect(picked).toHaveLength(1);
    expect(picked[0]!.actorId).toBe(red.id);
    expect(world.pickups).toHaveLength(0);
    expect(red.stats.items).toBe(1);

    place(red, 0, 0);
    expect(ofType(run(world, cfg.itemRespawn - 1), 'itemSpawn')).toHaveLength(0);
    expect(ofType(run(world, 1.5), 'itemSpawn')).toHaveLength(1);
  });

  it('相同的种子刷出相同的道具序列', () => {
    const kinds = (seed: number) => {
      const map = { ...flatMap(), itemSpawns: [{ x: 30, z: 30 }, { x: -30, z: 30 }, { x: 30, z: -30 }] };
      const { world } = setup(map, { seed });
      return ofType(run(world, cfg.itemFirstSpawn + 4), 'itemSpawn').map((e) => e.kind);
    };
    expect(kinds(5)).toEqual(kinds(5));
    expect(kinds(5)).toHaveLength(3);
  });

  it('雪人不能捡道具', () => {
    const { world, red } = setup();
    red.snowmanTime = 5;
    drop(world, 'bag', 0, 0);
    run(world, 0.2);
    expect(world.pickups).toHaveLength(1);
  });

  it('热可可清空冻结值，补给包补满雪球', () => {
    const { world, red } = setup();
    red.freeze = 80;
    red.sinceHit = 0;
    place(red, 0, 0, 1);
    drop(world, 'cocoa', 0, 0);
    run(world, TICK_DT);
    expect(red.freeze).toBe(0);
    drop(world, 'bag', 0, 0);
    run(world, TICK_DT);
    expect(red.state.ammo).toBe(cfg.maxAmmo);
  });

  it('雪地靴让人跑得更快，时间到了恢复', () => {
    const { world, red } = setup();
    drop(world, 'boots', 0, 0);
    run(world, 1, new Map([[red.id, { moveZ: 1 }]]));
    expect(Math.hypot(red.state.vx, red.state.vz)).toBeCloseTo(cfg.moveSpeed * cfg.bootsMult, 5);
    run(world, cfg.bootsTime, new Map([[red.id, { moveZ: 1 }]]));
    expect(Math.hypot(red.state.vx, red.state.vz)).toBeCloseTo(cfg.moveSpeed, 5);
  });

  it('护盾挡下一次命中，之后失效', () => {
    const { world, red, blue } = setup();
    drop(world, 'shield', 6, 0);
    run(world, TICK_DT);
    expect(blue.shieldTime).toBeGreaterThan(0);
    shoot(world, red);
    const events = run(world, 1);
    expect(ofType(events, 'shieldBlock')).toHaveLength(1);
    expect(ofType(events, 'impact')[0]).toMatchObject({ blocked: true, freezeAdded: 0 });
    expect(blue.freeze).toBe(0);
    expect(blue.shieldTime).toBe(0);
    shoot(world, red);
    run(world, 1);
    expect(blue.freeze).toBe(50);
  });

  it('捡到特殊雪球后，下一次投掷用掉它', () => {
    const { world, red } = setup();
    drop(world, 'ice', 0, 0);
    run(world, TICK_DT);
    expect(red.special).toBe('ice');
    const hold = new Map([[red.id, { charge: true }]]);
    run(world, 0.5, hold);
    const thrown = ofType(run(world, TICK_DT), 'throw');
    expect(thrown).toHaveLength(1);
    expect(thrown[0]!.kind).toBe('ice');
    expect(world.balls).toHaveLength(1);
    expect(world.balls[0]!.kind).toBe('ice');
    expect(red.special).toBeNull();
  });

  it('冰球飞得更快，命中后冻结值加得更多', () => {
    const spec = { x: 0, y: 1, z: 0, vx: 10, vy: 2, vz: -5, charge: 1 };
    const ice = specialThrow(spec, 'ice', cfg);
    expect(ice.kind).toBe('ice');
    expect(ice.specs[0]!.vx).toBeCloseTo(10 * cfg.iceSpeedMult, 9);
    expect(ice.specs[0]!.vz).toBeCloseTo(-5 * cfg.iceSpeedMult, 9);

    const { world, red, blue } = setup();
    shoot(world, red, 1, 'ice');
    run(world, 1);
    expect(blue.freeze).toBe(50 + cfg.iceFreezeBonus);
  });

  it('三连发一次扔出三个呈扇形散开的雪球，只消耗一个雪球', () => {
    const spec = { x: 0, y: 1, z: 0, vx: 20, vy: 2, vz: 0, charge: 0.5 };
    const { specs, kind } = specialThrow(spec, 'triple', cfg);
    expect(kind).toBe('normal');
    expect(specs).toHaveLength(3);
    const angles = specs.map((s) => (Math.atan2(s.vz, s.vx) * 180) / Math.PI);
    expect(angles[0]).toBeCloseTo(-cfg.tripleSpreadDeg, 5);
    expect(angles[1]).toBeCloseTo(0, 5);
    expect(angles[2]).toBeCloseTo(cfg.tripleSpreadDeg, 5);
    for (const s of specs) expect(Math.hypot(s.vx, s.vz)).toBeCloseTo(20, 9);

    const { world, red } = setup();
    red.special = 'triple';
    place(red, 0, 0, 2);
    run(world, 0.3, new Map([[red.id, { charge: true }]]));
    run(world, TICK_DT);
    expect(world.balls).toHaveLength(3);
    expect(red.state.ammo).toBe(1);
  });

  it('黏雪球命中后让对方减速一段时间', () => {
    const { world, red, blue } = setup();
    shoot(world, red, 0, 'sticky');
    run(world, 1);
    expect(blue.slowTime).toBeGreaterThan(0);
    run(world, 1, new Map([[blue.id, { moveZ: 1 }]]));
    expect(Math.hypot(blue.state.vx, blue.state.vz)).toBeCloseTo(cfg.moveSpeed * cfg.stickyMult, 5);
    run(world, cfg.stickyTime, new Map([[blue.id, { moveZ: 1 }]]));
    expect(Math.hypot(blue.state.vx, blue.state.vz)).toBeCloseTo(cfg.moveSpeed, 5);
  });

  it('雪崩球落地后溅射：掩体后面的对手也会被冻到，队友不受影响', () => {
    // 蓝队躲在一堵墙后面，雪崩球砸在墙上
    const map = flatMap([{ kind: 'box', cx: 5, cz: 0, hx: 0.2, hz: 2, y0: 0, height: 2 }]);
    const { world, red, blue } = setup(map);
    const mate = addActor(world, 0, '队友', false);
    place(mate, 4, 1);
    place(blue, 6, 0);
    shoot(world, red, 1, 'burst');
    const events = run(world, 1);
    expect(ofType(events, 'burst')).toHaveLength(1);
    const splashed = ofType(events, 'splash');
    expect(splashed).toHaveLength(1);
    expect(splashed[0]!.actorId).toBe(blue.id);
    expect(blue.freeze).toBeGreaterThan(cfg.burstFreeze * 0.4);
    expect(blue.freeze).toBeLessThanOrEqual(cfg.burstFreeze);
    expect(mate.freeze).toBe(0);
    expect(red.stats.hits).toBe(1);
  });

  it('雪崩球直接命中一个人时不会对他重复计算溅射', () => {
    const { world, red, blue } = setup();
    shoot(world, red, 1, 'burst');
    const events = run(world, 1);
    expect(ofType(events, 'splash')).toHaveLength(0);
    expect(blue.freeze).toBe(50);
  });
});

describe('雪墙', () => {
  const build = (world: SimWorld, actor: Actor, seconds = cfg.wallBuildTime + 0.1) =>
    run(world, seconds, new Map([[actor.id, { build: true }]]));

  it('按住筑墙键读条 1.5 秒，消耗 3 个雪球，在面前筑起一面墙', () => {
    const { world, red } = setup();
    place(red, 0, 0, 5);
    // 面朝 +X
    red.state = { ...red.state, yaw: -Math.PI / 2 };
    expect(ofType(build(world, red, cfg.wallBuildTime - 0.2), 'wallBuilt')).toHaveLength(0);
    expect(red.channel).toMatchObject({ kind: 'build' });
    const built = ofType(build(world, red, 0.3), 'wallBuilt');
    expect(built).toHaveLength(1);
    expect(red.state.ammo).toBe(2);
    expect(red.stats.walls).toBe(1);
    expect(world.walls).toHaveLength(1);
    const o = world.walls[0]!.obstacle;
    expect(o.cx).toBeCloseTo(cfg.wallDistance, 5);
    expect(o.cz).toBeCloseTo(0, 5);
    // 墙面垂直于朝向：沿 z 方向 0.9 米处还在墙里
    expect(distanceToObstacle(o, cfg.wallDistance, 0.9)).toBe(0);
    expect(world.map.obstacles).toContain(o);
  });

  it('读条时不能移动，松开按键读条作废', () => {
    const { world, red } = setup();
    place(red, 0, 0, 5);
    run(world, 0.8, new Map([[red.id, { build: true, moveZ: 1 }]]));
    expect(Math.hypot(red.state.x, red.state.z)).toBeLessThan(1e-6);
    run(world, 0.2);
    expect(red.channel).toBeNull();
    expect(ofType(build(world, red, cfg.wallBuildTime - 0.2), 'wallBuilt')).toHaveLength(0);
    expect(red.state.ammo).toBe(5);
  });

  it('雪球不够、站在冰面上、面前有障碍物或有人时不能筑墙', () => {
    const { world, red, blue } = setup();
    place(red, 0, 0, 2);
    expect(checkWall(world, red).problem).toBe('ammo');
    place(red, 0, 0, 5);
    expect(checkWall(world, red).problem).toBeNull();
    red.state = { ...red.state, yaw: -Math.PI / 2 };
    place(blue, cfg.wallDistance, 0.5);
    expect(checkWall(world, red).problem).toBe('blocked');

    const icy = setup({ ...flatMap(), groundAt: () => 'ice' as const });
    place(icy.red, 0, 0, 5);
    expect(checkWall(icy.world, icy.red).problem).toBe('ground');

    const boxed = setup(flatMap([{ kind: 'cylinder', cx: 0, cz: -cfg.wallDistance, radius: 0.5, y0: 0, height: 2 }]));
    place(boxed.red, 0, 0, 5);
    boxed.red.state = { ...boxed.red.state, yaw: 0 };
    expect(checkWall(boxed.world, boxed.red).problem).toBe('blocked');
    expect(ofType(build(boxed.world, boxed.red), 'wallBuilt')).toHaveLength(0);
  });

  it('雪墙挡住双方的雪球和角色，被打 6 下后碎掉', () => {
    const { world, red, blue } = setup();
    place(red, 0, 0, 5);
    red.state = { ...red.state, yaw: -Math.PI / 2 };
    build(world, red);
    expect(world.walls).toHaveLength(1);

    // 蓝队从墙的另一边走过来，被墙挡住
    place(blue, 4, 0);
    run(world, 2, new Map([[blue.id, { moveZ: 1 }]]));
    expect(blue.state.x).toBeGreaterThan(cfg.wallDistance + cfg.wallHalfThickness + cfg.playerRadius - 0.01);

    // 轻投算 1 下：前 5 下墙还在，雪球被挡住
    for (let i = 0; i < 5; i++) {
      shoot(world, red, 0, 'normal', 0.6, 0);
      const events = run(world, 0.5);
      expect(ofType(events, 'wallHit')).toHaveLength(1);
      expect(ofType(events, 'impact')[0]!.hit.look).toBe('wall');
    }
    expect(blue.freeze).toBe(0);
    shoot(world, red, 0, 'normal', 0.6, 0);
    const last = run(world, 0.5);
    expect(ofType(last, 'wallBroken')).toHaveLength(1);
    expect(ofType(last, 'wallBroken')[0]!.replaced).toBe(false);
    expect(world.walls).toHaveLength(0);
    expect(world.map.obstacles).toHaveLength(0);
  });

  it('蓄力过半的雪球算 2 下', () => {
    const { world, red } = setup();
    place(red, 0, 0, 5);
    red.state = { ...red.state, yaw: -Math.PI / 2 };
    build(world, red);
    for (let i = 0; i < 2; i++) {
      shoot(world, red, 1, 'normal', 0.6, 0);
      run(world, 0.5);
    }
    expect(world.walls[0]!.hp).toBe(cfg.wallHits - 4);
  });

  it('每人最多 3 面墙，再筑时最旧的一面消失', () => {
    const { world, red } = setup();
    const ids: number[] = [];
    for (let i = 0; i < 4; i++) {
      place(red, i * 5, 20, 5);
      const events = build(world, red);
      ids.push(ofType(events, 'wallBuilt')[0]!.wallId);
      if (i === 3) {
        const gone = ofType(events, 'wallBroken');
        expect(gone).toHaveLength(1);
        expect(gone[0]).toMatchObject({ wallId: ids[0], replaced: true });
      }
    }
    expect(world.walls.map((w) => w.id)).toEqual(ids.slice(1));
  });

  it('不修改传入的地图：雪墙只加在这一局自己的障碍物列表里', () => {
    const map = flatMap();
    const { world, red } = setup(map);
    place(red, 0, 0, 5);
    build(world, red);
    expect(world.map.obstacles).toHaveLength(1);
    expect(map.obstacles).toHaveLength(0);
  });
});

describe('救援', () => {
  function frozenMate(): { world: SimWorld; red: Actor; mate: Actor; blue: Actor } {
    const { world, red, blue } = setup();
    const mate = addActor(world, 0, '队友', false);
    place(mate, 1.2, 0);
    place(blue, 40, 40);
    mate.freeze = cfg.freezeMax;
    mate.snowmanTime = cfg.snowmanTime;
    return { world, red, mate, blue };
  }

  it('走到变成雪人的队友身边按住互动键 2 秒把他救起：原地复活，冻结值 50，有 2 秒保护', () => {
    const { world, red, mate } = frozenMate();
    expect(rescueTarget(world, red)).toBe(mate);
    const hold = new Map([[red.id, { interact: true }]]);
    expect(ofType(run(world, cfg.rescueTime - 0.2, hold), 'rescue')).toHaveLength(0);
    expect(red.channel).toMatchObject({ kind: 'rescue', targetId: mate.id });
    const rescued = ofType(run(world, 0.3, hold), 'rescue');
    expect(rescued).toHaveLength(1);
    expect(rescued[0]).toMatchObject({ actorId: mate.id, byId: red.id });
    expect(mate.snowmanTime).toBe(0);
    expect(mate.freeze).toBe(cfg.rescueFreeze);
    expect(mate.protectTime).toBeGreaterThan(cfg.rescueProtect - 0.2);
    expect(mate.state.x).toBeCloseTo(1.2, 5);
    expect(red.stats.rescues).toBe(1);
  });

  it('救人时不能移动和投掷，中途松手要重新读条', () => {
    const { world, red, mate } = frozenMate();
    place(red, 0, 0, 3);
    run(world, 1, new Map([[red.id, { interact: true, moveZ: 1, charge: true }]]));
    expect(Math.hypot(red.state.x, red.state.z)).toBeLessThan(1e-6);
    expect(world.balls).toHaveLength(0);
    expect(red.state.charging).toBe(false);
    run(world, 0.1);
    run(world, cfg.rescueTime - 0.5, new Map([[red.id, { interact: true }]]));
    expect(mate.snowmanTime).toBeGreaterThan(0);
  });

  it('离得太远救不了，也不能救对方的雪人', () => {
    const { world, red, mate, blue } = frozenMate();
    place(mate, cfg.rescueRange + 0.5, 0);
    expect(rescueTarget(world, red)).toBeNull();
    place(blue, 1, 0);
    blue.snowmanTime = 5;
    expect(rescueTarget(world, red)).toBeNull();
  });
});

describe('基地', () => {
  const withBases = (): MapDef => ({
    ...flatMap(),
    bases: [
      { x: -20, z: 0, radius: 6 },
      { x: 20, z: 0, radius: 6 },
    ],
  });

  it('在己方营火旁冻结值不用等就快速消退', () => {
    const { world, red } = setup(withBases());
    place(red, -18, 0);
    red.freeze = 80;
    red.sinceHit = 0;
    run(world, 2);
    expect(red.freeze).toBeCloseTo(80 - cfg.baseWarmRate * 2, 3);
  });

  it('闯进对方基地会持续被冻，待久了变成雪人，对方得分', () => {
    const { world, red } = setup(withBases());
    place(red, 18, 0);
    run(world, 2);
    expect(red.freeze).toBeCloseTo(cfg.baseChillRate * 2, 3);
    const events = run(world, cfg.freezeMax / cfg.baseChillRate);
    const frozen = ofType(events, 'snowman');
    expect(frozen).toHaveLength(1);
    expect(frozen[0]).toMatchObject({ actorId: red.id, byId: -1 });
    expect(world.scores).toEqual([0, 1]);
  });
});

describe('对局流程：团队雪仗', () => {
  it('开局倒计时期间不能移动和投掷，只能转动视角', () => {
    const { world, red } = setup(flatMap(), { ready: true });
    expect(world.phase).toBe('ready');
    const events = run(world, cfg.readyTime - 0.2, new Map([[red.id, { moveZ: 1, charge: true, yaw: 1 }]]));
    expect(events).toHaveLength(0);
    expect(Math.hypot(red.state.x, red.state.z)).toBe(0);
    expect(red.state.yaw).toBe(1);
    const start = ofType(run(world, 0.3), 'phase');
    expect(start).toEqual([{ type: 'phase', phase: 'play', winner: -1 }]);
    expect(world.phase).toBe('play');
    expect(world.timeLeft).toBeGreaterThan(cfg.matchTime - 0.3);
  });

  it('目标分 = 人数较多一方的人数 × 6', () => {
    const { world } = setup();
    expect(targetScore(world)).toBe(cfg.scorePerPlayer);
    addActor(world, 0, '甲', true);
    addActor(world, 0, '乙', true);
    expect(targetScore(world)).toBe(cfg.scorePerPlayer * 3);
  });

  it('先达到目标分的一方获胜，之后对局停止', () => {
    const { world, red, blue } = setup();
    world.scores = [cfg.scorePerPlayer - 1, 2];
    blue.freeze = 60;
    shoot(world, red);
    const events = run(world, 1);
    const over = ofType(events, 'phase');
    expect(over).toEqual([{ type: 'phase', phase: 'over', winner: 0 }]);
    expect(world.phase).toBe('over');
    expect(world.winner).toBe(0);
    const time = world.time;
    expect(run(world, 1, new Map([[red.id, { moveZ: 1 }]]))).toHaveLength(0);
    expect(world.time).toBe(time);
    expect(red.state.x).toBe(0);
  });

  it('时间到，分高的一方获胜', () => {
    const { world } = setup();
    world.scores = [1, 3];
    world.timeLeft = 0.5;
    const over = ofType(run(world, 1), 'phase');
    expect(over).toEqual([{ type: 'phase', phase: 'over', winner: 1 }]);
  });

  it('时间到还是平局就加时，下一分制胜', () => {
    const { world, red, blue } = setup();
    world.scores = [2, 2];
    world.timeLeft = 0.5;
    expect(ofType(run(world, 3), 'phase')).toHaveLength(0);
    expect(world.overtime).toBe(true);
    expect(world.phase).toBe('play');
    blue.freeze = 60;
    shoot(world, red);
    expect(ofType(run(world, 1), 'phase')).toEqual([{ type: 'phase', phase: 'over', winner: 0 }]);
  });
});

describe('守护雪人模式', () => {
  function guard(): { world: SimWorld; red: Actor; blue: Actor; redGuard: Actor; blueGuard: Actor } {
    const { world, red, blue } = setup(flatMap(), { mode: 'guard' });
    const redGuard = findGuardian(world, 0)!;
    const blueGuard = findGuardian(world, 1)!;
    // 红队站在蓝队大雪人（x = 30）西边 6 米处
    place(red, 24, 0);
    place(blue, 0, 30);
    return { world, red, blue, redGuard, blueGuard };
  }

  it('两队各有一个大雪人，立在地图指定的位置，本身也挡路', () => {
    const { world, redGuard, blueGuard } = guard();
    expect(redGuard).toMatchObject({ guardian: true, team: 0, hp: cfg.guardianHp });
    expect(blueGuard.state.x).toBe(30);
    expect(circleBlocked(world.map, 30, 0, cfg.playerRadius)).toBe(true);
    // 大雪人不占出生点
    expect(world.actors.filter((a) => !a.guardian)).toHaveLength(2);
  });

  it('砸对方的大雪人让它掉耐久：轻投 1 点，蓄力过半 2 点，冰球再加 1 点', () => {
    const { world, red, blueGuard } = guard();
    shoot(world, red, 0);
    const hit = ofType(run(world, 1), 'guardianHit');
    expect(hit).toHaveLength(1);
    expect(hit[0]).toMatchObject({ team: 1, amount: -1, hp: cfg.guardianHp - 1 });
    shoot(world, red, 1);
    run(world, 1);
    expect(blueGuard.hp).toBe(cfg.guardianHp - 3);
    shoot(world, red, 1, 'ice');
    run(world, 1);
    expect(blueGuard.hp).toBe(cfg.guardianHp - 6);
    expect(red.stats.hits).toBe(3);
    // 大雪人不会像玩家那样被冻住
    expect(blueGuard.freeze).toBe(0);
    expect(blueGuard.snowmanTime).toBe(0);
  });

  it('把雪球糊回自家大雪人身上可以修复，但不会超过上限', () => {
    const { world, blue, blueGuard } = guard();
    place(blue, 24, 0);
    blueGuard.hp = 10;
    shoot(world, blue, 1);
    const hit = ofType(run(world, 1), 'guardianHit');
    expect(hit[0]).toMatchObject({ team: 1, amount: cfg.guardianRepair });
    expect(blueGuard.hp).toBe(10 + cfg.guardianRepair);
    blueGuard.hp = cfg.guardianHp;
    shoot(world, blue, 1);
    run(world, 1);
    expect(blueGuard.hp).toBe(cfg.guardianHp);
  });

  it('把对方的大雪人砸倒就获胜；打成雪人不决定胜负', () => {
    const { world, red, blue, blueGuard } = guard();
    world.scores = [0, 50];
    blueGuard.hp = 2;
    place(blue, 0, 30);
    shoot(world, red, 1);
    const over = ofType(run(world, 1), 'phase');
    expect(over).toEqual([{ type: 'phase', phase: 'over', winner: 0 }]);
  });

  it('时间到，大雪人剩余耐久多的一方获胜', () => {
    const { world, redGuard } = guard();
    redGuard.hp = 20;
    world.timeLeft = 0.2;
    expect(ofType(run(world, 1), 'phase')).toEqual([{ type: 'phase', phase: 'over', winner: 1 }]);
  });
});

describe('机器人使用新机制', () => {
  const SKILL = { ...skillForDifficulty(1), aimError: 0, reaction: 0, dodgeChance: 0 };

  function botRun(world: SimWorld, brains: Map<number, BotBrain>, seconds: number): SimEvent[] {
    const events: SimEvent[] = [];
    for (let i = 0; i < Math.round(seconds / TICK_DT); i++) {
      events.push(
        ...stepWorld(world, (a) => {
          const brain = brains.get(a.id);
          return brain ? botThink(brain, a, world, SKILL) : makeInput(a.state.yaw);
        }),
      );
    }
    return events;
  }

  it('附近没有对手时，走过去把变成雪人的队友救起来', () => {
    const world = createWorld(flatMap(), cfg);
    const bot = addActor(world, 0, '机器人', true);
    const mate = addActor(world, 0, '队友', false);
    place(bot, 0, 0, 5);
    place(mate, 7, 3);
    mate.freeze = cfg.freezeMax;
    mate.snowmanTime = cfg.snowmanTime;
    const events = botRun(world, new Map([[bot.id, createBot(3, 0)]]), 6);
    expect(ofType(events, 'rescue')).toHaveLength(1);
    expect(mate.snowmanTime).toBe(0);
  });

  it('会顺路去捡附近的礼物盒', () => {
    const world = createWorld(flatMap(), cfg);
    const bot = addActor(world, 0, '机器人', true);
    place(bot, 0, 0, 5);
    drop(world, 'shield', 6, -4);
    const events = botRun(world, new Map([[bot.id, createBot(3, 0)]]), 4);
    expect(ofType(events, 'pickup')).toHaveLength(1);
    expect(bot.shieldTime).toBeGreaterThan(0);
  });

  it('快被冻住、附近又没有掩体时，自己筑一面墙挡在面前', () => {
    const world = createWorld(flatMap(), cfg);
    const dummy = addActor(world, 0, '假人', false);
    const bot = addActor(world, 1, '机器人', true);
    place(dummy, 0, 0);
    place(bot, 9, 0, 5);
    const brain = createBot(11, Math.PI / 2);
    brain.mode = 'retreat';
    bot.freeze = 70;
    bot.sinceHit = 0;
    bot.lastHitBy = dummy.id;
    const events = botRun(world, new Map([[bot.id, brain]]), 3);
    const built = ofType(events, 'wallBuilt');
    expect(built).toHaveLength(1);
    // 墙筑在机器人和假人之间
    expect(built[0]!.x).toBeLessThan(bot.state.x);
    expect(built[0]!.x).toBeGreaterThan(dummy.state.x);
  });

  it('不往对方基地里闯', () => {
    const map: MapDef = {
      ...flatMap(),
      bases: [
        { x: -20, z: 0, radius: 6 },
        { x: 20, z: 0, radius: 6 },
      ],
    };
    const world = createWorld(map, cfg);
    const dummy = addActor(world, 1, '假人', false);
    const bot = addActor(world, 0, '机器人', true);
    place(dummy, 20, 2);
    place(bot, 0, 0, 5);
    const brains = new Map([[bot.id, createBot(5, -Math.PI / 2)]]);
    let closest = Infinity;
    for (let i = 0; i < 20; i++) {
      botRun(world, brains, 1);
      closest = Math.min(closest, Math.hypot(bot.state.x - 20, bot.state.z));
    }
    expect(closest).toBeGreaterThan(6);
    expect(bot.stats.timesFrozen).toBe(0);
    // 仍然会站在基地外面朝里扔
    expect(bot.stats.throws).toBeGreaterThan(3);
  });

  it('守护雪人模式：3 对 3 打 3 分钟，双方的大雪人都挨了打，没有人卡死', () => {
    const world = createWorld(PINE_TOWN, cfg, { mode: 'guard', seed: 9 });
    const brains = new Map<number, BotBrain>();
    for (let i = 0; i < 6; i++) {
      const actor = addActor(world, i % 2, `机器人${i}`, true);
      brains.set(actor.id, createBot(900 + i * 101, actor.state.yaw));
    }
    const skill = skillForDifficulty(0.6);
    const events: SimEvent[] = [];
    for (let i = 0; i < 180 / TICK_DT && world.phase !== 'over'; i++) {
      events.push(...stepWorld(world, (a) => botThink(brains.get(a.id)!, a, world, skill)));
    }
    const hits = ofType(events, 'guardianHit').filter((e) => e.amount < 0);
    expect(hits.filter((e) => e.team === 0).length).toBeGreaterThan(3);
    expect(hits.filter((e) => e.team === 1).length).toBeGreaterThan(3);
    for (const a of world.actors) {
      expect(Number.isFinite(a.state.x) && Number.isFinite(a.state.z)).toBe(true);
      expect(Math.abs(a.state.x)).toBeLessThanOrEqual(PINE_TOWN.halfX);
      expect(Math.abs(a.state.z)).toBeLessThanOrEqual(PINE_TOWN.halfZ);
    }
  });
});
