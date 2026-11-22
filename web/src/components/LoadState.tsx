interface LoadStateProps {
  /** Shown while the first answer is awaited, e.g. "Loading the queue…". */
  loadingText: string;
  /** Shown before the error's own message, e.g. "The queue could not be loaded.". */
  failedText: string;
  error: Error | null;
  onRetry: () => void;
}

/** What a region shows while it has no data: either still loading, or why it failed. */
export function LoadState({ loadingText, failedText, error, onRetry }: LoadStateProps) {
  if (!error) {
    return (
      <p className="load-state" role="status">
        {loadingText}
      </p>
    );
  }

  return (
    <div className="load-state load-state--failed" role="alert">
      <p>
        {failedText} {error.message}
      </p>
      <button type="button" className="button button--small" onClick={onRetry}>
        Try again
      </button>
    </div>
  );
}
