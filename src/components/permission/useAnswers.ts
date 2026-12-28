// The answers to the questions of one request, while the user works on them.
import { useRef } from 'react';
import { create } from 'zustand';
import { toast } from '@/components/ui/toast';
import { api, errMsg } from '@/lib/api';
import type { UserQuestion } from '@/lib/types';
import { t } from '@/lib/i18n';

interface QuestionRequest {
  id: string;
  questions: UserQuestion[];
}

/** The picked options and the own text for each question, by its ID. */
export type Answers = Record<string, string[]>;

type Draft = { selected: string[]; text: string };
type Progress = { step: number; drafts: Record<string, Draft>; sending?: 'answers' | 'skip'; ended?: boolean };

const START: Progress = { step: 0, drafts: {} };
const BLANK: Draft = { selected: [], text: '' };
/** How long a pick is shown before the next question takes its place. */
const PICK_MS = 200;

/** Outlives the views, so that a question can be left and is the same wherever it is shown. */
const useProgress = create<Record<string, Progress>>(() => ({}));
// Two sessions can have a request with the same ID.
const keyOf = (sessionId: string, requestId: string) => `${sessionId}:${requestId}`;

function answersOf(questions: UserQuestion[], { drafts }: Progress): Answers {
  return Object.fromEntries(questions.map(({ id, multiSelect }) => {
    const { selected, text } = drafts[id] ?? BLANK;
    const own = text.trim();
    return [id, own ? [...(multiSelect ? selected : []), own] : selected];
  }));
}

const typed = ({ drafts }: Progress) => Object.values(drafts).map(({ text }) => text.trim()).filter(Boolean).join('\n\n');

/** Forgets the answers of a request that has ended. `unsent` is what the user typed for it and did not send. */
export function dropAnswers(sessionId: string, requestId: string) {
  const key = keyOf(sessionId, requestId);
  const { [key]: ended = START, ...others } = useProgress.getState();
  // What is on its way stays, because the card of a worker can show the request a little longer and the send can still fail.
  if (ended.sending) useProgress.setState({ [key]: { ...ended, ended: true } });
  else useProgress.setState(others, true);
  return { skipped: ended.sending === 'skip', unsent: ended.sending === 'answers' ? '' : typed(ended) };
}

/** Answers a request that the agent waits for, or declines it. */
export const respondTo = (sessionId: string, requestId: string) => (answers?: Answers) =>
  api.sessionPermission(sessionId, requestId, answers ? 'allow' : 'deny', answers && { answers });

/** `send` gets no answers when the user skips the questions. `onReplace` gets typed text that a pick has replaced, or that did not reach a request which has ended. */
export function useAnswers(sessionId: string, request: QuestionRequest | undefined, { send, onReplace }: {
  send: (answers?: Answers) => Promise<unknown>;
  onReplace?: (text: string) => void;
}) {
  const key = request && keyOf(sessionId, request.id);
  const progress = useProgress((s) => (key && s[key]) || START);
  const timer = useRef<number>();
  const count = request?.questions.length ?? 0;
  const index = Math.min(progress.step, count - 1);
  const question = request?.questions[index];
  if (!key || !request || !question) return;
  const { id, questions } = request;
  const last = index === count - 1;
  const read = () => useProgress.getState()[key] ?? START;
  // Whatever the user does next takes the place of the step after a pick. Leaving the session does not stop that step.
  const write = (change: Partial<Progress>) => {
    window.clearTimeout(timer.current);
    useProgress.setState({ [key]: { ...read(), ...change } });
  };
  const setDraft = (change: Partial<Draft>) => {
    const { drafts } = read();
    write({ drafts: { ...drafts, [question.id]: { ...(drafts[question.id] ?? BLANK), ...change } } });
  };

  async function finish(answers?: Answers) {
    if (read().sending) return;
    write({ sending: answers ? 'answers' : 'skip' });
    try {
      // It stays marked as sent, because the question goes away with the next event of the agent.
      await send(answers);
      // A secret must not stay in memory.
      if (questions.some(({ isSecret }) => isSecret)) write({ drafts: {} });
    } catch (error) {
      toast(errMsg(error), 'error');
      const { ended, sending } = read();
      write({ sending: undefined });
      if (ended) {
        // The request ended while the answers were on their way, and nothing shows them again.
        const { unsent } = dropAnswers(sessionId, id);
        if (sending === 'answers' && unsent) onReplace?.(unsent);
      }
    }
  }

  function next() {
    const answers = answersOf(questions, read());
    if (!answers[question!.id].length) return;
    if (!last) write({ step: index + 1 });
    else if (Object.values(answers).every((values) => values.length)) void finish(answers);
  }

  const draft = progress.drafts[question.id] ?? BLANK;
  return {
    question, index, count, next,
    /** What the main button does. */
    action: progress.sending ? t('Sending…') : !last ? t('Next') : count > 1 ? t('Send answers') : t('Send answer'),
    selected: draft.selected,
    text: draft.text,
    ready: answersOf([question], progress)[question.id].length > 0,
    sending: !!progress.sending,
    pick(label: string) {
      const { selected, text } = read().drafts[question.id] ?? BLANK;
      if (question.multiSelect) {
        setDraft({ selected: selected.includes(label) ? selected.filter((other) => other !== label) : [...selected, label] });
        return;
      }
      setDraft({ selected: [label], text: '' });
      if (text.trim()) {
        // Where nothing keeps the text, the user can still change back before sending.
        if (!onReplace) return;
        onReplace(text.trim());
      }
      timer.current = window.setTimeout(next, PICK_MS);
    },
    type(text: string) {
      setDraft(question.multiSelect || !text.trim() ? { text } : { text, selected: [] });
    },
    back: () => write({ step: index - 1 }),
    skip: () => void finish(),
  };
}

export type AnswersInProgress = NonNullable<ReturnType<typeof useAnswers>>;
