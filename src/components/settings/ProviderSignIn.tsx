import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Dialog, DialogClose, DialogContent, DialogFooter, DialogHeader, DialogTrigger } from '@/components/ui/dialog';
import { toast } from '@/components/ui/toast';
import { api, errMsg } from '@/lib/api';
import type { Provider, ProviderStatus } from '@/lib/types';
import { statusQuery } from './providerSettings';
import { t } from '@/lib/i18n';

const TerminalView = lazy(() => import('@/components/terminal/TerminalView'));

const accountOf = (status?: ProviderStatus) => JSON.stringify([status?.signed_in, status?.account, status?.plan, status?.method]);
const stop = (address: string) => void api.floatingTerminalStop(address).catch((error) => toast(errMsg(error), 'error'));

/** Runs the sign-in of the CLI in a dialog, which closes when the account is there. */
export function ProviderSignIn({ provider: { id, engine, name } }: { provider: Provider }) {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  /** The account that would be replaced, until the user goes on. */
  const [asking, setAsking] = useState(false);
  const [terminal, setTerminal] = useState<string>();
  const [failure, setFailure] = useState<string>();
  const [ended, setEnded] = useState(false);
  const [before, setBefore] = useState('');
  /** The sign-in on view. The user can close it before its terminal is there, for example during a download. */
  const current = useRef<{ address?: string }>();
  const { data: status, isPending, isFetching, refetch } = useQuery({
    ...statusQuery(id), enabled: !!terminal, refetchInterval: ended ? false : 3000,
    // The user is in the browser meanwhile.
    refetchIntervalInBackground: true,
  });
  // Without a known account before, the one that is found can be the old one, so the CLI has to end first.
  const done = !!terminal && !!status?.signed_in && accountOf(status) !== before && (ended || before !== accountOf());

  function leave() {
    if (current.current?.address) stop(current.current.address);
    current.current = undefined;
    setTerminal(undefined);
    setFailure(undefined);
    setEnded(false);
  }

  async function start() {
    leave();
    const run: { address?: string } = current.current = {};
    setAsking(false);
    setBefore(accountOf(status));
    try {
      const { address } = await api.providerSignIn(id);
      if (current.current !== run) return stop(address);
      run.address = address;
      setTerminal(address);
    } catch (error) {
      if (current.current === run) setFailure(errMsg(error));
    }
  }

  function close() {
    setOpen(false);
    if (!current.current) return;
    leave();
    // Providers without a folder have the same account, and another account can have other models.
    for (const key of ['provider-status', 'model-catalog']) void qc.invalidateQueries({ queryKey: [key] });
  }

  useEffect(() => () => {
    if (current.current?.address) stop(current.current.address);
    current.current = undefined;
  }, []);

  useEffect(() => {
    if (!done) return;
    // The CLI can still be storing the account when a check finds it, so it gets time to end by itself.
    const timer = setTimeout(() => {
      close();
      toast(status?.account ? t('Signed in to {name} as {account}.', { name, account: status.account }) : t('Signed in to {name}.', { name }));
    }, ended ? 0 : 2000);
    return () => clearTimeout(timer);
  }, [done, ended]);

  const onEnd = useCallback(async () => {
    setEnded(true);
    await refetch();
  }, [refetch]);

  return (
    <Dialog open={open} onOpenChange={(next) => {
      if (!next) return close();
      setOpen(true);
      if (status?.signed_in) setAsking(true);
      else void start();
    }}>
      <DialogTrigger asChild>
        <Button size="sm" variant={status?.signed_in === false ? 'default' : 'outline'} disabled={isPending}>{status?.signed_in ? t('Change account') : t('Sign in')}</Button>
      </DialogTrigger>
      {/* The sign-in goes on in the browser, so a click beside the dialog must not end it. */}
      <DialogContent className={asking ? undefined : 'w-[min(720px,calc(100%-32px))]'} onInteractOutside={(event) => event.preventDefault()}>
        <DialogHeader title={asking ? t('Sign in to {name} with another account?', { name }) : t('Sign in to {name}', { name })} description={asking
          ? id === engine ? t('The threads of {name} and the {engine} command in a terminal go on with the new account. To keep both accounts, add a provider with a folder of its own.', { name, engine })
            : t('The threads of {name} go on with the new account. To keep both accounts, add a provider with a folder of its own.', { name })
          : t('Finish in the browser. It signs in the account that is open there.')} />
        {failure && <Alert variant="destructive"><AlertDescription>{failure}</AlertDescription></Alert>}
        {terminal && (
          <div className="flex h-72 flex-col overflow-hidden rounded-xl bg-term-bg">
            <Suspense><TerminalView address={terminal} live onCloseWindow={onEnd} /></Suspense>
          </div>
        )}
        {!asking && !failure && (
          <p role="status" className="text-xs text-muted-foreground">
            {done ? status?.account ? t('Signed in as {account}.', { account: status.account }) : t('Signed in.')
              : !terminal ? status?.binary ? t('Starting the sign-in…') : t('Downloading the CLI. The sign-in starts after that…')
              : !ended ? t('Waiting for the account…')
              : isFetching ? t('Checking the account…') : t('The sign-in ended without a new account.')}
          </p>
        )}
        <DialogFooter>
          <DialogClose asChild><Button variant="outline">{t('Cancel')}</Button></DialogClose>
          {asking ? <Button onClick={() => void start()}>{t('Continue')}</Button>
            : (failure || (ended && !done)) && <Button onClick={() => void start()}>{t('Try again')}</Button>}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
