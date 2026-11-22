/**
 * The link between the domain and the browsers' event streams: the service calls
 * publish() after a commit, and every open stream that subscribed is told.
 *
 * It carries no payload on purpose. A subscriber is only told that something changed;
 * it then refetches, so there is one way to read state and no second copy to keep right.
 */
export interface ChangeFeed {
  /** Returns a function that removes the listener again. */
  subscribe(listener: () => void): () => void;
  publish(): void;
  readonly subscriberCount: number;
}

export function createChangeFeed(): ChangeFeed {
  const listeners = new Set<() => void>();

  return {
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    publish() {
      for (const listener of listeners) listener();
    },
    get subscriberCount() {
      return listeners.size;
    },
  };
}
