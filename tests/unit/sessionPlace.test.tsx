// The folder below the message box of a session, and its details on hover.
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, expect, it, vi } from 'vitest';
import { SessionPlace } from '@/components/session/SessionPlace';
import { TooltipProvider } from '@/components/ui/tooltip';
import { api } from '@/lib/api';
import { HomeDirectory } from '@/lib/homePath';
import type { Session } from '@/lib/types';
import { testSession } from './testSession';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const mount = (session: Session) => render(
  <QueryClientProvider client={new QueryClient()}>
    <HomeDirectory.Provider value="/home/me"><TooltipProvider><SessionPlace session={session} /></TooltipProvider></HomeDirectory.Provider>
  </QueryClientProvider>,
);

it('names the worktree folder, and asks Git for the details only when they show', async () => {
  const status = vi.spyOn(api, 'gitRemoteStatus').mockResolvedValue({
    branch: 'feature/other', head: 'a'.repeat(40), upstream: null, remote: null, ahead: null, behind: null, github_repository: null, writable: true,
  });
  vi.spyOn(api, 'gitIndexStatus').mockResolvedValue({
    staged: [], unstaged: [{ path: 'a.ts', status: 'M', original: null, added: 2, deleted: 1, version: '1' }], conflicts: [],
  });
  mount(testSession({ work_dir: '/home/me/worktrees/login', worktree: true, branch: 'feature/login' }));
  const place = screen.getByText('login');
  expect(status).not.toHaveBeenCalled();

  fireEvent.focus(place.parentElement!);
  const details = await screen.findByRole('tooltip');
  // The branch that is checked out now, not the one from the start.
  await waitFor(() => expect(details.textContent).toBe('~/worktrees/loginfeature/other1 file not committed +2 −1'));
});

it('shows only the path of a project folder without Git', async () => {
  vi.spyOn(api, 'gitRemoteStatus').mockResolvedValue(null as never);
  vi.spyOn(api, 'gitIndexStatus').mockResolvedValue(null);
  mount(testSession());
  fireEvent.focus(screen.getByText('Project folder').parentElement!);
  const details = await screen.findByRole('tooltip');
  await waitFor(() => expect(details.textContent).toBe('/project'));
});
