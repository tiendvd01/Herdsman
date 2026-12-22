import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

vi.mock('@/components/conversation/MessageList', () => ({ COLUMN: '' }));
vi.mock('@/lib/api', () => ({ api: { sessionPermission: vi.fn() }, errMsg: String }));
vi.mock('@/components/ui/toast', () => ({ toast: vi.fn() }));

import { PermissionCard } from '@/components/permission/PermissionCard';
import { QuestionCard } from '@/components/permission/QuestionCard';
import { TooltipProvider } from '@/components/ui/tooltip';
import { api } from '@/lib/api';

it('collects one choice, multiple choices and free text before sending, and preserves answers on failure', async () => {
  const send = vi.mocked(api.sessionPermission);
  send.mockReset().mockRejectedValueOnce(new Error('Disconnected')).mockResolvedValue(undefined);
  render(<QuestionCard sessionId="session" requestId="question" agentName="Agent" questions={[
    { id: 'scope', question: 'Choose scope', options: [{ label: 'Small', description: 'One file' }], multiSelect: false, isSecret: false },
    { id: 'files', question: 'Choose files', options: [{ label: 'Docs', description: '' }, { label: 'Tests', description: '' }], multiSelect: true, isSecret: false },
    { id: 'note', question: 'Enter a note', options: [], multiSelect: false, isSecret: true },
  ]} />);

  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Next' }).disabled).toBe(true);
  fireEvent.click(screen.getByRole('radio', { name: 'Small One file' }));
  fireEvent.click(screen.getByRole('button', { name: 'Next' }));
  fireEvent.click(screen.getByRole('checkbox', { name: 'Docs' }));
  fireEvent.click(screen.getByRole('checkbox', { name: 'Tests' }));
  fireEvent.click(screen.getByRole('button', { name: 'Collapse questions' }));
  expect(screen.queryByRole('checkbox', { name: 'Docs' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Expand questions' }));
  expect(screen.getByRole<HTMLInputElement>('checkbox', { name: 'Docs' }).checked).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: 'Back' }));
  expect(screen.getByRole<HTMLInputElement>('radio', { name: 'Small One file' }).checked).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: 'Next' }));
  expect(screen.getByRole<HTMLInputElement>('checkbox', { name: 'Docs' }).checked).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: 'Next' }));
  const submit = screen.getByRole<HTMLButtonElement>('button', { name: 'Send answers' });
  const note = screen.getByLabelText<HTMLInputElement>('Your answer');
  expect(note.type).toBe('password');
  fireEvent.change(note, { target: { value: 'a note' } });
  expect(submit.disabled).toBe(false);
  fireEvent.click(submit);
  await waitFor(() => expect(submit.disabled).toBe(false));
  fireEvent.click(submit);
  expect(send).toHaveBeenCalledTimes(2);
  expect(send).toHaveBeenLastCalledWith('session', 'question', 'allow', {
    answers: { scope: ['Small'], files: ['Docs', 'Tests'], note: ['a note'] },
  });
});

it('skips the request without sending a partial answer', () => {
  const send = vi.mocked(api.sessionPermission);
  send.mockReset().mockResolvedValue(undefined);
  render(<QuestionCard sessionId="session" requestId="skip-request" agentName="Agent" questions={[
    { id: 'first', question: 'Enter a note', options: [], multiSelect: false, isSecret: false },
    { id: 'second', question: 'Enter another note', options: [], multiSelect: false, isSecret: false },
  ]} />);
  fireEvent.change(screen.getByLabelText('Your answer'), { target: { value: 'partial draft' } });
  fireEvent.click(screen.getByRole('button', { name: 'Skip' }));
  expect(send).toHaveBeenCalledExactlyOnceWith('session', 'skip-request', 'deny', undefined);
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
