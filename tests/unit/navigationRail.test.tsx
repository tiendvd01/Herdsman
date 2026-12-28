import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { NavigationRail } from '@/components/layout/NavigationRail';
import { TooltipProvider } from '@/components/ui/tooltip';
import { KEY_STEP, RAIL } from '@/lib/layout';
import { useUiStore } from '@/stores/useUiStore';

const renderRail = (unread = 0, notesDue = 0) => render(<TooltipProvider><NavigationRail unread={unread} notesDue={notesDue} /></TooltipProvider>);
const names = (element: HTMLElement) => within(element).getAllByRole('button').map((button) => button.getAttribute('aria-label'));
const headings = () => ['Work', 'Agents', 'Monitor'].filter((label) => screen.queryByText(label));

beforeEach(() => useUiStore.setState({ screen: 'projects', railOpen: true }));
afterEach(cleanup);

it('shows the screens in three named groups, with Settings apart at the bottom', () => {
  renderRail();
  const groups = screen.getAllByRole('group');
  expect(groups.map((group) => group.getAttribute('aria-label'))).toEqual(['Work', 'Agents', 'Monitor']);
  expect(groups.map(names)).toEqual([
    ['Projects', 'Pull Requests', 'Issues', 'Notes'],
    ['Skills', 'MCP', 'Memory'],
    ['Dashboard', 'HC Terminals', 'Resources'],
  ]);
  const settings = screen.getByRole('button', { name: 'Settings' });
  expect(settings.closest('[role="group"]')).toBeNull();
  // Settings comes after every group and before the control that opens the rail.
  expect(names(screen.getByRole('navigation', { name: 'Views' })).slice(-2)).toEqual(['Settings', 'Collapse navigation']);
});

it('names the groups while open, and separates them with lines while folded', () => {
  const { container } = renderRail();
  const dividers = () => container.querySelectorAll('[data-slot="rail-divider"]').length;
  expect(headings()).toEqual(['Work', 'Agents', 'Monitor']);
  expect(dividers()).toBe(0);

  fireEvent.click(screen.getByRole('button', { name: 'Collapse navigation' }));
  expect(headings()).toEqual([]);
  expect(dividers()).toBe(2);

  fireEvent.click(screen.getByRole('button', { name: 'Expand navigation' }));
  expect(headings()).toEqual(['Work', 'Agents', 'Monitor']);
  expect(dividers()).toBe(0);
});

it('shows the app icon and the name, and only the icon while folded', () => {
  renderRail();
  expect(screen.getByRole('img', { name: 'Herdsman' })).toBeTruthy();
  expect(screen.getByText('Herdsman')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Collapse navigation' }));
  expect(screen.getByRole('img', { name: 'Herdsman' })).toBeTruthy();
  expect(screen.queryByText('Herdsman')).toBeNull();
});

it('shows how much is unread, as a dot while folded, and keeps the Settings shortcut', () => {
  renderRail(2, 3);
  const work = screen.getByRole('group', { name: 'Work' });
  expect(within(within(work).getByRole('button', { name: 'Notes, 3 to review' })).getByText('3')).toBeTruthy();
  const pulls = within(work).getByRole('button', { name: 'Pull Requests, 2 unread' });
  expect(within(pulls).getByText('2')).toBeTruthy();
  expect(pulls.querySelector('[data-slot="unread-dot"]')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Collapse navigation' }));
  expect(within(pulls).queryByText('2')).toBeNull();
  expect(pulls.querySelector('[data-slot="unread-dot"]')).not.toBeNull();

  const settings = screen.getByRole('button', { name: 'Settings' });
  expect(settings.getAttribute('aria-keyshortcuts')).toBeTruthy();
  fireEvent.click(settings);
  expect(useUiStore.getState()).toMatchObject({ settingsOpen: true, screen: 'projects' });
});

it('lets the user resize the open rail', () => {
  useUiStore.setState({ railWidth: RAIL.def });
  renderRail();
  const handle = screen.getByRole('separator', { name: 'Resize navigation' });
  fireEvent.keyDown(handle, { key: 'ArrowRight' });
  expect(useUiStore.getState().railWidth).toBe(RAIL.def + KEY_STEP);
  fireEvent.keyDown(handle, { key: 'End' });
  expect(useUiStore.getState().railWidth).toBe(RAIL.max);
  fireEvent.doubleClick(handle);
  expect(useUiStore.getState().railWidth).toBe(RAIL.def);

  fireEvent.click(screen.getByRole('button', { name: 'Collapse navigation' }));
  expect(screen.queryByRole('separator', { name: 'Resize navigation' })).toBeNull();
});
