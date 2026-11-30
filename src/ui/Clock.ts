/**
 * Rotary shift clock: a plain-DOM clock face whose two hands sweep from
 * 10:00 PM (start of shift) to 6:00 AM (end of shift) as progress goes 0 -> 1.
 *
 * Deliberately free of three.js, like `PromptHud` and `Scoring`: crisp at any
 * resolution, no font atlas, cheap to update each fixed step.
 */
export class Clock {
  private readonly hour: SVGLineElement | null;
  private readonly minute: SVGLineElement | null;

  private lastFraction = -1;

  constructor(root: ParentNode = document) {
    this.hour = root.querySelector<SVGLineElement>('#clock-hour');
    this.minute = root.querySelector<SVGLineElement>('#clock-minute');
  }

  /**
   * @param fraction 0 = shift start (10:00 PM), 1 = shift end (6:00 AM).
   *   Clamped to [0, 1]. No-op unless the value actually changed.
   */
  setProgress(fraction: number): void {
    const clamped = Math.max(0, Math.min(1, fraction));
    if (clamped === this.lastFraction) return;
    this.lastFraction = clamped;

    // 10 PM = 22:00 = 22*60 minutes from midnight. 6 AM = 8 hours later.
    const minsFromMidnight = (22 * 60 + 8 * 60 * clamped) % (24 * 60);

    // Hour hand: 360 degrees over 12 hours -> 30 degrees per hour.
    const hourDeg = (minsFromMidnight / (12 * 60)) * 360;
    // Minute hand: 360 degrees per hour -> 6 degrees per minute.
    const minuteDeg = ((minsFromMidnight % 60) / 60) * 360;

    this.hour?.setAttribute('transform', `rotate(${hourDeg} 50 50)`);
    this.minute?.setAttribute('transform', `rotate(${minuteDeg} 50 50)`);
  }
}
