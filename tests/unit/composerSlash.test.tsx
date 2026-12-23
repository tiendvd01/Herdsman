// Herdsman project skills appear in the slash menu under their short name.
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
import { useUiStore } from '@/stores/useUiStore';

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
        <Composer session={current} status={status} mode="ask" disabled={false} />
      </TooltipProvider>
    </QueryClientProvider>,
  );
}

describe('slash menu with project skills', () => {
  it('matches a Herdsman skill by its short name and inserts the full command', async () => {
    renderComposer();
    const box = screen.getByRole('textbox') as HTMLTextAreaElement;
    fireEvent.change(box, { target: { value: '/deliv' } });
    const option = await screen.findByRole('option', { name: /\/delivery/ });
    expect(option.textContent).toContain('Herdsman');
    expect(option.textContent).not.toContain('herdsman-project:');
    fireEvent.keyDown(box, { key: 'Enter' });
    await waitFor(() => expect(box.value).toBe('/herdsman-project:delivery '));
    expect(api.sessionPrompt).not.toHaveBeenCalled();
  });

  it('still matches the full namespaced name', async () => {
    renderComposer();
    const box = screen.getByRole('textbox');
    fireEvent.change(box, { target: { value: '/herdsman-project:d' } });
    expect(await screen.findByRole('option', { name: /\/delivery/ })).toBeTruthy();
    expect(screen.queryByRole('option', { name: /review/ })).toBeNull();
  });

  it('matches skills from an older agent that sends no plugin field', async () => {
    renderComposer();
    const box = screen.getByRole('textbox');
    fireEvent.change(box, { target: { value: '/devf' } });
    const option = await screen.findByRole('option', { name: /\/devflow/ });
    expect(option.textContent).toContain('Herdsman');
    expect(option.textContent).toContain('Run devflow');
    expect(option.textContent).not.toContain('(herdsman-project)');
  });
});

describe('commands picked from the button', () => {
  function openMenu(id: string, draft = '') {
    renderComposer('idle', { ...session, id });
    const box = screen.getByRole('textbox') as HTMLTextAreaElement;
    if (draft) fireEvent.change(box, { target: { value: draft } });
    fireEvent.click(screen.getByRole('button', { name: 'Slash commands' }));
    return box;
  }

  it.each([
    ['button-draft', 'fix the login bug', '/review fix the login bug'],
    ['button-empty', '', '/review '],
  ])('puts the command before the draft and the caret after the command (%s)', async (id, draft, expected) => {
    const box = openMenu(id, draft);
    fireEvent.click(await screen.findByRole('option', { name: /\/review/ }));
    expect(box.value).toBe(expected);
    await act(() => new Promise((resolve) => requestAnimationFrame(resolve)));
    expect(document.activeElement).toBe(box);
    expect([box.selectionStart, box.selectionEnd]).toEqual([8, 8]);
  });

  it('completes a typed /rev to /review without keeping the typed text', async () => {
    const box = openMenu('button-typed');
    fireEvent.change(box, { target: { value: '/rev' } });
    fireEvent.click(await screen.findByRole('option', { name: /\/review/ }));
    expect(box.value).toBe('/review ');
  });

  it.each(['/clear', '/fork'])('replaces the draft with %s', async (cmd) => {
    const box = openMenu(`button${cmd.replace('/', '-')}`, 'fix the login bug');
    fireEvent.click(await screen.findByRole('option', { name: new RegExp(cmd) }));
    expect(box.value).toBe(`${cmd} `);
  });
});

describe('Claude session commands', () => {
  it.each(['Escape', 'Close'])('shows a side question over the chat and dismisses it with %s', async (dismiss) => {
    const current = { ...session, id: 'side-question' };
    renderComposer('working', current);
    const box = screen.getByRole('textbox') as HTMLTextAreaElement;
    fireEvent.change(box, { target: { value: '/bt' } });
    fireEvent.click(await screen.findByRole('option', { name: /\/btw/ }));
    fireEvent.change(box, { target: { value: '/btw Which config?' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    const overlay = await screen.findByRole('dialog', { name: 'Side question' });
    const response = within(overlay).getByRole('region', { name: 'Side question response' });
    expect(await within(response).findByText('The config is quartz.toml.')).toBeTruthy();
    expect(api.sessionSideQuestion).toHaveBeenCalledWith(current.id, 'Which config?');
    expect(api.sessionPromptQueue).not.toHaveBeenCalled();
    if (dismiss === 'Escape') fireEvent.keyDown(response, { key: 'Escape' });
    else fireEvent.click(within(overlay).getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Side question' })).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(box));
    expect(api.sessionInterrupt).not.toHaveBeenCalled();
  });

  it('keeps earlier side questions, reopens them with a bare /btw, and can be resized', async () => {
    const current = { ...session, id: 'side-question-history' };
    renderComposer('working', current);
    const box = screen.getByRole('textbox') as HTMLTextAreaElement;
    vi.mocked(api.sessionSideQuestion).mockResolvedValueOnce('First answer.').mockResolvedValueOnce('Second answer.');
    fireEvent.change(box, { target: { value: '/btw First?' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    let overlay = await screen.findByRole('dialog', { name: 'Side question' });
    await within(overlay).findByText('First answer.');
    fireEvent.click(within(overlay).getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Side question' })).toBeNull());
    fireEvent.change(box, { target: { value: '/btw Second?' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    overlay = await screen.findByRole('dialog', { name: 'Side question' });
    await within(overlay).findByText('Second answer.');
    expect(within(overlay).getByText('First?')).toBeTruthy();
    expect(within(overlay).getByText('First answer.')).toBeTruthy();
    expect(within(overlay).getByRole('separator', { name: 'Resize side question' })).toBeTruthy();
    fireEvent.click(within(overlay).getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Side question' })).toBeNull());
    fireEvent.change(box, { target: { value: '/btw' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    overlay = await screen.findByRole('dialog', { name: 'Side question' });
    expect(within(overlay).getByText('Second answer.')).toBeTruthy();
    expect(api.sessionSideQuestion).toHaveBeenLastCalledWith(current.id, 'Second?');
  });

  it.each([
    ['working Claude', 'working', 'claude'],
    ['idle Codex', 'idle', 'codex'],
  ] as const)('does not offer fork for %s', async (_name, status, engine) => {
    renderComposer(status, { ...session, id: 'fork-unavailable', engine });
    const box = screen.getByRole('textbox');
    fireEvent.change(box, { target: { value: '/' } });
    await screen.findByRole('option', { name: /clear/ });
    expect(screen.queryByRole('option', { name: /\/fork/ })).toBeNull();
  });

  it('routes fork to the session API once and rejects fork arguments', async () => {
    const current = { ...session, id: 'fork-source' };
    vi.mocked(api.sessionFork).mockResolvedValueOnce({ ...current, id: 'fork-result' });
    renderComposer('idle', current);
    const box = screen.getByRole('textbox') as HTMLTextAreaElement;
    fireEvent.change(box, { target: { value: '/fork invalid' } });
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(api.sessionFork).not.toHaveBeenCalled();
    fireEvent.change(box, { target: { value: '/fork ' } });
    fireEvent.keyDown(box, { key: 'Enter' });
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(api.sessionFork).toHaveBeenCalledExactlyOnceWith(current.id, expect.any(String));
    await waitFor(() => expect(box.value).toBe(''));
  });

  it('forks an answered side question into a new session with an unsent draft', async () => {
    const source = { ...session, id: 'side-fork-source', workspace_id: 'side-fork-workspace' };
    const next = { ...source, id: 'side-fork-result' };
    const { workspaceId, sessionByWorkspace, tempTabs } = useUiStore.getState();
    useUiStore.setState({ workspaceId: source.workspace_id, sessionByWorkspace: { [source.workspace_id]: source.id } });
    vi.mocked(api.sessionFork).mockClear().mockResolvedValueOnce(next);
    try {
      const view = renderComposer('idle', source);
      const box = screen.getByRole('textbox') as HTMLTextAreaElement;
      fireEvent.change(box, { target: { value: '/btw Which config?' } });
      fireEvent.click(screen.getByRole('button', { name: 'Send' }));
      const fork = await screen.findByRole('button', { name: 'Fork to new session' });
      fireEvent.click(fork);
      fireEvent.click(fork);
      await waitFor(() => expect(useUiStore.getState().sessionByWorkspace[source.workspace_id]).toBe(next.id));
      expect(api.sessionFork).toHaveBeenCalledExactlyOnceWith(source.id, expect.any(String));
      expect(api.sessionPromptQueue).not.toHaveBeenCalled();
      expect(api.sessionPrompt).not.toHaveBeenCalled();
      view.unmount();
      renderComposer('idle', next);
      expect((screen.getByRole('textbox') as HTMLTextAreaElement).value).toBe(
        "Side question:\nWhich config?\n\nClaude's answer:\nThe config is quartz.toml.",
      );
    } finally {
      useUiStore.setState({ workspaceId, sessionByWorkspace, tempTabs });
    }
  });
});
