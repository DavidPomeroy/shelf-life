import { getSku, type SkuId } from '../data/skus';
import type { ScoreSummary } from '../game/Scoring';

export type PromptTone = 'info' | 'good' | 'bad';

/**
 * Owns the interaction prompt and the carried-items display.
 *
 * Both are plain DOM rather than in-scene text: crisp at any resolution, free
 * to style, and no font atlas to build.
 */
export class PromptHud {
  private readonly prompt: HTMLElement | null;
  private readonly text: HTMLElement | null;
  private readonly bar: HTMLElement | null;
  private readonly fill: HTMLElement | null;
  private readonly carried: HTMLElement | null;
  private readonly scoreValue: HTMLElement | null;
  private readonly scoreDetail: HTMLElement | null;

  private lastCarriedSignature = '';
  private lastScoreSignature = '';

  constructor(root: ParentNode = document) {
    this.prompt = root.querySelector<HTMLElement>('#prompt');
    this.text = root.querySelector<HTMLElement>('#prompt-text');
    this.bar = root.querySelector<HTMLElement>('#prompt-bar');
    this.fill = root.querySelector<HTMLElement>('#prompt-fill');
    this.carried = root.querySelector<HTMLElement>('#carried');
    this.scoreValue = root.querySelector<HTMLElement>('#score-value');
    this.scoreDetail = root.querySelector<HTMLElement>('#score-detail');
  }

  /**
   * @param progress 0..1 while a hold-to-place is charging, otherwise undefined
   *   to hide the bar entirely.
   */
  show(message: string, tone: PromptTone = 'info', progress?: number): void {
    if (!this.prompt || !this.text) return;

    this.prompt.classList.remove('hidden');
    this.prompt.dataset.tone = tone;
    if (this.text.textContent !== message) this.text.textContent = message;

    const charging = progress !== undefined;
    this.bar?.classList.toggle('hidden', !charging);
    if (charging && this.fill) {
      this.fill.style.transform = `scaleX(${Math.max(0, Math.min(1, progress))})`;
    }
  }

  hide(): void {
    this.prompt?.classList.add('hidden');
    this.bar?.classList.add('hidden');
  }

  /** Renders the held items as colour chips. No-op if nothing changed. */
  setCarried(skus: readonly SkuId[]): void {
    if (!this.carried) return;

    const signature = skus.join('|');
    if (signature === this.lastCarriedSignature) return;
    this.lastCarriedSignature = signature;

    this.carried.replaceChildren(
      ...skus.map((skuId) => {
        const sku = getSku(skuId);
        const chip = document.createElement('div');
        chip.className = 'carried-chip';
        chip.style.setProperty('--chip', `#${sku.colour.toString(16).padStart(6, '0')}`);

        const swatch = document.createElement('i');
        const label = document.createElement('span');
        label.textContent = `${sku.brand} ${sku.name.replace(/\s+\d.*$/, '')}`;

        chip.append(swatch, label);
        return chip;
      }),
    );
  }

  /**
   * Renders the running score. Called every frame, so it bails out unless
   * something actually changed.
   */
  setScore(summary: ScoreSummary): void {
    if (!this.scoreValue || !this.scoreDetail) return;

    const signature = `${summary.score}|${summary.correct}|${summary.wrong}|${summary.overstocked}`;
    if (signature === this.lastScoreSignature) return;
    this.lastScoreSignature = signature;

    this.scoreValue.textContent = `${summary.score}`;
    this.scoreValue.dataset.sign =
      summary.score < 0 ? 'negative' : summary.score > 0 ? 'positive' : 'zero';

    const parts = [`${summary.correct} right`, `${summary.wrong} wrong`];
    if (summary.overstocked > 0) parts.push(`${summary.overstocked} overstock`);
    this.scoreDetail.textContent = parts.join(' · ');
  }
}
