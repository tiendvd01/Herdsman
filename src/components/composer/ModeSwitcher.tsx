// Four per-session approval modes; "Bypass all approvals" needs its own confirmation.
import { useState } from 'react';
import { Check, ChevronDown, Shield, ShieldAlert } from 'lucide-react';
import { api, errMsg } from '@/lib/api';
import type { Engine, PermissionMode, Session } from '@/lib/types';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { ConfirmDialog } from '@/components/ui/alert-dialog';
import { toast } from '@/components/ui/toast';
import { useQueryClient } from '@tanstack/react-query';
import { qk } from '@/lib/queries';

type ModeInfo = { label: string; desc: string };

export const MODES: Record<Exclude<PermissionMode, 'custom'>, ModeInfo> = {
  ask: { label: 'Ask', desc: 'Wait for approval before each action' },
  accept_edits: { label: 'Edit', desc: 'Allow workspace edits; ask before shell commands' },
  auto: { label: 'Auto', desc: 'Approve routine actions; ask before risky ones' },
  bypass: { label: 'Bypass', desc: 'Run every action without asking' },
};

const CODEX_MODES: Partial<Record<PermissionMode, ModeInfo>> = {
  ask: { label: 'Read-only', desc: 'Read files and answer questions; ask before edits or commands.' },
  auto: { label: 'Ask', desc: 'Allow workspace changes; ask before extra access.' },
  accept_edits: { label: 'Auto', desc: 'Automatically review requests for extra access.' },
  bypass: { label: 'Bypass', desc: 'Allow file edits and commands outside the workspace.' },
  custom: { label: 'Custom', desc: 'Use your Codex configuration.' },
};

/** This engine's modes, in the order the session menu and the New workspace dialog list them. */
export const modesFor = (engine: Engine): Partial<Record<string, ModeInfo>> => engine === 'codex' ? CODEX_MODES : MODES;

/** The name a permission mode has for this engine; a mode this app does not know shows as stored. */
export const modeLabel = (engine: Engine, mode: string) => modesFor(engine)[mode]?.label ?? mode;

export function ModeSwitcher({ session, mode }: { session: Session; mode: PermissionMode }) {
  const qc = useQueryClient();
  const [confirm, setConfirm] = useState(false);
  const isCodex = session.engine === 'codex';
  const label = modeLabel(session.engine, mode);

  async function setMode(m: PermissionMode, confirmBypass = false) {
    try {
      await api.sessionSetPermissionMode(session.id, m, confirmBypass);
      qc.invalidateQueries({ queryKey: qk.sessions(session.workspace_id) });
    } catch (e) {
      toast(errMsg(e), 'error');
    }
  }

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant={mode === 'bypass' ? 'warn' : 'ghost'} size="xs"
            className="shrink-0 gap-1 font-normal [&_svg]:size-[15px] @max-[34rem]/composer:w-7 @max-[34rem]/composer:px-0"
            aria-label={`Permission mode: ${label}`} title={label}>
            {mode === 'bypass'
              ? <ShieldAlert aria-hidden="true" />
              : <Shield aria-hidden="true" className="hidden @max-[34rem]/composer:block" />}
            <span className="@max-[34rem]/composer:hidden">{label}</span>
            <ChevronDown aria-hidden="true" className="text-muted-foreground @max-[34rem]/composer:hidden" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent side="top" className="w-80">
          <DropdownMenuRadioGroup value={mode} aria-label="Permission mode">
            {(Object.entries(modesFor(session.engine)) as [PermissionMode, ModeInfo][]).map(([m, { label, desc }]) => (
              <DropdownMenuRadioItem key={m} value={m} onSelect={() => (m === 'bypass' ? setConfirm(true) : setMode(m))} className="items-start">
                <Check className={m === mode ? 'mt-0.5' : 'mt-0.5 invisible'} />
                <div className="flex flex-col gap-0.5">
                  <span className="font-medium">{label}</span>
                  <span className="text-xs text-muted-foreground">{desc}</span>
                </div>
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>
      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        destructive
        title="Turn on “Bypass”?"
        description={`The agent can edit files and run shell commands without asking. This becomes the default for new ${isCodex ? 'Codex' : 'Claude'} sessions until you change modes.`}
        confirmLabel="Turn on"
        onConfirm={async () => {
          await setMode('bypass', true);
          setConfirm(false);
        }}
      />
    </>
  );
}
