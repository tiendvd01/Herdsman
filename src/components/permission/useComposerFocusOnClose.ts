import { useLayoutEffect, useRef } from 'react';

/** When a permission or question card closes while it had focus, hand focus back to the
 * message box so Esc can still stop the turn. */
export function useComposerFocusOnClose<T extends HTMLElement>(sessionId: string) {
  const ref = useRef<T>(null);
  useLayoutEffect(() => {
    const card = ref.current;
    return () => {
      const active = document.activeElement;
      if (active && active !== document.body && !card?.contains(active)) return;
      const composer = document.getElementById(`composer-${sessionId}`);
      if (composer && !composer.ariaDisabled && !composer.closest('[inert]')) composer.focus();
    };
  }, [sessionId]);
  return ref;
}
