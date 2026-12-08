import { DEFAULT_CONFIG } from '@snowball/shared';
import type { GameConfig } from '@snowball/shared';

/** 只影响本机表现或单机对局设置、不属于玩法规则的选项 */
export interface ClientOptions {
  botDifficulty: number;
  allies: number;
  enemies: number;
  mouseSens: number;
  touchSens: number;
  camDistance: number;
  previewFraction: number;
  sfxVolume: number;
  musicVolume: number;
  /** 1 为第一人称，0 为第三人称越肩视角 */
  firstPerson: number;
  /** 地图和玩法在开始菜单里选，这里只是把选择记下来 */
  map: number;
  mode: number;
}

export const DEFAULT_OPTIONS: Readonly<ClientOptions> = Object.freeze({
  botDifficulty: 0.45,
  allies: 2,
  enemies: 3,
  mouseSens: 1,
  touchSens: 1,
  camDistance: 4,
  previewFraction: 0.5,
  sfxVolume: 0.8,
  musicVolume: 0.5,
  firstPerson: 1,
  map: 0,
  mode: 0,
});

interface Field<K extends string> {
  key: K;
  label: string;
  min: number;
  max: number;
  step: number;
}

const MATCH_FIELDS: Field<keyof ClientOptions>[] = [
  { key: 'botDifficulty', label: '机器人难度', min: 0, max: 1, step: 0.05 },
  { key: 'allies', label: '队友机器人数量', min: 0, max: 4, step: 1 },
  { key: 'enemies', label: '对手机器人数量', min: 1, max: 5, step: 1 },
];

const CONFIG_FIELDS: Field<keyof GameConfig>[] = [
  { key: 'moveSpeed', label: '移动速度（米/秒）', min: 2, max: 10, step: 0.1 },
  { key: 'accelSnow', label: '雪地加速度', min: 5, max: 80, step: 1 },
  { key: 'accelIce', label: '冰面加速度', min: 1, max: 40, step: 0.5 },
  { key: 'scoopTime', label: '搓一个雪球（秒）', min: 0.2, max: 2, step: 0.05 },
  { key: 'scoopMoveMult', label: '搓雪时移速倍率', min: 0, max: 1, step: 0.05 },
  { key: 'maxAmmo', label: '雪球携带上限', min: 1, max: 10, step: 1 },
  { key: 'maxChargeTime', label: '蓄满时间（秒）', min: 0.2, max: 2, step: 0.05 },
  { key: 'throwSpeedMin', label: '轻投初速度（米/秒）', min: 5, max: 25, step: 0.5 },
  { key: 'throwSpeedMax', label: '满蓄力初速度（米/秒）', min: 10, max: 45, step: 0.5 },
  { key: 'gravity', label: '雪球重力（米/秒²）', min: 5, max: 40, step: 0.5 },
  { key: 'throwLiftDeg', label: '出手上抬角（度）', min: 0, max: 20, step: 0.5 },
  { key: 'throwInterval', label: '投掷间隔（秒）', min: 0, max: 1, step: 0.05 },
  { key: 'snowballRadius', label: '雪球碰撞半径（米）', min: 0.08, max: 0.5, step: 0.01 },
  { key: 'freezeHitMin', label: '轻投冻结值', min: 5, max: 100, step: 1 },
  { key: 'freezeHitMax', label: '满蓄力冻结值', min: 5, max: 100, step: 1 },
  { key: 'freezeDecayDelay', label: '冻结值开始消退（秒）', min: 0, max: 10, step: 0.5 },
  { key: 'freezeDecayRate', label: '冻结值消退（每秒）', min: 0, max: 40, step: 1 },
  { key: 'hitKnockback', label: '被命中的击退（米/秒）', min: 0, max: 6, step: 0.1 },
  { key: 'snowmanTime', label: '雪人状态持续（秒）', min: 2, max: 15, step: 0.5 },
  { key: 'respawnProtect', label: '重生保护（秒）', min: 0, max: 6, step: 0.5 },
  { key: 'dodgeDistance', label: '闪避距离（米）', min: 1, max: 8, step: 0.1 },
  { key: 'dodgeDuration', label: '闪避过程（秒）', min: 0.1, max: 1, step: 0.05 },
  { key: 'dodgeRecover', label: '起身时间（秒）', min: 0, max: 1, step: 0.05 },
  { key: 'dodgeCooldown', label: '闪避冷却（秒）', min: 0, max: 6, step: 0.1 },
];

const MATCH_RULE_FIELDS: Field<keyof GameConfig>[] = [
  { key: 'matchTime', label: '一局时长（秒）', min: 60, max: 600, step: 30 },
  { key: 'scorePerPlayer', label: '获胜分数（每人）', min: 2, max: 12, step: 1 },
  { key: 'guardianHp', label: '大雪人耐久', min: 40, max: 300, step: 10 },
  { key: 'baseWarmRate', label: '营火取暖（每秒）', min: 0, max: 60, step: 1 },
  { key: 'baseChillRate', label: '对方基地受冻（每秒）', min: 0, max: 40, step: 1 },
  { key: 'rescueTime', label: '救起队友（秒）', min: 0.5, max: 5, step: 0.1 },
  { key: 'rescueFreeze', label: '被救起后的冻结值', min: 0, max: 90, step: 5 },
  { key: 'wallCost', label: '筑墙消耗雪球', min: 1, max: 5, step: 1 },
  { key: 'wallBuildTime', label: '筑墙时间（秒）', min: 0.3, max: 4, step: 0.1 },
  { key: 'wallHits', label: '雪墙能挨几下', min: 1, max: 15, step: 1 },
  { key: 'itemRespawn', label: '道具刷新间隔（秒）', min: 10, max: 120, step: 5 },
  { key: 'iceSpeedMult', label: '冰球速度倍率', min: 1, max: 2, step: 0.05 },
  { key: 'iceFreezeBonus', label: '冰球额外冻结值', min: 0, max: 60, step: 1 },
  { key: 'burstRadius', label: '雪崩球溅射半径（米）', min: 1, max: 6, step: 0.1 },
  { key: 'burstFreeze', label: '雪崩球溅射冻结值', min: 5, max: 80, step: 1 },
  { key: 'stickyTime', label: '黏雪球减速（秒）', min: 1, max: 10, step: 0.5 },
  { key: 'bootsTime', label: '雪地靴持续（秒）', min: 2, max: 20, step: 1 },
  { key: 'shieldTime', label: '护盾持续（秒）', min: 3, max: 40, step: 1 },
];

const OPTION_FIELDS: Field<keyof ClientOptions>[] = [
  { key: 'sfxVolume', label: '音效音量', min: 0, max: 1, step: 0.05 },
  { key: 'musicVolume', label: '音乐音量', min: 0, max: 1, step: 0.05 },
  { key: 'mouseSens', label: '鼠标灵敏度', min: 0.2, max: 3, step: 0.05 },
  { key: 'touchSens', label: '触屏灵敏度', min: 0.2, max: 3, step: 0.05 },
  { key: 'firstPerson', label: '第一人称视角（1 开 / 0 关）', min: 0, max: 1, step: 1 },
  { key: 'camDistance', label: '第三人称镜头距离（米）', min: 2, max: 8, step: 0.1 },
  { key: 'previewFraction', label: '轨迹预览比例', min: 0, max: 1, step: 0.05 },
];

const STORAGE_KEY = 'snowball.tuning.v2';

type Numbers = Record<string, number>;

function mergeNumbers(target: object, source: unknown): void {
  if (typeof source !== 'object' || source === null) return;
  const values = source as Record<string, unknown>;
  const out = target as Numbers;
  for (const key of Object.keys(out)) {
    const v = values[key];
    if (typeof v === 'number' && Number.isFinite(v)) out[key] = v;
  }
}

/** 只取出和默认值不同的项。这样以后默认值改了，没动过的项会自动跟着变 */
function changedOnly(values: object, defaults: object): Numbers {
  const out: Numbers = {};
  for (const [key, v] of Object.entries(values as Numbers)) {
    if (v !== (defaults as Numbers)[key]) out[key] = v;
  }
  return out;
}

export function loadTuning(): { cfg: GameConfig; opts: ClientOptions } {
  const cfg: GameConfig = { ...DEFAULT_CONFIG };
  const opts: ClientOptions = { ...DEFAULT_OPTIONS };
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null');
    if (typeof stored === 'object' && stored !== null) {
      const s = stored as { cfg?: unknown; opts?: unknown };
      mergeNumbers(cfg, s.cfg);
      mergeNumbers(opts, s.opts);
    }
  } catch {
    // 读不到或内容损坏时使用默认值
  }
  return { cfg, opts };
}

/** 屏幕上的实时调参面板。直接修改传入的 cfg 和 opts 对象，并保存到浏览器本地。 */
export class TuningPanel {
  private readonly root: HTMLElement;
  private readonly cfg: GameConfig;
  private readonly opts: ClientOptions;
  private readonly refreshers: (() => void)[] = [];
  onToggle: (open: boolean) => void = () => {};

  constructor(root: HTMLElement, toggle: HTMLElement, cfg: GameConfig, opts: ClientOptions) {
    this.root = root;
    this.cfg = cfg;
    this.opts = opts;
    toggle.addEventListener('click', () => this.toggle());

    const title = document.createElement('h2');
    title.textContent = '调参面板';
    const tip = document.createElement('p');
    tip.textContent =
      '改动立即生效并保存在本机浏览器。玩法数值调好后复制出来，写回 packages/shared/src/constants.ts。';
    root.append(title, tip);

    this.section('机器人与对局', MATCH_FIELDS, opts, DEFAULT_OPTIONS);
    this.section('音量与操作', OPTION_FIELDS, opts, DEFAULT_OPTIONS);
    this.section('对局规则与道具', MATCH_RULE_FIELDS, cfg, DEFAULT_CONFIG);
    this.section('玩法数值', CONFIG_FIELDS, cfg, DEFAULT_CONFIG);

    const actions = document.createElement('div');
    actions.className = 'actions';
    const reset = document.createElement('button');
    reset.textContent = '恢复默认';
    reset.addEventListener('click', () => {
      Object.assign(cfg, DEFAULT_CONFIG);
      // 地图和玩法是在菜单里选的，不算调参，恢复默认时保留
      Object.assign(opts, DEFAULT_OPTIONS, { map: opts.map, mode: opts.mode });
      this.refresh();
      this.save();
    });
    const copy = document.createElement('button');
    copy.textContent = '复制玩法数值';
    copy.addEventListener('click', () => {
      const text = JSON.stringify(cfg, null, 2);
      const done = (ok: boolean) => {
        copy.textContent = ok ? '已复制' : '复制失败';
        window.setTimeout(() => (copy.textContent = '复制玩法数值'), 1500);
      };
      if (!navigator.clipboard) return done(false);
      navigator.clipboard.writeText(text).then(
        () => done(true),
        () => done(false),
      );
    });
    actions.append(reset, copy);
    root.append(actions);
  }

  get open(): boolean {
    return !this.root.hidden;
  }

  toggle(): void {
    this.root.hidden = !this.root.hidden;
    this.onToggle(this.open);
  }

  /** 面板以外的地方（菜单、快捷键）改了选项之后，让滑块跟上 */
  refresh(): void {
    this.refreshers.forEach((f) => f());
  }

  save(): void {
    try {
      const data = {
        cfg: changedOnly(this.cfg, DEFAULT_CONFIG),
        opts: changedOnly(this.opts, DEFAULT_OPTIONS),
      };
      localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
    } catch {
      // 无痕模式等情况下无法保存，不影响使用
    }
  }

  private section<K extends string>(name: string, fields: Field<K>[], target: object, defaults: object): void {
    const heading = document.createElement('h3');
    heading.textContent = name;
    this.root.append(heading);
    const values = target as Numbers;
    const base = defaults as Numbers;
    for (const f of fields) {
      const row = document.createElement('label');
      row.className = 'row';
      const label = document.createElement('span');
      label.className = 'label';
      label.textContent = f.label;
      const input = document.createElement('input');
      input.type = 'range';
      input.min = String(f.min);
      input.max = String(f.max);
      input.step = String(f.step);
      const value = document.createElement('span');
      value.className = 'value';
      const refresh = () => {
        const v = values[f.key] ?? 0;
        input.value = String(v);
        value.textContent = String(Math.round(v * 100) / 100);
        row.classList.toggle('changed', v !== base[f.key]);
      };
      input.addEventListener('input', () => {
        values[f.key] = Number(input.value);
        refresh();
        this.save();
      });
      this.refreshers.push(refresh);
      refresh();
      row.append(label, input, value);
      this.root.append(row);
    }
  }
}
