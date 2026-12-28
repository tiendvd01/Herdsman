import { UpdateButton } from '@/components/layout/UpdateButton';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Switch } from '@/components/ui/switch';
import { canUpdate, downloadUpdate, useUpdateStore } from '@/stores/useUpdateStore';
import { useUiStore } from '@/stores/useUiStore';
import { version } from '../../../src-tauri/tauri.conf.json';
import { GROUP, Row } from './Row';

export function AboutSettingsSection() {
  const { step, update, error } = useUpdateStore();
  const auto = useUiStore((s) => s.autoUpdate);
  const setAuto = useUiStore((s) => s.setAutoUpdate);
  if (!canUpdate()) return <div className={GROUP}><Row label={`Herdsman v${version}`} hint="This build does not update itself." /></div>;
  const state = step === 'latest' ? 'This is the latest version.'
    : step === 'ready' || step === 'restarting' ? `Version ${update?.version} is ready to install.`
    : update ? `Version ${update.version} is available.`
    : '';
  return (
    <div className={GROUP}>
      <Row label={`Herdsman v${version}`} hint={<span role="status">{state}</span>}>
        <UpdateButton size="sm" variant="outline" />
      </Row>
      {error && <Alert variant="destructive" className="rounded-none px-4"><AlertDescription className="wrap-anywhere">{error}</AlertDescription></Alert>}
      <Row label="Update automatically" hint="Downloads a new version as soon as there is one, and installs it when you choose Restart to Update. When this is off, Herdsman only tells you about it.">
        <Switch aria-label="Update automatically" checked={auto} onCheckedChange={(on) => {
          setAuto(on);
          if (on) void downloadUpdate();
        }} />
      </Row>
    </div>
  );
}
