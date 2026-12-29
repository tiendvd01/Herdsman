import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { HcTerminals } from '@/components/layout/HcTerminals';

vi.mock('@/lib/api', () => {
  const project = (id: string, name: string) => ({ id, name, path: `/${id}`, sort: 0, created_at: 0, missing: false, color: 1 });
  const terminal = (address: string, project_id: string | null) => ({ address, project_id, kind: 'terminal', name: address, cwd: '/', parent: null, created_ms: 1 });
  return {
    api: {
      projectList: async () => [project('p1', 'Shop'), project('p2', 'Idle'), project('p3', 'Website')],
      hcTerminalList: async () => [terminal('t1', 'p1'), terminal('t2', null), terminal('t3', 'p3'), terminal('t4', 'closed'), terminal('t5', 'p1')],
    },
    errMsg: String,
  };
});

it('shows the terminals of each open project in the order of the tabs, then the others', async () => {
  localStorage.setItem('herdsman.navigation-order:projects', JSON.stringify(['p3', 'p2', 'p1']));
  render(<QueryClientProvider client={new QueryClient()}><HcTerminals /></QueryClientProvider>);
  await screen.findByRole('heading', { name: /Website/ });
  const groups = screen.getAllByRole('list').map((list) => within(list).getAllByRole('listitem').map((row) => row.querySelector('span')!.textContent));
  expect(groups).toEqual([['t3'], ['t1', 't5'], ['t2', 't4']]);
  expect(screen.getAllByRole('heading', { level: 2 }).map(({ textContent }) => textContent)).toEqual(['WWebsite1', 'SShop2', 'Other terminals2']);

  // A folded card keeps its head with the count.
  const shop = within(screen.getByRole('region', { name: 'Shop' }));
  fireEvent.click(shop.getByRole('button', { name: /Shop/, expanded: true }));
  expect(shop.queryByRole('list')).toBeNull();
  expect(screen.getAllByRole('list')).toHaveLength(2);
  fireEvent.click(shop.getByRole('button', { name: /Shop/, expanded: false }));
  expect(shop.getAllByRole('listitem')).toHaveLength(2);
});
