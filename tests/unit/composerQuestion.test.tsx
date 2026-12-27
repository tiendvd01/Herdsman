// The message box answers the questions of the agent, and leaves the message of the user alone.
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Provider as TooltipProvider } from '@radix-ui/react-tooltip';
import type { AgentEvent, Session, SessionStatus, UserQuestion } from '@/lib/types';

vi.mock('@/lib/api', () => ({
  api: {
    sessionPermission: vi.fn(),
    sessionPromptQueue: vi.fn(),
    sessionInterrupt: vi.fn(async () => undefined),
    sideChatOpen: vi.fn(),
    sessionListCommands: vi.fn(async () => ({ commands: [{ name: 'review', description: 'Review', argument_hint: '', builtin: true }] })),
  },
  errMsg: (error: Error) => error.message,
  errCode: () => undefined,
}));
vi.mock('@/components/conversation/MessageList', () => ({ COLUMN: '' }));
vi.mock('@/components/composer/ModelSwitcher', () => ({ ModelSwitcher: () => null, useModelList: () => ({}) }));
vi.mock('@/components/ui/toast', () => ({ toast: vi.fn() }));
const mac = vi.hoisted(() => ({ on: false }));
vi.mock('@/lib/platform', () => ({ get IS_MAC() { return mac.on; }, TRAFFIC_LIGHTS_PAD: '' }));

import { api } from '@/lib/api';
import { addComposerCitation, clearComposerDraft, Composer, setComposerDraft, useDrafts } from '@/components/composer/Composer';
import { QuestionCard } from '@/components/permission/QuestionCard';
import { toast } from '@/components/ui/toast';
import { useSessionStore } from '@/stores/useSessionStore';
import { useUiStore } from '@/stores/useUiStore';
import './messageBox';
import { testSession } from './testSession';

const answer = vi.mocked(api.sessionPermission);
const queue = vi.mocked(api.sessionPromptQueue);
const session = testSession();
let seq = 0;
let request = '';

const question = (text: string, labels: string[] = [], values: Partial<UserQuestion> = {}): UserQuestion => ({
  id: text, question: text, options: labels.map((label) => ({ label, description: '' })), multiSelect: false, isSecret: false, ...values,
});
const events = (...list: Record<string, unknown>[]) => act(() => {
  useSessionStore.getState().applyEvents(session.id, list.map((event) => ({ seq: ++seq, ts: seq, ...event }) as AgentEvent), { synced: true });
});
/** Each request gets an ID of its own, as in the log of a session. */
function ask(...questions: UserQuestion[]) {
  request = `perm_${seq + 1}`;
  events({ type: 'permission_request', id: request, tool: 'UserQuestion', cwd: '/', input: { questions } }, { type: 'status', state: 'blocked', kind: 'question' });
}
const askOnTheSide = (id: string, ...questions: UserQuestion[]) =>
  events({ type: 'assistant_message', message_id: id, blocks: [{ kind: 'text', text: questions[0].question }], questions });
const end = (decision = 'allow', id = request) => events({ type: 'permission_resolved', id, decision, by: 'user', questions: [] });

let client: QueryClient;
function show(status: SessionStatus = 'blocked', { engine = 'claude', visible = true }: { engine?: Session['engine']; visible?: boolean } = {}) {
  const view = (status: SessionStatus, disabled = false) => (
    <QueryClientProvider client={client}>
      <TooltipProvider>
        <Composer session={{ ...session, engine }} status={status} mode="ask" visible={visible} disabled={disabled} agentName="Claude" />
      </TooltipProvider>
    </QueryClientProvider>
  );
  const { rerender, unmount } = render(view(status));
  return { set: (status: SessionStatus, disabled?: boolean) => rerender(view(status, disabled)), unmount };
}

const answerBox = () => screen.getByLabelText<HTMLTextAreaElement>('Your answer');
const messageBox = () => screen.getByLabelText<HTMLTextAreaElement>('Message the agent');
const panel = () => screen.queryByRole('region', { name: /^Claude asks/ });
const button = (name: string) => screen.getByRole<HTMLButtonElement>('button', { name });
const type = (box: HTMLElement, value: string) => fireEvent.change(box, { target: { value } });
const press = (target: Element, key: string, init: KeyboardEventInit = {}) => act(async () => { fireEvent.keyDown(target, { key, ...init }); });
const wait = (ms = 200) => act(() => vi.advanceTimersByTimeAsync(ms));

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
});
beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  client = new QueryClient();
  answer.mockReset().mockResolvedValue(undefined);
  queue.mockReset().mockResolvedValue(undefined);
  useSessionStore.getState().reset(session.id);
  useUiStore.setState({ skippedQuestions: {} });
  clearComposerDraft(session.id);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  mac.on = false;
});

it('sends what is typed as the answer and gives the box back afterwards', async () => {
  show();
  ask(question('Which API?', ['Old', 'New']));
  expect(panel()?.textContent).toContain('Which API?');
  expect(screen.getByText('Claude asks: Which API?').getAttribute('role')).toBe('status');
  expect(document.getElementById(answerBox().getAttribute('aria-describedby')!)?.textContent).toBe('Claude asks: Which API?');
  // A side column that is hidden gives the focus to the first element whose ID starts like this.
  expect(document.querySelector('[id^="composer-s1"]')).toBe(answerBox());
  expect(answerBox().placeholder).toBe('Pick an option, or type your own answer…');
  expect(button('Send answer').disabled).toBe(true);
  await press(answerBox(), 'Enter');
  expect(answer).not.toHaveBeenCalled();

  type(answerBox(), ' keep the old API ');
  await press(answerBox(), 'Enter', { metaKey: true });
  expect(answer).toHaveBeenCalledExactlyOnceWith('s1', request, 'allow', { answers: { 'Which API?': ['keep the old API'] } });
  expect(button('Sending…').disabled).toBe(true);
  await press(answerBox(), 'Enter');
  expect(answer).toHaveBeenCalledTimes(1);
  expect(queue).not.toHaveBeenCalled();

  end();
  expect(panel()).toBeNull();
  expect(messageBox().value).toBe('');
});

it('leads through a set of questions and sends all answers together', async () => {
  show();
  ask(question('Which files?', ['Docs', 'Tests'], { multiSelect: true }), question('Any notes?'));
  expect(screen.queryByRole('button', { name: 'Back' })).toBeNull();
  fireEvent.click(screen.getByRole('checkbox', { name: 'Docs' }));
  type(answerBox(), 'Fixtures');
  await wait();
  expect(screen.getByText('1 of 2')).toBeTruthy();
  fireEvent.click(button('Next'));
  expect(answerBox().value).toBe('');
  expect(answerBox().placeholder).toBe('Type your answer…');
  // Without an option to go to, the keyboard needs another way to scroll a long question.
  expect(screen.getByRole('group', { name: 'Question' }).tabIndex).toBe(0);
  expect(button('Stop')).toBeTruthy();
  fireEvent.click(button('Back'));
  expect(answerBox().value).toBe('Fixtures');
  expect(screen.getByRole('checkbox', { name: 'Docs', checked: true })).toBeTruthy();
  await press(answerBox(), 'Enter');
  type(answerBox(), 'None');
  expect(answer).not.toHaveBeenCalled();
  await act(async () => { fireEvent.click(button('Send answers')); });
  expect(answer).toHaveBeenCalledExactlyOnceWith('s1', request, 'allow', { answers: { 'Which files?': ['Docs', 'Fixtures'], 'Any notes?': ['None'] } });
});

it('goes on after a pick on a single choice, with the last pick', async () => {
  show();
  ask(question('Which API?', ['Old', 'New']), question('Which port?', ['3000', '4000']));
  fireEvent.click(button('Old'));
  await wait(150);
  fireEvent.click(button('New'));
  await wait(150);
  expect(screen.getByText('1 of 2')).toBeTruthy();
  await wait(50);
  fireEvent.click(button('4000'));
  expect(button('4000').getAttribute('aria-pressed')).toBe('true');
  await wait();
  expect(answer).toHaveBeenCalledExactlyOnceWith('s1', request, 'allow', { answers: { 'Which API?': ['New'], 'Which port?': ['4000'] } });
});

it('picks with number keys where they do not type anything', async () => {
  const hidden = show('blocked', { visible: false });
  ask(question('Which API?', ['Old', 'New', 'Both'], { multiSelect: true }));
  const picked = () => screen.queryAllByRole('checkbox', { checked: true }).map(({ textContent }) => textContent?.trim());
  await press(document.body, '1', { code: 'Digit1' });
  expect(picked()).toEqual([]);
  hidden.unmount();

  show();
  act(() => answerBox().focus());
  await press(answerBox(), '1', { code: 'Digit1' });
  // Option+2 types "@" or "€" on some keyboards.
  await press(answerBox(), '@', { code: 'Digit2', altKey: true });
  await press(answerBox(), '€', { code: 'Digit2', altKey: true });
  await press(answerBox(), '¡', { code: 'Digit1', altKey: true, metaKey: true });
  await press(answerBox(), '⁄', { code: 'Digit9', altKey: true });
  expect(picked()).toEqual([]);
  expect(fireEvent.keyDown(answerBox(), { key: '™', code: 'Digit2', altKey: true })).toBe(false);
  expect(picked()).toEqual(['New Alt+2']);
  expect(fireEvent.keyDown(answerBox(), { key: '™', code: 'Digit2', altKey: true, repeat: true })).toBe(false);
  await press(document.body, '3', { code: 'Numpad3' });
  expect(picked()).toEqual(['New Alt+2', 'Both Alt+3']);
  // A click on the band of the question gives the focus to an element around it.
  await press(panel()!.parentElement!, '3', { code: 'Digit3' });
  expect(picked()).toEqual(['New Alt+2']);

  const elsewhere = document.body.appendChild(document.createElement('button'));
  await press(elsewhere, '1', { code: 'Digit1' });
  expect(picked()).toEqual(['New Alt+2']);
  await press(elsewhere, '#', { code: 'Digit3', altKey: true });
  expect(picked()).toEqual(['New Alt+2', 'Both Alt+3']);
  elsewhere.remove();
  const field = document.body.appendChild(document.createElement('input'));
  await press(field, '1', { code: 'Digit1' });
  await press(field, '¡', { code: 'Digit1', altKey: true });
  field.remove();
  act(() => useUiStore.getState().setCmdOpen(true));
  await press(document.body, '1', { code: 'Digit1' });
  act(() => useUiStore.getState().setCmdOpen(false));
  fireEvent.click(button('Fold the question'));
  await press(document.body, '1', { code: 'Digit1' });
  fireEvent.click(button('Unfold the question'));
  expect(picked()).toEqual(['New Alt+2', 'Both Alt+3']);
});

it('leaves Option to a Mac keyboard that types the digits with it', async () => {
  mac.on = true;
  show();
  ask(question('Which API?', ['Old', 'New'], { multiSelect: true }));
  expect(fireEvent.keyDown(answerBox(), { key: '2', code: 'Digit2', altKey: true })).toBe(true);
  expect(screen.queryByRole('checkbox', { checked: true })).toBeNull();
  await press(answerBox(), '™', { code: 'Digit2', altKey: true });
  expect(screen.getByRole('checkbox', { checked: true }).textContent).toContain('New');
});

it('has the same answers in the card of a worker, which stays locked when the session of the worker sees the end first', async () => {
  const questions = [question('Which API?', ['Old', 'New'], { multiSelect: true })];
  show();
  ask(...questions);
  render(<QuestionCard sessionId="s1" requestId={request} agentName="Worker" questions={questions} />);
  const card = within(screen.getByRole('region', { name: 'Worker asks' }));
  fireEvent.click(card.getByRole('checkbox', { name: 'New' }));
  expect(within(panel()!).getByRole('checkbox', { name: 'New', checked: true })).toBeTruthy();
  type(answerBox(), 'and the one from May');
  expect(card.getByLabelText<HTMLInputElement>('Custom answer').value).toBe('and the one from May');
  await act(async () => { fireEvent.click(card.getByRole('button', { name: 'Send answer' })); });
  expect(answer).toHaveBeenCalledTimes(1);
  end();
  expect(panel()).toBeNull();
  expect(messageBox().value).toBe('');
  expect(card.getByRole('checkbox', { name: 'New', checked: true })).toBeTruthy();
  expect(card.getByRole<HTMLButtonElement>('button', { name: 'Sending…' }).disabled).toBe(true);
});

it('keeps answers while the session is not shown, and after a failure', async () => {
  const first = show();
  ask(question('Which API?', ['Old', 'New']), question('Any notes?'));
  fireEvent.click(button('New'));
  await wait();
  type(answerBox(), 'Half a no');
  first.unmount();

  show();
  expect(screen.getByText('2 of 2')).toBeTruthy();
  expect(answerBox().value).toBe('Half a no');
  answer.mockRejectedValueOnce(new Error('The agent is gone.'));
  await press(answerBox(), 'Enter');
  expect(toast).toHaveBeenCalledExactlyOnceWith('The agent is gone.', 'error');
  await press(answerBox(), 'Enter');
  expect(answer).toHaveBeenCalledTimes(2);
  expect(answer).toHaveBeenLastCalledWith('s1', request, 'allow', { answers: { 'Which API?': ['New'], 'Any notes?': ['Half a no'] } });
});

it('gives a typed answer back when the request ends before the answer reaches the agent', async () => {
  show();
  ask(question('Which API?', ['Old', 'New']));
  type(answerBox(), 'Neither');
  let fail = (_: Error) => {};
  answer.mockReturnValueOnce(new Promise((_, reject) => { fail = reject; }));
  await press(answerBox(), 'Enter');
  end('cancelled');
  expect(messageBox().value).toBe('');
  await act(async () => fail(new Error('The agent is gone.')));
  expect(toast).toHaveBeenCalledWith('The agent is gone.', 'error');
  expect(messageBox().value).toBe('Neither');
});

it('leaves the message of the user as it is, with its file and its citations', async () => {
  setComposerDraft('s1', 'Then run the tests');
  const images = [{ id: 'a', name: 'plan.png', size: 1, media_type: 'image/png', data_b64: 'eA==' }];
  act(() => useDrafts.setState((drafts) => new Map(drafts).set('s1', { ...drafts.get('s1')!, images }), true));
  addComposerCitation('s1', { source: 'row', author: 'Claude', text: 'All done', comment: 'Check it' });
  addComposerCitation('s1', { source: 'row', author: 'Claude', text: 'Tests pass' });
  show();
  ask(question('Which API?', ['Old', 'New']));
  expect(answerBox().value).toBe('');
  expect(screen.queryByRole('list', { name: 'Citations' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Remove plan.png' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Attach files' })).toBeNull();
  fireEvent.paste(answerBox(), { clipboardData: { files: [new File(['x'], 'a.png', { type: 'image/png' })] } });
  expect(toast).toHaveBeenCalledExactlyOnceWith('An answer cannot hold attachments.', 'error');
  fireEvent.click(button('Skip'));
  expect(answer).toHaveBeenCalledExactlyOnceWith('s1', request, 'deny', undefined);
  // The user has gone on in another field, such as a terminal.
  const field = document.body.appendChild(document.createElement('input'));
  act(() => field.focus());
  end('deny');
  expect(messageBox().value).toBe('Then run the tests');
  const chips = within(screen.getByRole('list', { name: 'Citations' })).getAllByRole('listitem');
  expect(chips.map((chip) => chip.textContent)).toEqual(['Claude: All done', 'Claude: Tests pass']);
  expect(within(chips[0]).getByRole('button', { name: 'Edit comment' })).toBeTruthy();
  expect(within(chips[1]).getByRole('button', { name: 'Add comment' })).toBeTruthy();
  expect(button('Remove plan.png')).toBeTruthy();
  expect(document.activeElement).toBe(field);
  field.remove();
});

it('waits for a pause before a question takes the box', async () => {
  show('working');
  act(() => messageBox().focus());
  type(messageBox(), 'Then run');
  await wait(1000);
  ask(question('Which API?', ['Old', 'New']));
  expect(panel()).toBeNull();
  await wait(400);
  type(messageBox(), 'Then run the tests');
  await wait(1400);
  expect(panel()).toBeNull();
  await press(messageBox(), 'Enter');
  expect(queue).toHaveBeenCalledExactlyOnceWith('s1', expect.objectContaining({ kind: 'enqueue', text: 'Then run the tests' }));
  await wait(100);
  expect(panel()).toBeTruthy();
  expect(answerBox().value).toBe('');
});

it('does not lose typed text to a pick or to the end of the question', async () => {
  const view = show();
  setComposerDraft('s1', 'Then run the tests');
  ask(question('Which API?', ['Old', 'New']), question('Any notes?'));
  type(answerBox(), 'The one from May');
  fireEvent.click(button('New'));
  expect(toast).toHaveBeenCalledExactlyOnceWith('Your text was set aside. It is in the message box again after the question.');
  await wait();
  type(answerBox(), 'Half a no');
  const around = document.querySelector<HTMLElement>('form')!.parentElement!;
  around.tabIndex = -1;
  act(() => around.focus());
  end('cancelled');
  expect(messageBox().value).toBe('Then run the tests\n\nThe one from May\n\nHalf a no');
  expect(document.activeElement).toBe(messageBox());

  ask(question('Which port?'));
  // The user has just typed, and can still be typing.
  expect(panel()).toBeNull();
  await wait(1500);
  type(answerBox(), '3000');
  await press(answerBox(), 'Enter');
  end();
  view.set('working');
  expect(messageBox().value).toBe('Then run the tests\n\nThe one from May\n\nHalf a no');
});

it('gives text back that was typed before the question was skipped', async () => {
  show();
  ask(question('Which API?', ['Old', 'New']));
  type(answerBox(), 'and then run the tests');
  await act(async () => { fireEvent.click(button('Skip')); });
  expect(answer).toHaveBeenCalledExactlyOnceWith('s1', request, 'deny', undefined);
  end('deny');
  expect(messageBox().value).toBe('and then run the tests');
  await press(messageBox(), 'Enter');
  expect(queue).toHaveBeenCalledExactlyOnceWith('s1', expect.objectContaining({ text: 'and then run the tests' }));
});

it('does not stop the agent with Esc while a question is open', async () => {
  const view = show();
  ask(question('Which files?', ['Docs', 'Tests'], { multiSelect: true }));
  fireEvent.click(screen.getByRole('checkbox', { name: 'Docs' }));
  expect(button('Stop').getAttribute('aria-keyshortcuts')).toBeNull();
  await press(answerBox(), 'Escape');
  expect(api.sessionInterrupt).not.toHaveBeenCalled();
  await act(async () => { fireEvent.click(button('Stop')); });
  expect(api.sessionInterrupt).toHaveBeenCalledExactlyOnceWith('s1');
  end('cancelled');
  view.set('working');
  await press(messageBox(), 'Escape');
  expect(api.sessionInterrupt).toHaveBeenCalledTimes(2);
});

it('does not send the message with an Enter that was meant for the answer', async () => {
  setComposerDraft('s1', 'Then run the');
  const view = show();
  ask(question('Which API?', ['Old', 'New']));
  fireEvent.click(button('New'));
  await wait();
  expect(answer).toHaveBeenCalledTimes(1);
  end();
  view.set('working');
  expect(messageBox().value).toBe('Then run the');
  await press(messageBox(), 'Enter');
  await press(messageBox(), 'Enter', { metaKey: true });
  expect(queue).not.toHaveBeenCalled();
  type(messageBox(), 'Then run the tests');
  await press(messageBox(), 'Enter', { repeat: true });
  expect(queue).not.toHaveBeenCalled();
  await press(messageBox(), 'Enter');
  expect(queue).toHaveBeenCalledExactlyOnceWith('s1', expect.objectContaining({ kind: 'enqueue', text: 'Then run the tests' }));
});

it('sends a pick also when the user leaves the session at once', async () => {
  const view = show();
  ask(question('Which API?', ['Old', 'New']));
  fireEvent.click(button('New'));
  view.unmount();
  await wait();
  expect(answer).toHaveBeenCalledExactlyOnceWith('s1', request, 'allow', { answers: { 'Which API?': ['New'] } });
});

it('takes a command as an answer, except for one that opens a side chat', async () => {
  setComposerDraft('s1', 'Then run the tests');
  show();
  ask(question('Which API?', ['Old', 'New']));
  type(answerBox(), '/');
  expect(screen.getAllByRole('option').map(({ textContent }) => textContent)).toEqual([expect.stringContaining('/side'), expect.stringContaining('/btw')]);
  type(answerBox(), '/btw what does New change?');
  expect(button('Ask')).toBeTruthy();
  let fail!: (error: Error) => void;
  vi.mocked(api.sideChatOpen).mockReturnValueOnce(new Promise((_, reject) => { fail = reject; }));
  await press(answerBox(), 'Enter');
  expect(api.sideChatOpen).toHaveBeenCalledExactlyOnceWith('s1');
  // Cleared before the side chat is there, so that a pick cannot set the question for it aside into the message.
  expect(answerBox().value).toBe('');
  expect(answer).not.toHaveBeenCalled();
  await act(async () => fail(new Error('Claude is offline.')));
  expect(answerBox().value).toBe('/btw what does New change?');

  type(answerBox(), '/clear');
  await press(answerBox(), 'Enter');
  expect(answer).toHaveBeenCalledExactlyOnceWith('s1', request, 'allow', { answers: { 'Which API?': ['/clear'] } });
  end();
  expect(messageBox().value).toBe('Then run the tests');
});

it('takes no question before the log is read to its end', () => {
  show();
  const log = [{ type: 'permission_request', id: 'perm_1', tool: 'UserQuestion', cwd: '/', input: { questions: [question('Old one?')] } }];
  act(() => { useSessionStore.getState().applyEvents('s1', log.map((event) => ({ seq: ++seq, ts: 1, ...event }) as AgentEvent)); });
  expect(panel()).toBeNull();
  end('allow', 'perm_1');
  expect(panel()).toBeNull();
});

it('goes on writing messages while a secret is asked for', () => {
  show();
  ask(question('Which token?', [], { isSecret: true }));
  expect(panel()).toBeNull();
  expect(messageBox().placeholder).toBe('Claude is waiting for your answer — your message will be queued…');
});

it('shows the older of two requests first', () => {
  show();
  ask(question('Which API?'));
  const first = request;
  ask(question('Which port?'));
  expect(panel()?.textContent).toContain('Which API?');
  end('allow', first);
  expect(panel()?.textContent).toContain('Which port?');
});

it('keeps the question on view until it ends, also when the agent starts to wait for another one', async () => {
  show('working', { engine: 'codex' });
  act(() => messageBox().focus());
  askOnTheSide('asked', question('Which port?', ['3000', '4000']));
  type(answerBox(), 'The one from');
  await wait(3000);
  ask(question('Which host?'));
  expect(panel()?.textContent).toContain('Which port?');
  type(answerBox(), 'The one from May');
  await press(answerBox(), 'Enter');
  expect(queue).toHaveBeenCalledExactlyOnceWith('s1', expect.objectContaining({ text: 'Which port?\nThe one from May' }));
  // The answer is on its way, so there is no pause to wait for.
  expect(panel()?.textContent).toContain('Which host?');

  // This one ends by itself while the user types.
  type(answerBox(), 'local');
  askOnTheSide('later', question('Which name?'));
  end('cancelled');
  expect(panel()).toBeNull();
  expect(messageBox().value).toBe('local');
  await wait(1500);
  expect(panel()?.textContent).toContain('Which name?');
});

it('answers a question that Codex did not wait for with a message in the running turn', async () => {
  const view = show('working', { engine: 'codex' });
  events({ type: 'user_message', text: 'Build it', source: 'app', agent_turn_id: 'turn-a' });
  askOnTheSide('asked', question('Which port?', ['3000', '4000']), question('Any host?'));
  fireEvent.click(button('4000'));
  await wait();
  type(answerBox(), 'localhost');
  queue.mockRejectedValueOnce(new Error('The turn has ended.'));
  await press(answerBox(), 'Enter');
  expect(toast).toHaveBeenCalledExactlyOnceWith('The turn has ended.', 'error');
  await press(answerBox(), 'Enter');
  const message = { message_id: expect.any(String), text: 'Which port?\n4000\n\nAny host?\nlocalhost', images: [] };
  expect(queue.mock.calls[0]).toEqual(['s1', { kind: 'steer', expected_turn_id: 'turn-a', ...message }]);
  // With the same ID, a message that did arrive is not delivered again.
  expect(queue.mock.calls[1]).toEqual(queue.mock.calls[0]);
  expect(answer).not.toHaveBeenCalled();
  expect(panel()).toBeNull();

  // The running turn refuses what starts like a command.
  askOnTheSide('path', question('/api/users fails. Fix it?', ['Yes', 'No']));
  fireEvent.click(button('Yes'));
  await wait();
  expect(queue).toHaveBeenLastCalledWith('s1', expect.objectContaining({ kind: 'enqueue', text: '/api/users fails. Fix it?\nYes' }));

  askOnTheSide('later', question('Which name?'));
  view.set('idle');
  type(answerBox(), 'Herd');
  await press(answerBox(), 'Enter');
  expect(queue).toHaveBeenLastCalledWith('s1', { kind: 'enqueue', message_id: expect.any(String), text: 'Which name?\nHerd', images: [] });

  // The same answer to the question asked again is a message of its own.
  askOnTheSide('again', question('Which name?'));
  type(answerBox(), 'Herd');
  await press(answerBox(), 'Enter');
  expect(queue).toHaveBeenCalledTimes(5);
  expect(queue.mock.calls[4]).not.toEqual(queue.mock.calls[3]);
});

it('closes a skipped question for good without telling Codex, and then shows the next one', async () => {
  const first = show('idle', { engine: 'codex' });
  askOnTheSide('one', question('Which port?'));
  askOnTheSide('two', question('Which host?'));
  fireEvent.click(button('Skip'));
  expect(queue).not.toHaveBeenCalled();
  // It must also hold after the app was closed.
  expect(JSON.parse(localStorage.getItem('herdsman-ui')!).state.skippedQuestions).toEqual({ s1: expect.any(Number) });
  expect(panel()?.textContent).toContain('Which host?');
  type(answerBox(), 'localhost');
  await press(answerBox(), 'Enter');
  events({ type: 'user_message', text: 'Which host?\nlocalhost', source: 'app' });
  // The first one is still without an answer in the log.
  expect(panel()).toBeNull();
  first.unmount();
  const view = show('idle', { engine: 'codex' });
  expect(panel()).toBeNull();
  askOnTheSide('three', question('Which name?'));
  expect(panel()?.textContent).toContain('Which name?');
  // A session that cannot take messages cannot take this answer either, but the question is not over.
  type(answerBox(), 'Herd');
  view.set('idle', true);
  expect(panel()).toBeNull();
  expect(messageBox().value).toBe('');
  view.set('idle');
  expect(answerBox().value).toBe('Herd');
});
