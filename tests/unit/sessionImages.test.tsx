import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Markdown } from '@/components/conversation/Markdown';
import { MessageList } from '@/components/conversation/MessageList';
import { TooltipProvider } from '@/components/ui/tooltip';
import type { AgentEvent } from '@/lib/types';
import { useSessionStore } from '@/stores/useSessionStore';

const calls = vi.hoisted(() => ({ sessionFileImage: vi.fn(), sessionToolContent: vi.fn(), sessionFileExists: vi.fn() }));
vi.mock('@/lib/api', async (original) => {
  const module = await original<typeof import('@/lib/api')>();
  return { ...module, api: { ...module.api, ...calls } };
});

const sessionId = 'images';
const store = useSessionStore.getState();
const wrap = (children: React.ReactNode) => render(
  <QueryClientProvider client={new QueryClient()}><TooltipProvider>{children}</TooltipProvider></QueryClientProvider>,
);

beforeEach(() => {
  URL.createObjectURL = vi.fn(() => 'blob:picture');
  URL.revokeObjectURL = vi.fn();
  calls.sessionFileImage.mockReset().mockResolvedValue(new ArrayBuffer(3));
  calls.sessionToolContent.mockReset();
  calls.sessionFileExists.mockReset().mockResolvedValue(true);
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) {
    return this.hasAttribute('data-index') ? 120 : 900;
  });
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(900);
});

afterEach(() => {
  vi.restoreAllMocks();
  cleanup();
  store.release(sessionId);
});

it('shows a picture that a reply names by its path, and says when there is none', async () => {
  calls.sessionFileImage.mockImplementation(async (_, path: string) => {
    if (path.endsWith('gone.png')) throw new Error('missing');
    return new ArrayBuffer(3);
  });
  wrap(<Markdown sessionId={sessionId} text={'![After](</Users/dev/my shots/after.png>)\n\n![](/tmp/gone.png)\n\n![Web](https://example.com/a.png)'} />);
  const picture = await screen.findByRole('button', { name: 'View After' });
  expect(picture.querySelector('img')?.getAttribute('src')).toBe('blob:picture');
  expect(calls.sessionFileImage).toHaveBeenCalledWith(sessionId, '/Users/dev/my shots/after.png');
  expect(await screen.findByText(/gone\.png: Image unavailable/)).toBeTruthy();
  expect(screen.getByRole('link', { name: 'Web' }).getAttribute('href')).toBe('https://example.com/a.png');
});

it('asks for no file where there is no session, such as in a note', () => {
  wrap(<Markdown text="![After](/tmp/after.png)" />);
  expect(screen.getByRole('img', { name: 'After' })).toBeTruthy();
  expect(calls.sessionFileImage).not.toHaveBeenCalled();
});

it('shows what the agent looked at below its steps, without opening them', async () => {
  const image = { kind: 'image', media_type: 'image/png', data_b64: 'c21hbGw=' };
  const stored = new TextEncoder().encode(JSON.stringify([{ ...image, data_b64: 'bGFyZ2U=' }, { kind: 'text', text: 'note' }]));
  calls.sessionToolContent.mockResolvedValue(stored.buffer);
  const use = (id: string, tool: string, input: object) => ({ type: 'tool_use', tool_use_id: id, tool, input });
  const result = (id: string, fields: object) => ({ type: 'tool_result', tool_use_id: id, is_error: false, ...fields });
  store.applyEvents(sessionId, [
    { type: 'user_message', text: 'Look', source: 'app' },
    use('a', 'Read', { file_path: '/p/before.png' }), result('a', { content: '[image]', parts: [image] }),
    use('b', 'Read', { file_path: '/p/after.png' }), result('b', { content: '[image]', content_ref: { id: 'b'.repeat(32), bytes: stored.byteLength } }),
    use('c', 'View image', { path: '/p/codex.png' }), result('c', { content: '' }),
    use('d', 'Read', { file_path: '/p/a.ts' }), result('d', { content: 'code', content_ref: { id: 'd'.repeat(32), bytes: 9 } }),
    use('e', 'Read', { file_path: '/p/bad.png' }), result('e', { content: '[image]', parts: [image], is_error: true }),
  ].map((event, index) => ({ seq: index + 1, ts: index + 1, ...event }) as AgentEvent));
  wrap(<MessageList sessionId={sessionId} working agentName="Claude" />);
  const group = screen.getByRole('group', { name: 'Images the agent looked at' });
  await waitFor(() => expect(within(group).getAllByRole('button').map((button) => button.getAttribute('aria-label')))
    .toEqual(['View before.png', 'View after.png', 'View codex.png']));
  expect(within(group).getByRole('button', { name: 'View after.png' }).querySelector('img')?.src).toBe('data:image/png;base64,bGFyZ2U=');
  expect(calls.sessionToolContent).toHaveBeenCalledTimes(1);

  fireEvent.click(within(group).getByRole('button', { name: 'View before.png' }));
  expect(within(await screen.findByRole('dialog')).getByRole('img', { name: 'before.png' })).toBeTruthy();
});
