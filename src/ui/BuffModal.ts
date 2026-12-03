import type { BuffDefinition, BuffId } from '../core/RoguelikeManager';

export class BuffModal {
  private readonly container: HTMLElement;
  private visible = false;
  private currentCards: BuffDefinition[] = [];
  private onPick: ((id: BuffId) => void) | null = null;

  constructor(container: HTMLElement) {
    this.container = container;
  }

  isOpen(): boolean {
    return this.visible;
  }

  show(
    levelCleared: number,
    cards: [BuffDefinition, BuffDefinition, BuffDefinition],
    onSelect: (id: BuffId) => void
  ): void {
    this.visible = true;
    this.currentCards = [...cards];
    this.onPick = onSelect;
    this.container.classList.remove('hidden');

    const cardHtml = cards
      .map(
        (c, idx) => `
      <button class="buff-card" data-buff-idx="${idx}" style="--card-accent:${c.accentColor}">
        <div class="buff-card-top">
          <span class="buff-card-cat">${c.icon} ${c.category}</span>
          <span class="buff-card-key">[${idx + 1}]</span>
        </div>
        <div class="buff-card-name">${c.title}</div>
        <div class="buff-card-desc">${c.description}</div>
      </button>`
      )
      .join('');

    this.container.innerHTML = `
      <div class="buff-header">
        <div class="buff-title">LEVEL ${levelCleared} CLEAR // SELECT UPGRADE</div>
        <div class="buff-subtitle">CLICK A CARD OR PRESS [1] [2] [3]</div>
      </div>
      <div class="buff-cards">${cardHtml}</div>
    `;

    const buttons = this.container.querySelectorAll<HTMLButtonElement>('[data-buff-idx]');
    buttons.forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.dataset.buffIdx);
        this.pickIndex(idx);
      });
    });
  }

  pickIndex(idx: number): boolean {
    if (!this.visible || idx < 0 || idx >= this.currentCards.length || !this.onPick) {
      return false;
    }
    const chosen = this.currentCards[idx];
    const cb = this.onPick;
    this.hide();
    cb(chosen.id);
    return true;
  }

  hide(): void {
    this.visible = false;
    this.currentCards = [];
    this.onPick = null;
    this.container.classList.add('hidden');
    this.container.innerHTML = '';
  }
}
