// The files of a skill in the Skills screen: opening them from the list, saving them, and unsaved edits.
import { EditorView } from '@codemirror/view';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { UnsavedEditsDialog } from '@/components/files/UnsavedEditsDialog';
import { ProjectSkillsSection } from '@/components/settings/ProjectSkillsSection';
import { SkillEditor } from '@/components/settings/SkillEditor';
import { Toaster } from '@/components/ui/toast';
import { TooltipProvider } from '@/components/ui/tooltip';
import { api } from '@/lib/api';
import { skillsView, usePanelStore } from '@/stores/usePanelStore';
import { useUiStore } from '@/stores/useUiStore';
import { fileOnView, mockTextSize, resetPanels } from './testPanel';

const HOME = '/home/.claude/skills';
let disk: Record<string, string>;
let client: QueryClient;

const contents = () => screen.getByLabelText('File contents');
const editor = () => EditorView.findFromDOM(contents().closest<HTMLElement>('.cm-editor')!)!;
const type = (text: string) => act(() => editor().dispatch({ changes: { from: 0, insert: text }, userEvent: 'input.type' }));
const row = (name: string) => screen.getByRole('button', { name: `Edit ${name}` });
const shown = () => fileOnView(skillsView('p1'))?.path;
const question = () => screen.queryByRole('dialog', { name: 'Save changes to SKILL.md?' });

beforeEach(async () => {
  mockTextSize();
  resetPanels();
  disk = { [`${HOME}/commit/SKILL.md`]: 'Old description', [`${HOME}/review/SKILL.md`]: 'Review', [`${HOME}/review/references/list.md`]: 'List' };
  vi.spyOn(document, 'hasFocus').mockReturnValue(true);
  vi.spyOn(api, 'secureInput').mockResolvedValue(undefined);
  vi.spyOn(api, 'projectSkillCatalog').mockImplementation(async () => ({
    sources: [], enabled: [],
    skills: ['commit', 'review'].map((name) => ({
      source_id: 'native:user', directory: name, name, description: disk[`${HOME}/${name}/SKILL.md`], path: `${HOME}/${name}`,
      enabled: false, native: true, global: true, reason: null,
    })),
  }));
  vi.spyOn(api, 'skillFiles').mockImplementation(async (_, skill) => Object.keys(disk).filter((path) => path.startsWith(`${skill}/`))
    .map((path) => ({ name: path.slice(path.lastIndexOf('/') + 1), path: path.slice(skill.length + 1), directory: false })));
  vi.spyOn(api, 'skillFileRead').mockImplementation(async (_, path) => ({ text: disk[path], writable: true }));
  vi.spyOn(api, 'skillFileSave').mockImplementation(async (_, path, _baseline, text) => { disk[path] = text; });
  useUiStore.setState({ vimMode: true, rightOpen: false });
  client = new QueryClient();
  client.setQueryData(['model-catalog', 'p2', 'claude'], { models: [], commands: [] });
  render(
    <QueryClientProvider client={client}>
      <TooltipProvider><ProjectSkillsSection projectId="p1" /><SkillEditor projectId="p1" /><UnsavedEditsDialog /><Toaster /></TooltipProvider>
    </QueryClientProvider>,
  );
  await screen.findByRole('button', { name: 'Edit commit' });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it('edits a global skill with the keys of Vim and shows its new description', async () => {
  expect(screen.getAllByText('Claude global')).toHaveLength(2);
  row('commit').focus();
  fireEvent.click(row('commit'));
  await waitFor(() => expect(document.activeElement).toBe(contents()));
  expect(document.querySelector('.cm-vim-panel')?.textContent).toContain('NORMAL');
  expect(editor().lineWrapping).toBe(true);
  // One file needs no list, and the side panel of the threads stays closed.
  expect(screen.queryByRole('navigation', { name: 'Files of the skill' })).toBeNull();
  expect(useUiStore.getState().rightOpen).toBe(false);

  type('New. ');
  fireEvent.keyDown(contents(), { key: ':' });
  const input = document.querySelector<HTMLInputElement>('.cm-vim-panel input')!;
  input.value = 'wq';
  fireEvent.keyDown(input, { key: 'Enter', keyCode: 13 });
  expect(await screen.findByText('New. Old description')).toBeTruthy();
  expect(api.skillFileSave).toHaveBeenCalledExactlyOnceWith('p1', `${HOME}/commit/SKILL.md`, 'Old description', 'New. Old description');
  await waitFor(() => expect(screen.queryByRole('region', { name: 'Skill editor' })).toBeNull());
  expect(document.activeElement).toBe(row('commit'));
  // A global skill is a command of every project.
  expect(client.getQueryState(['model-catalog', 'p2', 'claude'])?.isInvalidated).toBe(true);
});

it('asks about unsaved edits before another file takes the place', async () => {
  fireEvent.click(row('review'));
  const files = within(await screen.findByRole('navigation', { name: 'Files of the skill' }));
  expect(files.getAllByRole('button').map((button) => button.textContent)).toEqual(['SKILL.md', 'references/list.md']);
  await waitFor(contents);
  type('Draft ');

  fireEvent.click(files.getByRole('button', { name: 'references/list.md' }));
  fireEvent.click(within(question()!).getByRole('button', { name: 'Cancel' }));
  expect([shown(), editor().state.sliceDoc()]).toEqual([`${HOME}/review/SKILL.md`, 'Draft Review']);

  fireEvent.click(row('commit'));
  fireEvent.click(within(question()!).getByRole('button', { name: 'Discard' }));
  await waitFor(() => expect(editor().state.sliceDoc()).toBe('Old description'));
  expect(shown()).toBe(`${HOME}/commit/SKILL.md`);
  expect(usePanelStore.getState().panels[skillsView('p1')]?.tabs).toHaveLength(1);
  expect(api.skillFileSave).not.toHaveBeenCalled();
});

it('keeps the edits when the file cannot be saved', async () => {
  vi.mocked(api.skillFileSave).mockRejectedValue({ code: 'file_conflict', message: 'This file changed on disk. Your edits are still here.' });
  fireEvent.click(row('commit'));
  await waitFor(contents);
  type('Mine. ');
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  expect(await screen.findByText('This file changed on disk. Your edits are still here.')).toBeTruthy();
  expect(editor().state.sliceDoc()).toBe('Mine. Old description');
});

it('expands with Cmd+Enter and closes with Esc or a press outside, but not over unsaved edits', async () => {
  vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(1000);
  const drawer = () => screen.queryByRole('region', { name: 'Skill editor' });
  const press = (key: string, ctrlKey = false) => fireEvent.keyDown(contents(), { key, ctrlKey });
  fireEvent.click(row('commit'));
  await waitFor(contents);
  expect(drawer()!.style.width).toBe('600px');
  press('Enter', true);
  expect(drawer()!.style.width).toBe('1000px');
  // The editor would add a line with this key.
  expect(editor().state.sliceDoc()).toBe('Old description');
  press('Escape');
  expect(drawer()).toBeNull();

  fireEvent.click(row('commit'));
  await waitFor(contents);
  expect(drawer()!.style.width).toBe('600px');
  press('i');
  type('Mine. ');
  press('Escape');
  expect(question()).toBeNull();
  press('Escape');
  fireEvent.click(within(question()!).getByRole('button', { name: 'Cancel' }));
  expect(drawer()).toBeTruthy();
  fireEvent.pointerDown(screen.getByRole('textbox', { name: 'Search skills' }));
  fireEvent.click(within(question()!).getByRole('button', { name: 'Discard' }));
  expect(drawer()).toBeNull();
});
