import { freezeForCharge, stepSnowball } from './ballistics.ts';
import type { Snowball, SnowballHit, ThrowSpec } from './ballistics.ts';
import { circleBlocked, distanceToObstacle } from './collision.ts';
import { TICK_DT } from './constants.ts';
import type { GameConfig } from './constants.ts';
import { createPlayerStateAt, stepPlayer } from './movement.ts';
import type { PlayerInput, PlayerState } from './movement.ts';
import type { BoxObstacle, HitTarget, MapDef, Spawn } from './types.ts';

/**
 * 道具。前四种是特殊雪球，捡到后下一次投掷生效；后四种捡到立即生效。
 * ice 冰球：飞得更快，冻结值加得更多
 * burst 雪崩球：落点小范围溅射，可以打到掩体后的人
 * sticky 黏雪球：命中后让对方短时间减速
 * triple 三连发：一次扔出呈扇形的三个雪球
 * cocoa 热可可：冻结值清零
 * boots 雪地靴：一段时间内跑得更快
 * shield 护盾：挡下接下来的一次命中
 * bag 补给包：雪球补满
 */
export type ItemKind = 'ice' | 'burst' | 'sticky' | 'triple' | 'cocoa' | 'boots' | 'shield' | 'bag';
export type SpecialKind = 'ice' | 'burst' | 'sticky' | 'triple';
export type BallKind = 'normal' | 'ice' | 'burst' | 'sticky';

export const ITEM_KINDS: readonly ItemKind[] = ['ice', 'burst', 'sticky', 'triple', 'cocoa', 'boots', 'shield', 'bag'];

export function isSpecialKind(kind: ItemKind): kind is SpecialKind {
  return kind === 'ice' || kind === 'burst' || kind === 'sticky' || kind === 'triple';
}

/**
 * team 团队雪仗：把对方打成雪人得分，先到目标分或时间到时分高的一方获胜
 * guard 守护雪人：砸倒对方基地前的大雪人获胜，可以把雪球糊回自家雪人身上修复
 */
export type GameMode = 'team' | 'guard';

/** ready 开局倒计时，play 对战中，over 已分出胜负 */
export type MatchPhase = 'ready' | 'play' | 'over';

export interface ActorStats {
  throws: number;
  hits: number;
  /** 把别人打成雪人的次数 */
  knockouts: number;
  /** 自己被打成雪人的次数 */
  timesFrozen: number;
  rescues: number;
  walls: number;
  items: number;
}

/** 正在读条的动作：筑墙或救人 */
export interface Channel {
  kind: 'build' | 'rescue';
  progress: number;
  /** 救援对象的编号，筑墙时为 -1 */
  targetId: number;
}

/** 场上的一个角色，真人和机器人用同一种结构 */
export interface Actor {
  id: number;
  team: number;
  name: string;
  isBot: boolean;
  state: PlayerState;
  /** 上一步的状态，供渲染在两步之间插值 */
  prev: PlayerState;
  freeze: number;
  /** 距离上一次被命中过去了多久 */
  sinceHit: number;
  lastHitBy: number;
  /** 大于 0 表示正处于雪人状态，数值为距离重生的剩余时间 */
  snowmanTime: number;
  protectTime: number;
  /** 手里的特殊雪球，下一次投掷时用掉 */
  special: SpecialKind | null;
  bootsTime: number;
  shieldTime: number;
  /** 被黏雪球打中后的减速剩余时间 */
  slowTime: number;
  channel: Channel | null;
  /** "守护雪人"模式里的大雪人：不会动，也不会变成普通雪人，只有耐久 */
  guardian: boolean;
  hp: number;
  stats: ActorStats;
}

export interface SimBall extends Snowball {
  team: number;
  kind: BallKind;
  prevX: number;
  prevY: number;
  prevZ: number;
}

export interface Pickup {
  id: number;
  kind: ItemKind;
  x: number;
  y: number;
  z: number;
  /** 来自地图的第几个刷新点 */
  point: number;
}

export interface Wall {
  id: number;
  ownerId: number;
  team: number;
  hp: number;
  obstacle: BoxObstacle;
}

export interface SimWorld {
  /** 本局使用的地图。障碍物列表是这一局私有的副本，玩家筑的雪墙会加进来 */
  map: MapDef;
  cfg: GameConfig;
  mode: GameMode;
  phase: MatchPhase;
  /** ready 阶段是距离开打的时间，play 阶段是本局剩余时间 */
  timeLeft: number;
  /** 时间到了还是平局，进入"下一分制胜"的加时 */
  overtime: boolean;
  /** 获胜的队伍编号，未结束或平局为 -1 */
  winner: number;
  actors: Actor[];
  balls: SimBall[];
  pickups: Pickup[];
  /** 每个道具刷新点距离下次刷新的时间 */
  itemTimers: number[];
  walls: Wall[];
  scores: [number, number];
  time: number;
  seed: number;
  nextActorId: number;
  nextBallId: number;
  nextPickupId: number;
  nextWallId: number;
}

export type SimEvent =
  | { type: 'throw'; actorId: number; charge: number; kind: SpecialKind | null; x: number; y: number; z: number }
  | { type: 'scoop'; actorId: number }
  | { type: 'dodge'; actorId: number }
  | {
      type: 'impact';
      hit: SnowballHit;
      ownerId: number;
      team: number;
      charge: number;
      kind: BallKind;
      /** 雪球命中瞬间的水平飞行方向（单位向量） */
      dirX: number;
      dirZ: number;
      freezeAdded: number;
      /** 打在雪人、重生保护中或有护盾的角色身上，没有效果 */
      blocked: boolean;
    }
  /** byId 为 -1 表示不是被人打的，而是在对方基地里冻住的 */
  | { type: 'snowman'; actorId: number; byId: number }
  | { type: 'respawn'; actorId: number }
  | { type: 'itemSpawn'; kind: ItemKind; x: number; y: number; z: number }
  | { type: 'pickup'; actorId: number; kind: ItemKind; x: number; y: number; z: number }
  | { type: 'burst'; ownerId: number; x: number; y: number; z: number }
  /** 雪崩球溅到了人 */
  | { type: 'splash'; actorId: number; ownerId: number; freezeAdded: number }
  | { type: 'shieldBlock'; actorId: number; ownerId: number }
  | { type: 'rescue'; actorId: number; byId: number }
  | { type: 'wallBuilt'; wallId: number; ownerId: number; x: number; y: number; z: number }
  | { type: 'wallHit'; wallId: number; ownerId: number; x: number; y: number; z: number }
  | { type: 'wallBroken'; wallId: number; x: number; y: number; z: number; replaced: boolean }
  /** amount 为正是修复，为负是受损 */
  | { type: 'guardianHit'; team: number; ownerId: number; amount: number; hp: number; x: number; y: number; z: number }
  | { type: 'phase'; phase: MatchPhase; winner: number };

export interface WorldOptions {
  mode?: GameMode;
  seed?: number;
  /** 为 true 时先进入开局倒计时，否则直接开打 */
  ready?: boolean;
}

function rand(world: SimWorld): number {
  world.seed = (world.seed + 0x6d2b79f5) | 0;
  let t = world.seed;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

function emptyStats(): ActorStats {
  return { throws: 0, hits: 0, knockouts: 0, timesFrozen: 0, rescues: 0, walls: 0, items: 0 };
}

function makeActor(world: SimWorld, team: number, name: string, isBot: boolean, spawn: Spawn): Actor {
  const state = createPlayerStateAt(spawn, world.map, world.cfg.respawnAmmo);
  const actor: Actor = {
    id: world.nextActorId++,
    team,
    name,
    isBot,
    state,
    prev: state,
    freeze: 0,
    sinceHit: 999,
    lastHitBy: -1,
    snowmanTime: 0,
    protectTime: 0,
    special: null,
    bootsTime: 0,
    shieldTime: 0,
    slowTime: 0,
    channel: null,
    guardian: false,
    hp: 0,
    stats: emptyStats(),
  };
  world.actors.push(actor);
  return actor;
}

export function createWorld(map: MapDef, cfg: GameConfig, options: WorldOptions = {}): SimWorld {
  const world: SimWorld = {
    map: { ...map, obstacles: [...map.obstacles] },
    cfg,
    mode: options.mode ?? 'team',
    phase: options.ready ? 'ready' : 'play',
    timeLeft: options.ready ? cfg.readyTime : cfg.matchTime,
    overtime: false,
    winner: -1,
    actors: [],
    balls: [],
    pickups: [],
    itemTimers: map.itemSpawns.map((_, i) => cfg.itemFirstSpawn + i * 1.5),
    walls: [],
    scores: [0, 0],
    time: 0,
    seed: (options.seed ?? 1) | 0,
    nextActorId: 0,
    nextBallId: 1,
    nextPickupId: 1,
    nextWallId: 1,
  };
  if (world.mode === 'guard') {
    for (const team of [0, 1] as const) {
      const at = map.guardians[team];
      const yaw = team === 0 ? -Math.PI / 2 : Math.PI / 2;
      const g = makeActor(world, team, team === 0 ? '红队大雪人' : '蓝队大雪人', false, { x: at.x, z: at.z, yaw });
      g.guardian = true;
      g.hp = cfg.guardianHp;
      g.state = { ...g.state, ammo: 0 };
      g.prev = g.state;
      // 大雪人本身也挡路；比受击范围略小，保证雪球先算作命中雪人
      world.map.obstacles.push({
        kind: 'cylinder',
        look: 'pile',
        cx: at.x,
        cz: at.z,
        radius: cfg.guardianRadius - 0.15,
        y0: g.state.y,
        height: cfg.guardianHeight,
      });
    }
  }
  return world;
}

export function addActor(world: SimWorld, team: number, name: string, isBot: boolean): Actor {
  const spawns = world.map.teamSpawns[team === 0 ? 0 : 1];
  const taken = world.actors.filter((a) => a.team === team && !a.guardian).length;
  return makeActor(world, team, name, isBot, spawns[taken % spawns.length]!);
}

export function findActor(world: SimWorld, id: number): Actor | undefined {
  return world.actors.find((a) => a.id === id);
}

export function findGuardian(world: SimWorld, team: number): Actor | undefined {
  return world.actors.find((a) => a.guardian && a.team === team);
}

/** 团队雪仗的目标分：人数较多一方的人数 × 每人分值 */
export function targetScore(world: SimWorld): number {
  const count = (team: number) => world.actors.filter((a) => a.team === team && !a.guardian).length;
  return Math.max(1, Math.max(count(0), count(1))) * world.cfg.scorePerPlayer;
}

/** 受击判定的高度：扑倒时变矮，搓雪时蹲下 */
export function hitboxHeight(actor: Actor, cfg: GameConfig): number {
  if (actor.guardian) return cfg.guardianHeight;
  if (actor.snowmanTime > 0) return cfg.playerHeight;
  const action = actor.state.action;
  if (action === 'dodging' || action === 'recovering') return cfg.playerHeight * 0.5;
  if (action === 'scooping' || actor.channel) return cfg.playerHeight * 0.75;
  return cfg.playerHeight;
}

/** team 这一队的雪球会撞上的所有角色：对方全员，加上自家的大雪人（用来修复） */
export function targetsAgainst(world: SimWorld, team: number): HitTarget[] {
  const out: HitTarget[] = [];
  for (const a of world.actors) {
    if (a.team === team && !a.guardian) continue;
    out.push({
      id: a.id,
      x: a.state.x,
      y: a.state.y,
      z: a.state.z,
      radius: a.guardian ? world.cfg.guardianRadius : world.cfg.playerRadius,
      height: hitboxHeight(a, world.cfg),
    });
  }
  return out;
}

/** 手里的特殊雪球会把一次投掷变成什么：可能改变速度，也可能变成多个雪球 */
export function specialThrow(
  spec: ThrowSpec,
  special: SpecialKind | null,
  cfg: GameConfig,
): { specs: ThrowSpec[]; kind: BallKind } {
  if (special === 'ice') {
    const k = cfg.iceSpeedMult;
    return { specs: [{ ...spec, vx: spec.vx * k, vy: spec.vy * k, vz: spec.vz * k }], kind: 'ice' };
  }
  if (special === 'triple') {
    const a = (cfg.tripleSpreadDeg * Math.PI) / 180;
    const specs = [-a, 0, a].map((angle) => {
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);
      return { ...spec, vx: spec.vx * cos - spec.vz * sin, vz: spec.vx * sin + spec.vz * cos };
    });
    return { specs, kind: 'normal' };
  }
  return { specs: [spec], kind: special ?? 'normal' };
}

export function spawnBall(world: SimWorld, owner: Actor, spec: ThrowSpec, kind: BallKind = 'normal'): SimBall {
  const ball: SimBall = {
    ...spec,
    id: world.nextBallId++,
    ownerId: owner.id,
    team: owner.team,
    kind,
    age: 0,
    prevX: spec.x,
    prevY: spec.y,
    prevZ: spec.z,
  };
  world.balls.push(ball);
  return ball;
}

/** 身边可以救起的队友：最近的一个变成雪人的队友，没有则返回 null */
export function rescueTarget(world: SimWorld, actor: Actor): Actor | null {
  if (actor.snowmanTime > 0 || actor.guardian) return null;
  let best: Actor | null = null;
  let bestDist = world.cfg.rescueRange;
  for (const other of world.actors) {
    if (other === actor || other.team !== actor.team || other.guardian || other.snowmanTime <= 0) continue;
    const d = Math.hypot(other.state.x - actor.state.x, other.state.z - actor.state.z);
    if (d <= bestDist) {
      bestDist = d;
      best = other;
    }
  }
  return best;
}

export type WallProblem = 'ammo' | 'ground' | 'blocked';

/**
 * 此刻在面前筑墙会筑在哪。筑不了时 obstacle 为 null，problem 说明原因：
 * 雪球不够、脚下或墙的位置不是雪地、位置被障碍物或其他角色占着。
 */
export function checkWall(
  world: SimWorld,
  actor: Actor,
): { obstacle: BoxObstacle | null; problem: WallProblem | null } {
  const { cfg, map } = world;
  const s = actor.state;
  if (s.ammo < cfg.wallCost) return { obstacle: null, problem: 'ammo' };
  const fx = -Math.sin(s.yaw);
  const fz = -Math.cos(s.yaw);
  const cx = s.x + fx * cfg.wallDistance;
  const cz = s.z + fz * cfg.wallDistance;
  const obstacle: BoxObstacle = {
    kind: 'box',
    look: 'wall',
    cx,
    cz,
    hx: cfg.wallHalfWidth,
    hz: cfg.wallHalfThickness,
    yaw: s.yaw,
    y0: map.heightAt(cx, cz),
    height: cfg.wallHeight,
  };
  // 沿墙的方向（角色的左右方向）取几个点检查
  const rx = Math.cos(s.yaw);
  const rz = -Math.sin(s.yaw);
  for (const t of [-1, -0.5, 0, 0.5, 1]) {
    const x = cx + rx * cfg.wallHalfWidth * t;
    const z = cz + rz * cfg.wallHalfWidth * t;
    if (map.groundAt(x, z) !== 'snow') return { obstacle: null, problem: 'ground' };
    if (circleBlocked(map, x, z, cfg.wallHalfThickness + 0.05)) return { obstacle: null, problem: 'blocked' };
  }
  for (const other of world.actors) {
    if (other.guardian) continue;
    if (distanceToObstacle(obstacle, other.state.x, other.state.z) < cfg.playerRadius + 0.05) {
      return { obstacle: null, problem: 'blocked' };
    }
  }
  return { obstacle, problem: null };
}

/** 选离对方活着的角色最远的出生点，减少一重生就挨打的情况 */
function pickSpawn(world: SimWorld, actor: Actor): Spawn {
  const spawns = world.map.teamSpawns[actor.team === 0 ? 0 : 1];
  let best = spawns[0]!;
  let bestDist = -1;
  for (const s of spawns) {
    let nearest = Infinity;
    for (const other of world.actors) {
      if (other === actor || other.snowmanTime > 0 || other.guardian) continue;
      const d = Math.hypot(other.state.x - s.x, other.state.z - s.z);
      // 队友站着的出生点也尽量避开，但优先级低于躲开对手
      nearest = Math.min(nearest, other.team === actor.team ? d + 20 : d);
    }
    if (nearest > bestDist) {
      bestDist = nearest;
      best = s;
    }
  }
  return best;
}

function respawn(world: SimWorld, actor: Actor): void {
  const { cfg, map } = world;
  actor.state = createPlayerStateAt(pickSpawn(world, actor), map, cfg.respawnAmmo);
  actor.prev = actor.state;
  actor.freeze = 0;
  actor.sinceHit = 999;
  actor.lastHitBy = -1;
  actor.snowmanTime = 0;
  actor.protectTime = cfg.respawnProtect;
}

function becomeSnowman(world: SimWorld, victim: Actor, byId: number, events: SimEvent[]): void {
  const { cfg } = world;
  victim.freeze = cfg.freezeMax;
  victim.snowmanTime = cfg.snowmanTime;
  victim.stats.timesFrozen++;
  victim.special = null;
  victim.bootsTime = 0;
  victim.shieldTime = 0;
  victim.slowTime = 0;
  victim.channel = null;
  victim.state = {
    ...victim.state,
    vx: 0,
    vz: 0,
    action: 'normal',
    actionTime: 0,
    charging: false,
    chargeTime: 0,
    scoopProgress: 0,
  };
  const owner = byId >= 0 ? findActor(world, byId) : undefined;
  if (owner) owner.stats.knockouts++;
  world.scores[victim.team === 0 ? 1 : 0]++;
  events.push({ type: 'snowman', actorId: victim.id, byId });
}

/** 给一个角色加冻结值并沿 (dx, dz) 方向击退；满了就变成雪人。返回实际增加的冻结值 */
function addFreeze(
  world: SimWorld,
  victim: Actor,
  amount: number,
  byId: number,
  dx: number,
  dz: number,
  events: SimEvent[],
): number {
  const { cfg } = world;
  const len = Math.hypot(dx, dz);
  const push = len > 1e-6 ? cfg.hitKnockback / len : 0;
  victim.state = { ...victim.state, vx: victim.state.vx + dx * push, vz: victim.state.vz + dz * push };
  victim.freeze += amount;
  victim.sinceHit = 0;
  victim.lastHitBy = byId;
  if (victim.freeze >= cfg.freezeMax) becomeSnowman(world, victim, byId, events);
  return amount;
}

/** 这个角色此刻能不能被雪球伤到 */
function vulnerable(actor: Actor): boolean {
  return !actor.guardian && actor.snowmanTime <= 0 && actor.protectTime <= 0;
}

function removeWall(world: SimWorld, wall: Wall, replaced: boolean, events: SimEvent[]): void {
  world.walls = world.walls.filter((w) => w !== wall);
  const i = world.map.obstacles.indexOf(wall.obstacle);
  if (i >= 0) world.map.obstacles.splice(i, 1);
  const o = wall.obstacle;
  events.push({ type: 'wallBroken', wallId: wall.id, x: o.cx, y: o.y0 + o.height / 2, z: o.cz, replaced });
}

function damageWall(world: SimWorld, wall: Wall, amount: number, ball: SimBall, events: SimEvent[]): void {
  wall.hp -= amount;
  if (wall.hp <= 0) {
    removeWall(world, wall, false, events);
  } else {
    events.push({ type: 'wallHit', wallId: wall.id, ownerId: ball.ownerId, x: ball.x, y: ball.y, z: ball.z });
  }
}

function damageGuardian(world: SimWorld, guardian: Actor, ball: SimBall, amount: number, events: SimEvent[]): void {
  const { cfg } = world;
  const before = guardian.hp;
  guardian.hp = Math.min(cfg.guardianHp, Math.max(0, guardian.hp + amount));
  guardian.sinceHit = 0;
  if (amount < 0) {
    guardian.lastHitBy = ball.ownerId;
    const owner = findActor(world, ball.ownerId);
    if (owner) owner.stats.hits++;
  }
  events.push({
    type: 'guardianHit',
    team: guardian.team,
    ownerId: ball.ownerId,
    amount: guardian.hp - before,
    hp: guardian.hp,
    x: ball.x,
    y: ball.y,
    z: ball.z,
  });
}

/** 一个雪球对雪墙和大雪人造成几点损伤：蓄力过半算 2 点，冰球再加 1 点 */
function ballDamage(ball: SimBall): number {
  return (ball.charge >= 0.5 ? 2 : 1) + (ball.kind === 'ice' ? 1 : 0);
}

/** 雪崩球落点周围的溅射。directId 是已经被直接命中的角色，不重复计算 */
function splash(world: SimWorld, ball: SimBall, directId: number, events: SimEvent[]): void {
  const { cfg } = world;
  events.push({ type: 'burst', ownerId: ball.ownerId, x: ball.x, y: ball.y, z: ball.z });
  for (const a of [...world.actors]) {
    if (a.id === directId || a.team === ball.team) continue;
    const dx = a.state.x - ball.x;
    const dz = a.state.z - ball.z;
    const dy = a.state.y + 0.8 - ball.y;
    const d = Math.hypot(dx, dy, dz);
    if (d > cfg.burstRadius + (a.guardian ? cfg.guardianRadius : 0)) continue;
    if (a.guardian) {
      damageGuardian(world, a, ball, -1, events);
      continue;
    }
    if (!vulnerable(a)) continue;
    if (a.shieldTime > 0) {
      a.shieldTime = 0;
      events.push({ type: 'shieldBlock', actorId: a.id, ownerId: ball.ownerId });
      continue;
    }
    const amount = cfg.burstFreeze * (1 - 0.6 * Math.min(1, d / cfg.burstRadius));
    const owner = findActor(world, ball.ownerId);
    if (owner) owner.stats.hits++;
    addFreeze(world, a, amount, ball.ownerId, dx, dz, events);
    events.push({ type: 'splash', actorId: a.id, ownerId: ball.ownerId, freezeAdded: amount });
  }
  for (const wall of [...world.walls]) {
    const o = wall.obstacle;
    if (Math.abs(ball.y - (o.y0 + o.height / 2)) > cfg.burstRadius) continue;
    if (distanceToObstacle(o, ball.x, ball.z) <= cfg.burstRadius * 0.6) damageWall(world, wall, 2, ball, events);
  }
}

function applyPickup(world: SimWorld, actor: Actor, kind: ItemKind): void {
  const { cfg } = world;
  actor.stats.items++;
  if (isSpecialKind(kind)) {
    actor.special = kind;
  } else if (kind === 'cocoa') {
    actor.freeze = 0;
  } else if (kind === 'boots') {
    actor.bootsTime = cfg.bootsTime;
    actor.slowTime = 0;
  } else if (kind === 'shield') {
    actor.shieldTime = cfg.shieldTime;
  } else {
    actor.state = { ...actor.state, ammo: cfg.maxAmmo };
  }
}

function finishRescue(world: SimWorld, rescuer: Actor, mate: Actor, events: SimEvent[]): void {
  const { cfg } = world;
  mate.snowmanTime = 0;
  mate.freeze = cfg.rescueFreeze;
  mate.protectTime = cfg.rescueProtect;
  mate.sinceHit = 0;
  mate.lastHitBy = -1;
  mate.prev = mate.state;
  rescuer.stats.rescues++;
  events.push({ type: 'rescue', actorId: mate.id, byId: rescuer.id });
}

function finishWall(world: SimWorld, actor: Actor, obstacle: BoxObstacle, events: SimEvent[]): void {
  const { cfg } = world;
  actor.state = { ...actor.state, ammo: actor.state.ammo - cfg.wallCost };
  const wall: Wall = { id: world.nextWallId++, ownerId: actor.id, team: actor.team, hp: cfg.wallHits, obstacle };
  world.walls.push(wall);
  world.map.obstacles.push(obstacle);
  actor.stats.walls++;
  events.push({
    type: 'wallBuilt',
    wallId: wall.id,
    ownerId: actor.id,
    x: obstacle.cx,
    y: obstacle.y0 + obstacle.height / 2,
    z: obstacle.cz,
  });
  const own = world.walls.filter((w) => w.ownerId === actor.id);
  if (own.length > cfg.wallMaxPerPlayer) removeWall(world, own[0]!, true, events);
}

/** 处理按住互动键救人、按住筑墙键筑墙的读条。返回这一步是否在读条（读条时不能移动和投掷） */
function updateChannel(world: SimWorld, actor: Actor, input: PlayerInput, dt: number, events: SimEvent[]): boolean {
  const { cfg } = world;
  const action = actor.state.action;
  const free = action === 'normal' || action === 'scooping';
  let kind: Channel['kind'] | null = null;
  let mate: Actor | null = null;
  let obstacle: BoxObstacle | null = null;
  if (free && input.interact) {
    mate = rescueTarget(world, actor);
    if (mate) kind = 'rescue';
  }
  if (!kind && free && input.build) {
    obstacle = checkWall(world, actor).obstacle;
    if (obstacle) kind = 'build';
  }
  if (!kind) {
    actor.channel = null;
    return false;
  }
  const targetId = mate ? mate.id : -1;
  const cur = actor.channel;
  const progress = (cur && cur.kind === kind && cur.targetId === targetId ? cur.progress : 0) + dt;
  actor.channel = { kind, targetId, progress };
  if (mate && progress >= cfg.rescueTime - 1e-6) {
    finishRescue(world, actor, mate, events);
    actor.channel = null;
  } else if (obstacle && progress >= cfg.wallBuildTime - 1e-6) {
    finishWall(world, actor, obstacle, events);
    actor.channel = null;
  }
  return true;
}

function inZone(actor: Actor, zone: { x: number; z: number; radius: number }): boolean {
  return Math.hypot(actor.state.x - zone.x, actor.state.z - zone.z) < zone.radius;
}

function endMatch(world: SimWorld, winner: number, events: SimEvent[]): void {
  world.phase = 'over';
  world.winner = winner;
  world.balls = [];
  for (const a of world.actors) {
    a.channel = null;
    a.state = { ...a.state, vx: 0, vz: 0, charging: false, chargeTime: 0 };
    a.prev = a.state;
  }
  events.push({ type: 'phase', phase: 'over', winner });
}

function checkEnd(world: SimWorld, events: SimEvent[]): void {
  const timeUp = world.timeLeft <= 0;
  let lead: number;
  let decided = false;
  if (world.mode === 'guard') {
    const red = findGuardian(world, 0)?.hp ?? 0;
    const blue = findGuardian(world, 1)?.hp ?? 0;
    lead = red - blue;
    decided = red <= 0 || blue <= 0;
  } else {
    const target = targetScore(world);
    lead = world.scores[0] - world.scores[1];
    decided = lead !== 0 && (world.scores[0] >= target || world.scores[1] >= target);
  }
  if (decided || (timeUp && lead !== 0)) {
    endMatch(world, lead > 0 ? 0 : lead < 0 ? 1 : -1, events);
  } else if (timeUp) {
    world.overtime = true;
  }
}

/**
 * 把整个对局推进一个固定步长。inputFor 为每个角色提供这一步的输入，真人来自设备，机器人来自 botThink。
 * 阶段 1 的服务器权威模拟会直接调用这个函数。
 */
export function stepWorld(
  world: SimWorld,
  inputFor: (actor: Actor) => PlayerInput,
  dt: number = TICK_DT,
): SimEvent[] {
  const { map, cfg } = world;
  const events: SimEvent[] = [];

  if (world.phase === 'over') {
    for (const actor of world.actors) actor.prev = actor.state;
    return events;
  }
  world.time += dt;

  if (world.phase === 'ready') {
    // 开局倒计时：只能转动视角
    for (const actor of world.actors) {
      actor.prev = actor.state;
      if (actor.guardian) continue;
      const input = inputFor(actor);
      actor.state = { ...actor.state, yaw: input.yaw, pitch: input.pitch };
    }
    world.timeLeft -= dt;
    if (world.timeLeft <= 1e-6) {
      world.phase = 'play';
      world.timeLeft = cfg.matchTime;
      events.push({ type: 'phase', phase: 'play', winner: -1 });
    }
    return events;
  }

  world.timeLeft = Math.max(0, world.timeLeft - dt);

  for (const actor of world.actors) {
    actor.prev = actor.state;
    if (actor.guardian) {
      actor.sinceHit += dt;
      continue;
    }
    const input = inputFor(actor);

    if (actor.snowmanTime > 0) {
      actor.snowmanTime -= dt;
      if (actor.snowmanTime > 0) {
        // 雪人不能动，但可以转动视角
        actor.state = { ...actor.state, yaw: input.yaw, pitch: input.pitch };
      } else {
        respawn(world, actor);
        events.push({ type: 'respawn', actorId: actor.id });
      }
      continue;
    }

    actor.protectTime = Math.max(0, actor.protectTime - dt);
    actor.bootsTime = Math.max(0, actor.bootsTime - dt);
    actor.shieldTime = Math.max(0, actor.shieldTime - dt);
    actor.slowTime = Math.max(0, actor.slowTime - dt);
    actor.sinceHit += dt;

    const team = actor.team === 0 ? 0 : 1;
    if (inZone(actor, map.bases[team])) {
      // 己方营火旁：不用等，直接快速消退
      actor.freeze = Math.max(0, actor.freeze - cfg.baseWarmRate * dt);
    } else if (inZone(actor, map.bases[1 - team]!)) {
      // 闯进对方基地会一直被冻，待久了直接变成雪人
      actor.freeze += cfg.baseChillRate * dt;
      if (actor.freeze >= cfg.freezeMax) {
        becomeSnowman(world, actor, -1, events);
        continue;
      }
    } else if (actor.sinceHit >= cfg.freezeDecayDelay) {
      actor.freeze = Math.max(0, actor.freeze - cfg.freezeDecayRate * dt);
    }

    let stepInput = input;
    if (updateChannel(world, actor, input, dt, events)) {
      stepInput = { ...input, moveX: 0, moveZ: 0, scoop: false, charge: false, dodge: false };
      if (actor.state.charging) actor.state = { ...actor.state, charging: false, chargeTime: 0 };
    }

    const speedMult = (actor.bootsTime > 0 ? cfg.bootsMult : 1) * (actor.slowTime > 0 ? cfg.stickyMult : 1);
    const step = stepPlayer(actor.state, stepInput, map, cfg, dt, speedMult);
    actor.state = step.state;
    if (step.events.scooped) events.push({ type: 'scoop', actorId: actor.id });
    if (step.events.dodged) events.push({ type: 'dodge', actorId: actor.id });
    const thrown = step.events.thrown;
    if (thrown) {
      const special = actor.special;
      actor.special = null;
      const { specs, kind } = specialThrow(thrown, special, cfg);
      for (const spec of specs) spawnBall(world, actor, spec, kind);
      actor.stats.throws += specs.length;
      // 主动投掷会提前结束重生保护
      actor.protectTime = 0;
      events.push({
        type: 'throw',
        actorId: actor.id,
        charge: thrown.charge,
        kind: special,
        x: thrown.x,
        y: thrown.y,
        z: thrown.z,
      });
    }

    for (const p of world.pickups) {
      if (Math.hypot(p.x - actor.state.x, p.z - actor.state.z) > cfg.itemPickupRadius) continue;
      applyPickup(world, actor, p.kind);
      world.pickups = world.pickups.filter((q) => q !== p);
      world.itemTimers[p.point] = cfg.itemRespawn;
      events.push({ type: 'pickup', actorId: actor.id, kind: p.kind, x: p.x, y: p.y, z: p.z });
      break;
    }
  }

  // 礼物盒刷新
  map.itemSpawns.forEach((point, i) => {
    if (world.pickups.some((p) => p.point === i)) return;
    world.itemTimers[i] = (world.itemTimers[i] ?? 0) - dt;
    if (world.itemTimers[i]! > 0) return;
    const kind = ITEM_KINDS[Math.floor(rand(world) * ITEM_KINDS.length)]!;
    const pickup: Pickup = {
      id: world.nextPickupId++,
      kind,
      x: point.x,
      y: map.heightAt(point.x, point.z),
      z: point.z,
      point: i,
    };
    world.pickups.push(pickup);
    events.push({ type: 'itemSpawn', kind, x: pickup.x, y: pickup.y, z: pickup.z });
  });

  const balls = world.balls;
  const alive: SimBall[] = [];
  for (const ball of balls) {
    ball.prevX = ball.x;
    ball.prevY = ball.y;
    ball.prevZ = ball.z;
    // 每个雪球都重新取一次目标：前一个雪球可能刚把人打成雪人，或者打碎了一面墙
    const hit = stepSnowball(ball, { map, targets: targetsAgainst(world, ball.team) }, cfg, dt);
    if (!hit) {
      alive.push(ball);
      continue;
    }
    let freezeAdded = 0;
    let blocked = false;
    let directId = -1;
    if (hit.kind === 'target') {
      const victim = hit.targetId === undefined ? undefined : findActor(world, hit.targetId);
      if (!victim) {
        blocked = true;
      } else if (victim.guardian) {
        directId = victim.id;
        const own = victim.team === ball.team;
        damageGuardian(world, victim, ball, own ? cfg.guardianRepair : -ballDamage(ball), events);
      } else if (!vulnerable(victim)) {
        blocked = true;
      } else if (victim.shieldTime > 0) {
        victim.shieldTime = 0;
        blocked = true;
        directId = victim.id;
        events.push({ type: 'shieldBlock', actorId: victim.id, ownerId: ball.ownerId });
      } else {
        directId = victim.id;
        const owner = findActor(world, ball.ownerId);
        if (owner) owner.stats.hits++;
        if (ball.kind === 'sticky') victim.slowTime = cfg.stickyTime;
        const amount = freezeForCharge(ball.charge, cfg) + (ball.kind === 'ice' ? cfg.iceFreezeBonus : 0);
        freezeAdded = addFreeze(world, victim, amount, ball.ownerId, ball.vx, ball.vz, events);
      }
    } else if (hit.kind === 'obstacle' && hit.obstacle) {
      const wall = world.walls.find((w) => w.obstacle === hit.obstacle);
      if (wall) damageWall(world, wall, ballDamage(ball), ball, events);
    }
    if (ball.kind === 'burst' && hit.kind !== 'expired') splash(world, ball, directId, events);

    const speed = Math.hypot(ball.vx, ball.vz);
    events.push({
      type: 'impact',
      hit,
      ownerId: ball.ownerId,
      team: ball.team,
      charge: ball.charge,
      kind: ball.kind,
      dirX: speed > 1e-6 ? ball.vx / speed : 0,
      dirZ: speed > 1e-6 ? ball.vz / speed : 0,
      freezeAdded,
      blocked,
    });
  }
  world.balls = alive;

  checkEnd(world, events);
  return events;
}
