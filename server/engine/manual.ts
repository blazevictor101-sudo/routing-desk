import type { Id } from '../../shared/types';
import type { EngineRequest, EngineResult, RoutingEngine } from './types';

interface WaitingRequest {
  request: EngineRequest;
  onResult: (result: EngineResult) => void;
}

/**
 * An engine that answers only when told to. Tests use it to choose exactly when each
 * answer arrives, and answer() delivers synchronously: by the time it returns, the
 * transition it caused is committed — so no test waits or uses fake timers.
 *
 * Like the real thing, it cannot be cancelled: a request the service has moved on from
 * stays here and can still be answered, which is how late results are produced.
 */
export class ManualEngine implements RoutingEngine {
  private readonly waiting = new Map<Id, WaitingRequest>();

  route(request: EngineRequest, onResult: (result: EngineResult) => void): void {
    this.waiting.set(request.requestId, { request, onResult });
  }

  /** Delivers the engine's one answer for a request it has been given and not yet answered. */
  answer(requestId: Id, result: EngineResult): void {
    const entry = this.waiting.get(requestId);
    if (!entry) {
      throw new Error(`The manual engine is not holding request ${requestId}.`);
    }
    this.waiting.delete(requestId);
    entry.onResult(result);
  }

  /** The requests handed over and not yet answered, oldest first. */
  get outstanding(): EngineRequest[] {
    return [...this.waiting.values()].map((entry) => entry.request);
  }
}
