import { NativeSelect } from '@/components/ui/input';
import { NOTE_MODELS } from '@/components/notes/NoteDialog';
import { useUiStore } from '@/stores/useUiStore';
import { GROUP, Row } from './Row';
import { t } from '@/lib/i18n';

export function NotesSettingsSection() {
  const model = useUiStore((s) => s.notesModel);
  const setModel = useUiStore((s) => s.setNotesModel);
  return (
    <div className={GROUP}>
      <Row label={t('Default model')} htmlFor="notes-model"
        hint={t('The model that writes your notes. It runs with the first Claude provider that is on in Settings → Providers. You can choose another one in the New note dialog.')}>
        <NativeSelect id="notes-model" aria-describedby="notes-model-hint" className="h-8 w-48"
          value={NOTE_MODELS.some((m) => m.value === model) ? model : 'haiku'} onChange={(e) => setModel(e.target.value)}>
          {NOTE_MODELS.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
        </NativeSelect>
      </Row>
    </div>
  );
}
