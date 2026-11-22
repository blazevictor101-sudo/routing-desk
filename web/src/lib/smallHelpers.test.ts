import { describe, expect, it } from 'vitest';
import { scenarioFrom, isScripted } from './scenario';
import { defaultReason } from './simulation';
import { formatTaskHash, parseTaskHash } from './taskHash';
import { config } from './testing/fixtures';
import { countOf, oddsOf, usualWindow, withoutFinalStop } from './wording';

describe('task hash', () => {
  it('round-trips a task id through the URL hash', () => {
    expect(formatTaskHash(12)).toBe('#task=12');
    expect(parseTaskHash(formatTaskHash(12))).toBe(12);
  });

  it('reads nothing from a hash that does not name a task', () => {
    expect(parseTaskHash('')).toBeNull();
    expect(parseTaskHash('#')).toBeNull();
    expect(parseTaskHash('#task=')).toBeNull();
    expect(parseTaskHash('#task=abc')).toBeNull();
    expect(parseTaskHash('#task=12&x=1')).toBeNull();
    expect(parseTaskHash('#other=12')).toBeNull();
  });

  it('refuses a number too large to be an id', () => {
    expect(parseTaskHash('#task=99999999999999999999')).toBeNull();
  });
});

describe('scenario', () => {
  it('accepts a known scenario and falls back to realistic for anything else', () => {
    expect(scenarioFrom('never')).toBe('never');
    expect(scenarioFrom('made_up')).toBe('realistic');
    expect(scenarioFrom(null)).toBe('realistic');
  });

  it('counts every scenario but realistic as scripted', () => {
    expect(isScripted('realistic')).toBe(false);
    expect(isScripted('quick_match')).toBe(true);
    expect(isScripted('never')).toBe(true);
  });
});

describe('simulation reasons', () => {
  it('pre-fills a reason that fits the response and the stage of the assignment', () => {
    expect(defaultReason('decline', 'offered')).toBe('At capacity this week');
    expect(defaultReason('fail', 'offered')).toBe('Offer could not be delivered');
    expect(defaultReason('fail', 'accepted')).toBe('Dropped out before starting');
  });
});

describe('wording', () => {
  it('pluralises counts', () => {
    expect(countOf(0, 'candidate')).toBe('0 candidates');
    expect(countOf(1, 'candidate')).toBe('1 candidate');
    expect(countOf(3, 'candidate')).toBe('3 candidates');
  });

  it('states a rate as odds', () => {
    expect(oddsOf(0.2)).toBe('about 1 in 5');
    expect(oddsOf(0.25)).toBe('about 1 in 4');
  });

  it("formats the engine's usual window from config", () => {
    expect(usualWindow(config)).toBe('0:05–0:20');
  });

  it('removes one trailing full stop and nothing else', () => {
    expect(withoutFinalStop('No match.')).toBe('No match');
    expect(withoutFinalStop('Declined — "Busy."')).toBe('Declined — "Busy."');
  });
});
