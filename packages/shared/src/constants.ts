export const TICK_RATE = 30;
export const TICK_DT = 1 / TICK_RATE;

/** 所有玩法数值。对应 docs/01-游戏设计.md 第 11 节，单位为米、秒。 */
export interface GameConfig {
  moveSpeed: number;
  scoopMoveMult: number;
  accelSnow: number;
  accelIce: number;
  playerRadius: number;
  playerHeight: number;

  maxAmmo: number;
  scoopTime: number;
  pileScoopMult: number;

  maxChargeTime: number;
  throwSpeedMin: number;
  throwSpeedMax: number;
  gravity: number;
  throwInterval: number;
  /** 出手方向相对视线额外上抬的角度。取 12 度时，满蓄力的雪球在约 5–9 米内大致落在准星所指的位置 */
  throwLiftDeg: number;
  throwHeight: number;
  throwForward: number;
  throwSide: number;
  snowballRadius: number;
  snowballLifetime: number;

  freezeMax: number;
  freezeHitMin: number;
  freezeHitMax: number;
  freezeDecayDelay: number;
  freezeDecayRate: number;
  /** 变成雪人后多久在基地重生 */
  snowmanTime: number;
  respawnProtect: number;
  respawnAmmo: number;
  /** 被命中时沿雪球方向获得的速度，米/秒 */
  hitKnockback: number;

  dodgeDistance: number;
  dodgeDuration: number;
  dodgeRecover: number;
  dodgeCooldown: number;

  /** 开局前双方在基地就位的倒计时 */
  readyTime: number;
  /** 一局对战的最长时间 */
  matchTime: number;
  /** 团队雪仗的目标分 = 每队人数 × 这个值 */
  scorePerPlayer: number;

  /** 在己方基地里冻结值每秒消退多少 */
  baseWarmRate: number;
  /** 在对方基地里冻结值每秒增加多少，防止堵门 */
  baseChillRate: number;

  rescueRange: number;
  rescueTime: number;
  /** 被救起后的冻结值 */
  rescueFreeze: number;
  rescueProtect: number;

  /** 筑一面雪墙消耗的雪球数 */
  wallCost: number;
  wallBuildTime: number;
  wallHalfWidth: number;
  wallHalfThickness: number;
  wallHeight: number;
  /** 雪墙能承受的命中次数，蓄力过半的雪球算 2 次 */
  wallHits: number;
  wallMaxPerPlayer: number;
  /** 雪墙筑在面前多远 */
  wallDistance: number;

  /** 礼物盒被捡走后多久重新刷出 */
  itemRespawn: number;
  itemFirstSpawn: number;
  itemPickupRadius: number;
  iceSpeedMult: number;
  iceFreezeBonus: number;
  burstRadius: number;
  /** 雪崩球溅射中心的冻结值，越靠外越少 */
  burstFreeze: number;
  stickyTime: number;
  stickyMult: number;
  tripleSpreadDeg: number;
  bootsTime: number;
  bootsMult: number;
  shieldTime: number;

  /** "守护雪人"模式里大雪人的耐久 */
  guardianHp: number;
  guardianRadius: number;
  guardianHeight: number;
  /** 把雪球糊回自家大雪人身上，每个恢复多少耐久 */
  guardianRepair: number;
}

export const DEFAULT_CONFIG: Readonly<GameConfig> = Object.freeze({
  moveSpeed: 5,
  scoopMoveMult: 0.5,
  accelSnow: 40,
  accelIce: 5,
  playerRadius: 0.4,
  playerHeight: 1.6,

  maxAmmo: 5,
  scoopTime: 0.8,
  pileScoopMult: 2,

  maxChargeTime: 1,
  throwSpeedMin: 12,
  throwSpeedMax: 26,
  gravity: 20,
  throwInterval: 0.4,
  throwLiftDeg: 12,
  throwHeight: 1.25,
  throwForward: 0.4,
  throwSide: 0.3,
  snowballRadius: 0.2,
  snowballLifetime: 6,

  freezeMax: 100,
  freezeHitMin: 30,
  freezeHitMax: 50,
  freezeDecayDelay: 4,
  freezeDecayRate: 10,
  snowmanTime: 8,
  respawnProtect: 3,
  respawnAmmo: 2,
  hitKnockback: 1.5,

  dodgeDistance: 4,
  dodgeDuration: 0.4,
  dodgeRecover: 0.25,
  dodgeCooldown: 3,

  readyTime: 3,
  matchTime: 240,
  scorePerPlayer: 6,

  baseWarmRate: 25,
  baseChillRate: 15,

  rescueRange: 2,
  rescueTime: 2,
  rescueFreeze: 50,
  rescueProtect: 2,

  wallCost: 3,
  wallBuildTime: 1.5,
  wallHalfWidth: 1,
  wallHalfThickness: 0.28,
  wallHeight: 1.2,
  wallHits: 6,
  wallMaxPerPlayer: 3,
  wallDistance: 1.3,

  itemRespawn: 50,
  itemFirstSpawn: 10,
  itemPickupRadius: 1,
  iceSpeedMult: 1.3,
  iceFreezeBonus: 20,
  burstRadius: 3,
  burstFreeze: 35,
  stickyTime: 4,
  stickyMult: 0.5,
  tripleSpreadDeg: 7,
  bootsTime: 8,
  bootsMult: 1.4,
  shieldTime: 15,

  guardianHp: 100,
  guardianRadius: 0.9,
  guardianHeight: 2.6,
  guardianRepair: 1,
});
