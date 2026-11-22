import { describe, expect, it } from 'vitest';
import type { LateSuggestion } from '../../../shared/types';
import { candidateFlags, groupCandidates } from './offerPicker';
import { NOW, assignCandidate } from './testing/fixtures';

describe('groupCandidates', () => {
  it("splits on expertise match and keeps the server's order within each group", () => {
    const lee = assignCandidate({ contributorId: 2, name: 'Lee Okafor' });
    const amara = assignCandidate({ contributorId: 5, name: 'Amara Nwosu', matchesExpertise: false });
    const sofia = assignCandidate({ contributorId: 3, name: 'Sofia Lindqvist' });
    const tomas = assignCandidate({ contributorId: 4, name: 'Tomás Herrera', matchesExpertise: false });

    expect(groupCandidates([lee, amara, sofia, tomas])).toEqual({
      matching: [lee, sofia],
      outside: [amara, tomas],
    });
  });
});

describe('candidateFlags', () => {
  const labelsFor = (...args: Parameters<typeof candidateFlags>) =>
    candidateFlags(...args).map((flag) => flag.label);

  it('has nothing to say about an untried, available contributor', () => {
    expect(candidateFlags(assignCandidate(), null)).toEqual([]);
  });

  it('flags the unavailable, who cannot be chosen', () => {
    const away = assignCandidate({ available: false, selectable: false });
    expect(labelsFor(away, null)).toEqual(['unavailable']);
  });

  it('says whether the current holder has only been offered the task or has accepted it', () => {
    const holder = assignCandidate({ isCurrentAssignee: true, selectable: false });
    expect(labelsFor(holder, null, 'offered')).toEqual(['has an open offer']);
    expect(labelsFor(holder, null, 'accepted')).toEqual(['holds the task']);
    // Nobody else is described by the holder's status.
    expect(labelsFor(assignCandidate(), null, 'offered')).toEqual([]);
  });

  it('flags how an earlier assignment on this task ended', () => {
    expect(labelsFor(assignCandidate({ priorOutcome: 'declined' }), null)).toEqual(['declined earlier']);
    expect(labelsFor(assignCandidate({ priorOutcome: 'failed' }), null)).toEqual([
      'assignment failed earlier',
    ]);
    expect(labelsFor(assignCandidate({ priorOutcome: 'withdrawn' }), null)).toEqual([
      'taken back by an operator earlier',
    ]);
  });

  it("marks the engine's late suggestion, and only on the contributor it named", () => {
    const suggestion: LateSuggestion = {
      requestId: 31,
      attempt: 1,
      contributorId: 2,
      contributorName: 'Lee Okafor',
      returnedAt: NOW - 5_000,
    };
    expect(candidateFlags(assignCandidate({ contributorId: 2 }), suggestion)).toEqual([
      { label: "engine's late suggestion", isSuggestion: true },
    ]);
    expect(candidateFlags(assignCandidate({ contributorId: 3 }), suggestion)).toEqual([]);
  });

  it('lists cautions before the suggestion when both apply', () => {
    const suggestion: LateSuggestion = {
      requestId: 31,
      attempt: 1,
      contributorId: 2,
      contributorName: 'Lee Okafor',
      returnedAt: NOW - 5_000,
    };
    const candidate = assignCandidate({ contributorId: 2, priorOutcome: 'withdrawn' });
    expect(labelsFor(candidate, suggestion)).toEqual([
      'taken back by an operator earlier',
      "engine's late suggestion",
    ]);
  });
});
