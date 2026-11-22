import type { DefaultOptions } from '@tanstack/react-query';

/** The QueryClient's defaults, apart from the client itself so they can be tested. */
export const QUERY_DEFAULTS: DefaultOptions = {
  queries: {
    // The event stream and the polling interval already bring a failed read back.
    // The library's own retries would only delay showing the operator that it failed.
    retry: false,
    // The library's default pauses requests while the browser reports itself offline.
    // The API is on this machine: a laptop without Wi-Fi can still reach it.
    networkMode: 'always',
  },
  mutations: {
    networkMode: 'always',
  },
};
