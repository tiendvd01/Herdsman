import { useEffect } from 'react';
import { AppShell } from '@/components/layout/AppShell';
import { CommandDialog } from '@/components/command/CommandDialog';
import { NoteDialog } from '@/components/notes/NoteDialog';
import { Toaster } from '@/components/ui/toast';
import { TooltipProvider } from '@/components/ui/tooltip';
import { useBackendEvents } from '@/lib/events';
import { useAppearanceEffect } from '@/lib/theme';
import { useStartScreen } from '@/lib/useStartScreen';
import { useUiStore } from '@/stores/useUiStore';

export default function App() {
  useAppearanceEffect();
  useBackendEvents();
  useStartScreen();
  const language = useUiStore((s) => s.language);
  useEffect(() => { document.documentElement.lang = language; }, [language]);
  return (
    // The texts are read while rendering, so another language renders everything anew.
    <TooltipProvider key={language} delayDuration={300}>
      <AppShell />
      <CommandDialog />
      <NoteDialog />
      <Toaster />
    </TooltipProvider>
  );
}
