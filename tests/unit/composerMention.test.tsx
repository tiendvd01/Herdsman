// Typing @ in the composer suggests workspace files and inserts @path.
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Provider as TooltipProvider } from '@radix-ui/react-tooltip';
import type { Session } from '@/lib/types';

vi.mock('@/lib/api', () => ({
  api: {
    sessionCreate: vi.fn(),
    sessionSideQuestion: vi.fn(async () => 'The config is quartz.toml.'),
    sessionFork: vi.fn(),
    sessionPromptQueue: vi.fn(),
    sessionPrompt: vi.fn(async () => undefined),
    sessionInterrupt: vi.fn(async () => undefined),
    projectFilesSearch: vi.fn(async () => [
      { name: 'main.ts', path: 'src/main.ts', directory: false },
      { name: 'lib', path: 'src/lib', directory: true },
      { name: 'secret.env', path: 'secret.env', directory: false, ignored: true },
    ]),
    sessionListCommands: vi.fn(async () => ({
      commands: [
        { name: 'herdsman-project:delivery', description: 'Open a delivery session', argument_hint: '', builtin: false, plugin: 'herdsman-project' },
        { name: 'review', description: 'Review changes', argument_hint: '', builtin: true },
        // Older agents send no `plugin` field.
        { name: 'herdsman-project:devflow', description: '(herdsman-project) Run devflow', argument_hint: '', builtin: false },
      ],
    })),
  },
  errMsg: (e: unknown) => String(e),
  errCode: () => undefined,
}));
vi.mock('@/components/conversation/MessageList', () => ({ COLUMN: '' }));
vi.mock('@/components/composer/ModeSwitcher', () => ({ ModeSwitcher: () => null }));
vi.mock('@/components/composer/ModelSwitcher', () => ({ ModelSwitcher: () => null, useModelList: () => ({}) }));
vi.mock('@/components/composer/ReasoningSwitcher', () => ({ ReasoningSwitcher: () => null }));

import { api } from '@/lib/api';
import { Composer } from '@/components/composer/Composer';

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
});

const session: Session = {
  id: 's1',
  workspace_id: 'w1',
  engine: 'claude',
  hc_terminal: 't1',
  title: null,
  status: 'idle',
  permission_mode: 'ask',
  model: null,
  engine_session_id: null,
  last_seen_seq: 0,
  pinned_tab: true,
  created_at: 0,
  updated_at: 0,
  ended_at: null,
};

function renderComposer(status: Session['status'] = 'idle', current = session) {
  const qc = new QueryClient();
  return render(
    <QueryClientProvider client={qc}>
      <TooltipProvider>
        <Composer session={current} status={status} mode="ask" disabled={false} projectId="p1" />
      </TooltipProvider>
    </QueryClientProvider>,
  );
}

describe('@ file mentions', () => {
  it('suggests files and inserts the picked path', async () => {
    renderComposer();
    const box = screen.getByRole('textbox') as HTMLTextAreaElement;
    fireEvent.change(box, { target: { value: 'look at @mai', selectionStart: 12 } });
    const listbox = await screen.findByRole('listbox', { name: 'File mentions' });
    expect(api.projectFilesSearch).toHaveBeenCalledWith('p1', 'mai', 'w1', true);
    expect(within(listbox).queryByText('secret.env')).toBeNull();
    fireEvent.keyDown(box, { key: 'Enter' });
    await waitFor(() => expect(box.value).toBe('look at @src/main.ts '));
    expect(api.sessionPromptQueue).not.toHaveBeenCalled();
  });

  it('keeps the menu open after picking a folder', async () => {
    renderComposer();
    const box = screen.getByRole('textbox') as HTMLTextAreaElement;
    fireEvent.change(box, { target: { value: '@', selectionStart: 1 } });
    fireEvent.click(await screen.findByRole('option', { name: /lib/ }));
    await waitFor(() => expect(box.value).toBe('@src/lib/'));
  });

  it('keeps the end of a long draft in view when the menu opens, but not a caret earlier in the text', async () => {
    renderComposer();
    const box = screen.getByRole('textbox') as HTMLTextAreaElement;
    act(() => box.focus());
    Object.defineProperty(box, 'scrollHeight', { configurable: true, value: 500 });
    const lines = 'line\n'.repeat(12);
    fireEvent.change(box, { target: { value: `${lines}see @ma`, selectionStart: lines.length + 7 } });
    await screen.findByRole('listbox', { name: 'File mentions' });
    expect(box.scrollTop).toBe(500);

    fireEvent.keyDown(box, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('listbox', { name: 'File mentions' })).toBeNull());
    box.scrollTop = 0;
    fireEvent.change(box, { target: { value: `see @ma\n${lines}`, selectionStart: 7, selectionEnd: 7 } });
    await screen.findByRole('listbox', { name: 'File mentions' });
    expect(box.scrollTop).toBe(0);
  });

  it('ignores @ inside a word and closes on Escape', async () => {
    renderComposer();
    const box = screen.getByRole('textbox') as HTMLTextAreaElement;
    fireEvent.change(box, { target: { value: 'me@mail', selectionStart: 7 } });
    expect(screen.queryByRole('listbox', { name: 'File mentions' })).toBeNull();
    fireEvent.change(box, { target: { value: '@ma', selectionStart: 3 } });
    await screen.findByRole('listbox', { name: 'File mentions' });
    fireEvent.keyDown(box, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('listbox', { name: 'File mentions' })).toBeNull());
    expect(box.value).toBe('@ma');
  });
});
