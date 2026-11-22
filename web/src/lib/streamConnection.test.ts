import { describe, expect, it } from 'vitest';
import { STREAM_PING_INTERVAL_MS, STREAM_SILENCE_LIMIT_MS } from '../../../shared/types';
import { RETRY_DELAY_MS, keepStreamOpen } from './streamConnection';
import type { ConnectionStatus, StreamSource, StreamTimers } from './streamConnection';

/** Time that moves only when the test says so. */
class ManualTimers implements StreamTimers {
  private now = 0;
  private nextHandle = 1;
  private readonly pending = new Map<number, { at: number; callback: () => void }>();

  set(callback: () => void, delayMs: number): number {
    const handle = this.nextHandle++;
    this.pending.set(handle, { at: this.now + delayMs, callback });
    return handle;
  }

  clear(handle: number | undefined): void {
    if (handle !== undefined) this.pending.delete(handle);
  }

  advance(ms: number): void {
    const target = this.now + ms;
    for (;;) {
      const due = [...this.pending.entries()]
        .filter(([, timer]) => timer.at <= target)
        .sort(([, a], [, b]) => a.at - b.at)[0];
      if (!due) break;
      const [handle, timer] = due;
      this.pending.delete(handle);
      this.now = timer.at;
      timer.callback();
    }
    this.now = target;
  }
}

class FakeSource implements StreamSource {
  onerror: ((event: Event) => unknown) | null = null;
  closed = false;
  private readonly listeners = new Map<string, () => void>();

  addEventListener(type: string, listener: () => void): void {
    this.listeners.set(type, listener);
  }

  emit(type: 'hello' | 'change' | 'ping'): void {
    if (!this.closed) this.listeners.get(type)?.();
  }

  close(): void {
    this.closed = true;
  }
}

function openStream() {
  const timers = new ManualTimers();
  const sources: FakeSource[] = [];
  const statuses: ConnectionStatus[] = [];
  let refreshes = 0;
  const stop = keepStreamOpen(
    () => {
      const source = new FakeSource();
      sources.push(source);
      return source;
    },
    timers,
    {
      onStatus: (status) => statuses.push(status),
      onRefresh: () => {
        refreshes += 1;
      },
    },
  );
  const latest = () => {
    const source = sources.at(-1);
    if (!source) throw new Error('No stream has been opened.');
    return source;
  };
  return { timers, sources, statuses, stop, latest, refreshes: () => refreshes };
}

describe('keepStreamOpen', () => {
  it('goes live on hello and refetches, and refetches on every change', () => {
    const stream = openStream();
    stream.latest().emit('hello');
    expect(stream.statuses).toEqual(['live']);
    expect(stream.refreshes()).toBe(1);

    stream.latest().emit('change');
    expect(stream.refreshes()).toBe(2);
  });

  it('reconnects after an error', () => {
    const stream = openStream();
    stream.latest().emit('hello');
    stream.latest().onerror?.(undefined as never);

    expect(stream.sources[0]?.closed).toBe(true);
    expect(stream.statuses).toEqual(['live', 'reconnecting']);
    stream.timers.advance(RETRY_DELAY_MS);
    expect(stream.sources).toHaveLength(2);
  });

  it('treats a stream that has gone silent as lost, exactly as an error', () => {
    const stream = openStream();
    stream.latest().emit('hello');

    stream.timers.advance(STREAM_SILENCE_LIMIT_MS - 1);
    expect(stream.sources[0]?.closed).toBe(false);

    stream.timers.advance(1);
    expect(stream.sources[0]?.closed).toBe(true);
    expect(stream.statuses).toEqual(['live', 'reconnecting']);

    stream.timers.advance(RETRY_DELAY_MS);
    expect(stream.sources).toHaveLength(2);
    stream.latest().emit('hello');
    expect(stream.statuses).toEqual(['live', 'reconnecting', 'live']);
  });

  it('gives up on a connection that never says hello', () => {
    const stream = openStream();
    stream.timers.advance(STREAM_SILENCE_LIMIT_MS);
    expect(stream.sources[0]?.closed).toBe(true);
    expect(stream.statuses).toEqual(['reconnecting']);
  });

  it('stays live for as long as pings or changes keep arriving', () => {
    const stream = openStream();
    stream.latest().emit('hello');
    for (let beat = 0; beat < 12; beat += 1) {
      stream.timers.advance(STREAM_PING_INTERVAL_MS);
      stream.latest().emit(beat % 4 === 0 ? 'change' : 'ping');
    }
    expect(stream.sources).toHaveLength(1);
    expect(stream.sources[0]?.closed).toBe(false);
    expect(stream.statuses).toEqual(['live']);
  });

  it('does not let the watchdog of a failed connection fire a second reconnect', () => {
    const stream = openStream();
    stream.latest().emit('hello');
    stream.latest().onerror?.(undefined as never);
    stream.timers.advance(RETRY_DELAY_MS);
    stream.latest().emit('hello');
    stream.timers.advance(STREAM_SILENCE_LIMIT_MS - RETRY_DELAY_MS);
    expect(stream.sources).toHaveLength(2);
    expect(stream.latest().closed).toBe(false);
  });

  it('stops for good: nothing reconnects after the page lets go', () => {
    const stream = openStream();
    stream.latest().emit('hello');
    stream.stop();
    expect(stream.sources[0]?.closed).toBe(true);
    stream.timers.advance(10 * STREAM_SILENCE_LIMIT_MS);
    expect(stream.sources).toHaveLength(1);
    expect(stream.statuses).toEqual(['live']);
  });
});
