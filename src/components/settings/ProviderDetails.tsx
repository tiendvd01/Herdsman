// The settings of one provider. Switches and models are saved at once, texts with their button.
import { useEffect, useId, useRef, useState } from 'react';
import { useMutation, useMutationState, useQueryClient, type UseQueryResult } from '@tanstack/react-query';
import { open } from '@tauri-apps/plugin-dialog';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { ConfirmDialog } from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { EngineIcon } from '@/components/ui/engine-icon';
import { field, Input, Label } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Spinner } from '@/components/ui/spinner';
import { Switch } from '@/components/ui/switch';
import { toast } from '@/components/ui/toast';
import { api, errMsg } from '@/lib/api';
import { usePathLabel } from '@/lib/homePath';
import type { Engine, Provider, ProviderStatus } from '@/lib/types';
import { cn } from '@/lib/utils';
import { ENGINE_LABEL, loadProviders, putProvider, useProvider } from '@/stores/useProviderStore';
import { KeyValueRows, type Row as Variable } from './McpServerDialog';
import { ProviderModels } from './ProviderModels';
import { ProviderSignIn } from './ProviderSignIn';
import { ColorPicker, isOutdated, useProviderChange } from './providerSettings';
import { GROUP, GROUP_TITLE, Row } from './Row';
import { t } from '@/lib/i18n';

type Status = UseQueryResult<ProviderStatus>;

const SECTION = 'flex flex-col gap-2';
const HINT = 'text-xs text-muted-foreground';

export function ProviderDetails({ provider, status, onRemoved }: { provider: Provider; status: Status; onRemoved: () => void }) {
  const { id, engine, name, usage } = provider;
  const titleId = useId();
  const change = useProviderChange(id);
  const builtIn = id === engine;
  return (
    <article aria-labelledby={titleId} className="flex flex-col gap-4">
      <h3 id={titleId} className="flex items-center gap-2 px-4 pt-1 text-base font-semibold">
        <span aria-hidden="true" className="flex"><EngineIcon engine={engine} provider={id} tooltip={false} className="size-5" /></span>
        <span className="min-w-0 wrap-anywhere">{name}</span>
      </h3>
      <div className={GROUP}>
        <State provider={provider} status={status} />
        <NameForm provider={provider} />
        <Row label={t('Show usage in the status bar')} hint={t('When this is off, Herdsman does not ask the account how much of its limits it has used.')}>
          <Switch aria-label={t('Show usage in the status bar')} checked={usage} onCheckedChange={(usage) => change.mutate(() => ({ usage }))} />
        </Row>
      </div>
      {engine === 'claude' && <Compaction provider={provider} />}
      <AgentForm provider={provider} status={status} />
      <ProviderModels provider={provider} installed={status.isPending ? undefined : status.data?.binary !== null} />
      {!builtIn && <Remove provider={provider} onRemoved={onRemoved} />}
    </article>
  );
}

/** Who is signed in, as far as the CLI tells. */
function accountText({ binary, signed_in, account, plan, method }: ProviderStatus) {
  if (signed_in === false) return t('Nobody is signed in.');
  if (!signed_in) return binary ? t('Could not find out who is signed in.') : t('Not known before the CLI is installed.');
  if (method === 'api_key') return t('Uses an API key.');
  if (!account) return plan ? t('Signed in with the {plan} plan.', { plan }) : t('Signed in.');
  return plan ? t('Signed in as {account} with the {plan} plan.', { account, plan }) : t('Signed in as {account}.', { account });
}

/** Names of variables that choose an account, by agent, as the backend counts them. */
const ACCOUNT: Partial<Record<Engine, RegExp>> = {
  claude: /^(ANTHROPIC_|CLAUDE_CODE_OAUTH_|CLAUDE_CODE_USE_|CLAUDE_SECURESTORAGE_CONFIG_DIR$)/,
  codex: /^(OPENAI_|CODEX_ACCESS_TOKEN$|CODEX_API_KEY$|CODEX_SQLITE_HOME$)/,
};
/** Names under those prefixes that choose no account, such as a model. */
const NOT_ACCOUNT = /^(ANTHROPIC_MODEL$|ANTHROPIC_DEFAULT_|ANTHROPIC_SMALL_FAST_MODEL|ANTHROPIC_LOG$|ANTHROPIC_BETAS$|OPENAI_LOG$)/;

function State({ provider, status: { data, isPending, error } }: { provider: Provider; status: Status }) {
  const { id, engine, home, env } = provider;
  const qc = useQueryClient();
  const main = useProvider(engine, engine);
  const { mutate: update } = useMutation({
    mutationKey: ['provider-update', id],
    mutationFn: () => api.providerUpdate(id),
    networkMode: 'always',
    // Other providers can run the same program, but the update only waits for its own check.
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['provider-status'] });
      return qc.refetchQueries({ queryKey: ['provider-status', id] }, { cancelRefetch: false });
    },
  });
  // An update takes a while, so it is found again after another provider was on view.
  const updates = useMutationState({ filters: { mutationKey: ['provider-update', id] }, select: ({ state }) => state });
  const last = updates[updates.length - 1];
  const updating = last?.status === 'pending';
  const outdated = isOutdated(data);
  const said = last?.error ? errMsg(last.error) : !updating && outdated && String(last?.data ?? '');
  const problem = error ? errMsg(error) : data?.problem;
  const unknown = isPending ? t('Checking…') : undefined;
  const version = useRef<HTMLSpanElement>(null);
  const wasOutdated = useRef(outdated);
  useEffect(() => {
    // The Update button goes once the version is current, and the focus would go with it.
    if (wasOutdated.current && !outdated && (document.activeElement ?? document.body) === document.body) version.current?.focus();
    wasOutdated.current = outdated;
  }, [outdated]);
  return (
    <>
      <Row label={t('Account')} hint={<>
        {data ? accountText(data) : unknown ?? t('Could not find out who is signed in.')}
        {id !== engine && !home && !env.some(({ name }) => ACCOUNT[engine]?.test(name) && !NOT_ACCOUNT.test(name)) && t(' It uses the sign-in of {name}.', { name: main.name })}
      </>}>
        {(id === engine || home) && <ProviderSignIn provider={provider} />}
      </Row>
      <Row label={t('Version')} hint={<span ref={version} tabIndex={-1} className="outline-none">{!data ? unknown ?? t('Could not find out the version.')
        : !data.binary ? t('Not installed. Herdsman downloads it when it is first needed.') : <>
          {data.version ?? t('Unknown')}
          {outdated && t('. Version {newest} is available. Agents that run keep theirs.', { newest: data.newest ?? '' })}
          {data.managed && t('. Downloaded by Herdsman. An installation of your own takes its place.')}
        </>}</span>}>
        {outdated && (
          <Button size="sm" variant="outline" disabled={updating} onClick={() => update()}>
            {updating && <Spinner data-icon="inline-start" />}{updating ? t('Updating…') : t('Update')}
          </Button>
        )}
      </Row>
      {problem && <Alert variant="destructive" className="rounded-none px-4"><AlertDescription className="wrap-anywhere">{problem}</AlertDescription></Alert>}
      {said && (
        <Alert variant={last?.error ? 'destructive' : 'default'} className="rounded-none px-4"><AlertDescription className="whitespace-pre-wrap wrap-anywhere">{said}</AlertDescription></Alert>
      )}
    </>
  );
}

function NameForm({ provider: { id, engine, name, color } }: { provider: Provider }) {
  const inputId = useId();
  const [draft, setDraft] = useState<{ name?: string; color?: number | null }>({});
  const next = { name, color, ...draft };
  const save = useMutation({
    mutationFn: () => api.providerChange(id, { name: next.name.trim(), color: next.color }),
    networkMode: 'always',
    onSuccess: (saved) => {
      putProvider(saved);
      setDraft({});
    },
  });
  const edit = (values: typeof draft) => {
    setDraft({ ...draft, ...values });
    save.reset();
  };
  // Without a name, one of the two from the start has that of its agent.
  const canSave = (next.name.trim() !== name || next.color !== color) && (!!next.name.trim() || id === engine) && !save.isPending;
  return (
    <form className="flex flex-col gap-3 px-4 py-3" onSubmit={(event) => {
      event.preventDefault();
      if (canSave) save.mutate();
    }}>
      <div className="flex flex-wrap items-end gap-x-4 gap-y-3">
        <div className="flex min-w-44 max-w-sm flex-1 flex-col gap-2">
          <Label htmlFor={inputId}>{t('Name')}</Label>
          <Input id={inputId} maxLength={40} placeholder={ENGINE_LABEL[engine]} value={next.name} onChange={(event) => edit({ name: event.target.value })} />
        </div>
        <div className="flex flex-col gap-2">
          <span aria-hidden="true" className="text-sm font-medium">{t('Color')}</span>
          <ColorPicker value={next.color} onChange={(color) => edit({ color })} />
        </div>
        <Button type="submit" variant="outline" disabled={!canSave}>{t('Save')}</Button>
      </div>
      {save.isError && <Alert variant="destructive"><AlertDescription>{errMsg(save.error)}</AlertDescription></Alert>}
    </form>
  );
}

/** Sizes in tokens near which Claude can compact by itself. */
const SIZES = [200_000, 300_000, 400_000, 500_000, 700_000, 1_000_000];

function Compaction({ provider: { id, compact_idle, compact_ahead, compact_at } }: { provider: Provider }) {
  const titleId = useId();
  const change = useProviderChange(id);
  const idleLabel = t('Compact first after a long break');
  const aheadLabel = t('Prepare in the background');
  const sizeLabel = t('Compact automatically');
  return (
    <section aria-labelledby={titleId} className={SECTION}>
      <h4 id={titleId} className={GROUP_TITLE}>{t('Compaction')}</h4>
      <div className={GROUP}>
        <Row label={idleLabel} hint={t('After an hour without a turn, Claude has to read a conversation again as a whole. If it holds 200,000 tokens or more, your next message compacts it first. The message box says so before you send, and lets you keep the full history.')}>
          <Switch aria-label={idleLabel} checked={compact_idle} onCheckedChange={(compact_idle) => change.mutate(() => ({ compact_idle }))} />
        </Row>
        <Row label={aheadLabel} hint={t('While the agent works, Claude writes most of the summary ahead, so that it stops for a shorter time when it compacts. This uses some of your limits. Applies when an agent starts.')}>
          <Switch aria-label={aheadLabel} checked={compact_ahead} onCheckedChange={(compact_ahead) => change.mutate(() => ({ compact_ahead }))} />
        </Row>
        <Row label={sizeLabel} hint={t('Claude compacts by itself shortly before a conversation reaches this size. A smaller size uses less of your limits. Applies when an agent starts.')}>
          <Select value={String(compact_at)} onValueChange={(size) => change.mutate(() => ({ compact_at: Number(size) || null }))}>
            <SelectTrigger aria-label={sizeLabel} className="w-44"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="null">{t('Claude decides')}</SelectItem>
              {SIZES.map((size) => <SelectItem key={size} value={String(size)}>{t('{size} tokens', { size: size.toLocaleString('en') })}</SelectItem>)}
            </SelectContent>
          </Select>
        </Row>
      </div>
    </section>
  );
}

/** An empty value keeps a secret as it is stored. Where nothing can be kept, null makes the backend ask for one. */
const pack = ({ key, value, plain, stored }: Variable) => ({ name: key, value: value || (plain && stored === undefined ? '' : null), secret: !plain });

function AgentForm({ provider: { id, engine, home, binary, args, env }, status: { data } }: { provider: Provider; status: Status }) {
  const inputId = useId();
  const qc = useQueryClient();
  const pathLabel = usePathLabel();
  const [draft, setDraft] = useState<{ binary?: string; args?: string; env?: Variable[] }>({});
  const save = useMutation({
    // Only what was changed. A program that is gone by now must not keep the user from saving a variable.
    mutationFn: ({ binary, args, env }: typeof draft) => api.providerChange(id, {
      ...binary !== undefined && { binary: binary.trim() || null },
      ...args !== undefined && { args: args.split('\n').map((arg) => arg.trim()).filter(Boolean) },
      ...env && { env: env.filter(({ key, value }) => key.trim() || value).map(pack) },
    }),
    networkMode: 'always',
    onSuccess: (saved) => {
      putProvider(saved);
      setDraft({});
      for (const queryKey of [['provider-status', id], ['model-catalog']]) void qc.invalidateQueries({ queryKey });
    },
  });
  const edit = (values: typeof draft) => {
    setDraft((draft) => ({ ...draft, ...values }));
    save.reset();
  };
  const folder = home ?? data?.home;
  return (
    <section aria-labelledby={`${inputId}-title`} className={SECTION}>
      <h4 id={`${inputId}-title`} className={GROUP_TITLE}>{t('Agent')}</h4>
      <div className={GROUP}>
        <div className="flex flex-col gap-1 px-4 py-3">
          <span className="text-sm font-medium">{t('Config folder')}</span>
          <code className="font-mono text-sm wrap-anywhere">{folder ? pathLabel(folder) : t('The default folder of {engine}', { engine: ENGINE_LABEL[engine] })}</code>
          <p className={HINT}>
            {t('It stays, because the sign-in and the conversations are stored there.')}
            {home && t(' The global instructions, skills, MCP servers and permissions of the default folder do not apply in it.')}
          </p>
        </div>
        <form onSubmit={(event) => {
          event.preventDefault();
          save.mutate(draft);
        }}>
          <fieldset disabled={save.isPending} className="flex flex-col gap-4 px-4 py-3">
            <div className="flex flex-col gap-2">
              <Label htmlFor={`${inputId}-program`}>{t('Program')}</Label>
              <div className="flex gap-2">
                <Input id={`${inputId}-program`} aria-describedby={`${inputId}-program-hint`} className="min-w-0 flex-1 font-mono" spellCheck={false}
                  placeholder={(!binary && data?.binary) || t('The installed one')} value={draft.binary ?? binary ?? ''} onChange={(event) => edit({ binary: event.target.value })} />
                <Button variant="outline" onClick={() => void open({ multiple: false })
                  .then((path) => { if (path) edit({ binary: path }); })
                  .catch((error) => toast(errMsg(error), 'error'))}>{t('Choose…')}</Button>
              </div>
              <p id={`${inputId}-program-hint`} className={HINT}>{t('The path of the {engine} command. Without one, Herdsman runs the one that is installed.', { engine })}</p>
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor={`${inputId}-args`}>{t('Arguments')}</Label>
              <textarea id={`${inputId}-args`} aria-describedby={`${inputId}-args-hint`} rows={3} spellCheck={false}
                value={draft.args ?? args.join('\n')} onChange={(event) => edit({ args: event.target.value })}
                className={cn(field, 'py-2 font-mono text-sm')} />
              <p id={`${inputId}-args-hint`} className={HINT}>{t('One argument in each line. What a thread sets itself, such as its mode, wins over them.')}</p>
            </div>
            <KeyValueRows allowPlain label={t('Environment variables')} keyLabel={t('Variable')} onChange={(env) => edit({ env })}
              rows={draft.env ?? env.map(({ name, value, secret }) => ({ key: name, value: value ?? '', plain: !secret, stored: secret ? name : undefined }))} />
            {save.isError && <Alert variant="destructive"><AlertDescription className="wrap-anywhere">{errMsg(save.error)}</AlertDescription></Alert>}
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
              <Button type="submit" variant="outline" disabled={!Object.keys(draft).length}>{save.isPending ? t('Saving…') : t('Save agent settings')}</Button>
              <p className={HINT}>{t('Applies when an agent starts.')}</p>
            </div>
          </fieldset>
        </form>
      </div>
    </section>
  );
}

function Remove({ provider: { id, name, home }, onRemoved }: { provider: Provider; onRemoved: () => void }) {
  const pathLabel = usePathLabel();
  const [confirming, setConfirming] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const remove = useMutation({
    mutationFn: () => api.providerRemove(id),
    networkMode: 'always',
    onSuccess: async () => {
      await loadProviders().catch(console.error);
      onRemoved();
    },
    onError: (error) => toast(errMsg(error), 'error'),
  });
  return (
    <section className={cn(GROUP, 'flex items-center justify-between gap-6 divide-y-0 px-4 py-3')}>
      <div className="flex flex-col gap-0.5">
        <h4 className="text-sm font-medium">{t('Remove provider')}</h4>
        <p className={HINT}>{t('Its config folder and its threads stay.')}</p>
      </div>
      <Button ref={button} size="sm" variant="outline" disabled={remove.isPending} onClick={() => setConfirming(true)}>{t('Remove {name}', { name })}</Button>
      <ConfirmDialog open={confirming} onOpenChange={setConfirming} destructive confirmLabel={t('Remove provider')} title={t('Remove {name}?', { name })}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          button.current?.focus();
        }}
        description={home ? t('Its settings and secret values are deleted. The folder {folder} stays, with the account signed in. Its threads can only go on with another provider. Agents that run with it go on until they end.', { folder: pathLabel(home) })
          : t('Its settings and secret values are deleted. Its config folder stays, with the account signed in. Its threads can only go on with another provider. Agents that run with it go on until they end.')}
        onConfirm={() => {
          setConfirming(false);
          remove.mutate();
        }} />
    </section>
  );
}
