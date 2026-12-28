// A question with a field of its own: one of a worker, or one whose answer is secret.
import { COLUMN } from '@/components/conversation/MessageList';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import type { UserQuestion } from '@/lib/types';
import { QuestionPanel } from './QuestionPanel';
import { respondTo, useAnswers } from './useAnswers';
import { useComposerFocusOnClose } from './useComposerFocusOnClose';
import { t } from '@/lib/i18n';

export function QuestionCard({ sessionId, requestId, questions, agentName, focusSessionId = sessionId }: {
  sessionId: string;
  requestId: string;
  questions: UserQuestion[];
  agentName: string;
  /** Whose message box gets the focus when the card closes. */
  focusSessionId?: string;
}) {
  const cardRef = useComposerFocusOnClose<HTMLDivElement>(focusSessionId);
  const answers = useAnswers(sessionId, { id: requestId, questions }, { send: respondTo(sessionId, requestId) });
  if (!answers) return null;
  const { question: { id, options, isSecret }, index, text, ready, sending } = answers;

  return (
    // Keeps a card that fills the pane off the header line. A low window needs that room for the text of the request.
    <div ref={cardRef} className={`${COLUMN} min-h-0 shrink overflow-y-auto pb-3 [@media(min-height:30rem)]:first:pt-2`}>
      <QuestionPanel answers={answers} agentName={agentName} className="rounded-3xl">
        <form className="flex shrink-0 flex-col gap-2 px-4 pt-1 pb-3" onSubmit={(event) => {
          event.preventDefault();
          answers.next();
        }}>
          <label className="flex flex-col gap-1 text-sm">
            {options.length ? t('Custom answer') : t('Your answer')}
            <Input key={id} type={isSecret ? 'password' : 'text'} autoComplete="off" disabled={sending}
              value={text} onChange={(event) => answers.type(event.target.value)} />
          </label>
          <div className="flex flex-wrap gap-2">
            {index > 0 && <Button variant="outline" disabled={sending} onClick={answers.back}>{t('Back')}</Button>}
            <Button type="submit" disabled={!ready || sending}>{answers.action}</Button>
          </div>
        </form>
      </QuestionPanel>
    </div>
  );
}
