import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { keepStreamOpen } from '../lib/streamConnection';
import type { ConnectionStatus } from '../lib/streamConnection';

export type { ConnectionStatus };

const STREAM_URL = '/api/stream';

/**
 * Keeps the server's event stream open and refetches everything whenever it speaks.
 * The connection's rules — reconnecting, and giving up on a silent stream — are in
 * lib/streamConnection, where they can be tested without a browser.
 */
export function useEventStream(): ConnectionStatus {
  const queryClient = useQueryClient();
  const [status, setStatus] = useState<ConnectionStatus>('connecting');

  useEffect(() => {
    return keepStreamOpen(
      () => new EventSource(STREAM_URL),
      {
        set: (callback, delayMs) => window.setTimeout(callback, delayMs),
        clear: (handle) => window.clearTimeout(handle),
      },
      {
        onStatus: setStatus,
        onRefresh: () => void queryClient.invalidateQueries(),
      },
    );
  }, [queryClient]);

  return status;
}
