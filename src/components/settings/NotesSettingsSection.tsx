import { NativeSelect } from '@/components/ui/input';
import { NOTE_MODELS } from '@/components/notes/NoteDialog';
import { useUiStore } from '@/stores/useUiStore';

export function NotesSettingsSection() {
  const model = useUiStore((s) => s.notesModel);
  const setModel = useUiStore((s) => s.setNotesModel);
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 py-3">
      <div className="flex min-w-40 flex-1 flex-col gap-0.5">
        <label htmlFor="notes-model" className="text-sm font-semibold">Default model</label>
        <p id="notes-model-hint" className="text-xs text-muted-foreground">
          The model the Notes assistant uses, through the <code className="font-mono text-foreground">claude</code> CLI. You can switch it for one note in the dialog.
        </p>
      </div>
      <NativeSelect id="notes-model" aria-describedby="notes-model-hint" className="h-8.5 w-48 bg-surface"
        value={NOTE_MODELS.some((m) => m.value === model) ? model : 'haiku'} onChange={(e) => setModel(e.target.value)}>
        {NOTE_MODELS.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
      </NativeSelect>
    </div>
  );
}
