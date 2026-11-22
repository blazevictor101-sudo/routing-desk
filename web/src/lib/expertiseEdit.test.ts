import { describe, expect, it } from 'vitest';
import { EXPERTISE_AREAS } from '../../../shared/types';
import { LAST_AREA_REASON, expertiseChips } from './expertiseEdit';

describe('expertiseChips', () => {
  it('shows every area, filled for the ones the contributor has', () => {
    const chips = expertiseChips(['corporate_finance', 'financial_planning']);
    expect(chips.map((chip) => chip.area)).toEqual([...EXPERTISE_AREAS]);
    expect(chips.filter((chip) => chip.held).map((chip) => chip.label)).toEqual([
      'Corporate finance',
      'Financial planning',
    ]);
  });

  it('one click adds an area the contributor lacks', () => {
    const banking = expertiseChips(['corporate_finance']).find((chip) => chip.area === 'banking');
    expect(banking).toMatchObject({ held: false, lockedReason: null });
    expect(banking?.next).toEqual(['corporate_finance', 'banking']);
  });

  it('one click removes an area the contributor has, when another remains', () => {
    const planning = expertiseChips(['corporate_finance', 'financial_planning']).find(
      (chip) => chip.area === 'financial_planning',
    );
    expect(planning).toMatchObject({ held: true, lockedReason: null });
    expect(planning?.next).toEqual(['corporate_finance']);
  });

  it('sends the areas in the contract order, whatever order they were held in', () => {
    const chips = expertiseChips(['banking', 'corporate_finance']);
    const investment = chips.find((chip) => chip.area === 'investment_management');
    expect(investment?.next).toEqual(['corporate_finance', 'investment_management', 'banking']);
  });

  it('locks the last remaining area and says why', () => {
    const chips = expertiseChips(['financial_engineering']);
    const last = chips.find((chip) => chip.area === 'financial_engineering');
    expect(last).toMatchObject({ held: true, next: null, lockedReason: LAST_AREA_REASON });
    // Every other chip can still be added.
    expect(chips.filter((chip) => chip.next === null)).toHaveLength(1);
  });
});
