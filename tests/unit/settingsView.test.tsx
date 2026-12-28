import { Toaster } from '@/components/ui/toast';
import { TooltipProvider } from '@/components/ui/tooltip';
import { beforeAll, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { act, fireEvent, render as rtlRender, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

vi.mock('@tauri-apps/plugin-dialog', () => ({ open: vi.fn() }));
vi.mock('@/lib/api', () => ({
  api: {
    projectList: vi.fn(async () => [{ id: 'alpha', name: 'Alpha', path: '/projects/alpha' }, { id: 'beta', name: 'Beta', path: '/projects/beta', missing: true }]),
    projectRename: vi.fn(),
    projectIcon: vi.fn(async () => new ArrayBuffer(0)),
    projectColorSet: vi.fn(),
    projectPictureSet: vi.fn(),
    projectActionList: vi.fn(),
    projectSettingsGet: vi.fn(),
    projectSettingsSet: vi.fn(),
    projectActionSave: vi.fn(),
    removedProjects: vi.fn(async () => []),
    sessionList: vi.fn(async () => []),
    sideChatList: async () => [],
    githubAccounts: vi.fn(async () => [
      { login: 'personal-account', repositories: ['me/app'] },
      { login: 'work-account', repositories: ['acme/api', 'acme/web'] },
    ]),
    githubSignIn: vi.fn(),
    githubSignInCancel: vi.fn(async () => {}),
    githubSignOut: vi.fn(async () => {}),
    openWebUrl: vi.fn(async () => {}),
    projectSkillCatalog: vi.fn(),
    projectSkillChange: vi.fn(async () => {}),
    fontFamilies: vi.fn(async () => ['Arial', 'Courier New', 'Georgia', 'Menlo']),
    notificationsRequestPermission: vi.fn(async () => {}),
    binaryIntegrations: vi.fn(),
  },
  errMsg: String,
}));

import { open } from '@tauri-apps/plugin-dialog';
import { api } from '@/lib/api';
import { SettingsDialog } from '@/components/settings/SettingsView';
import { ProjectsSettingsSection } from '@/components/settings/ProjectsSettingsSection';
import { ProjectSkillsSection } from '@/components/settings/ProjectSkillsSection';
import { applyFonts, useThemeEffect } from '@/lib/theme';
import { builtinThemes } from '@/theme/catalog';
import type { Project } from '@/lib/types';
import { useZoomEffect } from '@/lib/zoomShortcuts';
import { useUiStore } from '@/stores/useUiStore';
import { useThemeFiles } from '@/theme/files';
import { testSession } from './testSession';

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
  useThemeFiles.setState({ files: [] });
  useUiStore.setState({ theme: 'system', lightTheme: 'light', darkTheme: 'dark', uiFont: 'system', codeFont: 'system-mono', settingsOpen: true, settingsSection: 'appearance' });
});

const render = (ui: React.ReactElement, client = new QueryClient()) => rtlRender(<QueryClientProvider client={client}><TooltipProvider>{ui}</TooltipProvider></QueryClientProvider>);

describe('SettingsDialog', () => {
  it('shows detected binaries and refreshes their availability', async () => {
    vi.mocked(api.binaryIntegrations)
      .mockResolvedValueOnce([
        { name: 'hc', path: '/tools/hc', status: 'connected', version: 'hc 1.0' },
        { name: 'Git', path: null, status: 'missing', version: null },
      ])
      .mockResolvedValueOnce([
        { name: 'hc', path: '/tools/hc', status: 'disconnected', version: 'hc 1.0' },
        { name: 'Git', path: '/tools/git', status: 'detected', version: null },
      ]);
    render(<SettingsDialog />);
    const section = screen.getByRole('button', { name: 'Integrations' });
    fireEvent.click(section);
    expect(section.getAttribute('aria-current')).toBe('page');
    const list = await screen.findByRole('list', { name: 'Binary integrations' });
    expect(within(list).getByText('Connected')).toBeTruthy();
    expect(within(list).getByText('Not found')).toBeTruthy();
    expect(within(list).getByText('hc 1.0')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
    expect(await within(list).findByText('/tools/git')).toBeTruthy();
    expect(within(list).getByText('Detected')).toBeTruthy();
    expect(within(list).getByText('Disconnected')).toBeTruthy();
  });

  it('manages skills for the selected project and offers no switch for the skills of Claude', async () => {
    const managed = { source_id: 'shared', directory: 'review', name: 'Review', path: '/shared/review', description: 'Review changes', enabled: false, native: false, global: false, reason: null };
    vi.mocked(api.projectSkillCatalog).mockResolvedValue({
      sources: [{ id: 'shared', path: '/shared', available: true }],
      skills: [
        managed,
        { ...managed, source_id: 'native:beta', directory: 'build', name: 'Build', path: '/beta/.claude/skills/build', native: true },
      ],
      enabled: [],
    });
    const client = new QueryClient();
    client.setQueryData(['model-catalog', 'beta', 'claude'], { models: [], commands: [] });
    render(<ProjectSkillsSection projectId="beta" />, client);
    await waitFor(() => expect(api.projectSkillCatalog).toHaveBeenCalledWith('beta'));
    expect(await screen.findByText('Claude project')).toBeTruthy();
    expect(screen.queryByRole('switch', { name: 'Enable Build' })).toBeNull();
    fireEvent.click(screen.getByRole('switch', { name: 'Enable Review' }));
    await waitFor(() => expect(api.projectSkillChange).toHaveBeenCalledWith('beta', {
      kind: 'set', source_id: 'shared', directory: 'review', enabled: true,
    }));
    // The next new session has other commands.
    await waitFor(() => expect(client.getQueryState(['model-catalog', 'beta', 'claude'])?.isInvalidated).toBe(true));
    fireEvent.change(screen.getByRole('textbox', { name: 'Search skills' }), { target: { value: 'unavailable search' } });
    expect(screen.getByText('No matching skills.')).toBeTruthy();
  });

  it('lists projects in Settings and opens the add or reopen dialog', async () => {
    render(<SettingsDialog />);
    const projects = screen.getByRole('button', { name: 'Projects' });
    fireEvent.click(projects);
    expect(projects.getAttribute('aria-current')).toBe('page');
    const list = await screen.findByRole('list', { name: 'Registered projects' });
    expect(within(list).getByText('/projects/alpha')).toBeTruthy();
    expect(within(list).getByText('Folder missing')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Add or reopen project' }));
    const dialog = screen.getByRole('dialog', { name: 'Projects' });
    expect(within(dialog).getByRole('heading', { name: 'Closed projects' })).toBeTruthy();
    expect(await within(dialog).findByText('No closed projects.')).toBeTruthy();
  });

  it('says that a waiting agent will be stopped when closing a project', async () => {
    vi.mocked(api.sessionList).mockResolvedValueOnce([
      testSession({ project_id: 'alpha', status: 'blocked' }), testSession({ id: 's2', project_id: 'beta', status: 'working' }),
    ]);
    render(<ProjectsSettingsSection />);
    const list = await screen.findByRole('list', { name: 'Registered projects' });
    fireEvent.click(within(list).getByRole('button', { name: /Alpha/ }));
    expect(screen.getByText('You can reopen it from Closed projects.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Close project' }));

    const dialog = await screen.findByRole('alertdialog', { name: 'Close project “Alpha”?' });
    expect(within(dialog).getByText('The project will stay in Herdsman. You can reopen it from Closed projects. 1 agent still runs and will be stopped.')).toBeTruthy();
    expect(within(dialog).getByRole('button', { name: 'Stop and close' })).toBeTruthy();
  });

  it('says when it could not check for running agents before closing a project', async () => {
    vi.mocked(api.sessionList).mockRejectedValueOnce(new Error('offline'));
    render(<ProjectsSettingsSection />);
    const list = await screen.findByRole('list', { name: 'Registered projects' });
    fireEvent.click(within(list).getByRole('button', { name: /Alpha/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Close project' }));

    const dialog = await screen.findByRole('alertdialog', { name: 'Close project “Alpha”?' });
    expect(within(dialog).getByText('The project will stay in Herdsman. You can reopen it from Closed projects. Could not check for running agents. Any that run will be stopped.')).toBeTruthy();
  });

  it('gives a project a picture, a color, or again what its folder has', async () => {
    let project: Project = { id: 'alpha', name: 'Alpha', path: '/projects/alpha', sort: 0, created_at: 0, missing: false, color: null };
    const list = vi.mocked(api.projectList).getMockImplementation()!;
    onTestFinished(() => { vi.mocked(api.projectList).mockImplementation(list); });
    vi.mocked(api.projectList).mockImplementation(async () => [project]);
    vi.mocked(api.projectColorSet).mockImplementation(async (_, color) => project = { ...project, color });
    vi.mocked(api.projectPictureSet).mockImplementation(async () => project = { ...project, color: null });
    vi.mocked(api.projectIcon).mockClear().mockResolvedValue(new Uint8Array([137, 80, 78, 71]).buffer);
    Object.assign(URL, { createObjectURL: vi.fn().mockReturnValueOnce('blob:folder').mockReturnValueOnce('blob:chosen') });
    render(<><ProjectsSettingsSection /><Toaster /></>);
    const enter = async () => fireEvent.click(within(await screen.findByRole('list', { name: 'Registered projects' })).getByRole('button', { name: /Alpha/ }));
    const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
    const icon = () => {
      const [shown] = screen.getByRole('heading', { name: 'Icon' }).parentElement!.querySelectorAll<HTMLElement>('img, span[aria-hidden]');
      return shown.getAttribute('src') ?? [shown.textContent, shown.style.background];
    };
    await enter();
    await waitFor(() => expect(icon()).toBe('blob:folder'));
    // The folder is not read again on its own.
    press('Projects');
    await enter();
    expect(icon()).toBe('blob:folder');
    expect(api.projectIcon).toHaveBeenCalledOnce();

    vi.mocked(open).mockResolvedValueOnce(null);
    press('Choose picture…');
    vi.mocked(open).mockResolvedValue('/pictures/logo.png');
    press('Choose picture…');
    await waitFor(() => expect(icon()).toBe('blob:chosen'));
    expect(vi.mocked(api.projectPictureSet).mock.calls).toEqual([['alpha', '/pictures/logo.png']]);

    fireEvent.click(screen.getByRole('radio', { name: 'Teal' }));
    await waitFor(() => expect(icon()).toEqual(['A', 'var(--project-2)']));
    expect(screen.getByRole('radio', { name: 'Teal' }).getAttribute('aria-checked')).toBe('true');
    fireEvent.click(screen.getByRole('radio', { name: 'None' }));
    await waitFor(() => expect(icon()).toBe('blob:chosen'));
    expect(vi.mocked(api.projectColorSet).mock.calls).toEqual([['alpha', 2], ['alpha', null]]);

    // The first of two quick choices is saved late, and the last one still stays.
    let finish: (() => void) | undefined;
    vi.mocked(api.projectColorSet).mockImplementationOnce((_, color) => new Promise((resolve) => {
      finish = () => resolve(project = { ...project, color });
    }));
    fireEvent.click(screen.getByRole('radio', { name: 'Pink' }));
    fireEvent.click(screen.getByRole('radio', { name: 'Sky' }));
    await waitFor(() => expect(finish).toBeDefined());
    finish!();
    await waitFor(() => expect(icon()).toEqual(['A', 'var(--project-6)']));
    expect(project.color).toBe(6);
    fireEvent.click(screen.getByRole('radio', { name: 'None' }));
    await waitFor(() => expect(icon()).toBe('blob:chosen'));

    vi.mocked(api.projectPictureSet).mockRejectedValueOnce('The file is too large.');
    press('Choose picture…');
    expect(await screen.findByText('The file is too large.')).toBeTruthy();
    expect(icon()).toBe('blob:chosen');

    vi.mocked(api.projectIcon).mockResolvedValue(new ArrayBuffer(0));
    press('Reset icon');
    expect(await screen.findByText('The project folder has no favicon or logo.')).toBeTruthy();
    expect(api.projectPictureSet).toHaveBeenLastCalledWith('alpha', null);
    expect(icon()).toEqual(['A', '']);
  });

  it('shows project settings inline, saves edits, and returns through the breadcrumb', async () => {
    vi.mocked(api.projectActionList).mockImplementation(async (id) => id === 'alpha'
      ? [{ id: 'setup', name: 'Worktree setup', command: 'pnpm install', on_worktree_create: true }] : []);
    const cleanup = { delete_on_close: false, delete_merged: false, delete_after_days: null };
    const defaults = { new_worktree: false, branch_instructions: null, default_branch_instructions: 'Short names.', ...cleanup };
    vi.mocked(api.projectSettingsGet).mockResolvedValue(defaults);
    vi.mocked(api.projectSettingsSet).mockImplementation(async (_, settings) => ({ ...defaults, ...settings }));
    vi.mocked(api.projectActionSave).mockImplementation(async (_, action) => ({ id: 'setup', ...action }));
    render(<ProjectsSettingsSection />);
    const list = await screen.findByRole('list', { name: 'Registered projects' });
    fireEvent.click(within(list).getByRole('button', { name: /Alpha/ }));

    expect(screen.getByRole('heading', { name: 'Alpha' })).toBeTruthy();
    expect(screen.queryByRole('list', { name: 'Registered projects' })).toBeNull();
    expect(screen.getAllByRole('heading', { level: 3 }).map((item) => item.textContent)).toEqual([
      'Icon', 'Worktrees', 'Actions', 'Close project',
    ]);
    const name = screen.getByRole<HTMLInputElement>('textbox', { name: 'Project name' });
    expect(name.value).toBe('Alpha');
    const names = screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Instructions for branch names' });
    await waitFor(() => expect(names.value).toBe('Short names.'));
    const button = (name: string) => screen.getByRole<HTMLButtonElement>('button', { name });
    expect(button('Reset to default').disabled).toBe(true);
    fireEvent.change(screen.getByRole('combobox', { name: 'New threads start in' }), { target: { value: 'worktree' } });
    await waitFor(() => expect(api.projectSettingsSet).toHaveBeenLastCalledWith('alpha', { new_worktree: true, branch_instructions: null, ...cleanup }));
    fireEvent.change(names, { target: { value: 'Use team/' } });
    fireEvent.click(button('Save instructions'));
    await waitFor(() => expect(api.projectSettingsSet).toHaveBeenLastCalledWith('alpha', { new_worktree: true, branch_instructions: 'Use team/', ...cleanup }));
    await waitFor(() => expect(button('Save instructions').disabled).toBe(true));
    expect(names.value).toBe('Use team/');
    fireEvent.click(button('Reset to default'));
    await waitFor(() => expect(api.projectSettingsSet).toHaveBeenLastCalledWith('alpha', { new_worktree: true, branch_instructions: null, ...cleanup }));
    await waitFor(() => expect(names.value).toBe('Short names.'));
    const rules = within(screen.getByRole('group', { name: 'Delete worktrees that are no longer needed' }));
    const lastSettings = () => vi.mocked(api.projectSettingsSet).mock.lastCall![1];
    fireEvent.click(rules.getByRole('checkbox', { name: 'When the pull request of the branch is merged' }));
    await waitFor(() => expect(lastSettings()).toMatchObject({ delete_merged: true, delete_after_days: null }));
    // A control keeps the focus while its change is saved.
    const merged = rules.getByRole<HTMLInputElement>('checkbox', { name: 'When the pull request of the branch is merged' });
    expect([merged.checked, merged.closest('fieldset')!.disabled]).toEqual([true, false]);
    const unused = rules.getByRole<HTMLSelectElement>('combobox', { name: 'When no thread used the worktree' });
    fireEvent.change(unused, { target: { value: '7' } });
    await waitFor(() => expect(lastSettings()).toMatchObject({ delete_merged: true, delete_after_days: 7 }));
    fireEvent.change(unused, { target: { value: '' } });
    await waitFor(() => expect(lastSettings()).toMatchObject({ delete_after_days: null }));
    // Two changes before the first one was saved.
    act(() => {
      fireEvent.click(rules.getByRole('checkbox', { name: 'When the pull request of the branch is merged' }));
      fireEvent.change(unused, { target: { value: '30' } });
    });
    await waitFor(() => expect(lastSettings()).toMatchObject({ delete_merged: false, delete_after_days: 30 }));
    fireEvent.click(rules.getByRole('checkbox', { name: 'When the pull request of the branch is merged' }));
    await waitFor(() => expect(lastSettings()).toMatchObject({ delete_merged: true, delete_after_days: 30 }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Preselect “Also delete the worktree” when I settle its last thread' }));
    await waitFor(() => expect(lastSettings()).toMatchObject({ delete_on_close: true, delete_merged: true, new_worktree: true }));

    const action = within(await screen.findByRole('list', { name: 'Actions' })).getByRole('button', { name: 'Edit Worktree setup' });
    expect(action.textContent).toContain('pnpm install');
    expect(action.textContent).toContain('New worktrees');
    fireEvent.click(action);
    const dialog = within(screen.getByRole('dialog', { name: 'Edit action' }));
    fireEvent.change(dialog.getByRole('textbox', { name: 'Name' }), { target: { value: 'Install' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(api.projectActionSave).toHaveBeenCalledWith('alpha', { id: 'setup', name: 'Install', command: 'pnpm install', on_worktree_create: true });

    const breadcrumb = screen.getByRole('navigation', { name: 'Breadcrumb' });
    expect(within(breadcrumb).getByText('Alpha').getAttribute('aria-current')).toBe('page');
    const renamed = { id: 'alpha', name: 'New Alpha', path: '/projects/alpha', sort: 0, created_at: 0, missing: false };
    const beta = { ...renamed, id: 'beta', name: 'Beta', path: '/projects/beta', missing: true };
    vi.mocked(api.projectRename).mockResolvedValue(renamed);
    vi.mocked(api.projectList).mockResolvedValueOnce([renamed, beta]);
    fireEvent.change(name, { target: { value: '  New Alpha  ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save name' }));
    expect(await screen.findByRole('heading', { name: 'New Alpha' })).toBeTruthy();
    expect(api.projectRename).toHaveBeenCalledWith('alpha', 'New Alpha');

    fireEvent.click(within(breadcrumb).getByRole('button', { name: 'Projects' }));

    fireEvent.click(screen.getByRole('button', { name: /Beta/ }));
    expect(screen.getByRole('heading', { name: 'Beta' })).toBeTruthy();
    expect(screen.getByText('/projects/beta')).toBeTruthy();
    expect(screen.queryByRole('list', { name: 'Actions' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Add action' })).toBeTruthy();
  });

  it('closes with Esc, gives the focus back and opens at General again', async () => {
    useUiStore.setState({ settingsOpen: false });
    render(<><button onClick={() => useUiStore.getState().setSettingsOpen(true)}>Open</button><SettingsDialog /></>);
    const opener = screen.getByRole('button', { name: 'Open' });
    opener.focus();
    fireEvent.click(opener);
    expect(screen.getByRole('dialog', { name: 'Settings General' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Skills' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Notes' }));
    expect(screen.getByRole('dialog', { name: 'Settings Notes' })).toBeTruthy();

    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(useUiStore.getState().settingsOpen).toBe(false);
    await waitFor(() => expect(document.activeElement).toBe(opener));

    fireEvent.click(opener);
    expect(screen.getByRole('button', { name: 'General' }).getAttribute('aria-current')).toBe('page');
  });

  it('opens at the list of shortcuts when that is asked for, and at General after that', () => {
    useUiStore.setState({ settingsOpen: false });
    render(<SettingsDialog />);
    const section = () => screen.getByRole('button', { current: 'page' }).textContent;
    act(() => useUiStore.getState().setSettingsOpen(true, 'keyboard-shortcuts'));
    expect(section()).toBe('Keyboard Shortcuts');
    expect(document.activeElement).toBe(screen.getByRole('searchbox', { name: 'Search shortcuts' }));
    act(() => useUiStore.getState().setSettingsOpen(false));
    act(() => useUiStore.getState().setSettingsOpen(true));
    expect(section()).toBe('General');
  });

  it('changes the language of the app', () => {
    onTestFinished(() => { useUiStore.setState({ language: 'en' }); });
    render(<SettingsDialog />);
    fireEvent.click(screen.getByRole('button', { name: 'General' }));
    fireEvent.change(screen.getByRole('combobox', { name: 'Language' }), { target: { value: 'vi' } });
    expect(useUiStore.getState().language).toBe('vi');
    expect(screen.getByRole('combobox', { name: 'Ngôn ngữ' })).toBeTruthy();
  });

  it('stays open when Esc ends the recording of a shortcut', () => {
    render(<SettingsDialog />);
    fireEvent.click(screen.getByRole('button', { name: 'Keyboard Shortcuts' }));
    fireEvent.click(screen.getByRole('button', { name: 'Change Quick Open File shortcut' }));
    fireEvent.keyDown(screen.getByRole('textbox', { name: 'Record shortcut for Quick Open File' }), { key: 'Escape' });
    expect(screen.queryByRole('textbox', { name: 'Record shortcut for Quick Open File' })).toBeNull();
    expect(useUiStore.getState().settingsOpen).toBe(true);
  });

  it('drops legacy window effects and the theme of an older look', async () => {
    const key = 'herdsman-ui';
    const previous = localStorage.getItem(key)!;
    try {
      await act(async () => {
        localStorage.setItem(key, JSON.stringify({
          state: { theme: 'dark', windowTransparency: 30, backgroundBlur: 65 },
          version: 4,
        }));
        await useUiStore.persist.rehydrate();
      });
      expect(useUiStore.getState().theme).toBe('system');
      expect(useUiStore.getState().windowTransparency).toBeNull();
      expect(useUiStore.getState().backgroundBlur).toBeNull();
    } finally {
      await act(async () => {
        localStorage.setItem(key, previous);
        await useUiStore.persist.rehydrate();
      });
    }
  });

  it('picks one GitHub account for every repository, and goes back to the automatic choice', async () => {
    useUiStore.getState().setGitHubAccount(null);
    try {
      render(<SettingsDialog />);
      fireEvent.click(screen.getByRole('button', { name: 'GitHub' }));
      const account = screen.getByRole('combobox', { name: 'GitHub account' });
      expect(account.textContent).toContain('Automatic');
      await waitFor(() => expect(screen.queryByText('Loading GitHub accounts…')).toBeNull());
      fireEvent.keyDown(account, { key: 'ArrowDown' });
      fireEvent.click(await screen.findByRole('option', { name: 'work-account' }));
      expect(useUiStore.getState().githubAccount).toBe('work-account');
      const accounts = screen.getByRole('list', { name: 'GitHub accounts' });
      expect(accounts.textContent).toContain('@work-accountUsed for every repository');
      await act(async () => { await useUiStore.persist.rehydrate(); });
      expect(account.textContent).toContain('work-account');
      fireEvent.keyDown(account, { key: 'ArrowDown' });
      fireEvent.click(await screen.findByRole('option', { name: 'Automatic' }));
      expect(useUiStore.getState().githubAccount).toBeNull();
      expect(accounts.textContent).toContain('@personal-accountUsed for me/app');
      expect(accounts.textContent).toContain('@work-accountUsed for acme/api, acme/web');
    } finally {
      useUiStore.getState().setGitHubAccount(null);
    }
  });

  it('adds a GitHub account with a code, and removes one after a confirmation', async () => {
    const signIn = vi.mocked(api.githubSignIn);
    let finish!: (login: string | null) => void;
    let fail!: (error: unknown) => void;
    signIn.mockImplementation((onCode) => new Promise((resolve, reject) => {
      finish = resolve;
      fail = reject;
      onCode('AB12-CD34');
    }));
    useUiStore.getState().setGitHubAccount('work-account');
    try {
      render(<SettingsDialog />);
      fireEvent.click(screen.getByRole('button', { name: 'GitHub' }));
      fireEvent.click(await screen.findByRole('button', { name: 'Add account' }));
      const dialog = within(screen.getByRole('dialog', { name: 'Add a GitHub account' }));
      expect(await dialog.findByText('AB12-CD34')).toBeTruthy();
      fireEvent.click(dialog.getByRole('button', { name: 'Copy code and open GitHub' }));
      expect(api.openWebUrl).toHaveBeenCalledWith('https://github.com/login/device');

      await act(async () => fail('The code may have expired.'));
      expect(dialog.getByRole('alert').textContent).toBe('The code may have expired.');
      fireEvent.click(dialog.getByRole('button', { name: 'Try again' }));
      expect(await dialog.findByText('AB12-CD34')).toBeTruthy();
      fireEvent.click(dialog.getByRole('button', { name: 'Cancel' }));
      expect(api.githubSignInCancel).toHaveBeenCalledTimes(1);
      await act(async () => finish(null));

      vi.mocked(api.githubAccounts).mockClear();
      fireEvent.click(screen.getByRole('button', { name: 'Add account' }));
      await act(async () => finish('new-account'));
      expect(screen.queryByRole('dialog', { name: 'Add a GitHub account' })).toBeNull();
      await waitFor(() => expect(api.githubAccounts).toHaveBeenCalled());
      expect(api.githubSignInCancel).toHaveBeenCalledTimes(1);

      fireEvent.click(await screen.findByRole('button', { name: 'Remove @work-account' }));
      const confirmation = within(screen.getByRole('alertdialog', { name: 'Remove @work-account?' }));
      expect(confirmation.getByText(/The terminal, your agents and other apps that use gh lose it too/)).toBeTruthy();
      expect(api.githubSignOut).not.toHaveBeenCalled();
      fireEvent.click(confirmation.getByRole('button', { name: 'Remove' }));
      await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
      expect(api.githubSignOut).toHaveBeenCalledWith('work-account');
      expect(useUiStore.getState().githubAccount).toBeNull();
    } finally {
      useUiStore.getState().setGitHubAccount(null);
    }
  });

  it('restores notification defaults and persists both choices across rehydration', async () => {
    vi.mocked(api.notificationsRequestPermission).mockClear();
    const key = 'herdsman-ui';
    const previous = localStorage.getItem(key);
    try {
      await act(async () => {
        localStorage.setItem(key, JSON.stringify({ state: { theme: 'system' }, version: 4 }));
        await useUiStore.persist.rehydrate();
      });
      render(<SettingsDialog />);
      fireEvent.click(screen.getByRole('button', { name: 'Notifications' }));
      expect(screen.getByRole('heading', { name: 'Settings Notifications' })).toBeTruthy();
      const completion = screen.getByRole('switch', { name: 'Agent completion notifications' });
      const sound = screen.getByRole('switch', { name: 'Play completion sound' });
      expect(completion.getAttribute('aria-checked')).toBe('true');
      expect(sound.getAttribute('aria-checked')).toBe('true');

      fireEvent.click(sound);
      fireEvent.click(completion);
      expect((sound as HTMLButtonElement).disabled).toBe(true);
      expect(api.notificationsRequestPermission).not.toHaveBeenCalled();
      const configured = localStorage.getItem(key)!;
      await act(async () => {
        useUiStore.setState({ completionNotifications: true, completionSound: true });
        localStorage.setItem(key, configured);
        await useUiStore.persist.rehydrate();
      });
      expect(completion.getAttribute('aria-checked')).toBe('false');
      expect(sound.getAttribute('aria-checked')).toBe('false');

      fireEvent.click(completion);
      expect((sound as HTMLButtonElement).disabled).toBe(false);
      expect(sound.getAttribute('aria-checked')).toBe('false');
      expect(api.notificationsRequestPermission).toHaveBeenCalledTimes(1);
      fireEvent.click(sound);
      expect(api.notificationsRequestPermission).toHaveBeenCalledTimes(2);
    } finally {
      await act(async () => {
        if (previous === null) {
          useUiStore.setState({ completionNotifications: true, completionSound: true });
          localStorage.removeItem(key);
        } else {
          localStorage.setItem(key, previous);
          await useUiStore.persist.rehydrate();
        }
      });
    }
  });

  it('switches theme from the radio group', () => {
    render(<SettingsDialog />);
    const group = screen.getByRole('radiogroup', { name: 'Theme' });
    expect(group.querySelector('[aria-checked="true"]')?.textContent).toBe('System');
    fireEvent.click(within(group).getByRole('radio', { name: 'Dark' }));
    expect(useUiStore.getState().theme).toBe('dark');
  });

  it('previews and applies the themes of both galleries and restores independent selections', async () => {
    function SettingsWithTheme() {
      useThemeEffect();
      return <SettingsDialog />;
    }

    const root = document.documentElement;
    const previousStyle = root.style.cssText;
    const previousClass = root.className;
    const cacheKey = 'herdsman-theme-cache';
    const previousCache = localStorage.getItem(cacheKey);
    const key = 'herdsman-ui';
    const previousSettings = localStorage.getItem(key)!;
    const getBackground = (id: string) => builtinThemes().find((theme) => theme.id === id)!.colors.background;
    try {
      render(<SettingsWithTheme />);
      const dark = within(screen.getByRole('radiogroup', { name: 'Dark themes' }));
      const light = within(screen.getByRole('radiogroup', { name: 'Light themes' }));
      const mode = within(screen.getByRole('radiogroup', { name: 'Theme' }));
      const graphite = dark.getByRole('radio', { name: 'Graphite' });
      const midnight = dark.getByRole('radio', { name: 'Midnight' });
      const sand = light.getByRole('radio', { name: 'Sand' });
      const graphiteBackground = getBackground('graphite');
      const preview = graphite.firstElementChild as HTMLElement;
      expect(preview.style.getPropertyValue('--background')).toBe(graphiteBackground);
      // Nothing of the window behind the preview shows through.
      expect(preview.style.getPropertyValue('--ground')).toMatch(/^#[0-9a-f]{6}$/);
      expect(preview.lastElementChild?.lastElementChild?.children).toHaveLength(4);

      fireEvent.click(mode.getByRole('radio', { name: 'Dark' }));
      fireEvent.click(graphite);
      expect(root.style.getPropertyValue('--background')).toBe(graphiteBackground);
      expect(graphite.getAttribute('aria-checked')).toBe('true');

      act(() => graphite.focus());
      fireEvent.keyDown(graphite, { key: 'ArrowRight' });
      await waitFor(() => expect(midnight.getAttribute('aria-checked')).toBe('true'));
      expect(root.style.getPropertyValue('--background')).toBe(getBackground('midnight'));

      fireEvent.click(sand);
      expect(sand.getAttribute('aria-checked')).toBe('true');
      expect(root.style.getPropertyValue('--background')).toBe(getBackground('midnight'));

      const saved = localStorage.getItem(key)!;
      await act(async () => {
        useUiStore.setState({ lightTheme: 'light', darkTheme: 'dark' });
        localStorage.setItem(key, saved);
        await useUiStore.persist.rehydrate();
      });
      expect(midnight.getAttribute('aria-checked')).toBe('true');
      expect(sand.getAttribute('aria-checked')).toBe('true');
      fireEvent.click(mode.getByRole('radio', { name: 'Light' }));
      expect(root.style.getPropertyValue('--background')).toBe('#f8f1e4');
      expect(root.style.getPropertyValue('--primary')).toBe('#24211e');
    } finally {
      await act(async () => {
        localStorage.setItem(key, previousSettings);
        await useUiStore.persist.rehydrate();
      });
      root.style.cssText = previousStyle;
      root.className = previousClass;
      if (previousCache === null) localStorage.removeItem(cacheKey);
      else localStorage.setItem(cacheKey, previousCache);
    }
  });

  it('starts at the window transparency of the theme, sets one for all themes and resets it', () => {
    const previous = useUiStore.getState();
    try {
      act(() => useUiStore.setState({ theme: 'dark', darkTheme: 'graphite', windowTransparency: null }));
      render(<SettingsDialog />);
      const slider = screen.getByRole('slider', { name: 'Window transparency' });
      expect(slider.getAttribute('aria-valuetext')).toBe('26%');
      expect(screen.queryByRole('button', { name: 'Reset window transparency' })).toBeNull();

      fireEvent.change(slider, { target: { value: '40' } });
      expect(slider.getAttribute('aria-valuetext')).toBe('40%');
      expect(JSON.parse(localStorage.getItem('herdsman-ui')!).state.windowTransparency).toBe(40);
      act(() => useUiStore.setState({ darkTheme: 'midnight' }));
      expect(slider.getAttribute('aria-valuetext')).toBe('40%');

      fireEvent.click(screen.getByRole('button', { name: 'Reset window transparency' }));
      expect(useUiStore.getState().windowTransparency).toBeNull();
      expect(slider.getAttribute('aria-valuetext')).toBe('34%');
    } finally {
      act(() => useUiStore.setState(previous));
    }
  });

  it('starts at the blur of macOS, keeps a chosen one and resets it', () => {
    const previous = useUiStore.getState();
    try {
      act(() => useUiStore.setState({ backgroundBlur: null }));
      render(<SettingsDialog />);
      const slider = screen.getByRole('slider', { name: 'Background blur' });
      expect(slider.getAttribute('aria-valuetext')).toBe('25%');
      fireEvent.change(slider, { target: { value: '0' } });
      expect(slider.getAttribute('aria-valuetext')).toBe('0%');
      expect(JSON.parse(localStorage.getItem('herdsman-ui')!).state.backgroundBlur).toBe(0);
      fireEvent.click(screen.getByRole('button', { name: 'Reset background blur' }));
      expect(useUiStore.getState().backgroundBlur).toBeNull();
    } finally {
      act(() => useUiStore.setState(previous));
    }
  });

  it('shows custom themes and selects the default if the saved theme disappears', () => {
    useThemeFiles.setState({ files: [{
      file: 'custom-night.json',
      text: JSON.stringify({ name: 'Custom Night', appearance: 'dark', background: '#202020', foreground: '#ffffff' }),
    }] });
    render(<SettingsDialog />);
    const dark = within(screen.getByRole('radiogroup', { name: 'Dark themes' }));
    const custom = dark.getByRole('radio', { name: 'Custom Night' });
    fireEvent.click(custom);
    expect(custom.getAttribute('aria-checked')).toBe('true');
    act(() => useThemeFiles.setState({ files: [] }));
    expect(dark.queryByRole('radio', { name: 'Custom Night' })).toBeNull();
    expect(dark.getByRole('radio', { name: 'Dark' }).getAttribute('aria-checked')).toBe('true');
  });

  it('shows Reset only for a non-default font and resets it', () => {
    render(<SettingsDialog />);
    expect(screen.queryByRole('button', { name: 'Reset code font' })).toBeNull();
    act(() => useUiStore.getState().setCodeFont('menlo'));
    expect(screen.getByRole('button', { name: 'Code font' }).textContent).toContain('Menlo');
    fireEvent.click(screen.getByRole('button', { name: 'Reset code font' }));
    expect(useUiStore.getState().codeFont).toBe('system-mono');
  });

  it('applies and restores a code font size independently of content text size', async () => {
    function SettingsWithZoom() {
      useZoomEffect();
      return <SettingsDialog />;
    }

    const rootStyle = document.documentElement.style;
    const previousStyle = document.documentElement.getAttribute('style');
    const previousSettings = useUiStore.getState();
    try {
      act(() => useUiStore.setState({ codeFontSize: null, contentStep: 2 }));
      render(<SettingsWithZoom />);
      const size = screen.getByRole('status', { name: 'Current code font size' });
      expect(size.textContent).toBe('14');
      expect(rootStyle.getPropertyValue('--code-font-size')).toBe('');
      fireEvent.click(screen.getByRole('button', { name: 'Increase code font size' }));
      expect(size.textContent).toBe('15');
      expect(rootStyle.getPropertyValue('--code-font-size')).toBe('15px');
      expect(rootStyle.getPropertyValue('--content-step')).toBe('2px');

      const saved = localStorage.getItem('herdsman-ui')!;
      await act(async () => {
        useUiStore.getState().setCodeFontSize(null);
        localStorage.setItem('herdsman-ui', saved);
        await useUiStore.persist.rehydrate();
      });
      expect(size.textContent).toBe('15');
      expect(rootStyle.getPropertyValue('--code-font-size')).toBe('15px');

      fireEvent.click(screen.getByRole('button', { name: 'Decrease code font size' }));
      expect(size.textContent).toBe('14');
      expect(rootStyle.getPropertyValue('--code-font-size')).toBe('14px');
      fireEvent.click(screen.getByRole('button', { name: 'Reset code font size' }));
      expect(useUiStore.getState().codeFontSize).toBeNull();
      expect(rootStyle.getPropertyValue('--code-font-size')).toBe('');
      expect(rootStyle.getPropertyValue('--content-step')).toBe('2px');
    } finally {
      act(() => useUiStore.setState(previousSettings));
      if (previousStyle === null) document.documentElement.removeAttribute('style');
      else document.documentElement.setAttribute('style', previousStyle);
    }
  });

  it('lists installed families, filters by search and picks one', async () => {
    render(<SettingsDialog />);
    fireEvent.click(screen.getByRole('button', { name: 'Interface font' }));
    expect(await screen.findByRole('option', { name: /Georgia/ })).toBeTruthy();
    expect(screen.getByRole('option', { name: /^System/ }).getAttribute('aria-selected')).toBe('true');
    fireEvent.change(screen.getByRole('textbox', { name: 'Search interface font' }), { target: { value: 'geo' } });
    expect(screen.queryByRole('option', { name: /Arial/ })).toBeNull();
    fireEvent.click(screen.getByRole('option', { name: /Georgia/ }));
    expect(useUiStore.getState().uiFont).toBe('family:Georgia');
  });

  it('selects a code font with the keyboard and restores the saved choice and Reset', async () => {
    render(<SettingsDialog />);
    fireEvent.click(screen.getByRole('button', { name: 'Code font' }));
    const option = await screen.findByRole('option', { name: 'Menlo' });
    expect(option.querySelector('span')?.style.fontFamily).toContain('Menlo');
    const search = screen.getByRole('textbox', { name: 'Search code font' });
    fireEvent.change(search, { target: { value: 'no-such-font' } });
    expect(screen.getByText('No fonts found')).toBeTruthy();
    fireEvent.change(search, { target: { value: 'menlo' } });
    fireEvent.keyDown(search, { key: 'Enter' });
    expect(useUiStore.getState()).toMatchObject({ codeFont: 'family:Menlo', uiFont: 'system' });

    const root = document.createElement('div');
    async function restoreFontStack() {
      const saved = localStorage.getItem('herdsman-ui')!;
      await act(async () => {
        useUiStore.setState({ codeFont: 'monaco' });
        localStorage.setItem('herdsman-ui', saved);
        await useUiStore.persist.rehydrate();
      });
      const { uiFont, codeFont } = useUiStore.getState();
      applyFonts(uiFont, codeFont, root);
      return root.style.getPropertyValue('--font-mono');
    }

    expect(await restoreFontStack()).toBe("'Menlo', 'Geist Mono', ui-monospace, monospace");
    fireEvent.click(screen.getByRole('button', { name: 'Reset code font' }));
    expect(await restoreFontStack()).toBe("ui-monospace, 'Geist Mono', ui-monospace, monospace");
    expect(root.style.getPropertyValue('--font-sans')).toBe("-apple-system, system-ui, 'Geist', system-ui, sans-serif");
  });

  it('lists built-in themes by brightness in the Light and Dark galleries', () => {
    render(<SettingsDialog />);
    const light = within(screen.getByRole('radiogroup', { name: 'Light themes' }));
    const dark = within(screen.getByRole('radiogroup', { name: 'Dark themes' }));
    expect(light.getAllByRole('radio').map((radio) => radio.getAttribute('aria-label'))).toEqual(['Light', 'Sand']);
    expect(dark.getAllByRole('radio').map((radio) => radio.getAttribute('aria-label'))).toEqual(['Dark', 'Graphite', 'Midnight']);
    fireEvent.click(light.getByRole('radio', { name: 'Sand' }));
    expect(useUiStore.getState().lightTheme).toBe('sand');
  });

  it('shows where custom themes go and that nothing is wrong', () => {
    render(<SettingsDialog />);
    expect(screen.getByText('Custom themes')).toBeTruthy();
    expect(screen.getByText('No problems found')).toBeTruthy();
  });

  it('lists problems with custom theme files and offers valid ones in the gallery', () => {
    useThemeFiles.setState({
      files: [
        { file: 'bad.json', text: '{"background":"beige","foreground":"#000000"}' },
        { file: 'sepia.json', text: '{"background":"#fbf7ef","foreground":"#2a2622"}' },
      ],
    });
    render(<SettingsDialog />);
    const list = screen.getByLabelText('Theme problems');
    expect(list.textContent).toContain('bad.json · background');
    expect(list.textContent).toContain('skipped');
    const light = within(screen.getByRole('radiogroup', { name: 'Light themes' }));
    expect(light.getByRole('radio', { name: 'sepia' })).toBeTruthy();
  });
});
