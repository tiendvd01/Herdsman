import { useState, type ComponentProps } from 'react';
import { useMutation } from '@tanstack/react-query';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogFooter, DialogHeader } from '@/components/ui/dialog';
import { EngineIcon } from '@/components/ui/engine-icon';
import { Input, Label } from '@/components/ui/input';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { api, errMsg } from '@/lib/api';
import { ENGINE_LABEL, loadProviders, useProviderStore } from '@/stores/useProviderStore';
import { ColorPicker } from './providerSettings';
import { t } from '@/lib/i18n';

const ENGINES = ['claude', 'codex'] as const;

/** The name as a part of a path. */
const slug = (name: string) =>
  name.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '') || 'account';

/** `onClose` gets the ID of the provider that was added. */
export function AddProviderDialog({ onClose, onCloseAutoFocus }: {
  onClose: (added?: string) => void;
  onCloseAutoFocus: ComponentProps<typeof DialogContent>['onCloseAutoFocus'];
}) {
  const [engine, setEngine] = useState<(typeof ENGINES)[number]>('claude');
  const [name, setName] = useState('');
  const [color, setColor] = useState(() => {
    const taken = useProviderStore.getState().providers.filter(({ removed }) => !removed).map((provider) => provider.color);
    return [1, 2, 3, 4, 5, 6].find((color) => !taken.includes(color)) ?? null;
  });
  /** Undefined until the user edits it. */
  const [folder, setFolder] = useState<string>();
  const home = folder ?? (name.trim() && `~/.${engine}-${slug(name)}`);
  const add = useMutation({
    mutationFn: () => api.providerAdd({ engine, name: name.trim(), color, home: home.trim() || null }),
    networkMode: 'always',
    onSuccess: async ({ id }) => {
      // The provider is added, also when the list cannot be read again.
      await loadProviders().catch(console.error);
      onClose(id);
    },
  });

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent onCloseAutoFocus={onCloseAutoFocus}>
        <DialogHeader title={t('Add provider')} description={t('Another account of Claude or Codex, with settings of its own.')} />
        <form className="flex flex-col gap-4" onSubmit={(event) => {
          event.preventDefault();
          if (name.trim() && !add.isPending) add.mutate();
        }}>
          <RadioGroup aria-label={t('Agent')} orientation="horizontal" value={engine} onValueChange={(value) => setEngine(value as typeof engine)} className="flex gap-2">
            {ENGINES.map((value) => (
              <RadioGroupItem key={value} value={value} aria-label={ENGINE_LABEL[value]}
                className="flex flex-1 cursor-pointer items-center gap-2 rounded-xl bg-surface p-3 text-sm font-medium text-foreground hover:bg-accent aria-checked:font-semibold">
                <span aria-hidden="true" className="flex"><EngineIcon engine={value} tooltip={false} className="size-5" /></span>{ENGINE_LABEL[value]}
              </RadioGroupItem>
            ))}
          </RadioGroup>
          <div className="flex flex-col gap-2">
            <Label htmlFor="provider-name">{t('Name')}</Label>
            <Input id="provider-name" autoFocus maxLength={40} placeholder={t('Personal')} value={name} onChange={(event) => { setName(event.target.value); add.reset(); }} />
          </div>
          <div className="flex flex-col gap-2">
            <span aria-hidden="true" className="text-sm font-medium">{t('Color')}</span>
            <ColorPicker value={color} onChange={setColor} />
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="provider-folder">{t('Config folder')}</Label>
            <Input id="provider-folder" aria-describedby="provider-folder-hint" className="font-mono" spellCheck={false} placeholder={`~/.${engine}-personal`} value={home}
              onChange={(event) => { setFolder(event.target.value); add.reset(); }} />
            <p id="provider-folder-hint" className="text-xs text-muted-foreground">
              {folder?.trim() === '' ? t('Without a folder it shares the sign-in, the settings and the conversations of the default folder of {ENGINELABEL}.', { ENGINELABEL: ENGINE_LABEL[engine] })
                : t('Herdsman creates the folder, and it cannot be changed later. The global instructions, skills, MCP servers and permissions of the default folder do not apply in it. Leave the field empty to share the default folder and its sign-in.')}
            </p>
          </div>
          {add.isError && <Alert variant="destructive"><AlertDescription className="wrap-anywhere">{errMsg(add.error)}</AlertDescription></Alert>}
          <DialogFooter>
            <Button variant="outline" onClick={() => onClose()}>{t('Cancel')}</Button>
            <Button type="submit" disabled={!name.trim() || add.isPending}>{add.isPending ? t('Adding…') : t('Add provider')}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
