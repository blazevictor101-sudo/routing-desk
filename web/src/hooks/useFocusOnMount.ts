import { useEffect, useRef } from 'react';

/**
 * Moves keyboard focus to an element when it appears, which also scrolls it into view.
 *
 * Two uses, same need — the operator must end up at the thing that just appeared:
 * - the offer picker and confirmations replace the button that opened them, and without
 *   this the keyboard would be dropped back at the top of the page;
 * - the conflict banner and a refused action's message arrive some time after the
 *   click, possibly while the drawer is scrolled away from where they are drawn.
 *
 * The element needs `tabIndex={-1}` to accept focus.
 */
export function useFocusOnMount<Target extends HTMLElement>() {
  const ref = useRef<Target>(null);

  useEffect(() => {
    ref.current?.focus();
  }, []);

  return ref;
}
