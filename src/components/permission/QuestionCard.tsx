// Questionnaire composition adapted from shadcn/ui (MIT) for React 18.
import { useId, useLayoutEffect, useRef, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { COLUMN } from '@/components/conversation/MessageList';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { StatusDot } from '@/components/ui/status-dot';
import { toast } from '@/components/ui/toast';
import { api, errMsg } from '@/lib/api';
import { cn } from '@/lib/utils';
import { useComposerFocusOnClose } from './useComposerFocusOnClose';

export interface UserQuestion {
  id: string;
  question: string;
  options: { label: string; description: string }[];
  multiSelect: boolean;
  isSecret: boolean;
}

type Draft = { selected: string[]; text: string };

export function QuestionCard({ sessionId, requestId, questions, agentName, focusSessionId = sessionId }: {
  sessionId: string;
  requestId: string;
  questions: UserQuestion[];
  agentName: string;
  /** Whose message box gets the focus when the card closes. */
  focusSessionId?: string;
}) {
  const formId = useId();
  const cardRef = useComposerFocusOnClose<HTMLDivElement>(focusSessionId);
  const [drafts, setDrafts] = useState<Map<string, Draft>>(() => new Map());
  const [collapsed, setCollapsed] = useState(false);
  const [busy, setBusy] = useState(false);
  const submitting = useRef(false);
  const [step, setStep] = useState(0);
  const index = Math.min(step, Math.max(0, questions.length - 1));
  const current = questions[index];
  const last = index === questions.length - 1;
  const { selected = [], text = '' } = (current && drafts.get(current.id)) ?? {};
  const { id, question, options, multiSelect, isSecret } = current ?? {
    id: '', question: '', options: [], multiSelect: false, isSecret: false,
  };
  const legendRef = useRef<HTMLLegendElement>(null);
  const moveFocus = useRef(false);
  useLayoutEffect(() => {
    if (moveFocus.current) legendRef.current?.focus();
    moveFocus.current = false;
  }, [index]);

  function goTo(next: number) {
    moveFocus.current = true;
    setStep(next);
  }

  function setDraft(id: string, draft: Draft) {
    setDrafts((previous) => new Map(previous).set(id, draft));
  }

  const answers = Object.fromEntries(questions.map(({ id, multiSelect }) => {
    const draft = drafts.get(id);
    const text = draft?.text.trim();
    const selected = draft?.selected ?? [];
    return [id, text ? (multiSelect ? [...selected, text] : [text]) : selected];
  }));
  const complete = questions.length > 0 && Object.values(answers).every((values) => values.length > 0);

  async function respond(decision: 'allow' | 'deny') {
    if (submitting.current || (decision === 'allow' && !complete)) return;
    submitting.current = true;
    setBusy(true);
    try {
      await api.sessionPermission(sessionId, requestId, decision, decision === 'allow' ? { answers } : undefined);
    } catch (error) {
      toast(errMsg(error), 'error');
      submitting.current = false;
      setBusy(false);
    }
  }

  return (
    // Keeps a card that fills the pane off the header line. A low window needs that room for the text of the request.
    <div ref={cardRef} className={`${COLUMN} min-h-0 shrink overflow-y-auto pb-3 [@media(min-height:30rem)]:first:pt-2`}>
      <form
        data-slot="questionnaire"
        aria-labelledby={formId}
        className="overflow-clip rounded-lg border-[1.5px] border-edge bg-background shadow-sm"
        onSubmit={(event) => {
          event.preventDefault();
          if (collapsed || !current || busy) return;
          if (last) void respond('allow');
          else if (answers[current.id]?.length) goTo(index + 1);
        }}
      >
        <div className={cn('flex items-center justify-between gap-2 bg-attention px-3 py-1.5 text-attention-foreground [--edge:var(--attention-foreground)]',
          !collapsed && 'border-b-[1.5px] border-edge')}>
          <h2 id={formId} className="flex min-w-0 items-center gap-2 text-base leading-snug font-semibold">
            <StatusDot status="blocked" label="" className="size-6" />
            <span className="min-w-0 break-words">{agentName} is asking for your input</span>
          </h2>
          <Button type="button" variant="ghost" size="icon-sm" aria-expanded={!collapsed}
            className="shrink-0 text-current hover:bg-current/10 hover:text-current active:bg-current/20 focus-visible:ring-current focus-visible:ring-offset-0"
            aria-controls={`${formId}-body`} aria-label={collapsed ? 'Expand questions' : 'Collapse questions'}
            onClick={() => setCollapsed(!collapsed)}>
            <ChevronDown className={collapsed ? '-rotate-90' : undefined} />
          </Button>
        </div>
        <div id={`${formId}-body`} hidden={collapsed} className={collapsed ? undefined : 'flex flex-col gap-3 pt-3'}>
          {current && (
            <p data-slot="questionnaire-progress" className="px-3 text-xs text-muted-foreground">
              Question {index + 1} of {questions.length}
            </p>
          )}
          {current && (
            <fieldset key={id} data-slot="questionnaire-item" disabled={busy} className="flex min-w-0 flex-col gap-2 px-3">
              <legend ref={legendRef} tabIndex={-1} className="mb-2 text-base font-semibold wrap-anywhere">{question}</legend>
              {options.map(({ label, description }, optionIndex) => (
                <label key={optionIndex} className="flex cursor-pointer items-start gap-2 rounded-md border-[1.5px] border-edge bg-surface px-3 py-1.5 hover:bg-accent has-[:checked]:bg-selected">
                  {multiSelect ? (
                    <Checkbox name={`${formId}-${index}`} checked={selected.includes(label)} className="mt-0.5"
                      onChange={(event) => setDraft(id, {
                        selected: event.target.checked ? [...selected, label] : selected.filter((value) => value !== label), text,
                      })} />
                  ) : (
                    <input type="radio" name={`${formId}-${index}`} checked={selected.includes(label)}
                      className="mt-0.5 grid size-4.5 shrink-0 cursor-pointer appearance-none place-items-center rounded-full border-[1.5px] border-edge bg-surface checked:bg-primary checked:before:size-1.5 checked:before:rounded-full checked:before:bg-primary-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:opacity-50 forced-colors:appearance-auto forced-colors:before:hidden"
                      onChange={() => setDraft(id, { selected: [label], text: '' })} />
                  )}
                  <span className="min-w-0 break-words text-sm">
                    {label}{' '}
                    {description && <span className="block text-xs text-muted-foreground">{description}</span>}
                  </span>
                </label>
              ))}
              <label className="flex flex-col gap-1 text-sm">
                {options.length ? 'Custom answer' : 'Your answer'}
                <Input
                  type={isSecret ? 'password' : 'text'}
                  autoComplete="off"
                  value={text}
                  onChange={(event) => setDraft(id, { selected: multiSelect ? selected : [], text: event.target.value })}
                />
              </label>
            </fieldset>
          )}
          <div data-slot="questionnaire-actions" className="flex flex-wrap gap-2 border-t border-border p-3">
            {index > 0 && (
              <Button type="button" variant="outline" disabled={busy} onClick={() => goTo(index - 1)}>Back</Button>
            )}
            {last ? (
              <Button type="submit" disabled={!complete || busy}>Send answers</Button>
            ) : current ? (
              <Button type="submit" disabled={!answers[current.id]?.length || busy}>Next</Button>
            ) : null}
            <Button type="button" variant="outline" disabled={busy} onClick={() => respond('deny')}>
              {questions.length > 1 ? 'Skip all' : 'Skip'}
            </Button>
          </div>
        </div>
      </form>
    </div>
  );
}
