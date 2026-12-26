import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Markdown } from '@/components/conversation/Markdown';
import { SessionFolder } from '@/components/conversation/fileLinks';
import { api } from '@/lib/api';
import { usePanelStore } from '@/stores/usePanelStore';
import { useUiStore } from '@/stores/useUiStore';
import { resetPanels } from './testPanel';

const toast = vi.hoisted(() => vi.fn());
vi.mock('@/components/ui/toast', () => ({ toast }));

const writeText = vi.fn();
const openWebUrl = vi.spyOn(api, 'openWebUrl');

function show(text: string, folder = { projectId: 'p', sessionId: 'session', path: '/work' }) {
  const client = new QueryClient();
  client.setQueryData(['pull-requests', null], { projects: {
    p: { account: 'dev', repository: 'Me/App', pulls: [{ number: 5, isDraft: true }], recentPulls: [{ number: 4, state: 'MERGED' }] },
    broken: { account: 'dev', repository: 'me/broken', error: 'No access', pulls: [] },
  } });
  render(
    <QueryClientProvider client={client}>
      <SessionFolder.Provider value={folder}><Markdown text={text} sessionId="session" openFile={() => {}} /></SessionFolder.Provider>
    </QueryClientProvider>,
  );
}

const menu = (link: string) => {
  fireEvent.contextMenu(screen.getByText(link));
  return screen.getAllByRole('menuitem').map((item) => item.textContent);
};

beforeEach(() => {
  vi.stubGlobal('isTauri', true);
  vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText: writeText.mockReset().mockResolvedValue(undefined) } });
  openWebUrl.mockReset().mockResolvedValue(undefined);
  vi.spyOn(api, 'sessionFileExists').mockResolvedValue(true);
  useUiStore.setState({ screen: 'projects', githubAccount: null, pullToOpen: null, issueToOpen: null });
  toast.mockClear();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  resetPanels();
});

it('opens a pull request or an issue of a project in the app, and says how the pull request is', () => {
  show('[old](https://github.com/me/app/pull/4) [new](https://github.com/me/app/pull/5) [bug](https://github.com/me/app/issues/6/)');
  expect(screen.getByRole('link', { name: 'old · Merged' })).toBeTruthy();
  expect(screen.getByRole('link', { name: 'new · Draft' })).toBeTruthy();
  expect(fireEvent.click(screen.getByRole('link', { name: 'old · Merged' }))).toBe(false);
  expect(useUiStore.getState()).toMatchObject({ screen: 'pull-requests', pullToOpen: { account: 'dev', repository: 'Me/App', number: 4 } });
  fireEvent.click(screen.getByRole('link', { name: 'bug' }));
  expect(useUiStore.getState()).toMatchObject({ screen: 'issue-mentions', issueToOpen: { account: 'dev', repository: 'Me/App', number: 6 } });
  expect(openWebUrl).not.toHaveBeenCalled();
});

it('leaves to the browser what the app cannot show, and any link with Cmd', () => {
  show('[other](https://github.com/you/lib/pull/1) [broken](https://github.com/me/broken/pull/1) [comment](https://github.com/me/app/pull/4#issuecomment-1) [known](https://github.com/me/app/pull/4)');
  for (const name of ['other', 'broken', 'comment']) fireEvent.click(screen.getByRole('link', { name }));
  fireEvent.click(screen.getByRole('link', { name: 'known · Merged' }), { metaKey: true });
  expect(openWebUrl.mock.calls.flat()).toEqual([
    'https://github.com/you/lib/pull/1', 'https://github.com/me/broken/pull/1',
    'https://github.com/me/app/pull/4#issuecomment-1', 'https://github.com/me/app/pull/4',
  ]);
  expect(useUiStore.getState().screen).toBe('projects');
});

it('offers both places and the address in the menu of a link', () => {
  show('[known](https://github.com/me/app/pull/4) [other](https://github.com/you/lib/pull/1)');
  expect(menu('other')).toEqual(['Open on GitHub', 'Copy link']);
  fireEvent.click(screen.getByRole('menuitem', { name: 'Copy link' }));
  expect(writeText).toHaveBeenCalledWith('https://github.com/you/lib/pull/1');
  expect(menu('known')).toEqual(['Open in Herdsman', 'Open on GitHub', 'Copy link']);
});

it('copies the whole path of a file and opens its uncommitted changes', async () => {
  const status = vi.spyOn(api, 'gitIndexStatus').mockResolvedValue({
    staged: [{ path: 'src/a.ts', status: 'M', original: null }], unstaged: [], conflicts: [],
  } as never);
  show('`src/a.ts` `/work/src/b.ts` `/elsewhere/c.ts`');
  await screen.findByRole('link', { name: 'src/a.ts' });
  expect(menu('src/a.ts')).toContain('Open changes');
  fireEvent.click(screen.getByRole('menuitem', { name: 'Copy path' }));
  expect(writeText).toHaveBeenCalledWith('/work/src/a.ts');

  menu('src/a.ts');
  fireEvent.click(screen.getByRole('menuitem', { name: 'Open changes' }));
  await vi.waitFor(() => expect(usePanelStore.getState().panels.session).toMatchObject({
    active: 'diff', tabs: [{ kind: 'diff', scope: { kind: 'uncommitted' }, target: { path: 'src/a.ts', area: 'staged' } }],
  }));
  menu('/work/src/b.ts');
  fireEvent.click(screen.getByRole('menuitem', { name: 'Open changes' }));
  await vi.waitFor(() => expect(toast).toHaveBeenCalledWith('This file has no uncommitted changes.'));
  expect(status).toHaveBeenCalledTimes(2);
  expect(menu('/elsewhere/c.ts')).not.toContain('Open changes');
});
