import { useEffect } from 'react';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { useAppearanceEffect } from '@/lib/theme';
import { useUiStore } from '@/stores/useUiStore';
import TerminalView from './TerminalView';

function closeTerminalWindow() {
  return getCurrentWindow().close();
}

export default function TerminalWindow({ address }: { address: string }) {
  useAppearanceEffect();

  useEffect(() => {
    function syncPreferences(event: StorageEvent) {
      if (event.key === useUiStore.persist.getOptions().name) {
        void useUiStore.persist.rehydrate();
      }
    }
    window.addEventListener('storage', syncPreferences);
    return () => window.removeEventListener('storage', syncPreferences);
  }, []);

  return (
    <main className="h-full bg-ground">
      <div className="flex h-full flex-col bg-term-bg">
        <TerminalView address={address} live onCloseWindow={closeTerminalWindow} />
      </div>
    </main>
  );
}
