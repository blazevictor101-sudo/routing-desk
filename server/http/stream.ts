import type { SSEStreamingApi } from 'hono/streaming';
import { STREAM_PING_INTERVAL_MS } from '../../shared/types';
import type { HelloEvent } from '../../shared/types';
import type { Clock } from '../clock';
import type { ChangeFeed } from './changeFeed';

/**
 * One browser's event stream (GET /api/stream), from connection until the browser goes
 * away: `hello` once, then a bare `change` after every commit that wrote an event, and a
 * bare `ping` at a steady interval in between.
 *
 * Hono closes the stream when this function returns, so it returns only on abort.
 */
export async function runEventStream(
  stream: SSEStreamingApi,
  changeFeed: ChangeFeed,
  clock: Clock,
): Promise<void> {
  // Registered before anything is written, so a browser that leaves mid-greeting is
  // still noticed and cleaned up after.
  const aborted = new Promise<void>((resolve) => {
    stream.onAbort(resolve);
  });

  // Subscribed before greeting, so a commit that lands while the greeting is being
  // written is not missed.
  const unsubscribe = changeFeed.subscribe(() => {
    void stream.writeSSE({ event: 'change', data: '' });
  });

  // A real event, not a comment line: a browser never sees comments, so it could not tell
  // a live stream from one a proxy is holding half-open. The client counts on hearing
  // something this often and reconnects when it does not.
  const heartbeat = setInterval(() => {
    void stream.writeSSE({ event: 'ping', data: '' });
  }, STREAM_PING_INTERVAL_MS);
  // An open stream must not keep the process alive once the server has shut down.
  heartbeat.unref();

  try {
    const hello: HelloEvent = { serverNow: clock() };
    await stream.writeSSE({ event: 'hello', data: JSON.stringify(hello) });
    await aborted;
  } finally {
    clearInterval(heartbeat);
    unsubscribe();
  }
}
