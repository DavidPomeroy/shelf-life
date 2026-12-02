import { getSku, type SkuId } from '../data/skus';
import type { ScoreSummary } from '../game/Scoring';

export type PromptTone = 'info' | 'good' | 'bad';

/**
 * The run strip's contents. UI-shaped on purpose: the HUD does not import game
 * or planogram types, so it stays a dumb renderer.
 */
export interface RunView {
  readonly label: string;
  /** Which level this is, and how many there are, so the strip can say "L4/21". */
  readonly level: number;
  readonly levelCount: number;
  readonly packsLeft: number;
  readonly slotsFull: number;
  readonly slotsTotal: number;
}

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
  private readonly toastElement: HTMLElement | null;
  private readonly run: HTMLElement | null;
  private readonly runTitle: HTMLElement | null;
  private readonly runPacks: HTMLElement | null;
  private readonly runSlots: HTMLElement | null;
  private readonly scoreValue: HTMLElement | null;
  private readonly scoreDetail: HTMLElement | null;

  private lastCarriedSignature = '';
  private lastRunSignature = '';
  private lastScoreSignature = '';
  private toastTimer: number | null = null;

  constructor(root: ParentNode = document) {
    this.prompt = root.querySelector<HTMLElement>('#prompt');
    this.text = root.querySelector<HTMLElement>('#prompt-text');
    this.bar = root.querySelector<HTMLElement>('#prompt-bar');
    this.fill = root.querySelector<HTMLElement>('#prompt-fill');
    this.carried = root.querySelector<HTMLElement>('#carried');
    this.toastElement = root.querySelector<HTMLElement>('#toast');
    this.run = root.querySelector<HTMLElement>('#run');
    this.runTitle = root.querySelector<HTMLElement>('#run-title');
    this.runPacks = root.querySelector<HTMLElement>('#run-packs');
    this.runSlots = root.querySelector<HTMLElement>('#run-slots');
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

  /**
   * A short-lived message that the interaction prompt cannot overwrite.
   *
   * The centre prompt is rewritten every frame by whatever the crosshair is on,
   * so a milestone announced there would survive for 16ms. Completions get their
   * own line instead.
   */
  toast(message: string, tone: PromptTone = 'good'): void {
    if (!this.toastElement) return;

    this.toastElement.textContent = message;
    this.toastElement.dataset.tone = tone;
    this.toastElement.classList.remove('hidden');

    if (this.toastTimer !== null) window.clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => {
      this.toastElement?.classList.add('hidden');
      this.toastTimer = null;
    }, 2200);
  }

  /**
   * Renders the current run: which shelf the cage is here to fill, and how far
   * through it the player is. Called every frame, so it bails out unless the
   * numbers actually changed.
   */
  setRun(run: RunView | null): void {
    if (!this.run || !this.runTitle || !this.runPacks || !this.runSlots) return;

    if (!run) {
      this.run.classList.add('hidden');
      this.lastRunSignature = '';
      return;
    }

    const signature = `${run.level}|${run.label}|${run.packsLeft}|${run.slotsFull}|${run.slotsTotal}`;
    if (signature === this.lastRunSignature) return;
    this.lastRunSignature = signature;

    this.run.classList.remove('hidden');
    this.run.dataset.state = run.slotsFull >= run.slotsTotal ? 'full' : 'stocking';
    this.runTitle.textContent = `L${run.level}/${run.levelCount} · ${run.label}`;
    this.runPacks.textContent =
      run.packsLeft === 0 ? 'cage empty' : `${run.packsLeft} pack${run.packsLeft === 1 ? '' : 's'}`;
    this.runSlots.textContent = `${run.slotsFull}/${run.slotsTotal} slots`;
  }

  /** One-shot flash on the run strip, e.g. when a fresh cage arrives. */
  pulseRun(): void {
    if (!this.run) return;
    // Restart the animation: toggling the class within one frame does nothing.
    this.run.classList.remove('fresh');
    void this.run.offsetWidth;
    this.run.classList.add('fresh');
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
