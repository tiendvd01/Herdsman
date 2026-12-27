import { AppShell } from '@/components/layout/AppShell';
import { CommandDialog } from '@/components/command/CommandDialog';
import { NoteDialog } from '@/components/notes/NoteDialog';
import { Toaster } from '@/components/ui/toast';
import { TooltipProvider } from '@/components/ui/tooltip';
import { useBackendEvents } from '@/lib/events';
import { useAppearanceEffect } from '@/lib/theme';
import { useStartScreen } from '@/lib/useStartScreen';

export default function App() {
  useAppearanceEffect();
  useBackendEvents();
  useStartScreen();
  return (
    <TooltipProvider delayDuration={300}>
      <AppShell />
      <CommandDialog />
      <NoteDialog />
      <Toaster />
    </TooltipProvider>
  );
}
