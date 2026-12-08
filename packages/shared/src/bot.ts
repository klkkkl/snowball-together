import { computeThrow, predictTrajectory, solveLaunchPitch, throwSpeed } from './ballistics.ts';
import { circleBlocked } from './collision.ts';
import { TICK_DT } from './constants.ts';
import type { GameConfig } from './constants.ts';
import type { PlayerInput } from './movement.ts';
import { checkWall, hitboxHeight } from './sim.ts';
import type { Actor, SimBall, SimWorld } from './sim.ts';
import type { MapDef, Obstacle } from './types.ts';
import { angleDiff, clamp, wrapAngle, yawToward } from './types.ts';

/** 机器人的水平。全部由一个 0–1 的难度值换算而来，见 skillForDifficulty。 */
export interface BotSkill {
  /** 瞄准误差的标准差，弧度 */
  aimError: number;
  /** 发现新目标后多久才开始出手，秒 */
  reaction: number;
  /** 发现来球时扑倒躲开的概率 */
  dodgeChance: number;
  /** 对移动目标打提前量的准确程度，0 为完全不打提前量 */
  leadAccuracy: number;
  /** 两次投掷之间的平均停顿，秒 */
  throwPause: number;
  /** 转身速度，弧度/秒 */
  turnRate: number;
}

export function skillForDifficulty(difficulty: number): BotSkill {
  const k = clamp(difficulty, 0, 1);
  const mix = (easy: number, hard: number) => easy + (hard - easy) * k;
  return {
    aimError: mix(0.17, 0.025),
    reaction: mix(1, 0.15),
    dodgeChance: mix(0.05, 0.75),
    leadAccuracy: mix(0.2, 1),
    throwPause: mix(1.6, 0.25),
    turnRate: mix(4, 12),
  };
}

/**
 * roam：没有发现对手，四处走动寻找
 * resupply：雪球不够，找掩体搓雪
 * engage：追到合适的距离，横移并投掷
 * retreat：快被冻住了，躲到掩体后面等冻结值消退
 */
export type BotMode = 'roam' | 'resupply' | 'engage' | 'retreat';

export interface BotBrain {
  seed: number;
  seq: number;
  mode: BotMode;
  modeTime: number;
  targetId: number;
  reactTimer: number;
  yaw: number;
  pitch: number;
  strafeDir: number;
  strafeTimer: number;
  chargeGoal: number;
  highArc: boolean;
  aimYawErr: number;
  aimPitchErr: number;
  throwTimer: number;
  refillGoal: number;
  roamX: number;
  roamZ: number;
  roamTimer: number;
  avoidDir: number;
  stuckTimer: number;
  lastX: number;
  lastZ: number;
  /** 已经判断过要不要躲的来球，避免对同一个球反复掷骰子 */
  checkedBalls: number[];
  /** 正在去办的顺路事（救哪个队友、捡哪个礼物盒）以及已经花了多久 */
  errand: string;
  errandTime: number;
  /** 走了半天也没走到的那件事，暂时不再去 */
  errandSkip: string;
  errandSkipTime: number;
}

const AWARENESS = 32;
const RANGE_NEAR = 5;
const RANGE_FAR = 11;
const COVER_SEARCH = 10;
const REVENGE_WINDOW = 6;
/** 守护雪人模式的进攻手只理会这个距离以内的对手 */
const GUARD_PUSH = 8;

export function createBot(seed: number, yaw = 0): BotBrain {
  return {
    seed: seed | 0,
    seq: 0,
    mode: 'roam',
    modeTime: 0,
    targetId: -1,
    reactTimer: 0,
    yaw,
    pitch: 0,
    strafeDir: seed % 2 === 0 ? 1 : -1,
    strafeTimer: 0,
    chargeGoal: 0,
    highArc: false,
    aimYawErr: 0,
    aimPitchErr: 0,
    throwTimer: 0,
    refillGoal: 3,
    roamX: 0,
    roamZ: 0,
    roamTimer: 0,
    avoidDir: seed % 3 === 0 ? -1 : 1,
    stuckTimer: 0,
    lastX: 0,
    lastZ: 0,
    checkedBalls: [],
    errand: '',
    errandTime: 0,
    errandSkip: '',
    errandSkipTime: 0,
  };
}

/** 可重复的伪随机数（mulberry32），保证相同的种子得到相同的行为 */
function rand(b: BotBrain): number {
  b.seed = (b.seed + 0x6d2b79f5) | 0;
  let t = b.seed;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

/** 近似标准正态分布 */
function gauss(b: BotBrain): number {
  return (rand(b) + rand(b) + rand(b) + rand(b) - 2) * 1.732;
}

/**
 * 守护雪人模式里的分工：每三个机器人里有一个留守，在自家大雪人附近活动；
 * 其余的负责进攻，直奔对方的大雪人，只对付挡在近处的对手。
 */
function isDefender(self: Actor): boolean {
  return self.id % 3 === 0;
}

function pickTarget(b: BotBrain, self: Actor, world: SimWorld): Actor | null {
  const attacker = world.mode === 'guard' && !isDefender(self);
  let best: Actor | null = null;
  let bestScore = Infinity;
  for (const other of world.actors) {
    if (other.team === self.team || other.snowmanTime > 0) continue;
    const dist = Math.hypot(other.state.x - self.state.x, other.state.z - self.state.z);
    const revenge = other.id === self.lastHitBy && self.sinceHit < REVENGE_WINDOW;
    let score = dist;
    if (other.guardian) {
      // 进攻手不管多远都盯着对方的大雪人；留守的只在路过时顺手打
      if (!attacker && dist > AWARENESS) continue;
      score += attacker ? -GUARD_PUSH : 6;
    } else if (!revenge && dist > (attacker ? GUARD_PUSH : AWARENESS)) {
      continue;
    }
    if (other.protectTime > 0) score += 12;
    if (other.id === b.targetId) score -= 3;
    // 谁打了我就优先找谁
    if (revenge) score -= 10;
    if (score < bestScore) {
      bestScore = score;
      best = other;
    }
  }
  return best;
}

interface Point {
  x: number;
  z: number;
}

/** 障碍物沿水平方向 (ax, az)（单位向量）伸出去多远 */
function obstacleExtent(o: Obstacle, ax: number, az: number): number {
  if (o.kind === 'cylinder') return o.radius;
  const yaw = o.yaw ?? 0;
  const cos = Math.cos(yaw);
  const sin = Math.sin(yaw);
  return o.hx * Math.abs(ax * cos - az * sin) + o.hz * Math.abs(ax * sin + az * cos);
}

/** 找一个能挡在自己和威胁之间的掩体，返回掩体背后的站位 */
function findCover(self: Actor, threat: Point, map: MapDef, cfg: GameConfig): Point | null {
  let best: Point | null = null;
  let bestDist = COVER_SEARCH;
  for (const o of map.obstacles) {
    if (o.ballOnly || o.height < 1) continue;
    let ax = o.cx - threat.x;
    let az = o.cz - threat.z;
    const len = Math.hypot(ax, az);
    if (len < 1e-3) continue;
    ax /= len;
    az /= len;
    const reach = obstacleExtent(o, ax, az) + cfg.playerRadius + 0.45;
    const x = o.cx + ax * reach;
    const z = o.cz + az * reach;
    const dist = Math.hypot(x - self.state.x, z - self.state.z);
    if (dist >= bestDist) continue;
    if (map.groundAt(x, z) !== 'snow' || circleBlocked(map, x, z, cfg.playerRadius)) continue;
    bestDist = dist;
    best = { x, z };
  }
  return best;
}

function nearestPile(self: Actor, map: MapDef): Point | null {
  let best: Point | null = null;
  let bestDist = Infinity;
  for (const p of map.snowPiles) {
    const d = Math.hypot(p.x - self.state.x, p.z - self.state.z);
    if (d < bestDist) {
      bestDist = d;
      // 站在雪堆靠自己这一侧的范围内，而不是挤到雪堆中心去
      const k = d > 1e-3 ? Math.max(0, d - p.radius * 0.7) / d : 0;
      best = { x: self.state.x + (p.x - self.state.x) * k, z: self.state.z + (p.z - self.state.z) * k };
    }
  }
  return best;
}

/** 离自己最近的一块能搓雪、能站人的地面。站在冰面或硬地上没有雪球时用它找路 */
function nearestSnow(self: Actor, map: MapDef, cfg: GameConfig): Point | null {
  for (const r of [1.5, 3, 4.5, 6, 8, 10, 13]) {
    let best: Point | null = null;
    let bestScore = Infinity;
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      const x = self.state.x + Math.cos(a) * r;
      const z = self.state.z + Math.sin(a) * r;
      if (map.groundAt(x, z) !== 'snow' || circleBlocked(map, x, z, cfg.playerRadius + 0.2)) continue;
      // 同样远的几个方向里，优先选朝自己基地那一侧的
      const score = self.team === 0 ? x : -x;
      if (score < bestScore) {
        bestScore = score;
        best = { x, z };
      }
    }
    if (best) return best;
  }
  return null;
}

interface Aim {
  ok: boolean;
  yaw: number;
  pitch: number;
}

/** 算出要命中目标应该朝哪看：考虑出手点偏移、抛物线和目标移动的提前量 */
function solveAim(
  self: Actor,
  target: Actor,
  cfg: GameConfig,
  charge: number,
  lead: number,
  high: boolean,
): Aim {
  const s = self.state;
  const t = target.state;
  const speed = throwSpeed(charge, cfg);
  const lift = (cfg.throwLiftDeg * Math.PI) / 180;
  const aimY = t.y + hitboxHeight(target, cfg) * 0.55 + 0.1;
  let ax = t.x;
  let az = t.z;
  let yaw = yawToward(ax - s.x, az - s.z);
  let pitch = 0;
  for (let i = 0; i < 3; i++) {
    const sin = Math.sin(yaw);
    const cos = Math.cos(yaw);
    const ox = s.x - sin * cfg.throwForward + cos * cfg.throwSide;
    const oz = s.z - cos * cfg.throwForward - sin * cfg.throwSide;
    const dx = ax - ox;
    const dz = az - oz;
    const d = Math.hypot(dx, dz);
    yaw = yawToward(dx, dz);
    const p = solveLaunchPitch(d, aimY - (s.y + cfg.throwHeight), speed, cfg.gravity, high);
    if (p === null) return { ok: false, yaw, pitch: 0.5 };
    pitch = p;
    const flight = d / Math.max(1e-3, speed * Math.cos(p));
    ax = t.x + t.vx * flight * lead;
    az = t.z + t.vz * flight * lead;
  }
  return { ok: true, yaw, pitch: pitch - lift };
}

/** 按这个瞄准方向扔出去，会不会在够到目标之前就撞上障碍物 */
function pathBlocked(self: Actor, target: Actor, world: SimWorld, aim: Aim, charge: number): boolean {
  const s = self.state;
  const spec = computeThrow(s.x, s.y, s.z, aim.yaw, aim.pitch, charge, world.cfg);
  const { hit } = predictTrajectory(spec, { map: world.map, targets: [] }, world.cfg, TICK_DT);
  if (!hit || hit.kind !== 'obstacle') return false;
  const reach = Math.hypot(hit.x - spec.x, hit.z - spec.z);
  const need = Math.hypot(target.state.x - spec.x, target.state.z - spec.z);
  return reach < need - 1.2;
}

/** 对方的雪球是否马上要打到自己；是的话返回应该往哪边扑 */
function incomingThreat(self: Actor, ball: SimBall, cfg: GameConfig): Point | null {
  const s = self.state;
  const speed2 = ball.vx * ball.vx + ball.vz * ball.vz;
  if (speed2 < 1) return null;
  const rx = s.x - ball.x;
  const rz = s.z - ball.z;
  const t = (rx * ball.vx + rz * ball.vz) / speed2;
  if (t < 0.05 || t > 0.45) return null;
  const missX = rx - ball.vx * t;
  const missZ = rz - ball.vz * t;
  if (Math.hypot(missX, missZ) > 0.95) return null;
  const y = ball.y + ball.vy * t - 0.5 * cfg.gravity * t * t;
  if (y < s.y - 0.2 || y > s.y + cfg.playerHeight + 0.3) return null;
  // 垂直于来球方向，往已经偏离的那一侧扑
  const speed = Math.sqrt(speed2);
  const px = -ball.vz / speed;
  const pz = ball.vx / speed;
  const side = missX * px + missZ * pz >= 0 ? 1 : -1;
  return { x: px * side, z: pz * side };
}

/** 朝想去的方向走；前方被挡住时向两侧偏转绕开 */
function steer(b: BotBrain, self: Actor, map: MapDef, cfg: GameConfig, wx: number, wz: number): Point {
  const len = Math.hypot(wx, wz);
  if (len < 1e-3) return { x: 0, z: 0 };
  const dx = wx / len;
  const dz = wz / len;
  const probe = 1.2;
  const a = b.avoidDir;
  for (const angle of [0, 0.6 * a, -0.6 * a, 1.2 * a, -1.2 * a, 1.9 * a, -1.9 * a]) {
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const x = dx * cos - dz * sin;
    const z = dx * sin + dz * cos;
    if (!circleBlocked(map, self.state.x + x * probe, self.state.z + z * probe, cfg.playerRadius + 0.05)) {
      return { x, z };
    }
  }
  return { x: dx, z: dz };
}

function turnToward(current: number, wanted: number, maxStep: number): number {
  const diff = angleDiff(current, wanted);
  return wrapAngle(current + clamp(diff, -maxStep, maxStep));
}

function setMode(b: BotBrain, mode: BotMode): void {
  if (b.mode === mode) return;
  b.mode = mode;
  b.modeTime = 0;
}

/**
 * 机器人的一步决策：观察当前对局，输出和真人完全相同结构的输入。
 * 会修改 brain（机器人的记忆），不修改对局。相同的种子和对局得到相同的输出。
 */
export function botThink(
  b: BotBrain,
  self: Actor,
  world: SimWorld,
  skill: BotSkill,
  dt: number = TICK_DT,
): PlayerInput {
  const { map, cfg } = world;
  const s = self.state;
  b.seq++;
  const input: PlayerInput = {
    seq: b.seq,
    moveX: 0,
    moveZ: 0,
    yaw: b.yaw,
    pitch: b.pitch,
    scoop: false,
    charge: false,
    dodge: false,
    interact: false,
    build: false,
  };
  const team = self.team === 0 ? 0 : 1;
  const home = map.bases[team];
  const foeBase = map.bases[1 - team]!;

  if (self.snowmanTime > 0) {
    // 变成雪人后只能左右张望
    b.yaw = wrapAngle(b.yaw + Math.sin(world.time * 2.2 + self.id) * dt * 1.6);
    b.pitch = 0;
    b.targetId = -1;
    b.mode = 'roam';
    b.modeTime = 0;
    input.yaw = b.yaw;
    input.pitch = 0;
    return input;
  }

  b.modeTime += dt;
  b.reactTimer = Math.max(0, b.reactTimer - dt);
  b.throwTimer = Math.max(0, b.throwTimer - dt);
  b.strafeTimer -= dt;
  b.roamTimer -= dt;

  const justHit = self.sinceHit < dt * 1.5 && self.lastHitBy >= 0;
  const target = pickTarget(b, self, world);
  if (target) {
    if (target.id !== b.targetId) {
      b.targetId = target.id;
      // 被打了之后反应更快
      b.reactTimer = justHit ? skill.reaction * 0.3 : skill.reaction;
    }
  } else {
    b.targetId = -1;
  }
  const dist = target ? Math.hypot(target.state.x - s.x, target.state.z - s.z) : Infinity;

  // ---- 决定当前该做什么 ----
  if (b.mode === 'resupply') {
    if (s.ammo >= Math.min(b.refillGoal, cfg.maxAmmo)) {
      setMode(b, target ? 'engage' : 'roam');
    } else if (target && s.ammo > 0 && (dist < 6 || justHit)) {
      // 搓雪时被贴脸或者挨了打，手里有雪球就先还击
      setMode(b, 'engage');
    }
  } else if (b.mode === 'retreat') {
    const recovered = self.freeze < 35 || self.sinceHit > cfg.freezeDecayDelay + 1.5;
    if (!target || recovered || b.modeTime > 7) setMode(b, target ? 'engage' : 'roam');
  } else if (s.ammo === 0 && !s.charging) {
    b.refillGoal = Math.min(cfg.maxAmmo, 2 + Math.floor(rand(b) * 3));
    setMode(b, 'resupply');
  } else if (target && justHit && self.freeze >= 60 && rand(b) < 0.7) {
    setMode(b, 'retreat');
  } else if (target) {
    setMode(b, 'engage');
  } else if (s.ammo < cfg.maxAmmo) {
    b.refillGoal = cfg.maxAmmo;
    setMode(b, 'resupply');
  } else {
    setMode(b, 'roam');
  }

  // ---- 按当前模式决定往哪走、是否搓雪 ----
  let wx = 0;
  let wz = 0;
  let wantBuild = false;
  const onSnow = map.groundAt(s.x, s.z) === 'snow';

  if (b.mode === 'engage' && target) {
    const tx = (target.state.x - s.x) / Math.max(dist, 1e-3);
    const tz = (target.state.z - s.z) / Math.max(dist, 1e-3);
    if (b.strafeTimer <= 0) {
      b.strafeDir = rand(b) < 0.5 ? 1 : -1;
      b.strafeTimer = 0.6 + rand(b) * 1.4;
    }
    if (dist > RANGE_FAR) {
      // 追击：目标太远就追上去
      wx = tx;
      wz = tz;
    } else if (dist < RANGE_NEAR) {
      wx = -tx - tz * b.strafeDir * 0.5;
      wz = -tz + tx * b.strafeDir * 0.5;
    } else {
      wx = -tz * b.strafeDir + tx * 0.2;
      wz = tx * b.strafeDir + tz * 0.2;
    }
  } else if (b.mode === 'resupply' || b.mode === 'retreat') {
    let goal: Point | null = null;
    const homeDist = Math.hypot(home.x - s.x, home.z - s.z);
    if (b.mode === 'retreat' && homeDist < 16) {
      // 基地不远：回营火旁取暖，冻结值消退得快得多
      const k = Math.min(homeDist, home.radius * 0.5) / Math.max(homeDist, 1e-3);
      goal = { x: home.x + (s.x - home.x) * k, z: home.z + (s.z - home.z) * k };
    }
    if (!goal && target && dist < 18) goal = findCover(self, target.state, map, cfg);
    if (!goal && b.mode === 'retreat' && target && dist > 4 && s.ammo >= cfg.wallCost) {
      // 附近没有掩体：自己筑一面墙
      wantBuild = true;
    }
    if (!goal && !target) goal = nearestPile(self, map);
    if (goal) {
      const gx = goal.x - s.x;
      const gz = goal.z - s.z;
      if (Math.hypot(gx, gz) > 0.5) {
        wx = gx;
        wz = gz;
      }
    } else if (target && dist < 10 && !wantBuild) {
      // 附近没有掩体就边退边搓
      wx = s.x - target.state.x;
      wz = s.z - target.state.z;
    }
    if (!onSnow && s.ammo < cfg.maxAmmo) {
      // 脚下搓不了雪（冰面、桥面、石板）：先走到最近的雪地上，别的都往后放
      const snow = nearestSnow(self, map, cfg);
      if (snow) {
        wx = snow.x - s.x;
        wz = snow.z - s.z;
        wantBuild = false;
      }
    }
    input.scoop = onSnow && s.ammo < cfg.maxAmmo;
  } else {
    const reached = Math.hypot(b.roamX - s.x, b.roamZ - s.z) < 1.5;
    if (b.roamTimer <= 0 || reached) {
      for (let i = 0; i < 6; i++) {
        let x = (rand(b) * 2 - 1) * map.halfX * 0.75;
        let z = (rand(b) * 2 - 1) * map.halfZ * 0.8;
        if (world.mode === 'guard') {
          // 守护雪人模式：留守的在自家大雪人前面巡逻，进攻的朝对方的大雪人推进
          const toward = team === 0 ? 1 : -1;
          const g = isDefender(self) ? map.guardians[team] : map.guardians[1 - team]!;
          x = g.x + toward * (isDefender(self) ? 3 + rand(b) * 5 : -8);
          z = g.z + (rand(b) * 2 - 1) * 8;
        }
        if (map.groundAt(x, z) === 'ice' || circleBlocked(map, x, z, cfg.playerRadius + 0.3)) continue;
        b.roamX = x;
        b.roamZ = z;
        break;
      }
      b.roamTimer = 5 + rand(b) * 4;
    }
    wx = b.roamX - s.x;
    wz = b.roamZ - s.z;
  }

  // ---- 顺手的事：附近没有威胁时去救队友、捡道具 ----
  const threatened = target !== null && !target.guardian && dist < 9;
  let errand = '';
  b.errandSkipTime = Math.max(0, b.errandSkipTime - dt);
  if (b.errandSkipTime <= 0) b.errandSkip = '';
  if (!threatened && b.mode !== 'retreat') {
    let mate: Actor | null = null;
    let mateDist = 12;
    for (const other of world.actors) {
      // 快要自己重生的队友不值得跑过去
      if (other === self || other.team !== self.team || other.guardian || other.snowmanTime < 3) continue;
      if (b.errandSkip === `mate${other.id}`) continue;
      const d = Math.hypot(other.state.x - s.x, other.state.z - s.z);
      if (d < mateDist) {
        mateDist = d;
        mate = other;
      }
    }
    if (mate) {
      errand = `mate${mate.id}`;
      if (mateDist <= cfg.rescueRange * 0.85) {
        input.interact = true;
        wx = 0;
        wz = 0;
      } else {
        wx = mate.state.x - s.x;
        wz = mate.state.z - s.z;
      }
    } else {
      let nearest = 9;
      for (const p of world.pickups) {
        if (b.errandSkip === `item${p.id}`) continue;
        const d = Math.hypot(p.x - s.x, p.z - s.z);
        if (d < nearest) {
          nearest = d;
          wx = p.x - s.x;
          wz = p.z - s.z;
          errand = `item${p.id}`;
        }
      }
    }
  }
  // 直线走过去可能被栏杆之类的东西拦住：同一件事 5 秒还没办成就先放弃，过一阵再说
  if (errand !== b.errand) {
    b.errand = errand;
    b.errandTime = 0;
  } else if (errand !== '' && !input.interact) {
    b.errandTime += dt;
    if (b.errandTime > 5) {
      b.errandSkip = errand;
      b.errandSkipTime = 15;
      b.errand = '';
    }
  }

  // 不往对方基地里闯：进去会一直被冻
  const foeDist = Math.hypot(s.x - foeBase.x, s.z - foeBase.z);
  if (foeDist < foeBase.radius + 1.5) {
    wx = s.x - foeBase.x;
    wz = s.z - foeBase.z;
    input.interact = false;
    wantBuild = false;
  }

  // 不和队友挤在一起
  for (const other of world.actors) {
    if (other === self || other.team !== self.team || other.snowmanTime > 0 || other.guardian) continue;
    const ox = s.x - other.state.x;
    const oz = s.z - other.state.z;
    const d = Math.hypot(ox, oz);
    if (d > 1e-3 && d < 1.8) {
      const len = Math.hypot(wx, wz) || 1;
      wx = wx / len + (ox / d) * (1.8 - d);
      wz = wz / len + (oz / d) * (1.8 - d);
    }
  }

  const wantsMove = Math.hypot(wx, wz) > 1e-3;
  b.stuckTimer += dt;
  if (b.stuckTimer >= 0.5) {
    // 想走却没怎么动，说明卡住了，换一边绕
    if (wantsMove && Math.hypot(s.x - b.lastX, s.z - b.lastZ) < 0.35) b.avoidDir = -b.avoidDir;
    b.stuckTimer = 0;
    b.lastX = s.x;
    b.lastZ = s.z;
  }
  const move = steer(b, self, map, cfg, wx, wz);

  // ---- 瞄准与投掷 ----
  let wantYaw = wantsMove ? yawToward(move.x, move.z) : b.yaw;
  let wantPitch = 0;
  const canFight = b.mode === 'engage' && target !== null;

  if (target && (canFight || s.charging)) {
    const charge = s.charging ? b.chargeGoal : clamp((dist - 2) / 14, 0.3, 1);
    const high = s.charging ? b.highArc : false;
    const aim = solveAim(self, target, cfg, charge, skill.leadAccuracy, high);
    wantYaw = aim.yaw + (s.charging ? b.aimYawErr : 0);
    wantPitch = aim.pitch + (s.charging ? b.aimPitchErr : 0);

    if (s.charging) {
      // 蓄到预定力度就松手
      input.charge = canFight && s.chargeTime + 1e-6 < b.chargeGoal * cfg.maxChargeTime;
      if (!input.charge) b.throwTimer = skill.throwPause * (0.6 + rand(b) * 0.8);
    } else if (
      canFight &&
      s.ammo > 0 &&
      s.action === 'normal' &&
      s.throwCooldown <= 0 &&
      b.throwTimer <= 0 &&
      b.reactTimer <= 0 &&
      target.protectTime <= 0 &&
      Math.abs(angleDiff(b.yaw, aim.yaw)) < 0.6
    ) {
      let goal = clamp(charge + (rand(b) - 0.3) * 0.2, 0.25, 1);
      let plan = solveAim(self, target, cfg, goal, skill.leadAccuracy, false);
      if (!plan.ok) {
        goal = 1;
        plan = solveAim(self, target, cfg, goal, skill.leadAccuracy, false);
      }
      let lob = false;
      if (plan.ok && pathBlocked(self, target, world, plan, goal)) {
        // 直线被掩体挡住：改用高抛越过去
        const arc = solveAim(self, target, cfg, goal, skill.leadAccuracy, true);
        if (arc.ok && dist > 6 && !pathBlocked(self, target, world, arc, goal)) {
          plan = arc;
          lob = true;
        } else {
          plan = { ...plan, ok: false };
        }
      }
      if (plan.ok) {
        b.chargeGoal = goal;
        b.highArc = lob;
        // 目标跑得越快、距离越远越难瞄准；高抛也更不准
        const moving = Math.hypot(target.state.vx, target.state.vz) / cfg.moveSpeed;
        const spread = skill.aimError * (1 + 0.5 * moving) * (lob ? 1.5 : 1);
        b.aimYawErr = gauss(b) * spread;
        b.aimPitchErr = gauss(b) * spread * 0.6;
        input.charge = true;
      } else {
        // 打不到：换个角度再试
        b.throwTimer = 0.35;
        b.strafeTimer = 0;
      }
    }
  } else if (target) {
    // 搓雪或撤退时也盯着威胁的方向
    wantYaw = yawToward(target.state.x - s.x, target.state.z - s.z);
    if (wantBuild && Math.abs(angleDiff(b.yaw, wantYaw)) < 0.35 && checkWall(world, self).obstacle) {
      input.build = true;
      input.scoop = false;
    }
  }

  b.yaw = turnToward(b.yaw, wantYaw, skill.turnRate * dt);
  b.pitch = clamp(b.pitch + clamp(wantPitch - b.pitch, -skill.turnRate * dt, skill.turnRate * dt), -1.2, 1.3);
  input.yaw = b.yaw;
  input.pitch = b.pitch;

  // ---- 躲避来球 ----
  let dodge: Point | null = null;
  if (s.dodgeCooldown <= 0 && (s.action === 'normal' || s.action === 'scooping')) {
    for (const ball of world.balls) {
      if (ball.team === self.team || b.checkedBalls.includes(ball.id)) continue;
      const escape = incomingThreat(self, ball, cfg);
      if (!escape) continue;
      b.checkedBalls.push(ball.id);
      if (b.checkedBalls.length > 16) b.checkedBalls.shift();
      if (rand(b) < skill.dodgeChance) {
        dodge = escape;
        break;
      }
    }
  }

  // 把世界坐标下的移动方向换算成相对自身朝向的摇杆输入
  const dir = dodge ?? move;
  const sin = Math.sin(b.yaw);
  const cos = Math.cos(b.yaw);
  input.moveX = clamp(dir.x * cos - dir.z * sin, -1, 1);
  input.moveZ = clamp(-dir.x * sin - dir.z * cos, -1, 1);
  if (dodge) {
    input.dodge = true;
    input.charge = false;
    input.scoop = false;
    input.interact = false;
    input.build = false;
  }
  return input;
}
