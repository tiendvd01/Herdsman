// Settings → Providers: the list with the state of each provider, its settings and models, and the dialogs to add, sign in and remove.
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { TooltipProvider } from '@/components/ui/tooltip';
import type { ModelList, Provider, ProviderStatus } from '@/lib/types';
import { testProvider, testProviders } from './testSession';

vi.mock('@/lib/api', () => ({
  api: {
    providerList: vi.fn(),
    providerStatus: vi.fn(),
    providerChange: vi.fn(),
    providerAdd: vi.fn(),
    providerRemove: vi.fn(),
    providerSignIn: vi.fn(),
    providerUpdate: vi.fn(),
    floatingTerminalStop: vi.fn(async () => {}),
    modelCatalog: vi.fn(),
  },
  errMsg: (error: unknown) => (error as { message?: string })?.message ?? String(error),
}));
vi.mock('@/components/ui/toast', () => ({ toast: vi.fn() }));
vi.mock('@tauri-apps/plugin-dialog', () => ({ open: vi.fn() }));
// A button stands for the terminal: it ends the CLI.
vi.mock('@/components/terminal/TerminalView', () => ({
  default: ({ address, onCloseWindow }: { address: string; onCloseWindow: () => Promise<void> }) => (
    <button type="button" onClick={() => void onCloseWindow()}>End {address}</button>
  ),
}));

import { api } from '@/lib/api';
import { toast } from '@/components/ui/toast';
import { ProvidersSettingsSection } from '@/components/settings/ProvidersSettingsSection';
import { useProviderStore } from '@/stores/useProviderStore';

const status = (values: Partial<ProviderStatus> = {}): ProviderStatus => ({
  binary: '/bin/claude', managed: false, home: '/home/.claude', version: '2.1.0', newest: '2.1.0',
  signed_in: true, account: 'me@example.com', plan: 'Max', method: 'subscription', problem: null, ...values,
});
const MODELS: ModelList = {
  models: [
    { value: 'opus', display_name: 'Opus', description: '' },
    { value: 'sonnet', display_name: 'Sonnet', description: '' },
    { value: 'haiku', display_name: 'Haiku', description: '', resolved_model: 'claude-haiku-5' },
  ],
  current: null,
  default_model: 'opus',
};

let providers: Provider[];
/** An error is what the backend refuses with. */
let states: Record<string, ProviderStatus | { code: string; message: string }>;

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.scrollIntoView ??= () => {};
});

beforeEach(() => {
  vi.clearAllMocks();
  providers = testProviders([testProvider({ models: { hidden: ['sonnet'], favorites: ['haiku'], order: [], custom: ['glm-5'] } })]);
  states = {
    claude: status(),
    personal: status({ home: '/home/.claude-personal', signed_in: false, account: null, plan: null, method: null }),
    codex: status({ binary: '/bin/codex', home: '/home/.codex', version: '0.178.0', newest: '0.178.0', plan: 'Plus' }),
  };
  useProviderStore.setState({ providers: structuredClone(providers) });
  vi.mocked(api.providerList).mockImplementation(async () => structuredClone(providers));
  vi.mocked(api.providerStatus).mockImplementation(async (id) => {
    const state = states[id];
    if ('code' in state) throw state;
    return { ...state };
  });
  // As the backend: a secret comes back without its value.
  vi.mocked(api.providerChange).mockImplementation(async (id, change) => {
    const index = providers.findIndex((provider) => provider.id === id);
    const env = change.env?.map((variable) => variable.secret ? { ...variable, value: null } : variable);
    providers[index] = { ...providers[index], ...change, ...env && { env } };
    return structuredClone(providers[index]);
  });
  vi.mocked(api.modelCatalog).mockResolvedValue(MODELS);
});

afterEach(() => vi.useRealTimers());

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}><TooltipProvider><ProvidersSettingsSection /></TooltipProvider></QueryClientProvider>);
}

const list = () => screen.getByRole('list', { name: 'Providers' });
const details = () => screen.getByRole('article');
async function select(name: string) {
  fireEvent.click(await within(list()).findByRole('button', { name: new RegExp(`^${name},`) }));
  return within(details());
}

describe('the list', () => {
  it('shows the details of the first provider, and those of another one without changing its switch', async () => {
    renderPage();
    expect(screen.getByRole('heading', { name: 'Claude', level: 3 })).toBeTruthy();
    const personal = await within(list()).findByRole('button', { name: 'Personal, Not signed in' });
    fireEvent.click(personal);
    expect(screen.getByRole('heading', { name: 'Personal', level: 3 })).toBeTruthy();
    expect(personal.getAttribute('aria-current')).toBe('true');
    expect(screen.getByRole('switch', { name: 'Enable Personal' }).getAttribute('aria-checked')).toBe('true');
    expect(api.providerChange).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('switch', { name: 'Enable Codex' }));
    await waitFor(() => expect(api.providerChange).toHaveBeenCalledWith('codex', { enabled: false }));
    expect(within(list()).getByRole('button', { name: 'Codex, Off' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Personal', level: 3 })).toBeTruthy();
  });

  it('names the state of each provider in the list and in its details', async () => {
    const shared = { home: null, color: null };
    providers = testProviders([
      testProvider(),
      testProvider({ id: 'key', name: 'Key', ...shared, env: [{ name: 'ANTHROPIC_API_KEY', value: null, secret: true }] }),
      testProvider({ id: 'broken', name: 'Broken', home: '/home/.claude-broken' }),
      testProvider({ id: 'odd', name: 'Odd', home: '/home/.claude-odd' }),
      testProvider({ id: 'unknown', name: 'Unknown', home: '/home/.claude-unknown' }),
      testProvider({ id: 'shared', name: 'Shared', ...shared }),
      // A variable of the other agent does not choose the account of Claude.
      testProvider({ id: 'mixed', name: 'Mixed', ...shared, env: [{ name: 'OPENAI_API_KEY', value: null, secret: true }] }),
      // Nor does a model.
      testProvider({ id: 'model', name: 'Model', ...shared, env: [{ name: 'ANTHROPIC_MODEL', value: 'opus', secret: false }] }),
      testProvider({ id: 'off', name: 'Spare', home: '/home/.claude-spare', enabled: false }),
    ]);
    Object.assign(states, {
      codex: status({ binary: null, version: null, newest: null, signed_in: null, account: null, plan: null, method: null }),
      key: status({ account: null, plan: null, method: 'api_key' }),
      broken: { code: 'provider_program', message: 'There is no program at /opt/claude.' },
      odd: status({ signed_in: null, account: null, problem: 'The CLI did not say who is signed in.' }),
      unknown: status({ signed_in: null, account: null }),
      shared: status({ managed: true, newest: null }),
      mixed: status(),
      model: status(),
      off: status(),
    });
    useProviderStore.setState({ providers: structuredClone(providers) });
    renderPage();
    const cases = [
      ['Claude', 'Signed in', 'Signed in as me@example.com with the Max plan.'],
      ['Personal', 'Not signed in', 'Nobody is signed in.'],
      ['Codex', 'Not installed', 'Not installed. Herdsman downloads it when it is first needed.'],
      ['Key', 'Signed in', 'Uses an API key.'],
      ['Broken', 'Could not check', 'There is no program at /opt/claude.'],
      ['Odd', 'Could not check', 'The CLI did not say who is signed in.'],
      ['Unknown', 'Sign-in unknown', 'Could not find out who is signed in.'],
      ['Shared', 'Signed in', 'It uses the sign-in of Claude.'],
      ['Mixed', 'Signed in', 'It uses the sign-in of Claude.'],
      ['Model', 'Signed in', 'It uses the sign-in of Claude.'],
      ['Spare', 'Off', 'Signed in as me@example.com with the Max plan.'],
    ];
    for (const [name, state, text] of cases) {
      const row = await within(list()).findByRole('button', { name: `${name}, ${state}` });
      fireEvent.click(row);
      expect(within(details()).getByText(text, { exact: false })).toBeTruthy();
      // What the app cannot find out is not a sign-out.
      if (state !== 'Not signed in') expect(within(details()).queryByText('Nobody is signed in.')).toBeNull();
    }
    expect(within(list()).getByRole('button', { name: 'Broken, Could not check' }).title).toBe('There is no program at /opt/claude.');

    // A sign-in of its own only where the provider has one.
    for (const [name, offered] of [['Claude', true], ['Personal', true], ['Key', false], ['Shared', false]] as const) {
      const shown = await select(name);
      expect(!!shown.queryByRole('button', { name: /^(Sign in|Change account)$/ })).toBe(offered);
    }
    const sharing = await select('Shared');
    expect(sharing.getByText(/Downloaded by Herdsman\. An installation of your own takes its place\./)).toBeTruthy();
    expect(sharing.queryByRole('button', { name: 'Update' })).toBeNull();

    // Asking for the models would download the CLI.
    const codex = await select('Codex');
    expect(codex.getByText('The CLI lists its models once it is installed.')).toBeTruthy();
    expect(api.modelCatalog).not.toHaveBeenCalledWith(null, 'codex');
  });

  it('shows each state as soon as it is known, and checks again on Refresh', async () => {
    let answer = (_: ProviderStatus) => {};
    vi.mocked(api.providerStatus).mockImplementationOnce(async () => states.claude as ProviderStatus)
      .mockImplementationOnce(async () => states.personal as ProviderStatus)
      .mockImplementationOnce(() => new Promise((resolve) => { answer = resolve; }));
    renderPage();
    expect(await within(list()).findByRole('button', { name: 'Personal, Not signed in' })).toBeTruthy();
    expect(within(list()).getByRole('button', { name: 'Claude, Signed in' })).toBeTruthy();
    expect(within(list()).getByRole('button', { name: 'Codex, Checking…' })).toBeTruthy();
    expect(screen.getByText(/^Checked at /)).toBeTruthy();
    const refresh = screen.getByRole('button', { name: /Refresh/ });
    expect((refresh as HTMLButtonElement).disabled).toBe(true);
    // Whether the CLI is installed is not known yet.
    const codex = await select('Codex');
    expect(codex.getByText('Loading models…')).toBeTruthy();
    expect(api.modelCatalog).not.toHaveBeenCalledWith(null, 'codex');

    act(() => answer(states.codex as ProviderStatus));
    expect(await within(list()).findByRole('button', { name: 'Codex, Signed in' })).toBeTruthy();
    await waitFor(() => expect(api.modelCatalog).toHaveBeenCalledWith(null, 'codex'));
    states.codex = status({ binary: '/bin/codex', version: '0.178.0', newest: '0.180.0' });
    fireEvent.click(refresh);
    expect(await within(list()).findByRole('button', { name: 'Codex, Signed in, Newer version available' })).toBeTruthy();
    expect(api.providerStatus).toHaveBeenCalledTimes(6);
  });
});

describe('sign-in and update', () => {
  it('signs in in a terminal, which ends when the user closes it and closes when the CLI is done', async () => {
    vi.mocked(api.providerSignIn).mockResolvedValueOnce({ address: 'f1', state: 'live' }).mockResolvedValueOnce({ address: 'f2', state: 'live' });
    renderPage();
    const personal = await select('Personal');
    fireEvent.click(personal.getByRole('button', { name: 'Sign in' }));
    let dialog = await screen.findByRole('dialog', { name: 'Sign in to Personal' });
    expect(within(dialog).getByText('Finish in the browser. It signs in the account that is open there.')).toBeTruthy();
    await within(dialog).findByRole('button', { name: 'End f1' });
    expect(api.providerSignIn).toHaveBeenCalledWith('personal');
    // Given up.
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(api.floatingTerminalStop).toHaveBeenCalledWith('f1');
    expect(screen.queryByRole('dialog')).toBeNull();
    await within(list()).findByRole('button', { name: 'Personal, Not signed in' });

    fireEvent.click(personal.getByRole('button', { name: 'Sign in' }));
    dialog = await screen.findByRole('dialog', { name: 'Sign in to Personal' });
    states.personal = status({ account: 'home@example.com', plan: 'Pro' });
    fireEvent.click(await within(dialog).findByRole('button', { name: 'End f2' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(toast).toHaveBeenCalledWith('Signed in to Personal as home@example.com.');
    expect(api.floatingTerminalStop).toHaveBeenCalledWith('f2');
    expect(personal.getByText('Signed in as home@example.com with the Pro plan.')).toBeTruthy();
    expect(within(list()).getByRole('button', { name: 'Personal, Signed in' })).toBeTruthy();
    // Back where the user was.
    await waitFor(() => expect(document.activeElement).toBe(personal.getByRole('button', { name: 'Change account' })));
  });

  it('says what changes before it signs in over an account, and asks every 3 seconds until another one is there', async () => {
    vi.mocked(api.providerSignIn).mockResolvedValue({ address: 'f1', state: 'live' });
    renderPage();
    const claude = within(details());
    fireEvent.click(await claude.findByRole('button', { name: 'Change account' }));
    const dialog = await screen.findByRole('dialog', { name: 'Sign in to Claude with another account?' });
    expect(within(dialog).getByText('The threads of Claude and the claude command in a terminal go on with the new account. To keep both accounts, add a provider with a folder of its own.')).toBeTruthy();
    expect(api.providerSignIn).not.toHaveBeenCalled();

    vi.useFakeTimers({ shouldAdvanceTime: true });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Continue' }));
    await within(dialog).findByRole('button', { name: 'End f1' });
    const asked = vi.mocked(api.providerStatus).mock.calls.length;
    await act(() => vi.advanceTimersByTimeAsync(3000));
    expect(vi.mocked(api.providerStatus).mock.calls.length).toBeGreaterThan(asked);
    expect(screen.getByRole('dialog')).toBeTruthy();

    states.claude = status({ account: 'other@example.com' });
    await act(() => vi.advanceTimersByTimeAsync(3000));
    // The CLI gets a moment to end by itself.
    expect(screen.getByRole('dialog')).toBeTruthy();
    await act(() => vi.advanceTimersByTimeAsync(2000));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(toast).toHaveBeenCalledWith('Signed in to Claude as other@example.com.');
    expect(api.floatingTerminalStop).toHaveBeenCalledWith('f1');
  });

  it('waits for the CLI to end when the account before is not known', async () => {
    states.personal = { code: 'provider_failed', message: 'Personal did not answer in time.' };
    vi.mocked(api.providerSignIn).mockResolvedValue({ address: 'f1', state: 'live' });
    renderPage();
    await within(list()).findByRole('button', { name: /^Personal, Could not check/ });
    const personal = await select('Personal');
    vi.useFakeTimers({ shouldAdvanceTime: true });
    fireEvent.click(personal.getByRole('button', { name: 'Sign in' }));
    const dialog = await screen.findByRole('dialog', { name: 'Sign in to Personal' });
    // The account that was there all along, while the user is still in the browser.
    states.personal = status({ account: 'old@example.com' });
    await within(dialog).findByRole('button', { name: 'End f1' });
    // A check finds it, and the dialog would close 2 seconds later.
    await act(() => vi.advanceTimersByTimeAsync(3000));
    await act(() => vi.advanceTimersByTimeAsync(3000));
    expect(screen.getByRole('dialog')).toBeTruthy();
    expect(api.floatingTerminalStop).not.toHaveBeenCalled();

    fireEvent.click(within(dialog).getByRole('button', { name: 'End f1' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(toast).toHaveBeenCalledWith('Signed in to Personal as old@example.com.');
  });

  it('updates the CLI, and shows what it said when that fails', async () => {
    states.codex = status({ binary: '/bin/codex', version: '0.178.0', newest: '0.180.0' });
    vi.mocked(api.providerUpdate).mockRejectedValueOnce({ code: 'provider_failed', message: 'Could not detect the installation.' });
    renderPage();
    const codex = await select('Codex');
    expect(codex.getByText(/^0\.178\.0\. Version 0\.180\.0 is available\./)).toBeTruthy();
    fireEvent.click(codex.getByRole('button', { name: 'Update' }));
    expect(await codex.findByText('Could not detect the installation.')).toBeTruthy();
    expect(within(list()).getByRole('button', { name: 'Codex, Signed in, Newer version available' })).toBeTruthy();

    let done = (_: string) => {};
    vi.mocked(api.providerUpdate).mockImplementationOnce(() => new Promise((resolve) => { done = resolve; }));
    const update = codex.getByRole('button', { name: 'Update' });
    update.focus();
    fireEvent.click(update);
    expect(await codex.findByRole('button', { name: /Updating…/ })).toBeTruthy();
    expect(codex.queryByText('Could not detect the installation.')).toBeNull();
    states.codex = status({ binary: '/bin/codex', version: '0.180.0', newest: '0.180.0' });
    act(() => done('Updated to 0.180.0.'));
    expect(await within(list()).findByRole('button', { name: 'Codex, Signed in' })).toBeTruthy();
    expect(codex.getByText('0.180.0')).toBeTruthy();
    expect(codex.queryByRole('button', { name: 'Update' })).toBeNull();
    // The button went, so the focus is on the version that took its place.
    await waitFor(() => expect(document.activeElement).toBe(codex.getByText('0.180.0')));
  });

  it('ends an update once its own provider is checked, while another one does not answer', async () => {
    states.codex = status({ binary: '/bin/codex', version: '0.178.0', newest: '0.180.0' });
    renderPage();
    const codex = await select('Codex');
    const check = vi.mocked(api.providerStatus).getMockImplementation()!;
    vi.mocked(api.providerStatus).mockImplementation((id) => id === 'claude' ? new Promise(() => {}) : check(id));
    vi.mocked(api.providerUpdate).mockResolvedValueOnce('Codex was installed with Homebrew. Update it there.');
    fireEvent.click(await codex.findByRole('button', { name: 'Update' }));
    expect(await codex.findByText('Codex was installed with Homebrew. Update it there.')).toBeTruthy();
    expect(codex.getByRole<HTMLButtonElement>('button', { name: 'Update' }).disabled).toBe(false);
  });
});

describe('settings', () => {
  it('saves name and colour with their button, and keeps the draft while a switch saves', async () => {
    renderPage();
    const personal = await select('Personal');
    fireEvent.change(personal.getByLabelText('Name'), { target: { value: 'Home' } });
    fireEvent.click(personal.getByRole('radio', { name: 'Sky' }));
    fireEvent.click(personal.getByRole('switch', { name: 'Show usage in the status bar' }));
    await waitFor(() => expect(api.providerChange).toHaveBeenCalledWith('personal', { usage: false }));
    expect((personal.getByLabelText('Name') as HTMLInputElement).value).toBe('Home');
    expect(personal.getByRole('radio', { name: 'Sky' }).getAttribute('aria-checked')).toBe('true');

    vi.mocked(api.providerChange).mockRejectedValueOnce({ code: 'invalid_provider', message: 'Another provider has the name Home.' });
    fireEvent.click(personal.getByRole('button', { name: 'Save' }));
    expect(await personal.findByText('Another provider has the name Home.')).toBeTruthy();
    fireEvent.click(personal.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(api.providerChange).toHaveBeenLastCalledWith('personal', { name: 'Home', color: 6 }));
    expect(await within(list()).findByRole('button', { name: 'Home, Not signed in' })).toBeTruthy();
  });

  it('keeps a saved secret when other settings change, and asks for its value again when it is renamed or made plain', async () => {
    providers = testProviders([testProvider({ env: [
      { name: 'ANTHROPIC_AUTH_TOKEN', value: null, secret: true },
      { name: 'ANTHROPIC_BASE_URL', value: 'https://proxy.example', secret: false },
    ] })]);
    useProviderStore.setState({ providers: structuredClone(providers) });
    renderPage();
    const personal = await select('Personal');
    const secret = personal.getByLabelText('Variable 1 value') as HTMLInputElement;
    expect([secret.type, secret.value, secret.placeholder]).toEqual(['password', '', 'Saved in the Keychain']);
    expect((personal.getByLabelText('Variable 2 value') as HTMLInputElement).value).toBe('https://proxy.example');

    fireEvent.change(personal.getByLabelText('Program'), { target: { value: '/opt/claude' } });
    fireEvent.click(personal.getByRole('button', { name: 'Save agent settings' }));
    await waitFor(() => expect(api.providerChange).toHaveBeenCalledWith('personal', { binary: '/opt/claude' }));

    // The secret goes along without a value, which keeps it.
    fireEvent.change(personal.getByLabelText('Variable 2 value'), { target: { value: 'https://other.example' } });
    fireEvent.click(personal.getByRole('button', { name: 'Save agent settings' }));
    await waitFor(() => expect(api.providerChange).toHaveBeenLastCalledWith('personal', { env: [
      { name: 'ANTHROPIC_AUTH_TOKEN', value: null, secret: true },
      { name: 'ANTHROPIC_BASE_URL', value: 'https://other.example', secret: false },
    ] }));
    await waitFor(() => expect((personal.getByLabelText('Variable 1 value') as HTMLInputElement).placeholder).toBe('Saved in the Keychain'));

    fireEvent.change(personal.getByLabelText('Variable 1 name'), { target: { value: 'ANTHROPIC_API_KEY' } });
    expect((personal.getByLabelText('Variable 1 value') as HTMLInputElement).placeholder).toBe('Enter the value again');
    vi.mocked(api.providerChange).mockRejectedValueOnce({ code: 'invalid_provider', message: 'Enter a value for ANTHROPIC_API_KEY.' });
    fireEvent.click(personal.getByRole('button', { name: 'Save agent settings' }));
    expect(await personal.findByText('Enter a value for ANTHROPIC_API_KEY.')).toBeTruthy();
    expect((personal.getByLabelText('Variable 1 name') as HTMLInputElement).value).toBe('ANTHROPIC_API_KEY');

    fireEvent.change(personal.getByLabelText('Variable 1 name'), { target: { value: 'ANTHROPIC_AUTH_TOKEN' } });
    fireEvent.click(personal.getByLabelText('Variable 1 secret'));
    const plain = personal.getByLabelText('Variable 1 value') as HTMLInputElement;
    expect([plain.type, plain.placeholder]).toEqual(['text', 'Enter the value again']);

    fireEvent.click(personal.getByRole('button', { name: 'Add variable' }));
    expect((personal.getByLabelText('Variable 3 secret') as HTMLInputElement).checked).toBe(true);
    expect((personal.getByLabelText('Variable 3 value') as HTMLInputElement).type).toBe('password');
  });

  it('suggests a colour that no provider has and a folder that follows the name, and selects the new provider', async () => {
    vi.mocked(api.providerAdd).mockRejectedValueOnce({ code: 'invalid_provider', message: 'Another provider has the name Personal.' })
      .mockImplementationOnce(async (values) => {
        const added = testProvider({ id: 'work', ...values });
        providers.push(added);
        states.work = status({ signed_in: false, account: null, plan: null, method: null });
        return added;
      });
    renderPage();
    const opener = screen.getAllByRole('button', { name: 'Add provider' })[0];
    fireEvent.click(opener);
    let dialog = within(await screen.findByRole('dialog', { name: 'Add provider' }));
    // Personal is violet.
    expect(dialog.getByRole('radio', { name: 'Teal' }).getAttribute('aria-checked')).toBe('true');
    const folder = dialog.getByLabelText('Config folder') as HTMLInputElement;
    expect(dialog.getByText(/The global instructions, skills, MCP servers and permissions of the default folder do not apply in it\./)).toBeTruthy();
    fireEvent.change(dialog.getByLabelText('Name'), { target: { value: 'Personal' } });
    expect(folder.value).toBe('~/.claude-personal');
    fireEvent.click(dialog.getByRole('button', { name: 'Add provider' }));
    expect(await dialog.findByText('Another provider has the name Personal.')).toBeTruthy();

    fireEvent.change(dialog.getByLabelText('Name'), { target: { value: 'Work Max' } });
    expect(folder.value).toBe('~/.claude-work-max');
    fireEvent.click(dialog.getByRole('radio', { name: 'Codex' }));
    expect(folder.value).toBe('~/.codex-work-max');
    fireEvent.change(folder, { target: { value: '' } });
    expect(dialog.getByText('Without a folder it shares the sign-in, the settings and the conversations of the default folder of Codex.')).toBeTruthy();
    fireEvent.change(folder, { target: { value: '~/accounts/work' } });
    fireEvent.change(dialog.getByLabelText('Name'), { target: { value: 'Work' } });
    expect(folder.value).toBe('~/accounts/work');
    fireEvent.click(dialog.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(document.activeElement).toBe(opener));
    expect(api.providerAdd).toHaveBeenCalledTimes(1);

    fireEvent.click(within(list()).getByRole('button', { name: 'Add provider' }));
    dialog = within(await screen.findByRole('dialog', { name: 'Add provider' }));
    fireEvent.click(dialog.getByRole('radio', { name: 'Codex' }));
    fireEvent.change(dialog.getByLabelText('Name'), { target: { value: 'Work' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Add provider' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(api.providerAdd).toHaveBeenLastCalledWith({ engine: 'codex', name: 'Work', color: 2, home: '~/.codex-work' });
    expect(screen.getByRole('heading', { name: 'Work', level: 3 })).toBeTruthy();
    const row = within(list()).getByRole('button', { name: /^Work,/ });
    expect(row.getAttribute('aria-current')).toBe('true');
    await waitFor(() => expect(document.activeElement).toBe(row));
    expect(await within(details()).findByRole('button', { name: 'Sign in' })).toBeTruthy();
  });

  it('removes an added provider after a confirmation that says what stays', async () => {
    vi.mocked(api.providerRemove).mockImplementation(async (id) => {
      Object.assign(providers.find((provider) => provider.id === id)!, { removed: true, enabled: false });
    });
    renderPage();
    expect(within(details()).queryByRole('button', { name: /^Remove/ })).toBeNull();
    const personal = await select('Personal');
    const remove = personal.getByRole('button', { name: 'Remove Personal' });
    fireEvent.click(remove);
    let dialog = within(await screen.findByRole('alertdialog', { name: 'Remove Personal?' }));
    expect(dialog.getByText('Its settings and secret values are deleted. The folder /home/.claude-personal stays, with the account signed in. Its threads can only go on with another provider. Agents that run with it go on until they end.')).toBeTruthy();
    fireEvent.click(dialog.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(document.activeElement).toBe(remove));
    expect(api.providerRemove).not.toHaveBeenCalled();

    fireEvent.click(remove);
    dialog = within(await screen.findByRole('alertdialog', { name: 'Remove Personal?' }));
    fireEvent.click(dialog.getByRole('button', { name: 'Remove provider' }));
    await waitFor(() => expect(within(list()).queryByRole('button', { name: /^Personal,/ })).toBeNull());
    expect(api.providerRemove).toHaveBeenCalledWith('personal');
    expect(screen.getByRole('heading', { name: 'Claude', level: 3 })).toBeTruthy();
    await waitFor(() => expect(document.activeElement).toBe(within(list()).getByRole('button', { name: /^Claude,/ })));
  });
});

describe('models', () => {
  const names = () => within(screen.getByRole('list', { name: 'Models' })).getAllByRole('listitem').map((item) => item.firstChild!.firstChild!.textContent);
  const lastModels = () => vi.mocked(api.providerChange).mock.lastCall?.[1].models;

  it('lists them in the order of the picker and saves each change at once', async () => {
    // A frame comes after the render, as in the app. The fake timers of a test before can leave those of jsdom stuck.
    const frame = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => window.setTimeout(callback));
    renderPage();
    const personal = await select('Personal');
    await personal.findByRole('list', { name: 'Models' });
    expect(api.modelCatalog).toHaveBeenCalledWith(null, 'personal');
    expect(names()).toEqual(['Haiku', 'Opus', 'Sonnet', 'glm-5']);
    expect(personal.getByRole('switch', { name: 'Show Sonnet' }).getAttribute('aria-checked')).toBe('false');
    expect(personal.getByRole('button', { name: 'Favorite Haiku' }).getAttribute('aria-pressed')).toBe('true');

    fireEvent.click(personal.getByRole('switch', { name: 'Show Sonnet' }));
    await waitFor(() => expect(lastModels()).toEqual({ hidden: [], favorites: ['haiku'], order: [], custom: ['glm-5'] }));

    fireEvent.click(personal.getByRole('button', { name: 'Favorite Sonnet' }));
    await waitFor(() => expect(lastModels()?.favorites).toEqual(['haiku', 'sonnet']));
    expect(names()).toEqual(['Sonnet', 'Haiku', 'Opus', 'glm-5']);

    // Up and down stay within the favourites or within the others.
    expect((personal.getByRole('button', { name: 'Move Opus up' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(personal.getByRole('button', { name: 'Move glm-5 up' }));
    await waitFor(() => expect(names()).toEqual(['Sonnet', 'Haiku', 'glm-5', 'Opus']));
    expect(lastModels()?.order).toEqual(['sonnet', 'haiku', 'glm-5', 'opus']);
    fireEvent.click(personal.getByRole('button', { name: 'Move Sonnet down' }));
    await waitFor(() => expect(names()).toEqual(['Haiku', 'Sonnet', 'glm-5', 'Opus']));

    const id = personal.getByRole('textbox', { name: 'Model ID' });
    fireEvent.change(id, { target: { value: 'claude-haiku-5' } });
    fireEvent.click(personal.getByRole('button', { name: 'Add model' }));
    expect(personal.getByRole('alert').textContent).toBe('claude-haiku-5 is in the list already as Haiku.');
    const saves = vi.mocked(api.providerChange).mock.calls.length;
    fireEvent.change(id, { target: { value: 'kimi-k3' } });
    fireEvent.click(personal.getByRole('button', { name: 'Add model' }));
    await waitFor(() => expect(lastModels()?.custom).toEqual(['glm-5', 'kimi-k3']));
    expect(vi.mocked(api.providerChange).mock.calls.length).toBe(saves + 1);
    expect(names()).toContain('kimi-k3');

    const remove = personal.getByRole('button', { name: 'Remove glm-5' });
    remove.focus();
    fireEvent.click(remove);
    await waitFor(() => expect(lastModels()?.custom).toEqual(['kimi-k3']));
    expect(lastModels()?.order).not.toContain('glm-5');
    // Its row went with the button.
    await waitFor(() => expect(document.activeElement).toBe(id));
    expect(personal.queryByRole('button', { name: 'Remove Opus' })).toBeNull();

    fireEvent.change(personal.getByRole('textbox', { name: 'Search models' }), { target: { value: 'SON' } });
    expect(names()).toEqual(['Sonnet']);
    fireEvent.change(personal.getByRole('textbox', { name: 'Search models' }), { target: { value: 'gpt' } });
    expect(personal.getByText('No models match your search.')).toBeTruthy();
    frame.mockRestore();
  });

  it('shows why the models cannot be listed, with the ones the user added', async () => {
    let failed = false;
    vi.mocked(api.modelCatalog).mockImplementation(async (_, id) => {
      if (id !== 'personal' || failed) return MODELS;
      failed = true;
      throw { code: 'provider_failed', message: 'Nobody is signed in to Personal.' };
    });
    renderPage();
    const personal = await select('Personal');
    expect(await personal.findByText('Could not load the models. Nobody is signed in to Personal.')).toBeTruthy();
    expect(names()).toEqual(['glm-5']);
    fireEvent.click(personal.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(names()).toEqual(['Haiku', 'Opus', 'Sonnet', 'glm-5']));
  });
});

describe('compaction', () => {
  it('saves each setting of a Claude provider at once', async () => {
    renderPage();
    const personal = await select('Personal');
    const first = personal.getByRole('switch', { name: 'Compact first after a long break' });
    expect(first.getAttribute('aria-checked')).toBe('true');
    fireEvent.click(first);
    await waitFor(() => expect(api.providerChange).toHaveBeenLastCalledWith('personal', { compact_idle: false }));
    expect(first.getAttribute('aria-checked')).toBe('false');
    const ahead = personal.getByRole('switch', { name: 'Prepare in the background' });
    expect(ahead.getAttribute('aria-checked')).toBe('true');
    fireEvent.click(ahead);
    await waitFor(() => expect(api.providerChange).toHaveBeenLastCalledWith('personal', { compact_ahead: false }));
    expect(ahead.getAttribute('aria-checked')).toBe('false');

    const size = personal.getByRole('combobox', { name: 'Compact automatically' });
    const choose = async (name: string) => {
      fireEvent.keyDown(size, { key: 'ArrowDown' });
      fireEvent.click(await screen.findByRole('option', { name }));
    };
    expect(size.textContent).toBe('Claude decides');
    await choose('300,000 tokens');
    await waitFor(() => expect(api.providerChange).toHaveBeenLastCalledWith('personal', { compact_at: 300_000 }));
    expect(size.textContent).toBe('300,000 tokens');
    await choose('Claude decides');
    await waitFor(() => expect(api.providerChange).toHaveBeenLastCalledWith('personal', { compact_at: null }));
    expect(size.textContent).toBe('Claude decides');
  });

  it('is not there for Codex', async () => {
    renderPage();
    expect(screen.getByRole('heading', { name: 'Compaction' })).toBeTruthy();
    const codex = await select('Codex');
    expect(codex.getByRole('heading', { name: 'Agent' })).toBeTruthy();
    expect(codex.queryByRole('heading', { name: 'Compaction' })).toBeNull();
  });
});
