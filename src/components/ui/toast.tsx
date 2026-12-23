// Small toasts in the bottom-right corner (action errors, confirmations).
import { useEffect, useState, type ReactNode } from 'react';
import { create } from 'zustand';
import { X } from 'lucide-react';
import { cn } from '@/lib/utils';

interface Toast {
  id: number;
  text: string;
  tone: 'info' | 'error';
  action?: { label: string; run: () => void };
  badge?: ReactNode;
}
const useToasts = create<{ items: Toast[]; push: (t: Omit<Toast, 'id'>) => void; drop: (id: number) => void }>((set) => ({
  items: [],
  push: (t) => set((s) => ({ items: [...s.items.slice(-3), { ...t, id: Date.now() + Math.random() }] })),
  drop: (id) => set((s) => ({ items: s.items.filter((x) => x.id !== id) })),
}));

export function toast(text: string, tone: 'info' | 'error' = 'info', action?: Toast['action'], badge?: ReactNode) {
  useToasts.getState().push({ text, tone, action, badge });
}

function ToastItem({ t }: { t: Toast }) {
  const drop = useToasts((s) => s.drop);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const paused = hovered || focused;
  useEffect(() => {
    if (paused) return;
    // Action toasts stay longer so there is time to read them and reach the button.
    const h = setTimeout(() => drop(t.id), t.action ? 10_000 : t.tone === 'error' ? 7000 : 3500);
    return () => clearTimeout(h);
  }, [t, drop, paused]);
  return (
    <div
      role={t.tone === 'error' ? 'alert' : 'status'}
      onPointerEnter={() => setHovered(true)}
      onPointerLeave={() => setHovered(false)}
      onFocus={() => setFocused(true)}
      onBlur={(e) => setFocused(e.currentTarget.contains(e.relatedTarget))}
      className={cn(
        'flex max-w-[380px] items-start gap-2 rounded-lg border bg-popover text-popover-foreground px-4 py-3 text-xs',
        t.tone === 'error' ? 'border-destructive/40 text-destructive' : 'border-border',
      )}
    >
      <span className="flex min-w-0 flex-1 flex-col items-start gap-1">
        {t.badge}
        <span className="wrap-anywhere">{t.text}</span>
      </span>
      {t.action && <button type="button" className="shrink-0 font-medium underline" onClick={() => {
        t.action?.run();
        drop(t.id);
      }}>{t.action.label}</button>}
      <button onClick={() => drop(t.id)} aria-label="Dismiss" className="text-muted-foreground">
        <X className="size-3.5" />
      </button>
    </div>
  );
}

export function Toaster() {
  const items = useToasts((s) => s.items);
  return (
    <div className="pointer-events-none fixed bottom-4 right-4 z-[60] flex flex-col gap-2 [&>*]:pointer-events-auto">
      {items.map((t) => (
        <ToastItem key={t.id} t={t} />
      ))}
    </div>
  );
}
