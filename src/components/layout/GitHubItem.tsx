import { useEffect, useState, type ChangeEvent, type KeyboardEvent, type ReactNode } from 'react';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { CircleDot, CircleX, Clock, GitMerge, GitPullRequest, Plus, UserRoundCheck } from 'lucide-react';
import { create } from 'zustand';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogClose, DialogContent, DialogFooter, DialogHeader, DialogTrigger } from '@/components/ui/dialog';
import { Input, Label, NativeSelect } from '@/components/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { Spinner } from '@/components/ui/spinner';
import { toast } from '@/components/ui/toast';
import { api, errMsg, type GitHubActor, type GitHubItem, type GitHubItemAction, type GitHubLabel, type IssueItem, type MergeMethod, type PullItem } from '@/lib/api';
import { cn } from '@/lib/utils';
import { GitHubAccountName, GitHubAvatar } from './GitHubAvatar';
import { chipFor, pullRequestDetailKey, PullRequestStatusChip } from './PullRequestActivity';
import { rich, t, translated, type Text } from '@/lib/i18n';

export const issueDetailKey = 'issue-mention-context';

/** What the account may do on a pull request or an issue, and how it does it. */
export function useGitHubItem<Item extends IssueItem | PullItem>(account: string, repository: string, number: number) {
  const client = useQueryClient();
  const queryKey = ['github-item', account, repository, number];
  const { data, error } = useQuery({
    queryKey,
    queryFn: () => api.githubItem<Item>(account, repository, number),
    retry: false,
    refetchInterval: 30_000,
  });
  const [busy, setBusy] = useState(false);

  /** Gives the reason when GitHub refuses. `change` is what the action does to the item. */
  async function act(action: GitHubItemAction, change?: (item: Item) => Partial<Item>): Promise<string | undefined> {
    if (!data) return t('The details are still loading.');
    setBusy(true);
    try {
      await api.githubItemAction(account, data.item.id, action);
    } catch (error) {
      return errMsg(error);
    } finally {
      setBusy(false);
    }
    await client.cancelQueries({ queryKey });
    client.setQueryData<GitHubItem<Item>>(queryKey, (old) => old && { ...old, item: { ...old.item, ...change?.(old.item) } });
    const related = 'isDraft' in data.item
      ? [[pullRequestDetailKey, account, repository, number], ['pull-requests']]
      : [[issueDetailKey, account, repository, number], ['issues']];
    // The first read after a change can still give the old state.
    setTimeout(() => {
      for (const key of [queryKey, ...related]) void client.invalidateQueries({ queryKey: key });
    }, 1000);
  }

  return { account, repository, number, data, item: data?.item, error, busy, act };
}

export type Control<Item extends IssueItem | PullItem> = ReturnType<typeof useGitHubItem<Item>>;

export const textarea = 'w-full min-w-0 rounded-lg bg-surface px-3 py-1.5 text-sm placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50';

const mergeMethods = [
  { method: 'SQUASH', label: 'Squash and merge', allowed: 'squashMergeAllowed' },
  { method: 'MERGE', label: 'Create a merge commit', allowed: 'mergeCommitAllowed' },
  { method: 'REBASE', label: 'Rebase and merge', allowed: 'rebaseMergeAllowed' },
] as const;

/** GitHub merges for an administrator in spite of these. By the state of the checks or of the review. */
const mergeWarnings: Record<string, Text> = {
  FAILURE: 'Checks failed for this commit.',
  ERROR: 'Checks failed for this commit.',
  PENDING: 'Checks are still running for this commit.',
  EXPECTED: 'Checks are still running for this commit.',
  REVIEW_REQUIRED: 'A required review is missing.',
  CHANGES_REQUESTED: 'A reviewer requested changes.',
};

interface PullRequestActionProps {
  control: Control<PullItem>;
  title: string;
  base: string;
  ci: string | null;
  reviewDecision: string | null;
}

function MergeButton({ control, title, base, ci, reviewDecision }: PullRequestActionProps) {
  const { account, number, data, item, busy, act } = control;
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState<MergeMethod>();
  // The commit on screen when the user chose to merge. A later one is refused.
  const [head, setHead] = useState('');
  const [refused, setRefused] = useState<string>();
  const method = picked ?? data?.viewerDefaultMergeMethod;
  const warnings = [ci, reviewDecision].map((state) => mergeWarnings[state ?? '']).filter(Boolean);
  async function merge() {
    if (!method) return;
    setRefused(undefined);
    const reason = await act({ type: 'merge', method, head }, () => ({ state: 'MERGED' }));
    if (reason) return setRefused(reason);
    setOpen(false);
    toast(t('Merged #{number} into {base}.', { number, base }));
  }
  return (
    <Dialog open={open} onOpenChange={(next) => {
      if (busy) return;
      setHead(item?.headRefOid ?? '');
      setRefused(undefined);
      setOpen(next);
    }}>
      <DialogTrigger asChild>
        <Button variant="outline" size="sm" disabled={!item || busy || item.mergeable === 'CONFLICTING'}>
          <GitMerge aria-hidden="true" data-icon="inline-start" />{t('Merge')}
        </Button>
      </DialogTrigger>
      <DialogContent hideClose={busy}>
        <DialogHeader title={t('Merge pull request')} description={`#${number} ${title}`} />
        <p className="text-sm wrap-anywhere">{rich('Merge into {base} as {account}?', { base: <code className="font-mono text-xs">{base}</code>, account: <GitHubAccountName login={account} /> })}</p>
        <div className="flex flex-col gap-2">
          <Label htmlFor="merge-method">{t('Method')}</Label>
          <NativeSelect id="merge-method" value={method} disabled={busy} onChange={(event) => setPicked(event.target.value as MergeMethod)}>
            {mergeMethods.filter(({ allowed }) => data?.[allowed]).map(({ method, label }) => <option key={method} value={method}>{t(label)}</option>)}
          </NativeSelect>
        </div>
        {warnings.length > 0 && <Alert><AlertDescription>{warnings.map((warning) => t(warning)).join(' ')}</AlertDescription></Alert>}
        {refused && <Alert variant="destructive"><AlertDescription>{refused}</AlertDescription></Alert>}
        <DialogFooter>
          <DialogClose asChild><Button variant="outline" disabled={busy}>{t('Cancel')}</Button></DialogClose>
          <Button disabled={busy} onClick={() => void merge()}>{busy ? t('Merging…') : t('Merge')}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

const verdicts: { value: string; label: Text; placeholder: Text }[] = [
  { value: 'approve', label: 'Approve', placeholder: 'Comment (optional)' },
  { value: 'changes', label: 'Request changes', placeholder: 'What needs to change' },
];

function ReviewButton({ control, title }: { control: Control<PullItem>; title: string }) {
  const { account, number, item, busy, act } = control;
  const [open, setOpen] = useState(false);
  const [verdict, setVerdict] = useState(verdicts[0]);
  const [body, setBody] = useState('');
  const [refused, setRefused] = useState<string>();
  const approve = verdict.value === 'approve';
  async function submit() {
    setRefused(undefined);
    const reason = await act({ type: 'review', approve, body });
    if (reason) return setRefused(reason);
    setOpen(false);
    setBody('');
    toast(approve ? t('Approved #{number}.', { number }) : t('Requested changes on #{number}.', { number }));
  }
  return (
    <Dialog open={open} onOpenChange={(next) => {
      if (busy) return;
      setRefused(undefined);
      setOpen(next);
    }}>
      <DialogTrigger asChild>
        <Button variant="outline" size="sm" disabled={!item || busy}>
          <UserRoundCheck aria-hidden="true" data-icon="inline-start" />{t('Review')}
        </Button>
      </DialogTrigger>
      <DialogContent hideClose={busy}>
        <DialogHeader title={t('Review pull request')} description={`#${number} ${title}`} />
        <RadioGroup aria-label={t('Verdict')} className="flex gap-0.5 self-start rounded-full bg-surface p-0.5" value={verdict.value} disabled={busy}
          onValueChange={(value) => setVerdict(verdicts.find((option) => option.value === value) ?? verdicts[0])}>
          {verdicts.map(({ value, label }) => <RadioGroupItem key={value} value={value} className="h-7 px-3 text-xs font-medium">{t(label)}</RadioGroupItem>)}
        </RadioGroup>
        <textarea aria-label={t('Review comment')} rows={5} className={textarea} placeholder={t(verdict.placeholder)} value={body} disabled={busy}
          onChange={(event) => setBody(event.target.value)} />
        {refused && <Alert variant="destructive"><AlertDescription>{refused}</AlertDescription></Alert>}
        <DialogFooter className="items-center">
          <span className="mr-auto flex min-w-0 items-center gap-1 text-xs text-muted-foreground">{t('As')} <GitHubAccountName login={account} /></span>
          <DialogClose asChild><Button variant="outline" disabled={busy}>{t('Cancel')}</Button></DialogClose>
          <Button disabled={busy || (!approve && !body.trim())} onClick={() => void submit()}>{busy ? t('Sending…') : t(verdict.label)}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

const canWrite = (data?: GitHubItem<PullItem>) => !!data && ['WRITE', 'MAINTAIN', 'ADMIN'].includes(data.viewerPermission ?? '');

/** The actions on an open pull request. Until GitHub answers they are there and off, so that nothing moves. */
export function PullRequestActions({ isDraft, own, ...props }: PullRequestActionProps & { isDraft: boolean; own: boolean }) {
  const { control, title } = props;
  const { data, item, error, busy, act } = control;
  if (error && !item) return null;
  const draft = item?.isDraft ?? isDraft;
  async function markReady() {
    const reason = await act({ type: 'markReady' }, () => ({ isDraft: false }));
    toast(reason ?? t('The pull request is ready for review.'), reason ? 'error' : 'info');
  }
  return (
    <>
      {!draft && (!item || canWrite(data)) && <MergeButton {...props} />}
      {draft && item?.viewerCanUpdate && (
        <Button variant="outline" size="sm" disabled={busy} onClick={() => void markReady()}>
          <GitPullRequest aria-hidden="true" data-icon="inline-start" />{t('Ready for review')}
        </Button>
      )}
      {!(item?.viewerDidAuthor ?? own) && <ReviewButton control={control} title={title} />}
    </>
  );
}

/** Comments that are not sent yet, by item, line or thread, so that closing the details does not lose them. */
export const useCommentDrafts = create<Record<string, string>>(() => ({}));

/** The unsent text at `key`, the props of its field, and how it goes to GitHub. */
export function useCommentDraft<Item extends IssueItem | PullItem>(
  { account, item, busy, act }: Control<Item>, key: string, action: (body: string) => GitHubItemAction, onSent?: () => void,
) {
  const draft = useCommentDrafts((drafts) => drafts[key] ?? '');
  const write = (text: string) => useCommentDrafts.setState({ [key]: text });

  async function send() {
    if (!item || busy || !draft.trim()) return;
    // Taken out first, so that it cannot be sent twice.
    write('');
    const reason = await act(action(draft));
    if (reason) write([draft, useCommentDrafts.getState()[key]].filter(Boolean).join('\n\n'));
    toast(reason ?? t('Comment posted.'), reason ? 'error' : 'info');
    if (!reason) onSent?.();
  }

  const field = {
    placeholder: t('Comment as @{account}', { account }),
    value: draft,
    readOnly: busy,
    onChange: (event: ChangeEvent<HTMLTextAreaElement>) => write(event.target.value),
    onKeyDown: (event: KeyboardEvent) => {
      if (event.key !== 'Enter' || !(event.metaKey || event.ctrlKey) || event.nativeEvent.isComposing) return;
      event.preventDefault();
      void send();
    },
  };
  return { draft, field, send };
}

/** The comment field of an item, with the button that closes or reopens it. */
export function ItemFooter<Item extends IssueItem | PullItem>({ control, pull }: { control: Control<Item>; pull: boolean }) {
  const { repository, number, item, error, busy, act } = control;
  const { draft, field, send } = useCommentDraft(control, `${repository}#${number}`, (body) => ({ type: 'comment', body }));
  const noun = pull ? t('PR') : t('issue');
  const change = item?.state === 'OPEN' ? item.viewerCanClose && 'close' : item?.state === 'CLOSED' && item.viewerCanReopen && 'reopen';

  async function setOpen(type: 'close' | 'reopen') {
    const reason = await act({ type, pull }, () => ({ state: type === 'close' ? 'CLOSED' : 'OPEN' }) as Partial<Item>);
    toast(reason ?? (type === 'close' ? t('Closed {noun} #{number}.', { noun, number }) : t('Reopened {noun} #{number}.', { noun, number })), reason ? 'error' : 'info');
  }

  return (
    <form aria-label={t('Comment')} className="shrink-0 px-4 pt-1 pb-3 sm:px-6" onSubmit={(event) => {
      event.preventDefault();
      void send();
    }}>
      <div className="mx-auto flex w-full max-w-[1320px] min-w-0 items-end gap-2">
        {error && !item ? <p className="min-w-0 flex-1 text-xs wrap-anywhere text-muted-foreground">{t('Actions are unavailable. {error}', { error: errMsg(error) })}</p> : <>
          <textarea aria-label={t('Comment')} rows={4} className={cn(textarea, 'flex-1 resize-none rounded-2xl', !draft && 'h-8 py-1')} disabled={!item} {...field} />
          <Button type="submit" variant="outline" size="sm" disabled={!item || busy || !draft.trim()}>{t('Comment')}</Button>
          {change && (
            <Button variant="outline" size="sm" disabled={busy} onClick={() => void setOpen(change)}>
              {change === 'close' ? <CircleX aria-hidden="true" data-icon="inline-start" /> : <CircleDot aria-hidden="true" data-icon="inline-start" />}
              {change === 'close' ? t('Close {noun}', { noun }) : t('Reopen {noun}', { noun })}
            </Button>
          )}
        </>}
      </div>
    </form>
  );
}

function LabelChip({ name, color }: { name: string; color: string }) {
  return (
    <Badge className="min-w-0 max-w-full">
      <LabelDot color={color} />
      <span className="truncate">{name}</span>
    </Badge>
  );
}

function LabelDot({ color }: { color: string }) {
  return <span aria-hidden="true" className="size-2 shrink-0 rounded-full" style={{ backgroundColor: `#${color}` }} />;
}

type Option = GitHubLabel & Pick<GitHubActor, 'avatarUrl'>;

/** A list of the labels or the people of the repository. `on` names those that the item has. */
function Picker<Item extends IssueItem | PullItem>({ control, kind, label, on, hidden, fixed, onToggle }: {
  control: Control<Item>;
  kind: 'labels' | 'assignableUsers';
  label: string;
  on: string[];
  hidden?: string;
  /** Those that are on stay on. */
  fixed?: boolean;
  onToggle: (option: Option, on: boolean) => Promise<string | undefined>;
}) {
  const { account, repository, busy } = control;
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [term, setTerm] = useState('');
  useEffect(() => {
    const timer = setTimeout(() => setTerm(search), 250);
    return () => clearTimeout(timer);
  }, [search]);
  const { data, error } = useQuery({
    queryKey: ['github-item-options', account, repository, term],
    queryFn: () => api.githubItemOptions(account, repository, term),
    enabled: open,
    retry: false,
    staleTime: 60_000,
    placeholderData: keepPreviousData,
  });
  const found: Option[] | undefined = kind === 'labels' ? data?.labels.nodes
    : data?.assignableUsers.nodes.map(({ id, login, avatarUrl }) => ({ id, name: login, avatarUrl, color: '' }));
  const options = found?.filter(({ name }) => name !== hidden);
  return (
    <Popover open={open} onOpenChange={(next) => {
      setOpen(next);
      setSearch('');
    }}>
      <PopoverTrigger asChild>
        <Button variant="muted" size="icon-sm" aria-label={label} title={label}><Plus aria-hidden="true" /></Button>
      </PopoverTrigger>
      <PopoverContent align="start" aria-label={label} className="flex w-64 flex-col gap-1.5">
        <div className="relative">
          <Input type="search" aria-label={t('{label}: search', { label })} placeholder={t('Search…')} className="h-8" value={search} onChange={(event) => setSearch(event.target.value)} />
          {busy && <Spinner className="absolute top-2 right-2" />}
        </div>
        {error ? <p role="alert" className="px-1.5 py-1 text-xs text-destructive">{errMsg(error)}</p>
          : !options ? <p role="status" className="px-1.5 py-1 text-xs text-muted-foreground">{t('Loading…')}</p>
          : options.length === 0 ? <p className="px-1.5 py-1 text-xs text-muted-foreground">{t('Nothing found.')}</p> : (
            <ul className="max-h-64 overflow-y-auto">
              {options.map((option) => {
                const checked = on.includes(option.name);
                return (
                  <li key={option.id}>
                    <label className="flex min-h-7 min-w-0 cursor-pointer items-center gap-2 rounded-lg px-1.5 text-xs hover:bg-accent">
                      <Checkbox checked={checked} disabled={fixed && checked} onChange={() => void onToggle(option, !checked).then((reason) => {
                        if (reason) toast(reason, 'error');
                      })} />
                      {kind === 'labels' ? <LabelDot color={option.color} /> : <GitHubAvatar avatarUrl={option.avatarUrl} />}
                      <span className="min-w-0 truncate">{option.name}</span>
                    </label>
                  </li>
                );
              })}
            </ul>
          )}
      </PopoverContent>
    </Popover>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 gap-2 text-xs">
      <dt className="flex h-7 w-18 shrink-0 items-center text-muted-foreground">{label}</dt>
      <dd className="flex min-h-7 min-w-0 flex-1 flex-wrap items-center gap-1.5">{children}</dd>
    </div>
  );
}

const none = <span className="text-muted-foreground">{t('None')}</span>;

function LabelsField<Item extends IssueItem | PullItem>({ control }: { control: Control<Item> }) {
  const labels = control.item?.labels.nodes ?? [];
  return (
    <Field label={t('Labels')}>
      {labels.length > 0 ? labels.map((label) => <LabelChip key={label.id} {...label} />) : none}
      {control.item?.viewerCanLabel && (
        <Picker control={control} kind="labels" label={t('Edit labels')} on={labels.map(({ name }) => name)}
          onToggle={(label, on) => control.act({ type: 'label', id: label.id, on }, ({ labels: { nodes } }) => ({
            labels: { nodes: on ? [...nodes, label] : nodes.filter(({ id }) => id !== label.id) },
          }) as Partial<Item>)} />
      )}
    </Field>
  );
}

export function IssueFields({ control }: { control: Control<IssueItem> }) {
  const { item, act } = control;
  if (!item) return null;
  const people = item.assignees.nodes;
  return (
    <dl aria-label={t('Issue fields')} className="flex min-w-0 flex-col">
      <Field label={t('Assignees')}>
        {people.length > 0 ? people.map(({ id, login, avatarUrl }) => <Badge key={id}><GitHubAvatar avatarUrl={avatarUrl} />{login}</Badge>) : none}
        {item.viewerCanAssign && (
          <Picker control={control} kind="assignableUsers" label={t('Edit assignees')} on={people.map(({ login }) => login)}
            onToggle={({ id, name, avatarUrl }, on) => act({ type: 'assignee', id, on }, ({ assignees: { nodes } }) => ({
              assignees: { nodes: on ? [...nodes, { id, login: name, avatarUrl }] : nodes.filter((person) => person.id !== id) },
            }))} />
        )}
      </Field>
      <LabelsField control={control} />
    </dl>
  );
}

export function PullRequestFields({ control }: { control: Control<PullItem> }) {
  const { data, item, act } = control;
  if (!item) return null;
  const author = item.author?.login;
  const requested = item.reviewRequests.nodes.flatMap(({ requestedReviewer: reviewer }) => {
    const name = reviewer?.login ?? reviewer?.name;
    return name ? [{ name, avatarUrl: reviewer?.avatarUrl }] : [];
  });
  const requestedNames = requested.map(({ name }) => name);
  // A request after a review asks for another one. The author answers reviews with reviews too.
  const reviewed = item.latestReviews.nodes.flatMap(({ state, author: reviewer }) =>
    reviewer && reviewer.login !== author && !requestedNames.includes(reviewer.login) ? [{ ...reviewer, state }] : []);
  return (
    <dl aria-label={t('Pull request fields')} className="flex min-w-0 flex-col">
      <Field label={t('Reviewers')}>
        {requested.length + reviewed.length === 0 && none}
        {requested.map(({ name, avatarUrl }) => <PullRequestStatusChip key={name} avatar={<GitHubAvatar avatarUrl={avatarUrl} />} value={t('{name}: requested', { name })} variant="muted" icon={Clock} />)}
        {reviewed.map(({ login, avatarUrl, state }) => {
          const chip = chipFor(state);
          return <PullRequestStatusChip key={login} {...chip} avatar={<GitHubAvatar avatarUrl={avatarUrl} />} value={`${login}: ${translated(chip.value).toLowerCase()}`} />;
        })}
        {item.state === 'OPEN' && (canWrite(data) || data?.viewerPermission === 'TRIAGE') && (
          <Picker control={control} kind="assignableUsers" label={t('Request a review')} on={requestedNames} hidden={author} fixed
            onToggle={({ id, name, avatarUrl }) => act({ type: 'reviewer', id }, ({ reviewRequests: { nodes } }) => ({
              reviewRequests: { nodes: [...nodes, { requestedReviewer: { login: name, avatarUrl } }] },
            }))} />
        )}
      </Field>
      <LabelsField control={control} />
    </dl>
  );
}
