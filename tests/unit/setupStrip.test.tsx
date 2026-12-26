import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { SetupStrip } from '@/components/conversation/SetupStrip';
import { api } from '@/lib/api';
import { usePanelStore } from '@/stores/usePanelStore';
import { useUiStore } from '@/stores/useUiStore';
import { testSession } from './testSession';

vi.mock('@/lib/api', () => ({ api: { folderTerminalList: vi.fn() }, errMsg: String }));

const session = testSession({ id: 's1', project_id: 'p1', work_dir: '/worktrees/login', worktree: true, branch: 'fix/login' });
const setup = (address: string, name: string, exit?: string) => ({ address, state: 'live', labels: {
  'herdsman.action': name, 'herdsman.action_name': name, 'herdsman.setup': '1', ...(exit && { 'herdsman.exit': exit }),
} });

function show(values = session) {
  render(<QueryClientProvider client={new QueryClient()}><SetupStrip session={values} visible /></QueryClientProvider>);
}

beforeEach(() => {
  vi.clearAllMocks();
  usePanelStore.setState({ panels: {} });
  useUiStore.setState({ terminalNames: {}, selectedTerminals: {}, rightOpen: false });
});

it('shows the actions that prepare the worktree and those that failed, with their terminals', async () => {
  const byHand = setup('t5', 'Tests');
  vi.mocked(api.folderTerminalList).mockResolvedValue([
    setup('t1', 'Install'), setup('t2', 'Index', '7'), setup('t3', 'Copy', '0'), setup('t4', 'Stopped', '130'),
    { ...byHand, labels: { ...byHand.labels, 'herdsman.setup': '' } }, { address: 't6', state: 'live' },
  ]);
  show();
  const rows = within(await screen.findByRole('region', { name: 'Worktree setup' })).getAllByRole('listitem');
  expect(rows.map((row) => row.textContent)).toEqual([
    'Install prepares the worktree Show terminal', 'Index failed with exit code 7 Show terminal',
  ]);
  fireEvent.click(within(rows[1]).getByRole('button', { name: 'Show terminal' }));
  expect(useUiStore.getState()).toMatchObject({ rightOpen: true, selectedTerminals: { '/worktrees/login': 't2' } });
  expect(usePanelStore.getState().panels.s1?.terminal).toBeTruthy();
});

it.each([
  ['in the project folder', { worktree: false }], ['that is closed', { listed: false }], ['whose folder is gone', { folder_missing: true }],
])('asks for no terminals in a session %s', (_, values) => {
  show({ ...session, ...values });
  expect(api.folderTerminalList).not.toHaveBeenCalled();
});
