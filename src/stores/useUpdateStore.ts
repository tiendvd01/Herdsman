// New versions of the app itself: AppShell looks for them, and the status bar and Settings → About show how far the update is.
import { invoke, isTauri } from '@tauri-apps/api/core';
import { check, type Update } from '@tauri-apps/plugin-updater';
import { create } from 'zustand';
import { toast } from '@/components/ui/toast';
import { errMsg } from '@/lib/api';
import { IS_MAC } from '@/lib/platform';
import { reviewFiles } from './usePanelStore';
import { useUiStore } from './useUiStore';
import { t } from '@/lib/i18n';

interface UpdateState {
  /** `latest` once a check found nothing newer. */
  step: 'idle' | 'checking' | 'latest' | 'available' | 'downloading' | 'ready' | 'restarting';
  /** The newer version that the last check found. */
  update: Update | null;
  /** Why the last step failed. */
  error: string | null;
}

export const useUpdateStore = create<UpdateState>(() => ({ step: 'idle', update: null, error: null }));
const { getState: get, setState: set } = useUpdateStore;

/** Releases are for macOS, and the app of `tauri dev` cannot replace itself. */
export const canUpdate = () => import.meta.env.PROD && IS_MAC && isTauri();

export async function checkForUpdate() {
  const { step, update: known } = get();
  if (step !== 'idle' && step !== 'latest' && step !== 'available') return;
  set({ step: 'checking', error: null });
  let update: Update | null;
  try {
    update = await check({ timeout: 15_000 });
  } catch (error) {
    set({ step: known ? 'available' : 'idle', error: errMsg(error) });
    return;
  }
  void known?.close().catch(() => {});
  set({ step: update ? 'available' : 'latest', update });
  // The user already knows of this version, and its download may have failed.
  if (!update || update.version === known?.version) return;
  if (useUiStore.getState().autoUpdate) await downloadUpdate();
  else toast(t('Herdsman v{version} is available.', { version: update.version }), 'info', { label: t('Update'), run: () => void downloadUpdate() });
}

export async function downloadUpdate() {
  const { step, update } = get();
  if (step !== 'available' || !update) return;
  set({ step: 'downloading', error: null });
  try {
    await update.download(undefined, { timeout: 10 * 60_000 });
    set({ step: 'ready' });
    toast(t('Herdsman v{version} is ready to install.', { version: update.version }), 'info', { label: t('Restart to Update'), run: restartToUpdate });
  } catch (error) {
    set({ step: 'available', error: errMsg(error) });
    toast(t('Could not download Herdsman v{version}: {error}', { version: update.version, error: errMsg(error) }), 'error');
  }
}

export function restartToUpdate() {
  reviewFiles(() => void install());
}

async function install() {
  const { step, update } = get();
  if (step !== 'ready' || !update) return;
  set({ step: 'restarting', error: null });
  try {
    await update.install();
    await invoke('exit_after_file_review', { restart: true });
  } catch (error) {
    set({ step: 'ready', error: errMsg(error) });
    toast(errMsg(error), 'error');
  }
}
