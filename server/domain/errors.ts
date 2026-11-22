import type { ApiErrorCode, Id } from '../../shared/types';

/**
 * A command that was refused for a reason the caller can act on. The codes are the
 * API's error codes, so the HTTP layer maps one error type to a response and nothing
 * else; it reuses this class for request-shape validation for the same reason.
 *
 * Anything else that is thrown is a bug and surfaces as a 500.
 */
export class DomainError extends Error {
  readonly code: ApiErrorCode;
  /** The task the refused command was about, so the response can carry its current state. */
  readonly taskId: Id | null;

  constructor(code: ApiErrorCode, message: string, taskId: Id | null = null) {
    super(message);
    this.name = 'DomainError';
    this.code = code;
    this.taskId = taskId;
  }
}
