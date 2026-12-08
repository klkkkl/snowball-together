import { TICK_DT, addActor, botThink, createBot, createWorld, skillForDifficulty, stepWorld } from '@snowball/shared';
import type { Actor, BotBrain, GameConfig, GameMode, MapDef, PlayerInput, SimEvent, SimWorld } from '@snowball/shared';

export interface MatchSetup {
  map: MapDef;
  mode: GameMode;
  /** 和玩家同队的机器人数量 */
  allies: number;
  /** 对方的机器人数量 */
  enemies: number;
}

export const PLAYER_TEAM = 0;
const ALLY_NAMES = ['团子', '汤圆', '年糕', '栗子'];
const ENEMY_NAMES = ['雪糕', '冰棍', '奶盖', '布丁', '可可', '芋圆'];

/**
 * 单机对局：一个本地玩家加若干机器人，全部跑在共享的对局模拟上。
 * 联机之后这一层会换成"向服务器发输入、接收状态"，渲染和界面不需要变。
 */
export class Game {
  readonly cfg: GameConfig;
  world: SimWorld;
  local: Actor;
  setup: MatchSetup;
  private brains = new Map<number, BotBrain>();
  private matchSeed = 1;

  constructor(cfg: GameConfig, setup: MatchSetup) {
    this.cfg = cfg;
    this.setup = setup;
    this.world = createWorld(setup.map, cfg);
    this.local = addActor(this.world, PLAYER_TEAM, '你', false);
    this.reset(setup);
  }

  /** 本局的地图。和 setup.map 是同一张图，但障碍物里多了玩家筑的雪墙和大雪人 */
  get map(): MapDef {
    return this.world.map;
  }

  reset(setup: MatchSetup = this.setup): void {
    this.setup = { ...setup };
    const seed = this.matchSeed++ * 7919;
    this.world = createWorld(setup.map, this.cfg, { mode: setup.mode, seed, ready: true });
    this.brains = new Map();
    this.local = addActor(this.world, PLAYER_TEAM, '你', false);
    const addBot = (team: number, name: string) => {
      const actor = addActor(this.world, team, name, true);
      this.brains.set(actor.id, createBot(seed + actor.id * 101, actor.state.yaw));
    };
    for (let i = 0; i < setup.allies; i++) addBot(PLAYER_TEAM, ALLY_NAMES[i % ALLY_NAMES.length]!);
    for (let i = 0; i < setup.enemies; i++) addBot(1 - PLAYER_TEAM, ENEMY_NAMES[i % ENEMY_NAMES.length]!);
  }

  actor(id: number): Actor | undefined {
    return this.world.actors.find((a) => a.id === id);
  }

  tick(input: PlayerInput, difficulty: number): SimEvent[] {
    const skill = skillForDifficulty(difficulty);
    return stepWorld(
      this.world,
      (actor) => {
        const brain = this.brains.get(actor.id);
        return brain ? botThink(brain, actor, this.world, skill, TICK_DT) : input;
      },
      TICK_DT,
    );
  }
}
