import { describe, expect, it, vi } from 'vitest';
import { ManualEngine } from './manual';
import type { EngineRequest } from './types';

const request: EngineRequest = { requestId: 5, candidateIds: [1, 2], scenario: 'realistic' };

describe('ManualEngine', () => {
  it('holds a request without answering it', () => {
    const engine = new ManualEngine();
    const onResult = vi.fn();

    engine.route(request, onResult);

    expect(engine.outstanding).toEqual([request]);
    expect(onResult).not.toHaveBeenCalled();
  });

  it('delivers an answer synchronously and stops holding the request', () => {
    const engine = new ManualEngine();
    const onResult = vi.fn();
    engine.route(request, onResult);

    engine.answer(5, { kind: 'match', contributorId: 2 });

    expect(onResult).toHaveBeenCalledWith({ kind: 'match', contributorId: 2 });
    expect(engine.outstanding).toEqual([]);
  });

  it('refuses to answer a request it is not holding', () => {
    const engine = new ManualEngine();
    engine.route(request, vi.fn());
    engine.answer(5, { kind: 'no_match' });

    expect(() => engine.answer(5, { kind: 'no_match' })).toThrow('not holding request 5');
    expect(() => engine.answer(99, { kind: 'no_match' })).toThrow('not holding request 99');
  });
});
