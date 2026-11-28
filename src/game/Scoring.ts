import type { SkuId } from '../data/skus';

/**
 * Points for the shift.
 *
 * Deliberately free of three.js and Rapier, like `Planogram`: this is the part
 * that will be tuned most, and it should stay cheap to reason about.
 *
 * The rule is blunt on purpose. A product either belongs in the slot you put it
 * in or it does not, and the difference is one point either way. Overstocking is
 * neither right nor wrong -- it is where surplus goes -- so it scores nothing.
 */

export interface ScoreSummary {
  readonly score: number;
  readonly correct: number;
  readonly wrong: number;
  readonly overstocked: number;
}

export const POINTS_CORRECT = 1;
export const POINTS_WRONG = -1;

export class Scoring {
  private correctCount = 0;
  private wrongCount = 0;
  private overstockCount = 0;

  /**
   * Records one pack going onto a shelf. Returns the points it earned, so the
   * caller can show the player what just happened.
   */
  place(expectedSkuId: SkuId, placedSkuId: SkuId): number {
    if (expectedSkuId === placedSkuId) {
      this.correctCount += 1;
      return POINTS_CORRECT;
    }

    this.wrongCount += 1;
    return POINTS_WRONG;
  }

  /** Records one pack going into the overstock cage. Not scored. */
  overstock(): void {
    this.overstockCount += 1;
  }

  get summary(): ScoreSummary {
    return {
      score: this.correctCount * POINTS_CORRECT + this.wrongCount * POINTS_WRONG,
      correct: this.correctCount,
      wrong: this.wrongCount,
      overstocked: this.overstockCount,
    };
  }

  reset(): void {
    this.correctCount = 0;
    this.wrongCount = 0;
    this.overstockCount = 0;
  }
}
