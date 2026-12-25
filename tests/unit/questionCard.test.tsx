import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

vi.mock('@/components/conversation/MessageList', () => ({ COLUMN: '' }));
vi.mock('@/lib/api', () => ({ api: { sessionPermission: vi.fn() }, errMsg: String }));
vi.mock('@/components/ui/toast', () => ({ toast: vi.fn() }));

import { PermissionCard } from '@/components/permission/PermissionCard';
import { QuestionCard } from '@/components/permission/QuestionCard';
import { toast } from '@/components/ui/toast';
import { TooltipProvider } from '@/components/ui/tooltip';
import { api } from '@/lib/api';

const option = (label: string, description = '') => ({ label, description });
/** A pick on a single choice goes on after a moment. */
const settle = () => act(() => vi.advanceTimersByTimeAsync(200));

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

it('collects one choice, multiple choices and a secret before sending, and keeps the answers on failure', async () => {
  const send = vi.mocked(api.sessionPermission);
  send.mockReset().mockRejectedValueOnce(new Error('Disconnected')).mockResolvedValue(undefined);
  render(<QuestionCard sessionId="session" requestId="question" agentName="Agent" questions={[
    { id: 'scope', header: 'Scope', question: 'Choose scope', options: [option('Small', 'One file')], multiSelect: false, isSecret: false },
    { id: 'files', question: 'Choose files', options: [option('Docs'), option('Tests')], multiSelect: true, isSecret: false },
    { id: 'note', question: 'Enter a note', options: [], multiSelect: false, isSecret: true },
  ]} />);

  expect(screen.getByRole('region', { name: 'Agent asks · Scope' })).toBeTruthy();
  expect(screen.getByText('1 of 3')).toBeTruthy();
  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Next' }).disabled).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: 'Small One file' }));
  await settle();
  fireEvent.click(screen.getByRole('checkbox', { name: 'Docs' }));
  fireEvent.click(screen.getByRole('checkbox', { name: 'Tests' }));
  await settle();
  expect(screen.getByText('2 of 3')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Fold the question' }));
  expect(screen.queryByRole('checkbox', { name: 'Docs' })).toBeNull();
  expect(screen.getByRole('region', { name: 'Agent asks: Choose files' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Unfold the question' }));
  expect(screen.getByRole('checkbox', { name: 'Docs', checked: true })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Back' }));
  expect(screen.getByRole('button', { name: 'Small One file', pressed: true })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Next' }));
  expect(screen.getByRole('checkbox', { name: 'Docs', checked: true })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Next' }));
  const note = screen.getByLabelText<HTMLInputElement>('Your answer');
  expect(note.type).toBe('password');
  fireEvent.change(note, { target: { value: 'a note' } });
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Send answers' })); });
  expect(toast).toHaveBeenLastCalledWith('Error: Disconnected', 'error');
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Send answers' })); });
  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Sending…' }).disabled).toBe(true);
  expect(send).toHaveBeenCalledTimes(2);
  expect(send).toHaveBeenLastCalledWith('session', 'question', 'allow', {
    answers: { scope: ['Small'], files: ['Docs', 'Tests'], note: ['a note'] },
  });
  expect(note.value).toBe('');
});

it('adds a custom answer to the ticked options of a multiple-choice question, and replaces the pick of a single-choice one', async () => {
  const send = vi.mocked(api.sessionPermission);
  send.mockReset().mockResolvedValue(undefined);
  render(<QuestionCard sessionId="session" requestId="mixed" agentName="Agent" questions={[
    { id: 'files', question: 'Choose files', options: [option('Docs'), option('Tests')], multiSelect: true, isSecret: false },
    { id: 'scope', question: 'Choose scope', options: [option('Small')], multiSelect: false, isSecret: false },
  ]} />);

  fireEvent.click(screen.getByRole('checkbox', { name: 'Docs' }));
  fireEvent.change(screen.getByLabelText('Custom answer'), { target: { value: 'Fixtures' } });
  fireEvent.click(screen.getByRole('checkbox', { name: 'Tests' }));
  expect(screen.getAllByRole('checkbox', { checked: true })).toHaveLength(2);
  expect(screen.getByLabelText<HTMLInputElement>('Custom answer').value).toBe('Fixtures');
  fireEvent.click(screen.getByRole('button', { name: 'Next' }));
  fireEvent.click(screen.getByRole('button', { name: 'Small' }));
  fireEvent.change(screen.getByLabelText('Custom answer'), { target: { value: 'Medium' } });
  await settle();
  expect(send).not.toHaveBeenCalled();
  expect(screen.getByRole('button', { name: 'Small', pressed: false })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Send answers' }));
  expect(send).toHaveBeenCalledExactlyOnceWith('session', 'mixed', 'allow', {
    answers: { files: ['Docs', 'Tests', 'Fixtures'], scope: ['Medium'] },
  });
});

it('does not send a pick at once when it has replaced typed text', async () => {
  const send = vi.mocked(api.sessionPermission);
  send.mockReset().mockResolvedValue(undefined);
  render(<QuestionCard sessionId="session" requestId="replaced" agentName="Agent" questions={[
    { id: 'token', question: 'Which token?', options: [option('From the environment')], multiSelect: false, isSecret: true },
  ]} />);
  fireEvent.change(screen.getByLabelText('Custom answer'), { target: { value: 'hunter2' } });
  fireEvent.click(screen.getByRole('button', { name: 'From the environment' }));
  await settle();
  expect(send).not.toHaveBeenCalled();
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Send answer' })); });
  expect(send).toHaveBeenCalledExactlyOnceWith('session', 'replaced', 'allow', { answers: { token: ['From the environment'] } });
});

it('shows formatted text and previews, where a drawing keeps its spaces', () => {
  const drawing = '+---+   +---+\n| a |   | b |';
  render(<QuestionCard sessionId="session" requestId="preview" agentName="Agent" questions={[{
    id: 'layout', question: 'Which **layout**?', multiSelect: false, isSecret: false,
    options: [{ ...option('Two columns'), preview: drawing }, { ...option('One column'), preview: 'Like this:\n\n```\nlist\n```' }],
  }]} />);
  expect(screen.getByText('layout').tagName).toBe('STRONG');
  expect(screen.getByText((_, element) => element?.tagName === 'PRE' && element.textContent === drawing)).toBeTruthy();
  expect(screen.getByText('Like this:')).toBeTruthy();
});

it('skips every question without sending a partial answer', () => {
  const send = vi.mocked(api.sessionPermission);
  send.mockReset().mockResolvedValue(undefined);
  render(<QuestionCard sessionId="session" requestId="skip-request" agentName="Agent" questions={[
    { id: 'first', question: 'Enter a note', options: [], multiSelect: false, isSecret: false },
    { id: 'second', question: 'Enter another note', options: [], multiSelect: false, isSecret: false },
  ]} />);
  fireEvent.change(screen.getByLabelText('Your answer'), { target: { value: 'partial draft' } });
  expect(screen.queryByRole('button', { name: 'Skip' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Skip all' }));
  expect(send).toHaveBeenCalledExactlyOnceWith('session', 'skip-request', 'deny', undefined);
});

it('says Skip, not Skip all, for a single question', () => {
  render(<QuestionCard sessionId="session" requestId="single" agentName="Agent" questions={[
    { id: 'only', question: 'Enter a note', options: [], multiSelect: false, isSecret: false },
  ]} />);
  expect(screen.getByRole('button', { name: 'Skip' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Skip all' })).toBeNull();
});

it('returns focus to the message box after the skipped card closes, so Esc can still stop the turn', () => {
  vi.mocked(api.sessionPermission).mockReset().mockResolvedValue(undefined);
  const composer = document.createElement('textarea');
  composer.id = 'composer-session';
  document.body.append(composer);
  const { unmount } = render(<QuestionCard sessionId="session" requestId="skip-focus" agentName="Agent" questions={[
    { id: 'first', question: 'Enter a note', options: [], multiSelect: false, isSecret: false },
  ]} />);
  const skip = screen.getByRole('button', { name: 'Skip' });
  skip.focus();
  fireEvent.click(skip);
  unmount();
  expect(document.activeElement).toBe(composer);
  composer.remove();
});

it.each([
  ['question', <QuestionCard sessionId="worker" focusSessionId="coordinator" requestId="q" agentName="Worker" questions={[
    { id: 'first', question: 'Enter a note', options: [], multiSelect: false, isSecret: false },
  ]} />, 'Skip'],
  ['approval', <PermissionCard sessionId="worker" focusSessionId="coordinator" agentName="Worker"
    req={{ id: 'p', tool: 'Bash', input: { command: 'ls' }, cwd: '/', ts: 1 }} />, 'Deny'],
])('returns focus to the coordinator after a worker %s closes, and answers the worker', (_, card, button) => {
  const send = vi.mocked(api.sessionPermission);
  send.mockReset().mockResolvedValue(undefined);
  const composer = document.createElement('textarea');
  composer.id = 'composer-coordinator';
  document.body.append(composer);
  const { unmount } = render(<TooltipProvider>{card}</TooltipProvider>);
  screen.getByRole('button', { name: button }).focus();
  fireEvent.click(screen.getByRole('button', { name: button }));
  expect(send.mock.lastCall?.[0]).toBe('worker');
  unmount();
  expect(document.activeElement).toBe(composer);
  composer.remove();
});
