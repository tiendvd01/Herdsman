import { useEffect, useState } from 'react';

export function formatElapsed(seconds: number) {
  const minutes = Math.floor(seconds / 60);
  return `${minutes ? `${minutes}m ` : ''}${seconds % 60}s`;
}

/** Full seconds since `startedAt`, on top of `before` milliseconds. Updates every second. */
export function useElapsed(startedAt: number | null, before = 0) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (startedAt == null) return;
    const resumedAt = startedAt;
    let timeout: number;
    function tick() {
      const current = Date.now();
      setNow(current);
      const elapsed = before + Math.max(0, current - resumedAt);
      timeout = window.setTimeout(tick, 1000 - (elapsed % 1000));
    }
    tick();
    return () => window.clearTimeout(timeout);
  }, [startedAt, before]);
  return Math.floor((before + (startedAt == null ? 0 : Math.max(0, now - startedAt))) / 1000);
}
