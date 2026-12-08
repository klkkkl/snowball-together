import { describe, expect, it } from 'vitest';
import {
  DEFAULT_CONFIG,
  PINE_TOWN,
  TICK_DT,
  addActor,
  botThink,
  circleBlocked,
  createBot,
  createWorld,
  skillForDifficulty,
  solveLaunchPitch,
  spawnBall,
  stepWorld,
} from '../src/index.ts';
import type { Actor, BotBrain, BotSkill, MapDef, SimEvent, SimWorld } from '../src/index.ts';
import { flatMap, makeInput } from './helpers.ts';

const cfg = DEFAULT_CONFIG;
const SHARP: BotSkill = { ...skillForDifficulty(1), aimError: 0, reaction: 0, dodgeChance: 0 };

interface Match {
  world: SimWorld;
  brains: Map<number, BotBrain>;
}

function place(actor: Actor, x: number, z: number, ammo = actor.state.ammo): void {
  actor.state = { ...actor.state, x, z, y: 0, ammo };
  actor.prev = actor.state;
}

/** 一个站着不动的红队假人，加一个蓝队机器人 */
function duel(botX: number, botAmmo: number): Match & { dummy: Actor; bot: Actor; brain: BotBrain } {
  const world = createWorld(flatMap(), cfg);
  const dummy = addActor(world, 0, '假人', false);
  const bot = addActor(world, 1, '机器人', true);
  place(dummy, 0, 0);
  place(bot, botX, 0, botAmmo);
  const brain = createBot(7, bot.state.yaw);
  return { world, brains: new Map([[bot.id, brain]]), dummy, bot, brain };
}

function run(m: Match, seconds: number, skill: BotSkill): SimEvent[] {
  const events: SimEvent[] = [];
  const ticks = Math.round(seconds / TICK_DT);
  for (let i = 0; i < ticks; i++) {
    events.push(
      ...stepWorld(m.world, (a) => {
        const brain = m.brains.get(a.id);
        return brain ? botThink(brain, a, m.world, skill) : makeInput(a.state.yaw);
      }),
    );
  }
  return events;
}

function teamMatch(map: MapDef, perTeam: number, seed: number): Match {
  const world = createWorld(map, cfg);
  const brains = new Map<number, BotBrain>();
  for (let i = 0; i < perTeam * 2; i++) {
    const actor = addActor(world, i % 2, `机器人${i}`, true);
    brains.set(actor.id, createBot(seed + i * 101, actor.state.yaw));
  }
  return { world, brains };
}

const dist = (a: Actor, b: Actor) => Math.hypot(a.state.x - b.state.x, a.state.z - b.state.z);

describe('出手仰角求解', () => {
  it('低抛和高抛两条弧线都能落在目标处', () => {
    for (const high of [false, true]) {
      const pitch = solveLaunchPitch(12, -0.5, 20, cfg.gravity, high)!;
      const t = 12 / (20 * Math.cos(pitch));
      const y = 20 * Math.sin(pitch) * t - 0.5 * cfg.gravity * t * t;
      expect(y).toBeCloseTo(-0.5, 6);
    }
    expect(solveLaunchPitch(12, 0, 20, cfg.gravity, true)!).toBeGreaterThan(
      solveLaunchPitch(12, 0, 20, cfg.gravity, false)!,
    );
  });

  it('超出射程时返回 null', () => {
    expect(solveLaunchPitch(60, 0, 20, cfg.gravity)).toBeNull();
  });
});

describe('机器人：补给', () => {
  it('没有雪球时先搓雪，搓够了才开打', () => {
    const m = duel(10, 0);
    run(m, 1.5, SHARP);
    expect(m.brain.mode).toBe('resupply');
    expect(m.bot.state.ammo).toBe(1);
    expect(m.bot.stats.throws).toBe(0);
    run(m, 6, SHARP);
    expect(m.bot.stats.throws).toBeGreaterThan(0);
  });

  it('附近有掩体时躲到掩体背后搓雪', () => {
    const m = duel(10, 0);
    m.world.map.obstacles.push({ kind: 'box', cx: 12, cz: 3, hx: 0.4, hz: 1.2, y0: 0, height: 1.2 });
    // 掩体在 (12, 3)，假人在原点：搓雪期间机器人应该绕到掩体背对假人的那一侧，大约是 (13.5, 3.4)
    m.brain.refillGoal = cfg.maxAmmo;
    let closest = Infinity;
    for (let i = 0; i < 120 && m.brain.mode !== 'engage'; i++) {
      run(m, TICK_DT, SHARP);
      if (i === 0) m.brain.refillGoal = cfg.maxAmmo;
      closest = Math.min(closest, Math.hypot(m.bot.state.x - 13.5, m.bot.state.z - 3.4));
    }
    expect(closest).toBeLessThan(0.8);
    expect(m.bot.state.ammo).toBeGreaterThanOrEqual(3);
  });
});

describe('机器人：打击、追击、还击', () => {
  it('能打中站着不动的对手，并最终把对方打成雪人', () => {
    const m = duel(10, 5);
    const events = run(m, 10, SHARP);
    expect(m.bot.stats.hits).toBeGreaterThanOrEqual(2);
    expect(events.some((e) => e.type === 'snowman' && e.actorId === m.dummy.id)).toBe(true);
    // 瞄准没有误差时不应该浪费太多雪球
    expect(m.bot.stats.hits / m.bot.stats.throws).toBeGreaterThan(0.7);
  });

  it('能打中匀速横向移动的对手（提前量）', () => {
    const m = duel(10, 5);
    let hits = 0;
    for (let i = 0; i < 240 && hits === 0; i++) {
      // 假人以 3 米/秒沿 z 方向来回走
      const dir = Math.floor(i / 60) % 2 === 0 ? 1 : -1;
      m.dummy.state = { ...m.dummy.state, z: m.dummy.state.z + dir * 3 * TICK_DT, vz: dir * 3 };
      run(m, TICK_DT, SHARP);
      hits = m.bot.stats.hits;
    }
    expect(hits).toBeGreaterThan(0);
  });

  it('对手太远时追上去，进入射程后保持距离', () => {
    const m = duel(28, 5);
    // 把投掷间隔拉得很长，免得假人被打成雪人后机器人失去目标
    const patient = { ...SHARP, throwPause: 99 };
    run(m, 4, patient);
    expect(dist(m.bot, m.dummy)).toBeLessThan(13);
    run(m, 6, patient);
    const d = dist(m.bot, m.dummy);
    expect(d).toBeGreaterThan(3.5);
    expect(d).toBeLessThan(13);
  });

  it('直线被墙挡住时改用高抛越过去', () => {
    const m = duel(12, 5);
    m.world.map.obstacles.push({ kind: 'box', cx: 6, cz: 0, hx: 0.3, hz: 30, y0: 0, height: 2.2 });
    run(m, 12, { ...SHARP, throwPause: 0.5 });
    expect(m.bot.stats.throws).toBeGreaterThan(0);
    expect(m.bot.stats.hits).toBeGreaterThan(0);
  });

  it('被视野外的对手打中后，转过去找对方算账', () => {
    const m = duel(0, 5);
    place(m.dummy, -50, 0);
    run(m, 1, SHARP);
    expect(m.brain.targetId).toBe(-1);

    spawnBall(m.world, m.dummy, {
      x: m.bot.state.x - 1,
      y: 1,
      z: m.bot.state.z,
      vx: 20,
      vy: 0,
      vz: 0,
      charge: 0,
    });
    run(m, 0.2, SHARP);
    expect(m.bot.freeze).toBe(30);
    expect(m.brain.targetId).toBe(m.dummy.id);
    expect(m.brain.mode).toBe('engage');
    const before = dist(m.bot, m.dummy);
    run(m, 3, SHARP);
    expect(dist(m.bot, m.dummy)).toBeLessThan(before - 8);
  });

  it('快被冻住时撤退，不再继续对攻', () => {
    const m = duel(8, 5);
    m.bot.freeze = 40;
    let retreated = false;
    // 撤退有随机性，多打几次总会触发
    for (let i = 0; i < 6 && !retreated; i++) {
      m.bot.freeze = 40;
      m.bot.snowmanTime = 0;
      spawnBall(m.world, m.dummy, {
        x: m.bot.state.x - 2,
        y: 1,
        z: m.bot.state.z,
        vx: 20,
        vy: 1,
        vz: 0,
        charge: 0,
      });
      for (let t = 0; t < 12 && !retreated; t++) {
        run(m, TICK_DT, SHARP);
        retreated = m.brain.mode === 'retreat';
      }
    }
    expect(retreated).toBe(true);
  });
});

describe('机器人：躲避', () => {
  it('看到来球会扑倒躲开', () => {
    const m = duel(10, 5);
    spawnBall(m.world, m.dummy, { x: 0.5, y: 1.2, z: 0, vx: 22, vy: 1.5, vz: 0, charge: 1 });
    const events = run(m, 1, { ...SHARP, dodgeChance: 1 });
    expect(events.some((e) => e.type === 'dodge' && e.actorId === m.bot.id)).toBe(true);
    expect(m.bot.freeze).toBe(0);
  });

  it('难度低时不躲', () => {
    const m = duel(10, 5);
    spawnBall(m.world, m.dummy, { x: 0.5, y: 1.2, z: 0, vx: 22, vy: 1.5, vz: 0, charge: 1 });
    // 让机器人站着不动，排除横移碰巧躲开的情况
    const events = run(m, 1, { ...SHARP, dodgeChance: 0, turnRate: 0 });
    expect(events.some((e) => e.type === 'dodge')).toBe(false);
  });
});

describe('机器人：整场对局', () => {
  it('相同的种子打出完全相同的对局', () => {
    const play = () => {
      const m = teamMatch(PINE_TOWN, 3, 42);
      run(m, 30, skillForDifficulty(0.6));
      return {
        scores: m.world.scores,
        actors: m.world.actors.map((a) => [a.state.x, a.state.z, a.freeze, a.stats.throws]),
      };
    };
    expect(play()).toEqual(play());
  });

  it('3 对 3 在松林小镇打 2 分钟：会互相打成雪人，没有人卡死或走出场外', () => {
    const m = teamMatch(PINE_TOWN, 3, 1234);
    const skill = skillForDifficulty(0.6);
    const travelled = new Map<number, number>();
    const window = 10;
    let stuck = 0;
    for (let t = 0; t < 120; t += window) {
      const before = m.world.actors.map((a) => ({ a, x: a.state.x, z: a.state.z }));
      let moved = new Map<number, number>();
      for (let i = 0; i < window / TICK_DT; i++) {
        const prev = m.world.actors.map((a) => [a.state.x, a.state.z] as const);
        run(m, TICK_DT, skill);
        m.world.actors.forEach((a, k) => {
          const step = Math.hypot(a.state.x - prev[k]![0], a.state.z - prev[k]![1]);
          // 重生时的瞬移不算路程
          if (step < 1) {
            moved.set(a.id, (moved.get(a.id) ?? 0) + step);
            travelled.set(a.id, (travelled.get(a.id) ?? 0) + step);
          }
        });
      }
      // 10 秒里几乎没挪动就算卡住了一次
      for (const { a } of before) if ((moved.get(a.id) ?? 0) < 2) stuck++;
      moved = new Map();
    }

    expect(m.world.scores[0] + m.world.scores[1]).toBeGreaterThan(2);
    for (const a of m.world.actors) {
      expect(Number.isFinite(a.state.x) && Number.isFinite(a.state.z)).toBe(true);
      expect(Math.abs(a.state.x)).toBeLessThanOrEqual(PINE_TOWN.halfX);
      expect(Math.abs(a.state.z)).toBeLessThanOrEqual(PINE_TOWN.halfZ);
      expect(circleBlocked(PINE_TOWN, a.state.x, a.state.z, cfg.playerRadius - 0.02)).toBe(false);
      expect(a.stats.throws).toBeGreaterThan(3);
      expect(travelled.get(a.id) ?? 0).toBeGreaterThan(60);
    }
    // 6 个机器人 × 12 个时间窗口，变成雪人的 8 秒里本来就不能动，允许少量窗口不动
    expect(stuck).toBeLessThan(12);
  });

  it('难度越高命中率越高', () => {
    const accuracy = (difficulty: number) => {
      let hits = 0;
      let throws = 0;
      for (const seed of [1, 2, 3]) {
        const m = teamMatch(PINE_TOWN, 3, seed * 977);
        run(m, 90, skillForDifficulty(difficulty));
        for (const a of m.world.actors) {
          hits += a.stats.hits;
          throws += a.stats.throws;
        }
      }
      return hits / throws;
    };
    const easy = accuracy(0.1);
    const hard = accuracy(0.9);
    expect(hard).toBeGreaterThan(easy);
    expect(easy).toBeLessThan(0.35);
  });
});
