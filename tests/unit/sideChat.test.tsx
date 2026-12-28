// Side chats: where they open from, how their agent starts, what goes back to the session, and how they end.
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { clearMocks, mockIPC } from '@tauri-apps/api/mocks';
import { setComposerDraft, useDrafts } from '@/components/composer/Composer';
import { RightPanel } from '@/components/panels/RightPanel';
import { SessionPane } from '@/components/session/SessionPane';
import { SessionRow } from '@/components/session/SessionRow';
import { Toaster } from '@/components/ui/toast';
import { TooltipProvider } from '@/components/ui/tooltip';
import { openSession, requestClose } from '@/lib/actions';
import { readCitations } from '@/lib/citations';
import type { AgentEvent, Session } from '@/lib/types';
import { usePanelStore } from '@/stores/usePanelStore';
import { useSessionStore } from '@/stores/useSessionStore';
import { useUiStore } from '@/stores/useUiStore';
import { fileOnView, resetPanels } from './testPanel';
import './messageBox';
import { testSession } from './testSession';

vi.mock('@/components/terminal/TerminalView', () => ({ default: () => null }));

type Args = Record<string, unknown>;
let sessions: Session[];
let terminals: { address: string; state: string }[];
let calls: { command: string; args: Args }[];
/** What each session said, and the agents that sleep. */
let logs: Record<string, AgentEvent[]>;
let copies: number;
let copyError: { code: string; message: string } | null;
/** Holds a copy back until it is called. */
let copied: (() => void) | null;
let client: QueryClient;
const { innerWidth } = window;

const say = (text: string) => ({ type: 'assistant_message', ts: 1, message_id: text, blocks: [{ kind: 'text', text }] }) as unknown as AgentEvent;
const asked = (text: string) => ({ type: 'user_message', ts: 1, text, source: 'app' }) as unknown as AgentEvent;
const find = (id: unknown) => sessions.find((session) => session.id === id)!;
const sent = (command: string) => calls.filter((call) => call.command === command).map(({ args }) => args);
const prompts = () => sent('session_prompt_queue').map(({ id, action }) => ({ id, ...(action as { text: string }) }));

async function backend(command: string, args: Args) {
  const session = find(args.id);
  if (command === 'project_list') return [{ id: 'p1', name: 'Project', path: '/project' }];
  if (command === 'session_list') return structuredClone(sessions.filter(({ listed, side_of }) => listed && !side_of));
  if (command === 'side_chat_list') return structuredClone(sessions.filter(({ listed, side_of }) => listed && side_of));
  if (command === 'session_get') {
    if (!session) throw { code: 'not_found', message: 'not found' };
    return { ...session };
  }
  if (command === 'side_chat_open') {
    if (copied) await new Promise<void>((resolve) => { copied = resolve; });
    if (copyError) throw copyError;
    const chat = testSession({ id: `side-${++copies}`, side_of: session.id, status: 'done', asleep: true, created_at: Date.now() });
    sessions.push(chat);
    return { ...chat };
  }
  if (command === 'session_open') {
    queueMicrotask(() => act(() => {
      useSessionStore.getState().applyEvents(session.id, (logs[session.id] ?? []).map((event, i) => ({ ...event, seq: i + 1 })), { closed: session.status === 'done', synced: session.status !== 'done' });
    }));
  }
  if (command === 'session_resume') {
    Object.assign(session, { status: 'idle', asleep: false, listed: true });
    return { ...session };
  }
  if (command === 'session_prompt_queue') session.title ??= readCitations((args.action as { text: string }).text).text;
  if (command === 'session_close') {
    if (session.title) Object.assign(session, { listed: false, status: 'done' });
    else sessions = sessions.filter((other) => other !== session);
  }
  if (command === 'folder_terminal_list') return terminals;
  if (command === 'note_write') return [{ id: 'n1', question: 'Why does the loop stop?', answer: 'It skips a row.', dueAt: Date.now() + 1e8, stability: null, difficulty: null, reviewedAt: null, createdAt: 1 }];
  if (command === 'session_file_exists') return true;
  if (command === 'session_file_read') return { projectId: 'p1', path: 'src/loop.ts', document: { text: 'loop', writable: true } };
  if (command === 'session_list_commands') return { commands: [{ name: 'review', description: 'Review', builtin: true }] };
  return command === 'session_list_models' ? { models: [] } : command.endsWith('_list') || command === 'orchestration_workers' ? [] : null;
}

const panel = () => within(screen.getByRole('complementary', { name: 'Side panel' }));
const main = () => within(screen.getByRole('main'));
const tabs = () => panel().queryAllByRole('tab').map((tab) => tab.textContent + (tab.getAttribute('aria-selected') === 'true' ? '*' : ''));
const box = (within: ReturnType<typeof main>) => within.getByRole<HTMLTextAreaElement>('textbox', { name: 'Message the agent' });
const usable = async (get: () => HTMLTextAreaElement) => { await waitFor(() => expect(get().disabled).toBe(false)); return get(); };
const type = (field: HTMLTextAreaElement, text: string) => fireEvent.change(field, { target: { value: text } });
const enter = (field: HTMLTextAreaElement) => fireEvent.keyDown(field, { key: 'Enter' });

async function show() {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <TooltipProvider>
        <main><SessionPane /></main>
        <RightPanel />
        <Toaster />
      </TooltipProvider>
    </QueryClientProvider>,
  );
  await main().findByText('The loop stops early.');
  await usable(() => box(main()));
}

function select(text: string) {
  const range = document.createRange();
  range.selectNodeContents(main().getByText(text));
  Object.assign(range, { getBoundingClientRect: () => new DOMRect(12, 80, 60, 16) });
  window.getSelection()!.removeAllRanges();
  window.getSelection()!.addRange(range);
  fireEvent(document, new Event('selectionchange'));
}

/** Opens a side chat with its key, and gives its message box. */
async function open() {
  fireEvent.keyDown(panel().getByRole('button', { name: 'Open in the side panel' }), { key: 'Enter' });
  fireEvent.keyDown(await screen.findByRole('menuitem', { name: /Side chat/ }), { key: 's' });
  await panel().findByText('Claude knows the conversation so far. Nothing from here is added to it.');
  return usable(() => box(panel()));
}

beforeEach(() => {
  // jsdom has no text layout for CodeMirror to measure.
  const createRange = document.createRange.bind(document);
  vi.spyOn(document, 'createRange').mockImplementation(() => Object.assign(createRange(), {
    getClientRects: () => [],
    getBoundingClientRect: () => new DOMRect(),
  }));
  // Without a layout the conversation shows no messages.
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(120);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(800);
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 600, 360));
  terminals = [];
  sessions = [testSession({ id: 's1', title: 'First' }), testSession({ id: 'codex', title: 'Second', engine: 'codex' })];
  logs = { s1: [say('The loop stops early.')], codex: [say('The loop stops early.')] };
  calls = [];
  copies = 0;
  copyError = null;
  copied = null;
  mockIPC((command, payload) => {
    const args = structuredClone((payload ?? {}) as Args);
    calls.push({ command, args });
    return backend(command, args);
  });
  resetPanels();
  window.innerWidth = 1440;
  useUiStore.setState({
    projectId: 'p1', sessionByProject: { p1: 's1' }, screen: 'projects', statuses: {}, viewedCompletions: {}, waking: {}, closeRequest: null, closing: {},
    rightOpen: true, panelMaximized: false,
  });
});

afterEach(() => {
  screen.queryAllByRole('button', { name: 'Dismiss' }).forEach((button) => fireEvent.click(button));
  cleanup();
  clearMocks();
  vi.restoreAllMocks();
  useDrafts.setState(new Map(), true);
  window.innerWidth = innerWidth;
});

it('takes a passage to a new side chat, whose agent starts while the user writes', async () => {
  await show();
  type(box(main()), 'My draft');
  select('The loop stops early.');
  fireEvent.click(within(screen.getByRole('group', { name: 'Selected passage' })).getByRole('button', { name: 'Side chat' }));
  expect(tabs()).toEqual(['New side chat*']);
  expect(panel().getByText('Reading the conversation so far…')).toBeTruthy();

  const field = await usable(() => box(panel()));
  expect(sent('side_chat_open')).toEqual([{ id: 's1' }]);
  expect(panel().getByRole('list', { name: 'Citations' }).textContent).toBe('Claude: The loop stops early.');
  await waitFor(() => expect(document.activeElement).toBe(field));
  await waitFor(() => expect(sent('session_resume')).toEqual([{ id: 'side-1' }]));
  // It would only be in the way of the user who writes.
  expect(screen.queryByRole('status', { name: 'Starting the agent' })).toBeNull();

  type(field, 'Which loop?');
  enter(box(panel()));
  await waitFor(() => expect(prompts()).toHaveLength(1));
  expect(prompts()[0]).toMatchObject({ id: 'side-1', kind: 'enqueue' });
  expect(readCitations(prompts()[0].text)).toMatchObject({ text: 'Which loop?', citations: [{ author: 'Claude', text: 'The loop stops early.' }] });
  await waitFor(() => expect(tabs()).toEqual(['Which loop?*']));
  expect(box(main()).value).toBe('My draft');
  expect(sent('session_resume')).toHaveLength(1);
});

it('gathers passages in the side chat on view until that is used or the conversation has moved on', async () => {
  logs.s1.push(say('It skips a row.'));
  await show();
  const take = (text: string) => {
    select(text);
    fireEvent.click(within(screen.getByRole('group', { name: 'Selected passage' })).getByRole('button', { name: 'Side chat' }));
  };
  const cited = () => panel().getAllByRole('listitem').map(({ textContent }) => textContent);
  take('The loop stops early.');
  await usable(() => box(panel()));
  take('It skips a row.');
  expect(cited()).toEqual(['Claude: The loop stops early.', 'Claude: It skips a row.']);
  expect(copies).toBe(1);

  find('s1').updated_at = Date.now() + 1000;
  await act(() => client.invalidateQueries());
  take('It skips a row.');
  await waitFor(() => expect(copies).toBe(2));
  await waitFor(() => expect(cited()).toEqual(['Claude: It skips a row.']));
  // What was not sent stays in the first one.
  expect(tabs()).toEqual(['New side chat', 'New side chat*']);
});

it.each(['/side', '/btw'])('asks with %s from the message box, also while the agent works', async (command) => {
  find('s1').status = 'working';
  await show();
  type(box(main()), `${command} Which loop?`);
  enter(box(main()));
  enter(box(main()));
  await waitFor(() => expect(prompts()).toEqual([expect.objectContaining({ id: 'side-1', text: 'Which loop?' })]));
  expect(sent('side_chat_open')).toHaveLength(1);
  await waitFor(() => expect(box(main()).value).toBe(''));
  await waitFor(() => expect(box(panel()).value).toBe(''));
  expect(usePanelStore.getState().panels.s1?.tabs).toEqual([{ kind: 'side', id: 'side-1' }]);
});

it('leaves the question in the message box when no side chat could be opened', async () => {
  copyError = { code: 'provider_failed', message: 'Claude is not installed.' };
  await show();
  type(box(main()), '/side Which loop?');
  enter(box(main()));
  expect((await screen.findByRole('alert')).textContent).toContain('Claude is not installed.');
  expect([tabs(), box(main()).value, prompts()]).toEqual([[], '/side Which loop?', []]);

  // Closing the tab while the conversation is copied is a no as well.
  copyError = null;
  copied = () => {};
  enter(box(main()));
  fireEvent.click(await panel().findByRole('button', { name: 'Close New side chat' }));
  await waitFor(() => expect(sent('side_chat_open')).toHaveLength(2));
  await act(async () => copied!());
  await waitFor(() => expect(sent('session_close')).toEqual([expect.objectContaining({ id: 'side-1' })]));
  expect([tabs(), box(main()).value, prompts()]).toEqual([[], '/side Which loop?', []]);
});

it('takes a passage along while the message box holds the answer to a question', async () => {
  await show();
  act(() => { useSessionStore.getState().applyEvents('s1', [{ type: 'permission_request', seq: 2, ts: 1, id: 'perm', tool: 'UserQuestion', cwd: '/', input: {
    questions: [{ id: 'q', question: 'Which API?', options: [], multiSelect: false, isSecret: false }] } } as unknown as AgentEvent]); });
  await main().findByText('Which API?');
  select('The loop stops early.');
  const passage = within(screen.getByRole('group', { name: 'Selected passage' }));
  expect(passage.getAllByRole('button').map(({ textContent }) => textContent!.trim())).toEqual(['Side chat', 'Note']);
  fireEvent.click(passage.getByRole('button', { name: 'Side chat' }));
  await usable(() => box(panel()));
  expect(panel().getByRole('list', { name: 'Citations' }).textContent).toBe('Claude: The loop stops early.');
});

it('has Claude write a note about a passage, with the message around it, or about a whole answer', async () => {
  // jsdom lays nothing out, so it has no innerText.
  Object.defineProperty(HTMLElement.prototype, 'innerText', { configurable: true, get() { return `${this.textContent} It is off by one.`; } });
  try {
    await show();
    select('The loop stops early.');
    fireEvent.click(within(screen.getByRole('group', { name: 'Selected passage' })).getByRole('button', { name: 'Note' }));
    expect(screen.queryByRole('group', { name: 'Selected passage' })).toBeNull();
    expect(await screen.findByText('Saved a note. The first review is tomorrow.')).toBeTruthy();
    fireEvent.click(main().getByRole('button', { name: 'Save message as note' }));
    await waitFor(() => expect(sent('note_write').map(({ material, model }) => [material, model])).toEqual([
      ['# Message\nThe loop stops early. It is off by one.\n\n# Passage\nThe loop stops early.', 'haiku'], ['The loop stops early.', 'haiku'],
    ]));
    fireEvent.click(screen.getAllByRole('button', { name: 'View' })[0]);
    expect(useUiStore.getState().noteDialog).toEqual({ written: ['n1'] });
  } finally {
    Reflect.deleteProperty(HTMLElement.prototype, 'innerText');
    useUiStore.setState({ noteDialog: null });
  }
});

it('offers side chats only beside a conversation with Claude', async () => {
  await show();
  expect(panel().getByRole<HTMLButtonElement>('button', { name: /^Side chat/ }).disabled).toBe(false);
  act(() => useUiStore.getState().showSession('p1', 'codex'));
  await waitFor(() => expect(main().getAllByText('The loop stops early.').length).toBe(2));
  expect(panel().getByRole<HTMLButtonElement>('button', { name: /^Side chat/ }).disabled).toBe(true);
  await act(async () => { await usePanelStore.getState().openLog('codex'); });

  act(() => useUiStore.getState().showSession('p1', 's1'));
  type(await open(), '/');
  const commands = (await panel().findAllByRole('option')).map(({ textContent }) => textContent!.split(' ')[0]);
  expect(commands.some((name) => name.startsWith('/review'))).toBe(true);
  expect(commands.filter((name) => /^\/(clear|side|btw)/.test(name))).toEqual([]);
  type(box(panel()), '/clear');
  enter(box(panel()));
  expect(await screen.findByText(/A side chat cannot be cleared/)).toBeTruthy();
  expect(sent('session_create')).toEqual([]);
});

it('takes an answer to the message box of the session, and opens the files of a side chat beside it', async () => {
  sessions.push(testSession({ id: 'side', title: 'Since when?', side_of: 's1' }));
  logs.side = [asked('Since when?'), say('Since `4f1c2ab`, see [loop.ts](src/loop.ts).')];
  usePanelStore.setState({ panels: { s1: { tabs: [{ kind: 'side', id: 'side' }], active: 'side' } } });
  useUiStore.setState({ panelMaximized: true });
  await show();
  act(() => setComposerDraft('s1', 'Then fix it.'));
  fireEvent.click(await panel().findByRole('button', { name: 'Add to chat' }));
  expect(main().getByRole('list', { name: 'Citations' }).textContent).toMatch(/^Side chat: Since `4f1c2ab`/);
  expect(useUiStore.getState().panelMaximized).toBe(false);
  await waitFor(() => expect(document.activeElement).toBe(box(main())));
  expect(main().queryByRole('button', { name: 'Add to chat' })).toBeNull();
  enter(box(main()));
  await waitFor(() => expect(prompts()).toHaveLength(1));
  expect(prompts()[0].id).toBe('s1');
  expect(readCitations(prompts()[0].text)).toMatchObject({
    text: 'Then fix it.', citations: [{ author: 'Side chat', text: 'Since `4f1c2ab`, see [loop.ts](src/loop.ts).' }],
  });

  fireEvent.click(await panel().findByRole('link', { name: 'loop.ts' }));
  await waitFor(() => expect(fileOnView('s1')?.path).toBe('src/loop.ts'));
  expect(tabs()).toEqual(['Since when?', 'loop.ts*']);
});

it('ends a side chat with its tab, and Undo brings it or its message back', async () => {
  await show();
  await open();
  // One that nobody used gives way to the next, and closes without a word.
  await open();
  await waitFor(() => expect(sent('session_close')).toEqual([expect.objectContaining({ id: 'side-1' })]));
  expect([tabs(), sessions.map(({ id }) => id)]).toEqual([['New side chat*'], ['s1', 'codex', 'side-2']]);
  expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull();

  type(box(panel()), 'Not sent');
  fireEvent.click(panel().getByRole('button', { name: 'Close New side chat' }));
  expect(tabs()).toEqual([]);
  fireEvent.click(await screen.findByRole('button', { name: 'Undo' }));
  await waitFor(() => expect(tabs()).toEqual(['New side chat*']));
  await waitFor(() => expect(box(panel()).value).toBe('Not sent'));
  expect(sessions.map(({ id }) => id)).toEqual(['s1', 'codex', 'side-3']);

  enter(await usable(() => box(panel())));
  await waitFor(() => expect(tabs()).toEqual(['Not sent*']));
  fireEvent.click(panel().getByRole('button', { name: 'Close Not sent' }));
  await waitFor(() => expect(find('side-3').listed).toBe(false));
  fireEvent.click(await screen.findByRole('button', { name: 'Undo' }));
  await waitFor(() => expect(tabs()).toEqual(['Not sent*']));
  // A message wakes its agent again.
  type(await usable(() => box(panel())), 'Go on');
  enter(box(panel()));
  await waitFor(() => expect(prompts().pop()).toMatchObject({ id: 'side-3', text: 'Go on' }));
  expect(find('side-3').listed).toBe(true);
});

it('tells on the row and above the message box that a side chat waits', async () => {
  useUiStore.setState({ detailsOpen: false });
  sessions.push(testSession({ id: 'done', title: 'Since when?', side_of: 's1' }), testSession({ id: 'waits', title: 'Try it', side_of: 's1' }));
  terminals = [{ address: 't1', state: 'live' }];
  await show();
  render(<QueryClientProvider client={client}><TooltipProvider><SessionRow session={find('s1')} place="Project folder" onView workers={[]} /></TooltipProvider></QueryClientProvider>);
  const row = within(document.querySelector<HTMLElement>('[data-session-id="s1"]')!);
  const button = () => main().queryByRole('button', { name: '2 side chats · 1 waits for you' });
  expect([row.queryByRole('img', { name: /waits/ }), button()]).toEqual([null, null]);

  act(() => useUiStore.getState().setStatus('waits', { state: 'blocked', project_id: 'p1' }));
  expect(row.getByRole('img', { name: 'A side chat waits for you' })).toBeTruthy();
  fireEvent.click(button()!);
  await waitFor(() => expect(tabs()).toEqual(['Try it*', 'Terminal 1']));
  expect(button()).toBeNull();
  fireEvent.mouseDown(panel().getByRole('tab', { name: 'Terminal 1' }), { button: 0 });
  expect(button()).toBeTruthy();
  fireEvent.click(button()!);
  expect(button()).toBeNull();
  act(() => useUiStore.setState({ rightOpen: false }));
  expect(button()).toBeTruthy();
  // Also while the details beside the session say it.
  act(() => useUiStore.setState({ detailsOpen: true }));
  expect(button()).toBeTruthy();

  // Settling the session ends it too, so the user is asked.
  requestClose(client, find('s1'));
  expect(useUiStore.getState().closeRequest?.id).toBe('s1');
});

it('shows a side chat beside its session wherever it is opened from', async () => {
  sessions.push(testSession({ id: 'side', title: 'Since when?', side_of: 's1', listed: false, status: 'done' }));
  useUiStore.setState({ sessionByProject: { p1: 'codex' }, rightOpen: false });
  client = new QueryClient();
  await act(() => openSession(client, find('side')));
  expect(useUiStore.getState().sessionByProject.p1).toBe('s1');
  expect(usePanelStore.getState().panels.s1).toEqual({ tabs: [{ kind: 'side', id: 'side' }], active: 'side' });
  expect(useUiStore.getState().rightOpen).toBe(true);
});
