import type { SlotAnchor } from './ShelfUnit';

/**
 * Where one facing sits within a slot.
 *
 * Facings are laid out by *absolute* index across the slot's full capacity, so
 * a pack always occupies the same position whether or not its neighbours have
 * been placed. Re-centring the run on every placement would make the remaining
 * ghost outlines shuffle sideways as the player works, which looks broken and
 * makes it hard to aim.
 */
export function facingOffset(anchor: SlotAnchor, capacity: number, facingIndex: number): number {
  const pitch = anchor.bayWidth / capacity;
  return (facingIndex - (capacity - 1) / 2) * pitch;
}
