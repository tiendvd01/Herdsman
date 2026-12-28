// Queue composition adapted from shadcn/ui AI Elements (MIT).
import { useState } from 'react';
import { ArrowDown, ArrowUp, ChevronDown, ListTodo, Pencil, X } from 'lucide-react';
import { ConfirmDialog } from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Trace, TraceIcon, TraceLine, TraceTitle } from '@/components/ui/trace';
import { HistoryAttachment } from '@/components/conversation/MessageList';
import { CitationCard } from '@/components/conversation/CitationCard';
import { readCitations, withCitations, type Citation } from '@/lib/citations';
import type { ImageSelection } from '@/components/conversation/ImagePreview';
import type { PromptQueueAction } from '@/lib/api';
import type { PromptQueue as Queue } from '@/lib/types';
import { t, translated } from '@/lib/i18n';

export function PromptQueue({ queue, shown, sessionId, blocked, updating, ended, updateQueue, onSelect }: {
  queue: Queue;
  /** The message that the conversation shows while it waits. */
  shown?: string;
  sessionId: string;
  blocked: boolean;
  updating: boolean;
  /** The agent was ended, so every action here resumes it first. */
  ended?: boolean;
  updateQueue: (action: PromptQueueAction) => Promise<boolean>;
  onSelect: (image: ImageSelection) => void;
}) {
  const [retryId, setRetryId] = useState<string | null>(null);
  const [edit, setEdit] = useState<{ id: string; original: string; text: string; citations: Citation[] } | null>(null);
  const entries = queue.entries.filter((entry) => entry.id !== queue.immediate_id && entry.id !== shown);
  if (!entries.length) return null;
  const head = entries[0];
  const unconfirmed = head?.state === 'uncertain';

  return (
    <Trace role="region" aria-label={t('Message queue')} className="glass rounded-3xl px-4 py-2">
      <details className="group/queue hs-opens" data-slot="trace-collapsible">
        <summary className="w-fit cursor-pointer list-none rounded-md focus-visible:ring-2 focus-visible:ring-ring">
          <TraceLine>
            <TraceIcon><ListTodo /></TraceIcon>
            <TraceTitle role="status">{t('{count} queued', { count: entries.length })}{unconfirmed ? t(' · Delivery unconfirmed') : queue.reason ? t(' · Paused') : ''}</TraceTitle>
            <TraceIcon><ChevronDown className="group-open/queue:rotate-180" /></TraceIcon>
          </TraceLine>
        </summary>
        <div className="mt-2 flex flex-col gap-2">
          {queue.reason && !unconfirmed && (
            <Button size="sm" variant="outline" className="self-start"
              disabled={blocked || head?.state !== 'waiting'}
              onClick={() => void updateQueue({ kind: 'resume' })}>
              {t('Resume queue')}
            </Button>
          )}
          {queue.reason && <p className="mt-1 text-xs text-muted-foreground">{translated(queue.reason)}</p>}
          <ol className="mt-1 flex max-h-40 flex-col gap-1 overflow-y-auto">
            {entries.map((entry, index) => {
              const editable = entry.state === 'waiting';
              const previous = entries[index - 1];
              const next = entries[index + 1];
              const editing = edit?.id === entry.id ? edit : null;
              // A resumed agent gets it before it can be removed, unless the user had stopped the queue.
              const sentOnResume = ended && entry.source === 'worker' && queue.reason !== 'Stopped by you.';
              const message = readCitations(entry.text);
              const cited = message.citations.length;
              const edited = editing && withCitations(editing.text.trim(), editing.citations);
              return (
                <li key={entry.id} className="rounded-lg bg-muted px-2 py-1">
                  <div className="flex items-center gap-2">
                    <span className="min-w-0 flex-1 truncate text-sm text-content" title={message.text}>
                      {message.text}
                      {cited > 0 && <span className="text-muted-foreground">{message.text && ' · '}{cited === 1 ? t('1 citation') : t('{count} citations', { count: cited })}</span>}
                    </span>
                    {entry.state !== 'waiting' && (
                      <span className="text-xs text-muted-foreground">
                        {entry.state === 'dispatching' ? t('Sending…') : t('Delivery unconfirmed')}
                      </span>
                    )}
                    {index === 0 && unconfirmed && (
                      <Button size="sm" variant="outline" disabled={blocked} onClick={() => setRetryId(entry.id)}>
                        {t('Retry')}
                      </Button>
                    )}
                    {editable && (
                      <>
                        {/* Herdsman takes its own messages back by ID, which would remove what the user wrote. */}
                        {entry.source !== 'worker' && (
                          <Button size="icon-sm" type="button" variant="muted" disabled={updating || !!editing}
                            aria-label={t('Edit queued message {index}', { index: index + 1 })} onClick={() => setEdit({ id: entry.id, original: entry.text, ...message })}>
                            <Pencil aria-hidden="true" />
                          </Button>
                        )}
                        <Button size="icon-sm" type="button" variant="muted" disabled={updating || previous?.state !== 'waiting'}
                          aria-label={t('Move queued message {index} up', { index: index + 1 })}
                          onClick={() => void updateQueue({ kind: 'move', message_id: entry.id, before_id: previous.id })}>
                          <ArrowUp aria-hidden="true" />
                        </Button>
                        <Button size="icon-sm" type="button" variant="muted" disabled={updating || next?.state !== 'waiting'}
                          aria-label={t('Move queued message {index} down', { index: index + 1 })}
                          onClick={() => void updateQueue({ kind: 'move', message_id: entry.id, before_id: entries[index + 2]?.id ?? null })}>
                          <ArrowDown aria-hidden="true" />
                        </Button>
                      </>
                    )}
                    <Button size="icon-sm" variant="muted" disabled={entry.state === 'dispatching' || updating || sentOnResume}
                      aria-label={t('Remove queued message {index}', { index: index + 1 })}
                      title={sentOnResume ? t('Herdsman sends this message when the thread is resumed.') : undefined}
                      onClick={() => void updateQueue({ kind: 'cancel', message_id: entry.id })}>
                      <X aria-hidden="true" />
                    </Button>
                  </div>
                  {editing && editable && (
                    <div className="my-1 flex flex-col gap-1">
                      {editing.citations.map((citation) => (
                        <div key={citation.id} className="flex flex-col gap-0.5 text-sm">
                          <CitationCard citation={citation} />
                          {citation.comment && <span className="whitespace-pre-wrap">{citation.comment}</span>}
                        </div>
                      ))}
                      <textarea aria-label={t('Queued message text')} autoFocus rows={3} value={editing.text}
                        className="w-full rounded-lg bg-code px-2 py-1 text-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring focus-visible:ring-inset"
                        onChange={(event) => setEdit({ ...editing, text: event.target.value })}
                        onKeyDown={(event) => {
                          if (event.key === 'Escape') {
                            event.stopPropagation();
                            setEdit(null);
                          }
                        }} />
                      <div className="flex justify-end gap-1">
                        <Button size="sm" type="button" variant="ghost" onClick={() => setEdit(null)}>{t('Cancel')}</Button>
                        <Button size="sm" type="button" disabled={updating || !edited || edited === editing.original}
                          onClick={async () => {
                            if (edited && await updateQueue({ kind: 'edit', message_id: entry.id, text: edited, expected_text: editing.original })) {
                              setEdit((current) => current?.id === entry.id ? null : current);
                            }
                          }}>
                          {t('Save')}
                        </Button>
                      </div>
                    </div>
                  )}
                  {!!entry.attachments.length && (
                    <div className="flex flex-wrap gap-1">
                      {entry.attachments.map((image, imageIndex) => (
                        <HistoryAttachment key={image.attachment_id} sessionId={sessionId} image={image}
                          label={t('Queued message {index} image {imageIndex}', { index: index + 1, imageIndex: imageIndex + 1 })} onSelect={onSelect} />
                      ))}
                    </div>
                  )}
                </li>
              );
            })}
          </ol>
        </div>
      </details>
      <ConfirmDialog
        open={unconfirmed && retryId === head.id}
        onOpenChange={(open) => { if (!open) setRetryId(null); }}
        title={t('Retry this message?')}
        description={t('The agent may have received this message already. Retrying may repeat tool actions, including file changes or commands.')}
        confirmLabel={t('Retry message')}
        busy={blocked}
        onConfirm={() => {
          if (retryId === null) return;
          setRetryId(null);
          void updateQueue({ kind: 'retry', message_id: retryId });
        }}
      />
    </Trace>
  );
}
