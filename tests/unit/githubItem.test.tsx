import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createRef, type ReactNode } from 'react';
import { IssueDetails } from '@/components/layout/IssueDetails';
import { useCommentDrafts } from '@/components/layout/GitHubItem';
import type { Thread } from '@/components/layout/PullRequestActivity';
import { PullRequestDetails, type PullRequest } from '@/components/layout/PullRequestDetails';
import { Toaster } from '@/components/ui/toast';
import { TooltipProvider } from '@/components/ui/tooltip';
import type { GitHubEvent, GitHubItemAction, IssueItem, PullItem } from '@/lib/api';

const invoke = vi.hoisted(() => vi.fn());
vi.mock('@tauri-apps/api/core', () => ({ isTauri: () => true, invoke, Channel: class {} }));

const head = 'a'.repeat(40);
const pull: PullRequest = {
  number: 4, title: 'Save drafts', role: '', isDraft: false, reviewDecision: 'REVIEW_REQUIRED', ci: 'PENDING',
  mergeStateStatus: 'CLEAN', baseRefName: 'main', headRefName: 'drafts', state: 'OPEN',
};
const base = { id: 'ITEM', viewerCanClose: true, viewerCanReopen: true, viewerCanLabel: true, labels: { nodes: [{ id: 'L1', name: 'bug', color: 'd73a4a' }] } };
const pullItem: PullItem = {
  ...base, state: 'OPEN', viewerCanUpdate: true, viewerDidAuthor: false, author: { login: 'carol' }, isDraft: false,
  mergeable: 'MERGEABLE', headRefOid: head, changedFiles: 101, reviewDecision: 'REVIEW_REQUIRED', mergedAt: null, mergedBy: null,
  reviewRequests: { nodes: [{ requestedReviewer: { login: 'dave' } }] },
  latestReviews: { nodes: [{ state: 'APPROVED', author: { login: 'erin' } }, { state: 'COMMENTED', author: { login: 'carol' } }] },
  comments: { nodes: [{ id: 'C1', url: 'https://github.com/me/app/pull/4#issuecomment-1', createdAt: '2026-12-01T02:15:00Z', body: 'Looks close.', author: { login: 'erin' } }] },
};
const issueItem: IssueItem = { ...base, state: 'OPEN', viewerCanAssign: true, assignees: { nodes: [] } };
const repository = { viewerPermission: 'WRITE', viewerDefaultMergeMethod: 'SQUASH', squashMergeAllowed: true, mergeCommitAllowed: false, rebaseMergeAllowed: true };

/** Why GitHub refuses the next action. */
let refusal: string | undefined;
/** The latest commit and the review threads on GitHub, which are of that commit unless they name another. */
let commit = head;
let threads: Thread[] = [];
const savePatch = '@@ -7,2 +7,2 @@\n keep\n-old line\n+new line';
let patch = savePatch;
let events: GitHubEvent[] = [];
/** Why GitHub refuses to list the events. */
let eventsRefusal: string | undefined;
const sent = () => invoke.mock.calls.filter(([command]) => command === 'github_item_action').map(([, args]) => args as { account: string; id: string; action: GitHubItemAction });

function serve(item: IssueItem | PullItem, permission = 'WRITE') {
  invoke.mockImplementation(async (command) => {
    if (command === 'github_item') return { ...repository, viewerPermission: permission, item };
    if (command === 'github_events') {
      if (eventsRefusal) throw { code: 'offline', message: eventsRefusal };
      return events;
    }
    if (command === 'github_item_action' && refusal) throw { code: 'refused', message: refusal };
    if (command === 'github_item_options') return {
      labels: { nodes: [{ id: 'L1', name: 'bug', color: 'd73a4a' }, { id: 'L2', name: 'docs', color: '0075ca' }] },
      assignableUsers: { nodes: [{ id: 'U1', login: 'carol' }, { id: 'U2', login: 'dave' }, { id: 'U3', login: 'frank' }] },
    };
    if (command === 'pull_request_detail') return {
      headSha: commit, body: 'Keeps drafts.', summary: { title: pull.title, state: 'open', isDraft: false, baseRefName: 'main', headRefName: 'drafts' }, checks: { data: { state: 'PENDING', items: [] } }, workflows: { data: [] }, reviews: { data: [] }, threads: { data: threads.map((thread) => ({ headSha: commit, ...thread })) },
    };
    if (command === 'pull_request_files') return [
      { filename: 'src/save.ts', previous_filename: 'src/store.ts', status: 'renamed', additions: 1, deletions: 1, patch },
      { filename: 'logo.png', previous_filename: null, status: 'added', additions: 0, deletions: 0, patch: null },
    ];
    if (command === 'issue_mention_context') return { viewer: 'me', title: 'Crash', body: 'It crashes.', comments: [{ databaseId: 1, createdAt: '2026-12-02T02:15:00Z', body: 'Same here.', author: { login: 'erin' } }], mentionedComment: null };
    return null;
  });
}

const renderDetails = (details: ReactNode) =>
  render(<QueryClientProvider client={new QueryClient()}><TooltipProvider>{details}<Toaster /></TooltipProvider></QueryClientProvider>);
const renderPull = (role: PullRequest['role'] = '', listed: Partial<PullRequest> = {}) => renderDetails(
  <PullRequestDetails pull={{ ...pull, role, ...listed }} projectId="p" number={4} repository="me/app" account="me" summaryUpdatedAt={0} onOpen={() => {}} />);
const renderIssue = () => renderDetails(
  <IssueDetails issue={{ account: 'me', repository: 'me/app', number: 7, title: 'Crash', updatedAt: '2026-12-01T02:15:00Z' }} url="https://github.com/me/app/issues/7" toComment={false} headingRef={createRef()} actions={null} onOpen={() => {}} />);

const enabled = async (name: string) => {
  const button = await screen.findByRole<HTMLButtonElement>('button', { name });
  await waitFor(() => expect(button.disabled).toBe(false));
  return button;
};
const openTab = (name: string) => fireEvent.mouseDown(screen.getByRole('tab', { name }), { button: 0, ctrlKey: false });

beforeEach(() => {
  refusal = undefined;
  commit = head;
  threads = [];
  patch = savePatch;
  events = [];
  eventsRefusal = undefined;
  useCommentDrafts.setState({}, true);
});
afterEach(() => {
  cleanup();
  invoke.mockReset();
});

it('merges the commit on screen after a confirmation, and stays open with the reason when GitHub refuses', async () => {
  serve(pullItem);
  renderPull();
  fireEvent.click(await enabled('Merge'));
  const dialog = within(screen.getByRole('dialog', { name: 'Merge pull request' }));
  expect(dialog.getByText('@me')).toBeTruthy();
  expect(dialog.getByText('Checks are still running for this commit. A required review is missing.')).toBeTruthy();
  const method = dialog.getByLabelText<HTMLSelectElement>('Method');
  expect([...method.options].map(({ text }) => text)).toEqual(['Squash and merge', 'Rebase and merge']);
  expect(method.value).toBe('SQUASH');
  expect(sent()).toHaveLength(0);

  refusal = 'At least 1 approving review is required.';
  fireEvent.change(method, { target: { value: 'REBASE' } });
  fireEvent.click(dialog.getByRole('button', { name: 'Merge' }));
  expect(await dialog.findByText(refusal)).toBeTruthy();
  expect(sent()).toEqual([{ account: 'me', id: 'ITEM', action: { type: 'merge', method: 'REBASE', head } }]);

  refusal = undefined;
  fireEvent.click(dialog.getByRole('button', { name: 'Merge' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(screen.getByText('Merged')).toBeTruthy();
  for (const name of ['Merge', 'Review', 'Close PR', 'Reopen PR']) expect(screen.queryByRole('button', { name })).toBeNull();
});

it('says who merged and that it was approved, also for a pull request that no list has', async () => {
  const merged = { state: 'MERGED', mergedAt: '2026-12-02T02:15:00Z', mergedBy: { login: 'hugo' } } as const;
  serve({ ...pullItem, ...merged, reviewDecision: 'APPROVED' });
  // The list was read before the merge.
  const { unmount } = renderPull('authored', { mergeStateStatus: 'BEHIND' });
  const article = within(screen.getByRole('article', { name: 'Save drafts' }));
  expect((await article.findByText('hugo')).closest('span.inline-flex')?.parentElement?.textContent).toMatch(/^Merged by hugo.+/);
  const progress = within(article.getByLabelText('Pull request progress'));
  expect(progress.getByText('Approved')).toBeTruthy();
  expect(progress.queryByText('Base branch')).toBeNull();
  unmount();

  serve({ ...pullItem, ...merged, reviewDecision: 'APPROVED' });
  const inbox = renderDetails(
    <PullRequestDetails projectId="p" number={4} notificationTitle="Save drafts" repository="me/app" account="me" summaryUpdatedAt={0} onOpen={() => {}} />);
  expect(await within(await screen.findByLabelText('Pull request progress')).findByText('Approved')).toBeTruthy();
  inbox.unmount();

  // A repository that requires no review has no decision, and the reviewers tell the rest.
  serve({ ...pullItem, ...merged, reviewDecision: null });
  renderPull();
  expect(await screen.findByText('erin: approved')).toBeTruthy();
  expect(screen.queryByLabelText('Pull request progress')).toBeNull();
});

it('offers only what the account may do', async () => {
  serve({ ...pullItem, viewerCanClose: false, viewerCanLabel: false }, 'READ');
  const { unmount } = renderPull();
  await enabled('Review');
  for (const name of ['Merge', 'Close PR', 'Edit labels', 'Request a review']) expect(screen.queryByRole('button', { name })).toBeNull();
  expect(screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Comment' }).disabled).toBe(false);
  unmount();

  serve({ ...pullItem, viewerDidAuthor: true, isDraft: true });
  renderPull('authored');
  fireEvent.click(await enabled('Ready for review'));
  expect(await enabled('Merge')).toBeTruthy();
  expect(sent().pop()?.action).toEqual({ type: 'markReady' });
  expect(screen.queryByRole('button', { name: 'Review' })).toBeNull();
  cleanup();

  serve({ ...pullItem, mergeable: 'CONFLICTING' });
  renderPull();
  expect(await screen.findByText('This branch conflicts with main. Resolve the conflicts, then merge.')).toBeTruthy();
  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Merge' }).disabled).toBe(true);
});

it('approves at once, and requests changes only with a text', async () => {
  serve(pullItem);
  renderPull();
  fireEvent.click(await enabled('Review'));
  const dialog = within(screen.getByRole('dialog', { name: 'Review pull request' }));
  fireEvent.click(dialog.getByRole('radio', { name: 'Request changes' }));
  const submit = dialog.getByRole<HTMLButtonElement>('button', { name: 'Request changes' });
  expect(submit.disabled).toBe(true);
  fireEvent.change(dialog.getByRole('textbox'), { target: { value: 'Cover the failure.' } });
  fireEvent.click(submit);
  await waitFor(() => expect(sent()).toEqual([{ account: 'me', id: 'ITEM', action: { type: 'review', approve: false, body: 'Cover the failure.' } }]));

  fireEvent.click(await enabled('Review'));
  const again = within(screen.getByRole('dialog', { name: 'Review pull request' }));
  fireEvent.click(again.getByRole('radio', { name: 'Approve' }));
  fireEvent.click(again.getByRole('button', { name: 'Approve' }));
  await waitFor(() => expect(sent().pop()?.action).toEqual({ type: 'review', approve: true, body: '' }));
});

it('keeps a comment that was not posted, also when the details close', async () => {
  serve(issueItem);
  const { unmount } = renderIssue();
  const field = () => screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Comment' });
  await waitFor(() => expect(field().disabled).toBe(false));
  fireEvent.change(field(), { target: { value: 'I can take this.' } });
  unmount();

  renderIssue();
  expect(field().value).toBe('I can take this.');
  refusal = 'Issue is locked.';
  fireEvent.click(await enabled('Comment'));
  expect(await screen.findByText('Issue is locked.')).toBeTruthy();
  expect(field().value).toBe('I can take this.');

  refusal = undefined;
  fireEvent.keyDown(field(), { key: 'Enter', metaKey: true });
  // Nothing is left to send twice while GitHub answers.
  expect(field().value).toBe('');
  expect(await screen.findByText('Comment posted.')).toBeTruthy();
  expect(sent()).toHaveLength(2);
  expect(sent()[1].action).toEqual({ type: 'comment', body: 'I can take this.' });
});

it('closes and reopens an issue, and changes its labels and assignees', async () => {
  serve(issueItem);
  renderIssue();
  expect(await screen.findByText('Open')).toBeTruthy();
  fireEvent.click(await enabled('Close issue'));
  expect(await screen.findByText('Closed')).toBeTruthy();
  fireEvent.click(await enabled('Reopen issue'));
  expect(await screen.findByText('Open')).toBeTruthy();
  expect(sent().map(({ action }) => action)).toEqual([{ type: 'close', pull: false }, { type: 'reopen', pull: false }]);

  const fields = within(screen.getByLabelText('Issue fields'));
  fireEvent.click(fields.getByRole('button', { name: 'Edit labels' }));
  const docs = await screen.findByRole<HTMLInputElement>('checkbox', { name: 'docs' });
  expect(screen.getByRole<HTMLInputElement>('checkbox', { name: 'bug' }).checked).toBe(true);
  fireEvent.click(docs);
  await waitFor(() => expect(docs.checked).toBe(true));
  expect(fields.getByText('docs')).toBeTruthy();
  fireEvent.click(screen.getByRole('checkbox', { name: 'bug' }));
  await waitFor(() => expect(fields.queryByText('bug')).toBeNull());
  expect(sent().slice(2).map(({ action }) => action)).toEqual([{ type: 'label', id: 'L2', on: true }, { type: 'label', id: 'L1', on: false }]);

  fireEvent.click(fields.getByRole('button', { name: 'Edit assignees' }));
  fireEvent.click(await screen.findByRole('checkbox', { name: 'frank' }));
  expect(await fields.findByText('frank')).toBeTruthy();
  expect(sent().pop()?.action).toEqual({ type: 'assignee', id: 'U3', on: true });
});

it('shows the reviewers, and says when GitHub does not take one', async () => {
  serve(pullItem);
  renderPull();
  const fields = within(await screen.findByLabelText('Pull request fields'));
  expect(fields.getByText('dave: requested')).toBeTruthy();
  expect(fields.getByText('erin: approved')).toBeTruthy();
  expect(fields.queryByText(/carol/)).toBeNull();

  fireEvent.click(fields.getByRole('button', { name: 'Request a review' }));
  const frank = await screen.findByRole<HTMLInputElement>('checkbox', { name: 'frank' });
  // The author cannot review, and a request cannot be taken back here.
  expect(screen.queryByRole('checkbox', { name: 'carol' })).toBeNull();
  expect(screen.getByRole<HTMLInputElement>('checkbox', { name: 'dave' }).disabled).toBe(true);
  refusal = 'GitHub did not add this reviewer.';
  fireEvent.click(frank);
  expect(await screen.findByText(refusal)).toBeTruthy();
  expect(frank.checked).toBe(false);
  expect(fields.queryByText('frank: requested')).toBeNull();
});

it('shows the changes in the Code tab and the conversation in the Timeline', async () => {
  serve(pullItem);
  renderPull();
  await enabled('Merge');
  openTab('Code');
  const region = await screen.findByRole('region', { name: 'Changes' });
  const changes = within(region);
  expect(changes.getByText('src/store.ts → src/save.ts')).toBeTruthy();
  expect(region.textContent).toContain('8−old line8+new line');
  expect(changes.getByText('GitHub has no text diff for this file.')).toBeTruthy();
  expect(changes.getByText(/Showing 2 of 101 files/)).toBeTruthy();
  expect(changes.getByRole('link', { name: 'See all on GitHub' }).getAttribute('href')).toBe('https://github.com/me/app/pull/4/files');

  openTab('Timeline');
  const comments = within(screen.getByRole('region', { name: 'Activity' }));
  expect(comments.getByText('Looks close.')).toBeTruthy();
  const link = comments.getByRole('link', { name: 'View comment' });
  expect(link.getAttribute('href')).toBe('https://github.com/me/app/pull/4#issuecomment-1');
  // The web view of the app opens no new window, so the backend opens the browser.
  fireEvent.click(link);
  expect(invoke).toHaveBeenCalledWith('open_web_url', { url: 'https://github.com/me/app/pull/4#issuecomment-1' });
});

it('shows what people did between the comments, in the order of time', async () => {
  const did = (day: number, event: object) => ({ id: `E${day}`, createdAt: `2026-12-0${day}T01:00:00Z`, actor: { login: 'hugo' }, ...event }) as GitHubEvent;
  const source = { number: 9, url: 'https://github.com/me/app/pull/9', repository: { nameWithOwner: 'me/app' } };
  events = [
    did(1, { __typename: 'LabeledEvent', label: { name: 'bug' } }),
    did(3, { __typename: 'CrossReferencedEvent', source }),
    did(4, { __typename: 'ReviewRequestedEvent', actor: null, requestedReviewer: { name: 'Core team' } }),
    did(5, { __typename: 'ClosedEvent', stateReason: 'NOT_PLANNED' }),
  ];
  const lines = ['hugo · added the bug label · ', 'hugo · referenced this from me/app#9 · ', 'Unknown author · requested a review from Core team · ', 'hugo · closed this as not planned · '];
  const order = (region: HTMLElement, comment: string) => [lines[0], comment, ...lines.slice(1)].map((text) => region.textContent!.indexOf(text));
  for (const [show, name, comment] of [[renderPull, 'Activity', 'Looks close.'], [renderIssue, 'Recent activity', 'Same here.']] as const) {
    serve(name === 'Activity' ? pullItem : issueItem);
    show();
    await enabled(name === 'Activity' ? 'Merge' : 'Close issue');
    openTab('Timeline');
    const region = await screen.findByRole('region', { name });
    const link = await within(region).findByRole('link', { name: 'me/app#9' });
    expect(link.getAttribute('href')).toBe(source.url);
    // The comment of the pull request is of 1 December, after the label.
    const places = order(region, comment);
    expect(places).not.toContain(-1);
    expect(places).toEqual([...places].sort((a, b) => a - b));
    cleanup();
  }

  eventsRefusal = 'Try again shortly.';
  renderIssue();
  await enabled('Close issue');
  openTab('Timeline');
  expect(await screen.findByText('Only comments are shown. Try again shortly.')).toBeTruthy();
  expect(screen.getByText('Same here.')).toBeTruthy();
});

it('shows the picture of a person at each name, and an icon when it does not load', async () => {
  const picture = (name: string) => ({ login: name, avatarUrl: `https://avatars.githubusercontent.com/${name}` });
  const pictureAt = (name: HTMLElement) => name.parentElement!.querySelector('img');
  threads = [{ ...thread('kept', 7, 'RIGHT'), comments: [{ id: 'kept-1', body: 'Why?', author: picture('gina') }] }];
  serve({
    ...pullItem, reviewRequests: { nodes: [{ requestedReviewer: picture('dave') }] },
    latestReviews: { nodes: [{ state: 'APPROVED', author: picture('erin') }] },
    comments: { nodes: [{ ...pullItem.comments.nodes[0], author: picture('hugo') }] },
  });
  renderPull();
  const shown = async (text: string) => pictureAt(await screen.findByText(text))?.getAttribute('src');
  expect(await shown('dave: requested')).toBe(picture('dave').avatarUrl);
  expect(await shown('erin: approved')).toBe(picture('erin').avatarUrl);
  expect(await shown('@me')).toBe('https://github.com/me.png?size=80');
  openTab('Timeline');
  expect(await shown('gina')).toBe(picture('gina').avatarUrl);
  expect(await shown('hugo')).toBe(picture('hugo').avatarUrl);
  openTab('Code');
  expect(await shown('gina')).toBe(picture('gina').avatarUrl);

  const gina = screen.getByText('gina');
  fireEvent.error(pictureAt(gina)!);
  expect(pictureAt(gina)).toBeNull();
  expect(gina.parentElement!.querySelector('svg')).toBeTruthy();
});

/** Opens the Code tab, which has a deleted line 8 before an added line 8. */
async function openCode() {
  await enabled('Merge');
  openTab('Code');
  await screen.findByRole('region', { name: 'Changes' });
}
const lineButton = (line: number, index = 0) => screen.getAllByRole('button', { name: `Comment on line ${line}` })[index];
const editor = (name = 'Comment on line 8') => screen.getByRole<HTMLTextAreaElement>('textbox', { name });
const post = (name?: string) => fireEvent.click(within(editor(name).closest('form')!).getByRole('button', { name: 'Comment' }));

it('comments on an added and on a deleted line, once, and keeps the text that GitHub refuses', async () => {
  serve(pullItem);
  const { unmount } = renderPull();
  await openCode();
  // The header of the hunk has no line.
  expect(screen.getAllByRole('button', { name: /^Comment on line/ })).toHaveLength(3);
  fireEvent.click(lineButton(8, 1));
  expect(document.activeElement).toBe(editor());
  expect(editor().placeholder).toBe('Comment as @me');
  // Below the added line, and not below the deleted one.
  expect(lineButton(8, 1).parentElement!.nextElementSibling!.contains(editor())).toBe(true);
  fireEvent.change(editor(), { target: { value: 'Name this better.' } });

  refusal = 'The conversation is locked.';
  post();
  expect(await screen.findByText(refusal)).toBeTruthy();
  expect(editor().value).toBe('Name this better.');

  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  expect(screen.queryByRole('textbox', { name: 'Comment on line 8' })).toBeNull();
  unmount();
  refusal = undefined;
  renderPull();
  await openCode();
  fireEvent.click(lineButton(8, 0));
  expect(editor().value).toBe('');
  fireEvent.click(lineButton(8, 1));
  expect(editor().value).toBe('Name this better.');

  fireEvent.keyDown(editor(), { key: 'Enter', metaKey: true });
  fireEvent.keyDown(editor(), { key: 'Enter', metaKey: true });
  await waitFor(() => expect(screen.queryByRole('textbox', { name: 'Comment on line 8' })).toBeNull());
  const added = { type: 'lineComment', head, path: 'src/save.ts', line: 8, side: 'RIGHT', body: 'Name this better.' };
  expect(sent().map(({ action }) => action)).toEqual([added, added]);

  fireEvent.click(lineButton(8, 0));
  fireEvent.change(editor(), { target: { value: 'Why is this gone?' } });
  post();
  await waitFor(() => expect(sent().pop()).toEqual({ account: 'me', id: 'ITEM', action: { ...added, side: 'LEFT', body: 'Why is this gone?' } }));
});

const thread = (id: string, line: number | null, side: Thread['diffSide'], isResolved = false): Thread => ({
  id, path: 'src/save.ts', line, diffSide: side, originalLine: 8, isResolved, isOutdated: line === null,
  comments: [{ id: `${id}-1`, body: `Text of **${id}**`, createdAt: '2026-12-01T02:15:00Z', author: { login: 'erin' } }],
});

it('shows a thread at its line, and answers it', async () => {
  threads = [thread('deleted', 8, 'LEFT'), thread('added', 8, 'RIGHT', true), thread('kept', 7, 'RIGHT'), thread('outdated', null, 'RIGHT'), thread('elsewhere', 90, 'RIGHT')];
  serve(pullItem);
  renderPull();
  await openCode();
  const below = (line: number, index = 0) => lineButton(line, index).parentElement!.nextElementSibling as HTMLElement;
  const details = (id: string) => screen.getByText(id).closest('details')!;
  expect(below(7).contains(details('kept'))).toBe(true);
  expect(below(8, 0).contains(details('deleted'))).toBe(true);
  expect(below(8, 1).contains(details('added'))).toBe(true);
  expect(within(details('deleted')).getByText('erin')).toBeTruthy();
  expect(details('deleted').open).toBe(true);
  expect(details('added').open).toBe(false);
  expect(within(details('added')).getByText('Resolved')).toBeTruthy();
  for (const id of ['outdated', 'elsewhere']) expect(screen.queryByText(id)).toBeNull();

  const reply = within(details('deleted')).getByRole('button', { name: 'Reply' });
  act(() => reply.focus());
  fireEvent.click(reply);
  expect(document.activeElement).toBe(editor('Reply'));
  fireEvent.change(editor('Reply'), { target: { value: 'Moved to the store.' } });
  post('Reply');
  await waitFor(() => expect(sent().pop()?.action).toEqual({ type: 'reply', thread: 'deleted', body: 'Moved to the store.' }));
  await waitFor(() => expect(document.activeElement).toBe(reply));

  openTab('Timeline');
  expect(screen.getByText('outdated')).toBeTruthy();
});

it('keeps an open editor with its commit when a newer one arrives', async () => {
  serve(pullItem);
  renderPull();
  await openCode();
  fireEvent.click(lineButton(8, 1));
  fireEvent.change(editor(), { target: { value: 'Name this better.' } });
  const field = editor();

  commit = 'b'.repeat(40);
  fireEvent.click(await enabled('Refresh details'));
  expect(await screen.findByText(/There is a newer commit/)).toBeTruthy();
  expect(editor()).toBe(field);
  expect(document.activeElement).toBe(field);
  post();
  await waitFor(() => expect(sent().pop()?.action).toMatchObject({ head, line: 8, body: 'Name this better.' }));
  await waitFor(() => expect(invoke).toHaveBeenCalledWith('pull_request_files', { account: 'me', repository: 'me/app', number: 4, head: commit }));
  expect(screen.queryByText(/There is a newer commit/)).toBeNull();
});

it('goes on to the newer commit when the thread of the open reply is folded or deleted', async () => {
  threads = [thread('folded', 8, 'RIGHT'), thread('deleted', 7, 'RIGHT')];
  serve(pullItem);
  renderPull();
  await openCode();
  const details = (id: string) => screen.getByText(id).closest('details')!;
  const reply = (id: string) => {
    fireEvent.click(within(details(id)).getByRole('button', { name: 'Reply' }));
    fireEvent.change(editor('Reply'), { target: { value: `Answer to ${id}.` } });
  };
  const filesRead = () => invoke.mock.calls.filter(([command]) => command === 'pull_request_files').map(([, { head }]) => head[0]);

  reply('folded');
  fireEvent.click(details('folded').querySelector('summary')!);
  await waitFor(() => expect(screen.queryByRole('textbox', { name: 'Reply', hidden: true })).toBeNull());
  commit = 'b'.repeat(40);
  fireEvent.click(await enabled('Refresh details'));
  await waitFor(() => expect(filesRead()).toEqual(['a', 'b']));
  expect(screen.queryByText(/There is a newer commit/)).toBeNull();

  await waitFor(() => expect(details('deleted')).toBeTruthy());
  reply('deleted');
  threads = [thread('folded', 8, 'RIGHT')];
  fireEvent.click(await enabled('Refresh details'));
  const unsent = await screen.findByRole('region', { name: 'Unsent comments' });
  expect(unsent.textContent).toContain('Reply to a review threadAnswer to deleted.');
  expect(unsent.textContent).not.toContain('Answer to folded.');
  commit = 'c'.repeat(40);
  fireEvent.click(await enabled('Refresh details'));
  await waitFor(() => expect(filesRead()).toEqual(['a', 'b', 'c']));
  fireEvent.click(within(unsent).getByRole('button', { name: 'Discard' }));
  expect(screen.queryByRole('region', { name: 'Unsent comments' })).toBeNull();
});

it('lists the unsent texts whose line left the diff', async () => {
  threads = [thread('answered', 7, 'RIGHT')];
  serve(pullItem);
  renderPull();
  await openCode();
  fireEvent.click(screen.getByRole('button', { name: 'Reply' }));
  fireEvent.change(editor('Reply'), { target: { value: 'Because of the lock.' } });
  fireEvent.click(lineButton(8, 0));
  fireEvent.change(editor(), { target: { value: 'Keep this line.' } });
  fireEvent.click(lineButton(8, 1));
  fireEvent.change(editor(), { target: { value: 'Still in the diff.' } });
  expect(screen.queryByRole('region', { name: 'Unsent comments' })).toBeNull();

  openTab('Timeline');
  commit = 'd'.repeat(40);
  threads = [thread('answered', null, 'RIGHT')];
  patch = '@@ -7,1 +7,2 @@\n keep\n+new line';
  fireEvent.click(await enabled('Refresh details'));
  await screen.findByText('Outdated');
  openTab('Code');
  const unsent = await screen.findByRole('region', { name: 'Unsent comments' });
  expect(within(unsent).getAllByRole('listitem').map((item) => item.textContent)).toEqual([
    'Reply to src/save.ts:8Because of the lock.CopyDiscard',
    'src/save.ts:8Keep this line.CopyDiscard',
  ]);
});

it('does not show a thread at the lines of another commit', async () => {
  threads = [{ ...thread('older', 8, 'RIGHT'), headSha: 'e'.repeat(40) }];
  serve(pullItem);
  renderPull();
  await openCode();
  expect(screen.queryByText('older')).toBeNull();
  threads = [thread('older', 7, 'RIGHT')];
  fireEvent.click(await enabled('Refresh details'));
  const shown = await screen.findByText('older');
  expect(lineButton(7).parentElement!.nextElementSibling!.contains(shown)).toBe(true);
});
