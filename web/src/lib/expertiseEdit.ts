import { EXPERTISE_AREAS, EXPERTISE_LABELS } from '../../../shared/types';
import type { Expertise } from '../../../shared/types';

/** Shown under the chips while a contributor has one area left. */
export const LAST_AREA_REASON =
  'Every contributor needs at least one area, so the last one cannot be removed.';

/** One area in a contributor's expertise editor. */
export interface ExpertiseChip {
  area: Expertise;
  label: string;
  /** The contributor has this area: the chip is filled, and pressed for a screen reader. */
  held: boolean;
  /** The contributor's areas after one click on this chip. Null when it cannot be clicked. */
  next: Expertise[] | null;
  /** Why the chip cannot be clicked; null when it can. */
  lockedReason: string | null;
}

/**
 * Every area as a chip, for a contributor who currently has `current`. The server
 * refuses an empty list, so the last remaining area is locked rather than left to fail.
 */
export function expertiseChips(current: readonly Expertise[]): ExpertiseChip[] {
  return EXPERTISE_AREAS.map((area) => {
    const held = current.includes(area);
    const isLastArea = held && current.length === 1;
    return {
      area,
      label: EXPERTISE_LABELS[area],
      held,
      // Built from EXPERTISE_AREAS so the list always goes out in the contract's order.
      next: isLastArea
        ? null
        : EXPERTISE_AREAS.filter((other) => (other === area ? !held : current.includes(other))),
      lockedReason: isLastArea ? LAST_AREA_REASON : null,
    };
  });
}
