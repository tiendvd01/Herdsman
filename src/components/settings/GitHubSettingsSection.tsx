import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ExternalLink, Plus, RefreshCw } from 'lucide-react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { ConfirmDialog } from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Dialog, DialogClose, DialogContent, DialogFooter, DialogHeader, DialogTrigger } from '@/components/ui/dialog';
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { toast } from '@/components/ui/toast';
import { accountAvatar, GitHubAvatar } from '@/components/layout/GitHubAvatar';
import { api, errMsg, type GitHubAccount } from '@/lib/api';
import { useUiStore } from '@/stores/useUiStore';

const automatic = ':automatic';

function usage({ login, repositories }: GitHubAccount, picked: string | null) {
  if (picked) return login === picked ? 'Used for every repository' : 'Not used';
  if (!repositories) return 'GitHub did not say which repositories it can open';
  return repositories.length > 0 ? `Used for ${repositories.join(', ')}` : 'Not used for any project';
}

function AccountItem({ login }: { login: string }) {
  return <SelectItem value={login}><span className="flex items-center gap-2"><GitHubAvatar avatarUrl={accountAvatar(login)} />{login}</span></SelectItem>;
}

function AddAccountDialog({ onAdded }: { onAdded: () => void }) {
  const [open, setOpen] = useState(false);
  const [code, setCode] = useState<string>();
  const [failure, setFailure] = useState<string>();

  async function signIn() {
    setCode(undefined);
    setFailure(undefined);
    try {
      const login = await api.githubSignIn(setCode);
      if (!login) return;
      setOpen(false);
      toast(`Added @${login}.`);
    } catch (error) {
      setFailure(errMsg(error));
    }
    onAdded();
  }

  function openGitHub(code: string) {
    void navigator.clipboard?.writeText(code).catch(() => {});
    void api.openWebUrl('https://github.com/login/device').catch((error) => toast(errMsg(error), 'error'));
  }

  return (
    <Dialog open={open} onOpenChange={(next) => {
      setOpen(next);
      if (next) void signIn();
      else void api.githubSignInCancel();
    }}>
      <DialogTrigger asChild>
        <Button variant="outline" size="sm"><Plus aria-hidden="true" data-icon="inline-start" />Add account</Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader title="Add a GitHub account"
          description="Enter this code on GitHub, in a browser that is signed in to the account you want to add." />
        {failure ? <Alert variant="destructive"><AlertDescription>{failure}</AlertDescription></Alert> : <>
          {code && <code className="self-center rounded-md border-[1.5px] border-edge bg-code px-4 py-2 font-mono text-lg select-all">{code}</code>}
          <p role="status" className="text-xs text-muted-foreground">{code ? 'Waiting for you to enter the code…' : 'Asking GitHub for a code…'}</p>
        </>}
        <DialogFooter>
          <DialogClose asChild><Button variant="outline">Cancel</Button></DialogClose>
          {failure ? <Button onClick={() => void signIn()}>Try again</Button> : (
            <Button disabled={!code} onClick={() => code && openGitHub(code)}>
              Copy code and open GitHub<ExternalLink aria-hidden="true" data-icon="inline-end" />
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function GitHubSettingsSection() {
  const picked = useUiStore((state) => state.githubAccount);
  const pickAccount = useUiStore((state) => state.setGitHubAccount);
  const client = useQueryClient();
  const accounts = useQuery({ queryKey: ['github-accounts'], queryFn: api.githubAccounts, retry: false });
  const logins = accounts.data?.map(({ login }) => login) ?? [];
  const [removing, setRemoving] = useState<string>();
  const [signingOut, setSigningOut] = useState(false);

  /** Another account may work on a repository now. */
  function readAgain() {
    for (const key of ['github-accounts', 'pull-requests', 'issue-mentions', 'issues']) void client.invalidateQueries({ queryKey: [key] });
  }

  async function remove(login: string) {
    setSigningOut(true);
    try {
      await api.githubSignOut(login);
      if (login === picked) pickAccount(null);
    } catch (error) {
      toast(errMsg(error), 'error');
    }
    setSigningOut(false);
    setRemoving(undefined);
    readAgain();
  }

  return (
    <div className="flex flex-col gap-3 py-3">
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
        <div className="flex min-w-40 flex-1 flex-col gap-0.5">
          <label htmlFor="github-account" className="text-sm font-semibold">GitHub account</label>
          <p id="github-account-hint" className="text-xs text-muted-foreground">
            Automatic uses the account with the most access to each repository. Pick an account to use it for all of them.
          </p>
        </div>
        <Select value={picked ?? automatic} onValueChange={(value) => pickAccount(value === automatic ? null : value)}>
          <SelectTrigger id="github-account" aria-describedby="github-account-hint" className="w-56">
            <span className="min-w-0 truncate"><SelectValue /></span>
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              <SelectItem value={automatic}>Automatic</SelectItem>
              {picked && !logins.includes(picked) && <AccountItem login={picked} />}
              {logins.map((login) => <AccountItem key={login} login={login} />)}
            </SelectGroup>
          </SelectContent>
        </Select>
      </div>
      {accounts.isError && <Alert variant="destructive"><AlertDescription>{errMsg(accounts.error)}</AlertDescription></Alert>}
      {accounts.isPending && <p role="status" className="text-xs text-muted-foreground">Loading GitHub accounts…</p>}
      {accounts.data && logins.length === 0 && (
        <p className="text-xs text-muted-foreground">No GitHub accounts are signed in.</p>
      )}
      {accounts.data && picked && !logins.includes(picked) && (
        <p role="status" className="text-xs text-muted-foreground">The selected account is no longer signed in.</p>
      )}
      {logins.length > 0 && (
        <ul aria-label="GitHub accounts" className="flex flex-col divide-y divide-border rounded-lg border border-border">
          {accounts.data?.map((account) => (
            <li key={account.login} className="flex min-w-0 items-center gap-3 px-3 py-2">
              <GitHubAvatar avatarUrl={accountAvatar(account.login)} className="size-8" />
              <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="truncate text-sm font-medium">@{account.login}</span>
                <span className="text-xs wrap-anywhere text-muted-foreground">{usage(account, picked)}</span>
              </div>
              <Button variant="outline" size="xs" className="shrink-0" aria-label={`Remove @${account.login}`} onClick={() => setRemoving(account.login)}>Remove</Button>
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap gap-2">
        <AddAccountDialog onAdded={readAgain} />
        <Button variant="ghost" size="sm" disabled={accounts.isFetching} onClick={() => void accounts.refetch()}>
          <RefreshCw aria-hidden="true" data-icon="inline-start" className={accounts.isFetching ? 'motion-safe:animate-spin' : undefined} />
          Refresh accounts
        </Button>
      </div>
      <ConfirmDialog
        open={!!removing}
        onOpenChange={(open) => { if (!open) setRemoving(undefined); }}
        title={`Remove @${removing}?`}
        description="This signs the account out of GitHub CLI on this computer. The terminal, your agents and other apps that use gh lose it too."
        confirmLabel="Remove"
        destructive
        busy={signingOut}
        onConfirm={() => removing && void remove(removing)}
      />
    </div>
  );
}
