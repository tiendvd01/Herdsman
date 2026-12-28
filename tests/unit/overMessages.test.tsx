// The conversation scrolls below the title line and the message box, so what it brings into view has to come clear of them.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { MessageList } from '@/components/conversation/MessageList';
import { OverMessages } from '@/components/conversation/MessageScroller';
import { openFindInView } from '@/lib/findInView';
import { useSessionStore } from '@/stores/useSessionStore';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(Range.prototype, 'getBoundingClientRect');
  useSessionStore.getState().release('codex');
});

it('tells the conversation how much of it the layers at its end cover', () => {
  let resize!: () => void;
  vi.stubGlobal('ResizeObserver', class { constructor(callback: () => void) { resize = callback; } observe() {} disconnect() {} });
  const height = vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(120);
  render(<div data-testid="chat"><OverMessages>Message box</OverMessages></div>);
  const below = () => screen.getByTestId('chat').style.getPropertyValue('--below');
  resize();
  expect(below()).toBe('120px');
  height.mockReturnValue(300);
  resize();
  expect(below()).toBe('300px');
});

it.each([
  ['below the message box', 250, 150],
  ['below the title line', 20, -80],
  ['in sight', 60, 0],
])('brings a match %s to the middle of what the user sees', (_, top, moved) => {
  vi.stubGlobal('CSS', { ...globalThis.CSS, highlights: new Map() });
  vi.stubGlobal('Highlight', Set);
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(360);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(360);
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 400, 360));
  Range.prototype.getBoundingClientRect = () => new DOMRect(0, top, 60, 16);
  useSessionStore.getState().applyEvents('codex', [{ type: 'user_message', seq: 1, ts: 1, text: 'A needle', source: 'app' }]);
  render(<MessageList sessionId="codex" working={false} agentName="Codex" />);
  const viewport = screen.getByRole('region', { name: 'Conversation' });
  // Open from 40 to 160.
  viewport.style.paddingTop = '40px';
  viewport.style.paddingBottom = '200px';
  act(() => { openFindInView(viewport); });
  const scrolled = vi.spyOn(viewport, 'scrollTop', 'set');
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'needle' } });
  expect(scrolled.mock.calls.map(([value]) => value)).toEqual(moved ? [moved] : []);
});
