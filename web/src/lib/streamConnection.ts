import { STREAM_SILENCE_LIMIT_MS } from '../../../shared/types';

/**
 * - connecting: the first connection of this page load has not opened yet.
 * - live: the stream is open; every server change reaches this page.
 * - reconnecting: the stream dropped; what is on screen may be out of date.
 */
export type ConnectionStatus = 'connecting' | 'live' | 'reconnecting';

export const RETRY_DELAY_MS = 1000;

/** The part of EventSource the connection uses, so a test can stand in for the browser. */
export interface StreamSource {
  addEventListener(type: string, listener: () => void): void;
  onerror: ((event: Event) => unknown) | null;
  close(): void;
}

/** setTimeout / clearTimeout, handed in so tests can drive time by hand. */
export interface StreamTimers {
  set(callback: () => void, delayMs: number): number;
  clear(handle: number | undefined): void;
}

export interface StreamListeners {
  onStatus(status: ConnectionStatus): void;
  /** Something may have changed on the server; everything on screen should be refetched. */
  onRefresh(): void;
}

/**
 * Keeps the server's event stream open. Returns the function that stops it.
 *
 * The reconnect loop is ours rather than EventSource's: a bare EventSource gives up
 * for good on a non-200 response, which is exactly what the dev proxy returns while
 * the API is restarting.
 */
export function keepStreamOpen(
  open: () => StreamSource,
  timers: StreamTimers,
  listeners: StreamListeners,
): () => void {
  let source: StreamSource | null = null;
  let retryTimer: number | undefined;
  let silenceTimer: number | undefined;

  function lose() {
    // Closing stops EventSource's own retry, so exactly one loop is running.
    source?.close();
    timers.clear(silenceTimer);
    listeners.onStatus('reconnecting');
    retryTimer = timers.set(connect, RETRY_DELAY_MS);
  }

  // The watchdog. Behind a proxy the browser can keep a dead stream "open" for ever
  // without an error event, so silence is the only evidence there is. The server
  // sends a ping well inside the limit, so a live stream is never silent this long.
  function heard() {
    timers.clear(silenceTimer);
    silenceTimer = timers.set(lose, STREAM_SILENCE_LIMIT_MS);
  }

  function connect() {
    const opened = open();
    source = opened;
    // Started before "hello", so a connection that opens and says nothing is lost too.
    heard();

    // "hello" arrives once per connection. Anything may have changed while the
    // stream was down, so a (re)connect refetches everything, like a change does.
    opened.addEventListener('hello', () => {
      heard();
      listeners.onStatus('live');
      listeners.onRefresh();
    });

    // "change" carries no data: it only says that something was committed.
    opened.addEventListener('change', () => {
      heard();
      listeners.onRefresh();
    });

    // "ping" says only that the stream is still alive.
    opened.addEventListener('ping', heard);

    opened.onerror = lose;
  }

  connect();

  return () => {
    source?.close();
    timers.clear(retryTimer);
    timers.clear(silenceTimer);
  };
}
