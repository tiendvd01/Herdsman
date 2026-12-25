import { fireEvent, render, screen, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { PermissionCard } from '@/components/permission/PermissionCard';
import { TooltipProvider } from '@/components/ui/tooltip';
import { api } from '@/lib/api';

vi.mock('@/components/conversation/MessageList', () => ({ COLUMN: '' }));
vi.mock('@/lib/api', () => ({ api: { sessionPermission: vi.fn() }, errMsg: String }));

it.each(['Allow', 'Deny'] as const)('shows the full command before %s and responds once to the matching request', (decision) => {
  const send = vi.mocked(api.sessionPermission);
  send.mockReset().mockImplementation(() => new Promise(() => {}));
  const command = 'printf "%s" "full example command"';
  render(<PermissionCard sessionId="session" req={{ id: 'command', tool: 'Bash', input: { command }, cwd: '', ts: 0 }} />, {
    wrapper: TooltipProvider,
  });
  const card = screen.getByRole('alertdialog');
  expect(within(card).getByText(`$ ${command}`)).toBeTruthy();
  fireEvent.click(within(card).getByRole('button', { name: decision }));
  for (const button of within(card).getAllByRole<HTMLButtonElement>('button')) {
    expect(button.disabled).toBe(true);
    fireEvent.click(button);
  }
  expect(send).toHaveBeenCalledExactlyOnceWith('session', 'command', decision.toLowerCase());
});

it('renders a reviewable diff before accepting an edit', () => {
  render(<PermissionCard sessionId="session" req={{
    id: 'edit', tool: 'Edit', input: { file_path: 'a.ts', old_string: 'before', new_string: 'after' }, cwd: '', ts: 0,
  }} />, { wrapper: TooltipProvider });
  expect(screen.getByTestId('diff').textContent).toContain('after');
  expect(screen.getByRole('button', { name: 'Allow' })).toBeTruthy();
});

it('shows a plan as it reads, with words of its own on the buttons', () => {
  const send = vi.mocked(api.sessionPermission);
  send.mockReset().mockResolvedValue(undefined);
  render(<PermissionCard sessionId="session" agentName="Claude" req={{
    id: 'plan', tool: 'ExitPlanMode', input: { plan: '# Keep the last row\n\n- Write a test', planFilePath: '/plans/a.md' }, cwd: '', ts: 0,
  }} />, { wrapper: TooltipProvider });
  const card = screen.getByRole('alertdialog', { name: 'Claude proposes a plan' });
  expect(within(card).getByRole('heading', { name: 'Keep the last row' })).toBeTruthy();
  expect(card.textContent).not.toContain('planFilePath');
  expect(within(card).getByRole('button', { name: 'Copy plan' })).toBeTruthy();
  expect(within(card).getByRole('button', { name: 'Approve plan' })).toBeTruthy();
  fireEvent.click(within(card).getByRole('button', { name: 'Keep planning' }));
  expect(send).toHaveBeenCalledExactlyOnceWith('session', 'plan', 'deny');
});
