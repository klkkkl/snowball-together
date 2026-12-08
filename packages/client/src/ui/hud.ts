const RING_LENGTH = 2 * Math.PI * 26;
const FEED_LIFE = 5000;
const FEED_MAX = 4;

function el<T extends HTMLElement>(id: string): T {
  return document.getElementById(id) as T;
}

export interface FeedName {
  name: string;
  team: number;
}

export interface ResultRow {
  name: string;
  team: number;
  isLocal: boolean;
  hits: number;
  throws: number;
  knockouts: number;
  frozen: number;
  rescues: number;
}

export interface ResultData {
  outcome: 'win' | 'lose' | 'draw';
  detail: string;
  rows: readonly ResultRow[];
}

const RESULT_TITLES = { win: '胜利！', lose: '惜败', draw: '平局' } as const;

/** 对战界面。每个值只在变化时才写入页面，避免每帧触发重新排版。 */
export class Hud {
  private readonly ammo = el('ammo');
  private readonly ring = document.getElementById('charge-ring') as unknown as SVGCircleElement;
  private readonly crosshair = el('crosshair');
  private readonly hitMarker = el('hitmarker');
  private readonly hitText = el('hit-text');
  private readonly hitDir = el('hit-dir');
  private readonly scoopBar = el('scoop-bar');
  private readonly scoopFill = el('scoop-fill');
  private readonly dodgeFill = el('dodge-fill');
  private readonly freezeFill = el('freeze-fill');
  private readonly freezeBar = el('freeze-bar');
  private readonly frost = el('frost');
  private readonly scoreRed = el('score-red');
  private readonly scoreBlue = el('score-blue');
  private readonly labelRed = el('label-red');
  private readonly labelBlue = el('label-blue');
  private readonly timer = el('timer');
  private readonly goal = el('goal');
  private readonly countdown = el('countdown');
  private readonly toastEl = el('toast');
  private readonly prompt = el('prompt');
  private readonly buffs = el('buffs');
  private readonly workLabel = el('work-label');
  private readonly item = el('item');
  private readonly result = el('result');
  private readonly resultTitle = el('result-title');
  private readonly resultSub = el('result-sub');
  private readonly resultTable = el('result-table');
  private readonly resultAuto = el('result-auto');
  private readonly stats = el('stats');
  private readonly notice = el('notice');
  private readonly banner = el('banner');
  private readonly feed = el('feed');
  private readonly cache = new Map<string, string>();
  private pips: HTMLElement[] = [];
  private hitTimer = 0;
  private dirTimer = 0;

  constructor() {
    this.ring.style.strokeDasharray = `${RING_LENGTH}`;
  }

  private once(key: string, value: string, apply: (v: string) => void): void {
    if (this.cache.get(key) === value) return;
    this.cache.set(key, value);
    apply(value);
  }

  setAmmo(count: number, max: number): void {
    this.once('ammo', `${count}/${max}`, () => {
      if (this.pips.length !== max) {
        this.ammo.replaceChildren();
        this.pips = [];
        for (let i = 0; i < max; i++) {
          const pip = document.createElement('div');
          pip.className = 'pip';
          this.ammo.append(pip);
          this.pips.push(pip);
        }
      }
      this.pips.forEach((pip, i) => pip.classList.toggle('full', i < count));
    });
  }

  setCharge(active: boolean, fraction: number): void {
    this.once('charging', String(active), () => this.crosshair.classList.toggle('charging', active));
    this.once('charge', (active ? fraction : 0).toFixed(2), (v) => {
      this.ring.style.strokeDashoffset = `${RING_LENGTH * (1 - Number(v))}`;
      this.crosshair.classList.toggle('full', Number(v) >= 1);
    });
  }

  /** 搓雪、筑墙、救人共用的进度条。label 说明正在做什么，搓雪时留空 */
  setWork(active: boolean, fraction: number, label = ''): void {
    this.once('work-label', active ? label : '', (v) => (this.workLabel.textContent = v));
    this.once('scooping', String(active), () => this.scoopBar.classList.toggle('active', active));
    this.once('scoop', (active ? fraction : 0).toFixed(2), (v) => {
      this.scoopFill.style.width = `${Number(v) * 100}%`;
    });
  }

  /** ready 为 1 表示闪避可用 */
  setDodge(ready: number): void {
    this.once('dodge', ready.toFixed(2), (v) => {
      this.dodgeFill.style.width = `${Number(v) * 100}%`;
      this.dodgeFill.classList.toggle('ready', Number(v) >= 1);
    });
  }

  /** 自己的冻结值 0–1：下方的条变长，屏幕四周的霜也越来越重 */
  setFreeze(fraction: number, snowman: boolean): void {
    this.once('freeze', fraction.toFixed(2), (v) => {
      const f = Number(v);
      this.freezeFill.style.width = `${f * 100}%`;
      this.freezeBar.classList.toggle('danger', f >= 0.5);
    });
    this.once('frost', (snowman ? 1 : fraction * 0.75).toFixed(2), (v) => {
      this.frost.style.opacity = v;
    });
  }

  setScore(red: number, blue: number): void {
    this.once('red', String(red), (v) => (this.scoreRed.textContent = v));
    this.once('blue', String(blue), (v) => (this.scoreBlue.textContent = v));
  }

  /** 比分两侧的名字：打雪仗时是队名，守护雪人时是双方雪人的耐久 */
  setScoreLabels(red: string, blue: string): void {
    this.once('label-red', red, (v) => (this.labelRed.textContent = v));
    this.once('label-blue', blue, (v) => (this.labelBlue.textContent = v));
  }

  setTimer(text: string, urgent: boolean): void {
    this.once('timer', text, (v) => (this.timer.textContent = v));
    this.once('timer-urgent', String(urgent), () => this.timer.classList.toggle('urgent', urgent));
  }

  /** 比分下面的一行小字：这一局怎么算赢 */
  setGoal(text: string): void {
    this.once('goal', text, (v) => (this.goal.textContent = v));
  }

  /** 屏幕中央的大字倒计时。同样的字不会重复弹出，传空字符串表示这一段倒计时结束 */
  setCountdown(text: string): void {
    this.once('countdown', text, (v) => {
      if (v === '') return;
      this.countdown.textContent = v;
      this.countdown.classList.remove('show');
      void this.countdown.offsetWidth;
      this.countdown.classList.add('show');
    });
  }

  /** 一次性的提示：捡到了什么、谁救了谁 */
  toast(text: string): void {
    this.toastEl.textContent = text;
    this.toastEl.classList.remove('show');
    void this.toastEl.offsetWidth;
    this.toastEl.classList.add('show');
  }

  /** 可以互动时的操作提示 */
  setPrompt(text: string): void {
    this.once('prompt', text, (v) => {
      if (v !== '') this.prompt.textContent = v;
      this.prompt.classList.toggle('show', v !== '');
    });
  }

  /** 手里的特殊雪球。name 为空表示没有 */
  setItem(name: string, color: string): void {
    this.once('item', `${name}|${color}`, () => {
      this.item.textContent = name === '' ? '' : `下一球：${name}`;
      this.item.style.color = color;
      this.item.classList.toggle('show', name !== '');
    });
  }

  /** 身上正在生效的状态。以 ! 开头的是负面状态，显示成橙色 */
  setBuffs(chips: readonly string[]): void {
    this.once('buffs', chips.join('|'), () => {
      this.buffs.replaceChildren(
        ...chips.map((chip) => {
          const bad = chip.startsWith('!');
          const div = document.createElement('div');
          div.className = bad ? 'buff bad' : 'buff';
          div.textContent = bad ? chip.slice(1) : chip;
          return div;
        }),
      );
    });
  }

  /** 一局结束后的结算。传 null 收起 */
  showResult(data: ResultData | null): void {
    this.result.hidden = data === null;
    if (!data) return;
    this.result.className = data.outcome;
    this.resultTitle.textContent = RESULT_TITLES[data.outcome];
    this.resultSub.textContent = data.detail;
    const cell = (tag: 'th' | 'td', text: string, className = '') => {
      const c = document.createElement(tag);
      c.textContent = text;
      if (className) c.className = className;
      return c;
    };
    const head = document.createElement('tr');
    head.append(...['', '命中 / 投掷', '打成雪人', '被冻', '救人'].map((t) => cell('th', t)));
    const rows = data.rows.map((r) => {
      const tr = document.createElement('tr');
      if (r.isLocal) tr.className = 'me';
      tr.append(
        cell('td', r.name, r.team === 0 ? 'red' : 'blue'),
        cell('td', `${r.hits} / ${r.throws}`),
        cell('td', String(r.knockouts)),
        cell('td', String(r.frozen)),
        cell('td', String(r.rescues)),
      );
      return tr;
    });
    this.resultTable.replaceChildren(head, ...rows);
  }

  setResultAuto(text: string): void {
    this.once('result-auto', text, (v) => (this.resultAuto.textContent = v));
  }

  setStats(text: string): void {
    this.once('stats', text, (v) => (this.stats.textContent = v));
  }

  setNotice(text: string): void {
    this.once('notice', text, (v) => {
      this.notice.textContent = v;
      this.notice.classList.toggle('show', v !== '');
    });
  }

  /** 屏幕上方的大字提示：变成雪人的倒计时、重生保护等 */
  setBanner(text: string): void {
    this.once('banner', text, (v) => {
      this.banner.textContent = v;
      this.banner.classList.toggle('show', v !== '');
    });
  }

  flashHit(text: string, big: boolean): void {
    this.hitText.textContent = text;
    this.hitMarker.classList.remove('show', 'big');
    // 读取一次布局属性以重新触发动画
    void this.hitMarker.offsetWidth;
    this.hitMarker.classList.add('show');
    this.hitMarker.classList.toggle('big', big);
    window.clearTimeout(this.hitTimer);
    this.hitTimer = window.setTimeout(() => this.hitMarker.classList.remove('show', 'big'), 450);
  }

  /** 在准星周围指出雪球是从哪个方向打来的。angle 以正前方为 0，顺时针为正，单位弧度 */
  showHitDirection(angle: number): void {
    this.hitDir.style.transform = `rotate(${angle}rad)`;
    this.hitDir.classList.remove('show');
    void this.hitDir.offsetWidth;
    this.hitDir.classList.add('show');
    window.clearTimeout(this.dirTimer);
    this.dirTimer = window.setTimeout(() => this.hitDir.classList.remove('show'), 1200);
  }

  /** 事件播报：谁把谁打成了雪人、谁救了谁。名字按队伍上色，字符串原样显示 */
  pushFeed(parts: readonly (FeedName | string)[]): void {
    const row = document.createElement('div');
    row.className = 'feed-row';
    for (const part of parts) {
      if (typeof part === 'string') {
        row.append(part);
        continue;
      }
      const s = document.createElement('span');
      s.className = part.team === 0 ? 'red' : 'blue';
      s.textContent = part.name;
      row.append(s);
    }
    this.feed.append(row);
    while (this.feed.childElementCount > FEED_MAX) this.feed.firstElementChild?.remove();
    window.setTimeout(() => row.remove(), FEED_LIFE);
  }

  clearFeed(): void {
    this.feed.replaceChildren();
  }
}
