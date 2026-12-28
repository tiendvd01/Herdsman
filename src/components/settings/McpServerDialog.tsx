// add or edit an MCP server managed by Herdsman. Secret values are write-only.
import { useState } from 'react';
import { Plus, X } from 'lucide-react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogFooter, DialogHeader } from '@/components/ui/dialog';
import { field, Input, Label, NativeSelect } from '@/components/ui/input';
import type { McpServerInput, McpServerView, McpTransport } from '@/lib/api';
import { cn } from '@/lib/utils';
import { t } from '@/lib/i18n';

export interface Row {
  key: string;
  value: string;
  /** Not a secret, so the value is shown. */
  plain?: boolean;
  /** The key under which the app stores a secret value. Leaving `value` empty keeps it, as long as the key stays. */
  stored?: string;
}

const rows = (items: { key: string; set: boolean }[] | undefined): Row[] =>
  (items ?? []).map((item) => ({ key: item.key, value: '', stored: item.set ? item.key : undefined }));

/** The values are secret. With `allowPlain` the user can say otherwise. */
export function KeyValueRows({ label, keyLabel, rows: list, onChange, allowPlain }: {
  label: string;
  keyLabel: string;
  rows: Row[];
  onChange: (rows: Row[]) => void;
  allowPlain?: boolean;
}) {
  const update = (i: number, patch: Partial<Row>) => onChange(list.map((row, j) => (j === i ? { ...row, ...patch } : row)));
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="mb-1 text-sm font-medium">{label}</legend>
      {list.map((row, i) => (
        <div key={i} className="flex flex-wrap items-center gap-2">
          <Input aria-label={t('{keyLabel} {i} name', { keyLabel, i: i + 1 })} placeholder={keyLabel} value={row.key}
            onChange={(e) => update(i, { key: e.target.value })} className="min-w-40 flex-1 font-mono" />
          <div className={cn('flex flex-1 items-center gap-2', allowPlain ? 'min-w-72' : 'min-w-60')}>
            <Input aria-label={t('{keyLabel} {i} value', { keyLabel, i: i + 1 })} type={row.plain ? 'text' : 'password'} autoComplete="off"
              placeholder={row.stored === undefined ? t('Value') : row.stored === row.key && !row.plain ? t('Saved in the Keychain') : t('Enter the value again')}
              value={row.value} onChange={(e) => update(i, { value: e.target.value })} className="min-w-0 flex-1" />
            {allowPlain && (
              <label className="flex shrink-0 items-center gap-1.5 text-xs">
                <Checkbox aria-label={t('{keyLabel} {i} secret', { keyLabel, i: i + 1 })} checked={!row.plain} onChange={(e) => update(i, { plain: !e.target.checked })} />
                {t('Secret')}
              </label>
            )}
            <Button type="button" variant="ghost" size="icon" aria-label={t('Remove {name}', { name: row.key || keyLabel })}
              onClick={() => onChange(list.filter((_, j) => j !== i))}>
              <X aria-hidden="true" />
            </Button>
          </div>
        </div>
      ))}
      <Button type="button" variant="outline" size="sm" className="self-start"
        onClick={() => onChange([...list, { key: '', value: '' }])}>
        <Plus data-icon="inline-start" /> {t('Add {keyLabel}', { keyLabel: keyLabel.toLowerCase() })}
      </Button>
    </fieldset>
  );
}

export function McpServerDialog({ server, open, onOpenChange, onSave, busy, error }: {
  server?: McpServerView;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSave: (input: McpServerInput) => void;
  busy: boolean;
  error: string;
}) {
  const [name, setName] = useState(server?.name ?? '');
  const [transport, setTransport] = useState<McpTransport>(server?.transport ?? 'stdio');
  const [command, setCommand] = useState(server?.command ?? '');
  const [args, setArgs] = useState((server?.args ?? []).join('\n'));
  const [url, setUrl] = useState(server?.url ?? '');
  const [env, setEnv] = useState(rows(server?.env));
  const [headers, setHeaders] = useState(rows(server?.headers));
  const stdio = transport === 'stdio';
  const pack = (list: Row[]) => list.map((row) => (row.value ? { key: row.key, value: row.value } : { key: row.key }));

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader
          title={server ? t('Edit {name}', { name: server.name }) : t('Add MCP server')}
          description={t('Values of environment variables and headers are stored in the Keychain.')}
        />
        <form className="flex flex-col gap-4" onSubmit={(e) => {
          e.preventDefault();
          onSave({
            id: server?.id,
            name,
            transport,
            command: stdio ? command : undefined,
            args: stdio ? args.split('\n').map((arg) => arg.trim()).filter(Boolean) : [],
            url: stdio ? undefined : url,
            env: stdio ? pack(env) : [],
            headers: stdio ? [] : pack(headers),
          });
        }}>
          <div className="flex flex-col gap-2">
            <Label htmlFor="mcp-name">{t('Name')}</Label>
            <Input id="mcp-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="github-tools" className="font-mono" />
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="mcp-transport">{t('Transport')}</Label>
            <NativeSelect id="mcp-transport" value={transport} onChange={(e) => setTransport(e.target.value as McpTransport)}>
              <option value="stdio">{t('Local command (stdio)')}</option>
              <option value="http">HTTP</option>
              <option value="sse">Server-sent events (SSE)</option>
            </NativeSelect>
          </div>
          {stdio ? (
            <>
              <div className="flex flex-col gap-2">
                <Label htmlFor="mcp-command">{t('Command')}</Label>
                <Input id="mcp-command" value={command} onChange={(e) => setCommand(e.target.value)} placeholder="npx" className="font-mono" />
              </div>
              <div className="flex flex-col gap-2">
                <Label htmlFor="mcp-args">{t('Arguments')}</Label>
                <textarea id="mcp-args" value={args} onChange={(e) => setArgs(e.target.value)} rows={3}
                  placeholder={'-y\n@acme/mcp-server'}
                  className={cn(field, 'py-2 font-mono text-sm')} />
                <p className="text-xs text-muted-foreground">{t('One argument per line.')}</p>
              </div>
              <KeyValueRows label={t('Environment variables')} keyLabel={t('Variable')} rows={env} onChange={setEnv} />
            </>
          ) : (
            <>
              <div className="flex flex-col gap-2">
                <Label htmlFor="mcp-url">URL</Label>
                <Input id="mcp-url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://example.com/mcp" />
              </div>
              <KeyValueRows label={t('Headers')} keyLabel={t('Header')} rows={headers} onChange={setHeaders} />
            </>
          )}
          {error ? <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert> : null}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>{t('Cancel')}</Button>
            <Button type="submit" disabled={busy || !name.trim()}>{busy ? t('Saving…') : server ? t('Save') : t('Add server')}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
