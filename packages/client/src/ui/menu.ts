export interface MenuChoice {
  label: string;
  hint: string;
}

export interface MenuGroup {
  root: HTMLElement;
  choices: readonly MenuChoice[];
  get(): number;
  set(index: number): void;
}

/** 开始菜单里的几组单选按钮（地图、玩法、视角）。选中哪一项由外面的 get / set 决定 */
export class Menu {
  private readonly groups: { group: MenuGroup; buttons: HTMLButtonElement[] }[] = [];

  constructor(groups: readonly MenuGroup[]) {
    for (const group of groups) {
      const buttons = group.choices.map((choice, index) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'choice';
        const label = document.createElement('b');
        label.textContent = choice.label;
        const hint = document.createElement('span');
        hint.textContent = choice.hint;
        button.append(label, hint);
        button.addEventListener('click', () => {
          group.set(index);
          this.refresh();
        });
        return button;
      });
      group.root.replaceChildren(...buttons);
      this.groups.push({ group, buttons });
    }
    this.refresh();
  }

  refresh(): void {
    for (const { group, buttons } of this.groups) {
      const current = group.get();
      buttons.forEach((button, index) => button.classList.toggle('on', index === current));
    }
  }
}
