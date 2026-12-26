import { useEffect, useState, type ReactNode } from 'react';

/** The content of a `hs-opens` that is there only while it is open: it stays until it has closed. */
export function Kept({ open, children }: { open: boolean; children: ReactNode }) {
  const [kept, setKept] = useState(open);
  useEffect(() => {
    if (open) return setKept(true);
    const timer = setTimeout(() => setKept(false), 220);
    return () => clearTimeout(timer);
  }, [open]);
  return <div>{(open || kept) && children}</div>;
}
