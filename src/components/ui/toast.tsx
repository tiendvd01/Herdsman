// Small toasts in the bottom-right corner (action errors, confirmations).
import { useEffect, useState } from 'react';
import { create } from 'zustand';
import { X } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { interfaceTransition, useReduceInterfaceMotion } from '@/lib/interfaceMotion';
import { Button } from './button';
import { StatusDot } from './status-dot';
import { t } from '@/lib/i18n';

interface Toast {
  id: number;
  text: string;
  tone: 'info' | 'error';
  action?: { label: string; run: () => void };
}
const useToasts = create<{ items: Toast[]; push: (item: Omit<Toast, 'id'>) => void; drop: (id: number) => void }>((set) => ({
  items: [],
  push: (item) => set((s) => ({ items: [...s.items.slice(-3), { ...item, id: Date.now() + Math.random() }] })),
  drop: (id) => set((s) => ({ items: s.items.filter((x) => x.id !== id) })),
}));

export function toast(text: string, tone: 'info' | 'error' = 'info', action?: Toast['action']) {
  useToasts.getState().push({ text, tone, action });
}

function ToastItem({ item }: { item: Toast }) {
  const drop = useToasts((s) => s.drop);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const paused = hovered || focused;
  useEffect(() => {
    if (paused) return;
    // Action toasts stay longer so there is time to read them and reach the button.
    const h = setTimeout(() => drop(item.id), item.action ? 10_000 : item.tone === 'error' ? 7000 : 3500);
    return () => clearTimeout(h);
  }, [item, drop, paused]);
  return (
    <div
      role={item.tone === 'error' ? 'alert' : 'status'}
      onPointerEnter={() => setHovered(true)}
      onPointerLeave={() => setHovered(false)}
      onFocus={() => setFocused(true)}
      onBlur={(e) => setFocused(e.currentTarget.contains(e.relatedTarget))}
      className="glass flex max-w-[380px] items-center gap-3 rounded-2xl py-2 pr-2 pl-4 text-xs"
    >
      {item.tone === 'error' && <StatusDot status="error" label="" className="size-6 self-start" />}
      <span className="min-w-0 flex-1 wrap-anywhere">{item.text}</span>
      {item.action && <Button variant="outline" size="xs" onClick={() => {
        item.action?.run();
        drop(item.id);
      }}>{item.action.label}</Button>}
      <Button variant="muted" size="icon-sm" onClick={() => drop(item.id)} aria-label={t('Dismiss')}>
        <X />
      </Button>
    </div>
  );
}

export function Toaster() {
  const items = useToasts((s) => s.items);
  const reduced = useReduceInterfaceMotion();
  return (
    <div className="pointer-events-none fixed bottom-4 right-4 z-[60] flex flex-col [&>*]:pointer-events-auto">
      <AnimatePresence>
        {items.map((item) => (
          // The others make room for it, and close up again. One that leaves takes no more clicks.
          <motion.div key={item.id} initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }}
            exit={{ opacity: 0, height: 0, pointerEvents: 'none' }} transition={interfaceTransition(reduced)}>
            <div className="pt-2"><ToastItem item={item} /></div>
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  );
}
