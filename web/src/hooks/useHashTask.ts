import { useCallback, useEffect, useState } from 'react';
import type { Id } from '../../../shared/types';
import { formatTaskHash, parseTaskHash } from '../lib/taskHash';

export interface HashTask {
  /** The task whose drawer is open, or null. */
  openTaskId: Id | null;
  openTask: (taskId: Id) => void;
  closeTask: () => void;
}

/**
 * Which task is open, kept in the URL hash so that a refresh reopens the drawer and
 * the browser's Back button closes it.
 */
export function useHashTask(): HashTask {
  const [openTaskId, setOpenTaskId] = useState<Id | null>(() =>
    parseTaskHash(window.location.hash),
  );

  // Back, Forward and a hand-edited address bar change the hash without going through
  // this hook's setters.
  useEffect(() => {
    const syncFromHash = () => setOpenTaskId(parseTaskHash(window.location.hash));
    window.addEventListener('hashchange', syncFromHash);
    return () => window.removeEventListener('hashchange', syncFromHash);
  }, []);

  const show = useCallback((taskId: Id | null) => {
    // Already there: pushing again would stack identical history entries.
    if (taskId === parseTaskHash(window.location.hash)) return;
    const { pathname, search } = window.location;
    const hash = taskId === null ? '' : formatTaskHash(taskId);
    // pushState rather than assigning location.hash: assigning an empty hash leaves a
    // bare "#" in the address bar. pushState fires no hashchange, hence the explicit set.
    window.history.pushState(null, '', `${pathname}${search}${hash}`);
    setOpenTaskId(taskId);
  }, []);

  const closeTask = useCallback(() => show(null), [show]);

  return { openTaskId, openTask: show, closeTask };
}
