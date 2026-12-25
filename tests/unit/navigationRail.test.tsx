import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { NavigationRail } from '@/components/layout/NavigationRail';
import { TooltipProvider } from '@/components/ui/tooltip';
import { useUiStore } from '@/stores/useUiStore';

const renderRail = (unread = 0) => render(<TooltipProvider><NavigationRail unread={unread} /></TooltipProvider>);
const names = (element: HTMLElement) => within(element).getAllByRole('button').map((button) => button.getAttribute('aria-label'));
const headings = () => ['Work', 'Agents', 'Monitor'].filter((label) => screen.queryByText(label));

beforeEach(() => useUiStore.setState({ screen: 'projects' }));
afterEach(cleanup);

it('shows the screens in three named groups, with Settings apart at the bottom', () => {
  renderRail();
  const groups = screen.getAllByRole('group');
  expect(groups.map((group) => group.getAttribute('aria-label'))).toEqual(['Work', 'Agents', 'Monitor']);
  expect(groups.map(names)).toEqual([
    ['Projects', 'Pull Requests', 'Issues', 'Notes'],
    ['Skills', 'MCP'],
    ['Dashboard', 'HC Terminals', 'Process Manager'],
  ]);
  const settings = screen.getByRole('button', { name: 'Settings' });
  expect(settings.closest('[role="group"]')).toBeNull();
  // Settings comes after every group and before the control that opens the rail.
  expect(names(screen.getByRole('navigation', { name: 'Views' })).slice(-2)).toEqual(['Settings', 'Expand navigation']);
});

it('separates the groups with lines while folded and names them while open', () => {
  const { container } = renderRail();
  const dividers = () => container.querySelectorAll('[data-slot="rail-divider"]').length;
  expect(headings()).toEqual([]);
  expect(dividers()).toBe(3);

  fireEvent.click(screen.getByRole('button', { name: 'Expand navigation' }));
  expect(headings()).toEqual(['Work', 'Agents', 'Monitor']);
  expect(dividers()).toBe(3);

  fireEvent.click(screen.getByRole('button', { name: 'Collapse navigation' }));
  expect(headings()).toEqual([]);
  expect(dividers()).toBe(3);
});

it('keeps the unread mark and the Settings shortcut', () => {
  renderRail(2);
  const work = screen.getByRole('group', { name: 'Work' });
  const pulls = within(work).getByRole('button', { name: 'Pull Requests, 2 unread' });
  expect(pulls.querySelector('[data-slot="unread-dot"]')).not.toBeNull();

  act(() => useUiStore.getState().setScreen('settings'));
  const settings = screen.getByRole('button', { name: 'Settings' });
  expect(settings.getAttribute('aria-current')).toBe('page');
  expect(settings.getAttribute('aria-keyshortcuts')).toBeTruthy();
});
