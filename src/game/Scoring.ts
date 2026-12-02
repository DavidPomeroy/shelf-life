import type { SkuId } from '../data/skus';

/**
 * Points for the shift.
 *
 * Deliberately free of three.js and Rapier, like `Planogram`: this is the part
 * that will be tuned most, and it should stay cheap to reason about.
 *
 * A product either belongs in the slot you put it in or it does not, and the
 * difference is one point either way. Overstocking is neither right nor wrong --
 * it is where surplus goes -- so it scores nothing.
 *
 * On top of the per-pack score sit the three completions that give a run its
 * shape: the last facing of a slot, the last slot of a bay, and the empty cage
 * that ends a run. They exist because 129 identical placements are not a
 * round -- the shelf filling up is the reward, and these are its beats.
 *
 * The total is still derived from counts, never accumulated ad hoc, so the
 * arithmetic can be read straight off `summary`.
 */

export interface ScoreSummary {
  readonly score: number;
  readonly correct: number;
  readonly wrong: number;
  readonly overstocked: number;
  readonly slotsCompleted: number;
  readonly baysCompleted: number;
  readonly runsCleared: number;
  readonly perfectRuns: number;
}

export const POINTS_CORRECT = 1;
export const POINTS_WRONG = -1;
/** A slot's last facing. Small: this is a tick, not a milestone. */
export const POINTS_SLOT = 2;
/** A whole bay (four slots), which is the unit a shelf visibly fills in. */
export const POINTS_BAY = 10;
/** An empty cage: the run is done. */
export const POINTS_RUN = 25;
/** Extra for a run with every facing filled and nothing misplaced. */
export const POINTS_PERFECT_RUN = 25;

/** What the grade is computed from, gathered by the game at the end. */
export interface ShiftReport {
  readonly runsCleared: number;
  readonly runsTarget: number;
  readonly slotsFull: number;
  readonly slotsTotal: number;
  readonly correct: number;
  readonly wrong: number;
}

export interface Grade {
  readonly letter: 'S' | 'A' | 'B' | 'C' | 'D';
  readonly detail: string;
}

export class Scoring {
  private correctCount = 0;
  private wrongCount = 0;
  private overstockCount = 0;
  private slotCount = 0;
  private bayCount = 0;
  private runCount = 0;
  private perfectCount = 0;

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

  /**
   * Reverses one placement, because the pack came back off the shelf.
   *
   * Undoing rather than merely not rewarding is what stops a pick-and-replace
   * from farming points, and it means a mistake you fix stops counting against
   * your accuracy — the shelf, not your history, is what gets graded.
   */
  undoPlace(expectedSkuId: SkuId, pickedSkuId: SkuId): void {
    if (expectedSkuId === pickedSkuId) {
      this.correctCount = Math.max(0, this.correctCount - 1);
      return;
    }

    this.wrongCount = Math.max(0, this.wrongCount - 1);
  }

  /** A slot stopped being full, so its bonus goes back with the pack. */
  slotIncomplete(): void {
    this.slotCount = Math.max(0, this.slotCount - 1);
  }

  /** A bay stopped being full, for the same reason. */
  bayIncomplete(): void {
    this.bayCount = Math.max(0, this.bayCount - 1);
  }

  /** Every facing of a slot is now full. Returns the bonus. */
  slotComplete(): number {
    this.slotCount += 1;
    return POINTS_SLOT;
  }

  /** Every slot of a bay is now full. Returns the bonus. */
  bayComplete(): number {
    this.bayCount += 1;
    return POINTS_BAY;
  }

  /** The cage is empty. Returns the bonus, including the perfect-run extra. */
  runCleared(perfect: boolean): number {
    this.runCount += 1;
    if (!perfect) return POINTS_RUN;

    this.perfectCount += 1;
    return POINTS_RUN + POINTS_PERFECT_RUN;
  }

  /** Packs that went onto a shelf, right or wrong. */
  get packsPlaced(): number {
    return this.correctCount + this.wrongCount;
  }

  get summary(): ScoreSummary {
    return {
      score:
        this.correctCount * POINTS_CORRECT +
        this.wrongCount * POINTS_WRONG +
        this.slotCount * POINTS_SLOT +
        this.bayCount * POINTS_BAY +
        this.runCount * POINTS_RUN +
        this.perfectCount * POINTS_PERFECT_RUN,
      correct: this.correctCount,
      wrong: this.wrongCount,
      overstocked: this.overstockCount,
      slotsCompleted: this.slotCount,
      baysCompleted: this.bayCount,
      runsCleared: this.runCount,
      perfectRuns: this.perfectCount,
    };
  }

  reset(): void {
    this.correctCount = 0;
    this.wrongCount = 0;
    this.overstockCount = 0;
    this.slotCount = 0;
    this.bayCount = 0;
    this.runCount = 0;
    this.perfectCount = 0;
  }
}

/**
 * How the shift went, in one letter.
 *
 * Runs are the goal, so they carry most of the weight; the shelf quota says how
 * much of the work in front of you was finished, and accuracy says whether you
 * rushed it. `S` is reserved for clearing the target with no mistakes at all,
 * which is the only grade worth chasing twice.
 */
export function gradeShift(report: ShiftReport): Grade {
  const runsTarget = Math.max(1, report.runsTarget);
  const completion = Math.min(1, report.runsCleared / runsTarget);
  const shelf = report.slotsTotal > 0 ? report.slotsFull / report.slotsTotal : 0;
  const placed = report.correct + report.wrong;
  const accuracy = placed > 0 ? report.correct / placed : 1;

  const weighted = completion * 0.6 + shelf * 0.2 + accuracy * 0.2;

  let letter: Grade['letter'] = 'D';
  if (completion >= 1 && report.wrong === 0) letter = 'S';
  else if (weighted >= 0.9) letter = 'A';
  else if (weighted >= 0.8) letter = 'B';
  else if (weighted >= 0.7) letter = 'C';

  const detail = [
    `${report.runsCleared} of ${runsTarget} runs`,
    `${report.slotsFull}/${report.slotsTotal} slots`,
    `${Math.round(accuracy * 100)}% right`,
  ].join(' · ');

  return { letter, detail };
}
