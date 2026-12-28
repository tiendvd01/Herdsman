// The permission mode in the footer of the model picker: one icon for each mode, with the name and the meaning of the
// one in use or under the pointer. "Bypass" needs its own confirmation.
import { useRef, useState, type ReactNode } from 'react';
import { ChevronDown, Eye, Lock, PenLine, Shield, ShieldCheck, ShieldOff, SlidersHorizontal, type LucideIcon } from 'lucide-react';
import { api, errMsg } from '@/lib/api';
import type { Engine, PermissionMode, Session } from '@/lib/types';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { ConfirmDialog } from '@/components/ui/alert-dialog';
import { toast } from '@/components/ui/toast';
import { useQueryClient } from '@tanstack/react-query';
import { qk } from '@/lib/queries';
import { cn } from '@/lib/utils';
import { useProvider } from '@/stores/useProviderStore';
import { t, type Text } from '@/lib/i18n';

type ModeInfo = { label: Text; desc: Text; Icon: LucideIcon };

export const MODES: Record<Exclude<PermissionMode, 'custom'>, ModeInfo> = {
  ask: { label: 'Ask', desc: 'Wait for approval before each action', Icon: Lock },
  accept_edits: { label: 'Edit', desc: 'Allow file edits; ask before shell commands', Icon: PenLine },
  auto: { label: 'Auto', desc: 'Approve routine actions; ask before risky ones', Icon: ShieldCheck },
  bypass: { label: 'Bypass', desc: 'Run every action without asking', Icon: ShieldOff },
};

const CODEX_MODES: Partial<Record<PermissionMode, ModeInfo>> = {
  ask: { label: 'Read-only', desc: 'Read files and answer questions; ask before edits or commands.', Icon: Eye },
  auto: { label: 'Ask', desc: 'Allow changes in the folder; ask before extra access.', Icon: Lock },
  accept_edits: { label: 'Auto', desc: 'Automatically review requests for extra access.', Icon: ShieldCheck },
  bypass: { label: 'Bypass', desc: 'Allow file edits and commands outside the folder.', Icon: ShieldOff },
  custom: { label: 'Custom', desc: 'Use your Codex configuration.', Icon: SlidersHorizontal },
};

/** This engine's modes, in the order the model picker shows them. */
export const modesFor = (engine: Engine): Partial<Record<string, ModeInfo>> => engine === 'codex' ? CODEX_MODES : MODES;

/** The name a permission mode has for this engine; a mode this app does not know shows as stored. */
export const modeLabel = (engine: Engine, mode: string) => {
  const label = modesFor(engine)[mode]?.label;
  return label ? t(label) : mode;
};
const modeText = (engine: Engine, mode: string) => {
  const desc = modesFor(engine)[mode]?.desc;
  return desc && t(desc);
};

export function ModeIcon({ engine, mode, className }: { engine: Engine; mode: string; className?: string }) {
  const Icon = modesFor(engine)[mode]?.Icon ?? Shield;
  return <Icon aria-hidden="true" className={className} />;
}

interface ModePickerProps {
  engine: Engine;
  /** Null while it is not known which mode a new session takes. */
  mode: PermissionMode | null;
  modes: string[];
  /** The mode of a new session for which none is chosen. */
  defaultMode?: PermissionMode | null;
  onMode: (mode: PermissionMode) => void;
  /** A dialog that a choice opens. In here it does not close the popover. */
  children?: ReactNode;
}

export function ModePicker({ engine, mode, modes, defaultMode, onMode, children }: ModePickerProps) {
  const [pointed, setPointed] = useState<string | null>(null);
  const shown = pointed ?? mode;
  const label = mode ? modeLabel(engine, mode) : t('Default permissions');
  return (
    <Popover onOpenChange={() => setPointed(null)}>
      <PopoverTrigger asChild>
        <Button variant={mode === 'bypass' ? 'warn' : 'ghost'} size="xs" className="ml-auto shrink-0" aria-label={t('Permission mode: {label}', { label })}>
          {mode && <ModeIcon engine={engine} mode={mode} className="size-3.5!" />}
          {label}
          <ChevronDown aria-hidden="true" className="size-3.5!" />
        </Button>
      </PopoverTrigger>
      <PopoverContent side="top" aria-label={t('Permission mode')} className="flex w-72 flex-col gap-2 p-3">
        <h3 className="text-xs font-medium text-muted-foreground">{t('Permissions')}</h3>
        <div role="group" aria-label={t('Permission mode')} className="flex gap-0.5 rounded-full bg-surface p-0.5">
          {modes.map((value) => (
            <Button key={value} variant={value === mode ? 'secondary' : 'ghost'} size="xs" className="flex-1" autoFocus={value === mode}
              aria-label={modeLabel(engine, value)} aria-description={modeText(engine, value)} aria-pressed={value === mode}
              onPointerEnter={() => setPointed(value)} onPointerLeave={() => setPointed(null)}
              onFocus={() => setPointed(value)} onBlur={() => setPointed(null)}
              onClick={() => { if (value !== mode) onMode(value as PermissionMode); }}>
              <ModeIcon engine={engine} mode={value} />
            </Button>
          ))}
        </div>
        <div aria-hidden="true" className="flex min-h-16 flex-col gap-0.5">
          <span className="flex items-baseline justify-between gap-2">
            <span className={cn('text-sm font-medium', shown !== mode && 'text-muted-foreground')}>{shown ? modeLabel(engine, shown) : label}</span>
            {shown && shown === defaultMode && <span className="text-xs text-muted-foreground">{t('Default')}</span>}
          </span>
          <span className="text-xs text-muted-foreground">{shown ? modeText(engine, shown) : t('The mode that you last chose')}</span>
        </div>
        {children}
      </PopoverContent>
    </Popover>
  );
}

/** `onWake`: the agent sleeps, and a choice wakes it. */
export function ModeSwitcher({ session, mode, onWake }: { session: Session; mode: PermissionMode; onWake?: () => Promise<void> }) {
  const qc = useQueryClient();
  const [confirm, setConfirm] = useState(false);
  const focused = useRef<HTMLElement | null>(null);
  const { name } = useProvider(session.provider_id, session.engine);

  async function setMode(m: PermissionMode, confirmBypass = false) {
    try {
      await onWake?.();
      await api.sessionSetPermissionMode(session.id, m, confirmBypass);
      qc.invalidateQueries({ queryKey: qk.allSessions });
    } catch (e) {
      toast(errMsg(e), 'error');
    }
  }

  return (
    <ModePicker engine={session.engine} mode={mode} modes={Object.keys(modesFor(session.engine))}
      onMode={(m) => {
        if (m !== 'bypass') return void setMode(m);
        focused.current = document.activeElement as HTMLElement | null;
        setConfirm(true);
      }}>
      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        destructive
        title={t('Turn on “Bypass”?')}
        description={t('The agent can edit files and run shell commands without asking. This becomes the default for new {name} threads until you change modes.', { name })}
        confirmLabel={t('Turn on')}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          focused.current?.focus();
        }}
        onConfirm={async () => {
          await setMode('bypass', true);
          setConfirm(false);
        }}
      />
    </ModePicker>
  );
}
