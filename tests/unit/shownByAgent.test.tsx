import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { mockConvertFileSrc } from '@tauri-apps/api/mocks';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { MessageList } from '@/components/conversation/MessageList';
import { TooltipProvider } from '@/components/ui/tooltip';
import { openFindInView } from '@/lib/findInView';
import type { AgentEvent } from '@/lib/types';
import { useSessionStore } from '@/stores/useSessionStore';

// From the last run of the app, before the modules load.
const hung = vi.hoisted(() => {
  const page = `01jg0000000000000000000000.${'0b'.repeat(16)}`;
  localStorage.setItem(`herdsman-page-loading:${page}`, '1');
  return page;
});

const store = useSessionStore.getState();
const sessionId = 'shown';
const page = `01jg0000000000000000000000.${'0a'.repeat(16)}`;
const events = (...list: Record<string, unknown>[]) => list.map((event, index) => ({ seq: index + 1, ts: index + 1, ...event }) as AgentEvent);
const user = { type: 'user_message', text: 'Go', source: 'app' };
const say = (message_id: string, text: string) => ({ type: 'assistant_message', message_id, blocks: [{ kind: 'text', text }] });
const call = (tool_use_id: string, tool: string, input: unknown) => ({ type: 'tool_use', tool_use_id, tool, input });
const result = (tool_use_id: string, content: string, is_error = false) => ({ type: 'tool_result', tool_use_id, content, is_error });
const end = { type: 'turn_end', interrupted: false, duration_ms: 1000 };
const show = () => render(
  <QueryClientProvider client={new QueryClient()}>
    <TooltipProvider><MessageList sessionId={sessionId} working={false} agentName="Claude" /></TooltipProvider>
  </QueryClientProvider>,
);

beforeEach(() => {
  mockConvertFileSrc('macos');
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) {
    return this.hasAttribute('data-index') ? 120 : 900;
  });
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(900);
});

afterEach(() => {
  vi.restoreAllMocks();
  cleanup();
  store.release(sessionId);
  localStorage.clear();
  Reflect.deleteProperty(navigator, 'userActivation');
});

it('keeps a message that the agent showed when the work of its turn is folded', () => {
  store.applyEvents(sessionId, events(
    user, say('a', 'I write the draft now.'),
    call('m', 'mcp__herdsman__show_message', { message: '# Draft\n\nHello **all**.' }), result('m', '{"shown":true}'),
    call('n', 'MCP', { name: 'herdsman/show_message', arguments: { message: 'Second draft' } }),
    call('x', 'mcp__herdsman__show_message', { message: 'Not shown' }), result('x', 'Herdsman is gone.', true),
    say('b', 'Done.'), end,
  ));
  show();
  expect(screen.getByRole('button', { name: /Worked for/ }).getAttribute('aria-expanded')).toBe('false');
  expect(screen.getByRole('heading', { name: 'Draft' })).toBeTruthy();
  expect(screen.getByText('Second draft')).toBeTruthy();
  expect(screen.getByText('Done.')).toBeTruthy();
  expect(screen.queryByText('I write the draft now.')).toBeNull();
  expect(screen.queryByText('Not shown')).toBeNull();
  // Its own actions, like a reply.
  expect(screen.getAllByRole('button', { name: 'Copy message' })).toHaveLength(4);

  act(() => { openFindInView(screen.getByRole('region', { name: 'Conversation' })); });
  fireEvent.change(screen.getByRole('searchbox', { name: 'Find in conversation' }), { target: { value: 'draft' } });
  expect(screen.getByText('1 of 3 matches')).toBeTruthy();
});

it('shows a page of the agent in a frame of its own and fits the frame to it', () => {
  store.applyEvents(sessionId, events(
    user, call('p', 'mcp__herdsman__show_page', { title: 'Two layouts', html: '<p>A</p>' }), result('p', `{"shown":true,"page":"${page}"}`), say('b', 'Done.'), end,
  ));
  show();
  const frame = screen.getByTitle<HTMLIFrameElement>('Two layouts');
  expect(frame.getAttribute('sandbox')).toBe('allow-scripts allow-forms');
  const [address, theme] = frame.src.split('#theme=');
  expect(address).toBe(`herdsman-page://localhost/${page}`);
  expect(JSON.parse(decodeURIComponent(theme))).toMatchObject({ 'color-scheme': 'light', '--background': expect.any(String), '--font-sans': expect.any(String) });

  const tell = (data: unknown, source = frame.contentWindow) => act(() => {
    window.dispatchEvent(new MessageEvent('message', { data, source }));
  });
  tell({ height: 321 });
  expect(frame.style.height).toBe('321px');
  tell({ height: 500 }, window);
  expect(frame.style.height).toBe('321px');
  tell({ height: 90_000 });
  expect(frame.style.height).toBe('4000px');

  const opened = vi.spyOn(window, 'open').mockReturnValue(null);
  const activation = { isActive: false };
  Object.defineProperty(navigator, 'userActivation', { configurable: true, value: activation });
  frame.focus();
  tell({ link: 'https://example.com/a' });
  activation.isActive = true;
  tell({ link: 'file:///etc/hosts' });
  expect(opened).not.toHaveBeenCalled();
  tell({ link: 'https://example.com/a' });
  expect(opened).toHaveBeenCalledTimes(1);
  screen.getByRole('button', { name: 'Open full screen' }).focus();
  tell({ link: 'https://example.com/b' });
  expect(opened).toHaveBeenCalledTimes(1);

  fireEvent.click(screen.getByRole('button', { name: 'Open full screen' }));
  const full = within(screen.getByRole('dialog', { name: 'Two layouts' })).getByTitle<HTMLIFrameElement>('Two layouts');
  tell({ escape: true }, full.contentWindow);
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('leaves a page that could not be shown among the steps', () => {
  store.applyEvents(sessionId, events(user, call('p', 'mcp__herdsman__show_page', { title: 'Two layouts' }), result('p', 'Give either html or path.', true)));
  show();
  expect(screen.queryByTitle('Two layouts')).toBeNull();
  expect(screen.getByRole('button', { name: /1 step/ })).toBeTruthy();
});

it('does not load a page again that hung the app, until the user wants it', () => {
  store.applyEvents(sessionId, events(user, call('p', 'mcp__herdsman__show_page', { title: 'Endless', html: '<script>for(;;);</script>' }), result('p', `{"page":"${hung}"}`)));
  show();
  expect(screen.queryByTitle('Endless')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Load page' }));
  expect(localStorage.getItem(`herdsman-page-loading:${hung}`)).toBe('1');
  fireEvent.load(screen.getByTitle('Endless'));
  expect(localStorage.getItem(`herdsman-page-loading:${hung}`)).toBeNull();
});
