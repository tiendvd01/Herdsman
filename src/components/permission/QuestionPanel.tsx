// What an agent asks, one question at a time, with the options to pick from.
import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { ChevronDown, Circle, CircleDot, Square, SquareCheck } from 'lucide-react';
import { Markdown } from '@/components/conversation/Markdown';
import { Button, Kbd } from '@/components/ui/button';
import { StatusDot } from '@/components/ui/status-dot';
import { shortcutLabel } from '@/lib/keyboardShortcuts';
import { IS_MAC } from '@/lib/platform';
import { isDialogOpen } from '@/lib/sidebarShortcuts';
import { cn } from '@/lib/utils';
import type { AnswersInProgress } from './useAnswers';

/** The glass of a card that waits for the user, with a rim and a faint light in the colour for that. It needs a radius.
 * In a thread that is not on view the system would still draw the glass, so it goes there. */
export const waitingGlass = 'glass in-[.invisible]:before:hidden before:bg-radial-[420px_130px_at_2rem_1.5rem] before:from-attention/15 before:to-transparent after:inset-ring after:inset-ring-attention/45';

/** For a quiet button on a yellow band. */
export const onBand = 'text-current hover:bg-current/10 hover:text-current active:bg-current/20 focus-visible:ring-current focus-visible:ring-offset-0';

/** The number that a key press picks for this panel. */
function pickedNumber(event: KeyboardEvent, panel: Element) {
  const number = /^(?:Digit|Numpad)([1-9])$/.exec(event.code)?.[1];
  if (!number || event.defaultPrevented || event.isComposing || event.metaKey || event.ctrlKey || event.shiftKey || isDialogOpen()) return;
  const target = event.target instanceof Element ? event.target : document.body;
  // Without a focus, the keys are for the conversation in the centre.
  if (target === document.body && panel.closest('[data-panel-tabs]')) return;
  const field = target.closest('input, textarea, select, [contenteditable="true"]');
  // With Option, some keyboards type a symbol, a quotation mark or, on a Mac, the digit itself.
  const types = (IS_MAC ? /^[!-~€“”„‘’«»]$/ : /^[!-/:-~€“”„‘’«»]$/).test(event.key);
  // A click beside the buttons gives the focus to an element around the panel, which is as good as none.
  const allowed = field ? event.altKey && !types && field.closest('form') === panel.closest('form')
    : event.altKey || target.contains(panel) || panel.closest('[data-slot="chat"]')?.contains(target);
  return allowed ? Number(number) : undefined;
}

export function QuestionPanel({ answers, agentName, keys = false, className, children }: {
  answers: AnswersInProgress;
  agentName: string;
  /** Lets number keys pick an option, for the one panel of the session on view. */
  keys?: boolean;
  className?: string;
  /** The field and the buttons, when the message box does not take the answer. */
  children?: ReactNode;
}) {
  const { question: { id, question, header, options, multiSelect }, index, count, selected, sending, pick, skip } = answers;
  const panelId = useId();
  const panel = useRef<HTMLElement>(null);
  const text = useRef<HTMLDivElement>(null);
  const [folded, setFolded] = useState<string>();
  const open = folded !== id;

  const shown = useRef(id);
  useLayoutEffect(() => {
    const active = document.activeElement;
    // The option that had the focus went away with its question.
    if (shown.current !== id && (active === document.body || panel.current?.contains(active))) text.current?.focus({ preventScroll: true });
    shown.current = id;
  }, [id]);

  useEffect(() => {
    if (!keys || !open || sending) return;
    const onKey = (event: KeyboardEvent) => {
      const option = panel.current && options[(pickedNumber(event, panel.current) ?? 0) - 1];
      if (!option) return;
      event.preventDefault();
      if (!event.repeat) pick(option.label);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  });

  return (
    <section ref={panel} aria-labelledby={`${panelId}-title`} className={cn(waitingGlass, 'flex min-h-0 flex-col overflow-clip appear', className)}
      // A click on a button leaves the focus in the text field, so that the user can go on typing.
      onMouseDown={(event) => { if (event.target instanceof Element && event.target.closest('button')) event.preventDefault(); }}>
      <div className="flex shrink-0 items-center gap-1 py-1.5 pr-2 pl-4">
        <h2 id={`${panelId}-title`} className="flex min-w-0 flex-1 items-center gap-2 text-sm font-semibold">
          <StatusDot status="blocked" label="" className="size-5" />
          <span className={open ? 'min-w-0 wrap-anywhere' : 'truncate'}>{agentName} asks{header && ` · ${header}`}{!open && `: ${question}`}</span>
        </h2>
        {count > 1 && <span className="shrink-0 px-1 text-xs tabular-nums text-muted-foreground">{index + 1} of {count}</span>}
        <Button variant="muted" size="xs" disabled={sending} onClick={skip}>{count > 1 ? 'Skip all' : 'Skip'}</Button>
        <Button variant="muted" size="icon-sm" aria-expanded={open} aria-controls={`${panelId}-body`}
          aria-label={open ? 'Fold the question' : 'Unfold the question'} onClick={() => setFolded(open ? id : undefined)}>
          <ChevronDown className={open ? undefined : 'rotate-180'} />
        </Button>
      </div>
      <div id={`${panelId}-body`} className="contents">
        {open && <>
          <div key={id} className="max-h-[min(24rem,40dvh)] min-h-0 overflow-y-auto px-4 pb-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
            // The arrow keys scroll it. With options, the focus gets in through them.
            {...(!options.length && { role: 'group', 'aria-label': 'Question', tabIndex: 0 })}>
            <div ref={text} tabIndex={-1} className="font-medium outline-none [&_p]:whitespace-pre-line"><Markdown text={question} /></div>
            {options.length > 0 && <div role="group" aria-label="Options" className="-mx-2 mt-2 flex flex-col gap-0.5">
              {options.map(({ label, description, preview }, option) => {
                const on = selected.includes(label);
                const Mark = multiSelect ? (on ? SquareCheck : Square) : on ? CircleDot : Circle;
                const binding = keys && option < 9 ? `Alt+Digit${option + 1}` : undefined;
                return (
                  <div key={option}>
                    <button type="button" disabled={sending} aria-keyshortcuts={binding && shortcutLabel(binding, true)}
                      {...(multiSelect ? { role: 'checkbox', 'aria-checked': on } : { 'aria-pressed': on })}
                      className={cn('flex w-full cursor-pointer items-start gap-2 rounded-lg px-2 py-1.5 text-left text-sm hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-default',
                        on && 'bg-selected hover:bg-selected', sending && !on && 'opacity-50')}
                      onClick={() => pick(label)}>
                      <Mark aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
                      <span className="min-w-0 flex-1 wrap-anywhere">
                        <span className="font-medium">{label}</span>{' '}
                        {description && description !== label && <span className="block text-xs text-muted-foreground">{description}</span>}
                      </span>
                      {binding && <Kbd aria-hidden="true">{shortcutLabel(binding)}</Kbd>}
                    </button>
                    {preview && (
                      <div className="pt-0.5 pr-2 pb-2 pl-8">
                        {/* Claude sends drawings in plain text too, and those need every space. */}
                        {preview.includes('```') ? <Markdown text={preview} />
                          : <pre className="m-0 overflow-x-auto rounded-lg bg-code px-3 py-2 font-mono text-content-code">{preview}</pre>}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>}
          </div>
          {children}
        </>}
      </div>
    </section>
  );
}
