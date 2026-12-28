// The question that the message box answers in place of sending a message.
import { useEffect, useLayoutEffect, useRef, useState, type MutableRefObject, type RefObject } from 'react';
import { useOpenQuestions } from '@/components/permission/openQuestion';
import { dropAnswers, respondTo, useAnswers } from '@/components/permission/useAnswers';
import { toast } from '@/components/ui/toast';
import type { UserQuestion } from '@/lib/types';
import { useUiStore } from '@/stores/useUiStore';
import { t } from '@/lib/i18n';

const PAUSE_MS = 1500;

export function useBoxQuestion(sessionId: string, box: RefObject<HTMLElement>, { canSend, askedBeside, typedAt, endedAt, sendMessage, keepText }: {
  /** Whether the session takes messages. A question that the agent waits for can be answered without that. */
  canSend: boolean;
  /** Leaves the questions that the agent waits for to the session beside this one. */
  askedBeside?: boolean;
  /** When the user last typed in the box. */
  typedAt: MutableRefObject<number>;
  /** Gets the time when a question ended without a skip, and the box held the message again. */
  endedAt: MutableRefObject<number>;
  sendMessage: (text: string) => Promise<unknown>;
  /** Adds text to the message that the user writes. */
  keepText: (text: string) => void;
}) {
  const questions = useOpenQuestions(sessionId);
  const [shownId, setShownId] = useState<string>();
  const open = questions?.filter((question) => 'tool' in question ? !askedBeside : canSend);
  // The question on view stays until it ends. Otherwise an answer could go to one that the user has not read.
  const next = open?.find(({ id }) => id === shownId) ?? open?.[0];
  // While the user types, the next question waits for a pause. Otherwise Enter would send half of the text as its answer.
  useLayoutEffect(() => {
    if (!next) return;
    let timer: number | undefined;
    const show = () => {
      const rest = document.activeElement === box.current ? typedAt.current + PAUSE_MS - Date.now() : 0;
      if (rest > 0) timer = window.setTimeout(show, rest);
      else setShownId(next.id);
    };
    show();
    return () => window.clearTimeout(timer);
  }, [next?.id]);
  const shown = next?.id === shownId ? next : undefined;
  const asked = shown && ('tool' in shown ? shown.input.questions as UserQuestion[] : shown.questions);

  const answers = useAnswers(sessionId, shown && asked && { id: shown.id, questions: asked }, {
    async send(values) {
      if (!shown || !asked) return;
      if ('tool' in shown) await respondTo(sessionId, shown.id)(values);
      else {
        if (values) await sendMessage(asked.map(({ id, question }) => `${question}\n${values[id].join(', ')}`).join('\n\n'));
        useUiStore.getState().skipQuestions(sessionId, shown.seq);
      }
      typedAt.current = 0;
    },
    onReplace(text) {
      keepText(text);
      toast(t('Your text was set aside. It is in the message box again after the question.'));
    },
  });

  // While the session is loaded again or cannot take a message, the question is only out of view.
  const answered = useRef<string>();
  useEffect(() => {
    const last = answered.current;
    if (last && questions && !questions.some(({ id }) => id === last)) {
      const { skipped, unsent } = dropAnswers(sessionId, last);
      if (unsent) keepText(unsent);
      // A click beside the buttons of the panel leaves the focus on an element around it.
      if (document.activeElement?.contains(box.current)) box.current?.focus({ preventScroll: true });
      if (!skipped) endedAt.current = Date.now();
      answered.current = undefined;
    }
    if (shown) answered.current = shown.id;
  }, [questions, shown]);
  return answers;
}
