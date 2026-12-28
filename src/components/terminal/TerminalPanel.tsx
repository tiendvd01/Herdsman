// The terminals of a folder in the side panel, which all sessions of the folder share.
import { lazy, Suspense, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { SquareTerminal, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import { StatusDot } from '@/components/ui/status-dot';
import { TabsContent } from '@/components/ui/tabs';
import { toast } from '@/components/ui/toast';
import { api, errMsg, type TerminalRef } from '@/lib/api';
import { qk } from '@/lib/queries';
import type { Folder } from '@/lib/types';
import { cn } from '@/lib/utils';
import { useUiStore } from '@/stores/useUiStore';
import { t } from '@/lib/i18n';

const TerminalView = lazy(() => import('./TerminalView'));

export type NamedTerminal = TerminalRef & { name: string };

/** A tab of the side panel with a terminal, and with those that the user opened next to it. */
export interface TerminalTab {
  kind: 'terminal';
  /** The address of the terminal with which it began. */
  id: string;
  terminals: NamedTerminal[];
  /** They are below each other instead of side by side. */
  stacked: boolean;
}

/** The name that the user gave a terminal, else that of its action, else its place among the terminals. */
export const terminalName = ({ address, labels }: TerminalRef, names: Record<string, string>, place: number) =>
  names[address] ?? labels?.['herdsman.action_name'] ?? t('Terminal {place}', { place });

function terminalTabs(terminals: NamedTerminal[]) {
  const tabs = new Map<string, TerminalTab>();
  for (const terminal of terminals) {
    const id = terminal.labels?.['herdsman.tab'] ?? terminal.address;
    // The one that came last says how they lie.
    tabs.set(id, { kind: 'terminal', id, terminals: [...tabs.get(id)?.terminals ?? [], terminal], stacked: terminal.labels?.['herdsman.stacked'] === '1' });
  }
  return [...tabs.values()];
}

/** The terminals of a folder, their tabs, and which of them the user was in last. */
export function useTerminals(folder: Folder | null, visible: boolean) {
  const names = useUiStore((s) => s.terminalNames);
  const selected = useUiStore((s) => folder ? s.selectedTerminals[folder.path] : undefined);
  const { data, isError, isFetching } = useQuery({
    queryKey: qk.folderTerminals(folder?.path ?? ''),
    queryFn: () => api.folderTerminalList(folder!),
    enabled: visible && !!folder,
    retry: false,
    // terminals:changed and hc:connection refresh the list; each request starts an hc process.
    refetchInterval: ({ state }) => state.error ? 1000 : false,
  });
  const terminals = (isError ? [] : data ?? []).map((terminal, index) => ({ ...terminal, name: terminalName(terminal, names, index + 1) }));
  const tabs = terminalTabs(terminals);

  // When the selected terminal has ended, the one next to it follows: in its tab, or else in the next tab.
  const before = useRef({ id: '', at: 0, place: 0 });
  const next = <T,>(items: T[], at: number): T | undefined => items[Math.min(at, items.length - 1)];
  const isSelected = ({ address }: TerminalRef) => address === selected;
  const tab = tabs.find(({ terminals }) => terminals.some(isSelected)) ?? tabs.find(({ id }) => id === before.current.id) ?? next(tabs, before.current.at);
  const terminal = tab && (tab.terminals.find(isSelected) ?? next(tab.terminals, before.current.place));
  if (terminal) before.current = { id: tab.id, at: tabs.indexOf(tab), place: tab.terminals.indexOf(terminal) };
  return { terminals, tabs, tab, terminal, none: !isError && !isFetching && data?.length === 0 };
}

/** Ends a terminal and what runs in it. */
export function useCloseTerminal(folder: Folder) {
  const client = useQueryClient();
  const queryKey = qk.folderTerminals(folder.path);
  return useMutation({
    mutationFn: (address: string) => api.folderTerminalStop(folder, address),
    onSuccess: async (_, address) => {
      await client.cancelQueries({ queryKey });
      client.setQueryData<TerminalRef[]>(queryKey, (items) => items?.filter((item) => item.address !== address));
      useUiStore.getState().setTerminalName(address);
      void client.invalidateQueries({ queryKey });
    },
    onError: (error) => toast(errMsg(error), 'error'),
  });
}

/** Whether the command of an action has failed or is running. Nothing to tell after success, or after Ctrl+C (130). */
export function actionState({ labels }: TerminalRef): 'working' | 'error' | undefined {
  const code = labels?.['herdsman.exit'];
  if (labels?.['herdsman.action'] && code !== '0' && code !== '130') return code === undefined ? 'working' : 'error';
}

export function ActionState({ terminals }: { terminals: TerminalRef[] }) {
  const states = terminals.map(actionState);
  if (states.includes('error')) return <><StatusDot status="error" label={t('Failed')} className="appear" />{' '}</>;
  if (states.includes('working')) return <><StatusDot status="working" label={t('Running')} className="appear" />{' '}</>;
  return <SquareTerminal className="shrink-0" aria-hidden="true" />;
}

/** Shows the terminals of the tab on view. The others that the user has seen stay connected. */
export function TerminalPanel({ folder, terminals, tab, focused, className }: {
  folder: Folder;
  terminals: NamedTerminal[];
  tab?: TerminalTab;
  focused?: NamedTerminal;
  className: string;
}) {
  return (
    <TabsContent forceMount value={tab?.id ?? ''} hidden={!tab}
      className={cn(className, 'min-h-0 min-w-0 gap-2 px-2 pb-2', tab && 'grid', tab?.stacked ? 'auto-rows-[minmax(0,1fr)]' : 'auto-cols-[minmax(0,1fr)] grid-flow-col')}>
      {terminals.map((terminal) => (
        <TerminalPane key={terminal.address} folder={folder} terminal={terminal} focused={!!tab && terminal === focused}
          visible={!!tab?.terminals.includes(terminal)} split={!!tab && tab.terminals.length > 1} />
      ))}
    </TabsContent>
  );
}

function TerminalPane({ folder, terminal, visible, focused, split }: {
  folder: Folder;
  terminal: NamedTerminal;
  visible: boolean;
  focused: boolean;
  /** It shares its tab, so it has a line with its own name. */
  split: boolean;
}) {
  const { address, name } = terminal;
  const close = useCloseTerminal(folder);
  const pane = useRef<HTMLDivElement>(null);
  const [opened, setOpened] = useState(visible);
  if (visible && !opened) setOpened(true);

  return (
    <div ref={pane} role="group" aria-label={name} data-terminal-pane="" hidden={!visible}
      onFocus={() => useUiStore.getState().selectTerminal(folder.path, address)}
      className={cn('min-h-0 min-w-0 flex-col overflow-hidden rounded-lg bg-term-bg', visible && 'flex')}>
      {split && (
        <div className="flex h-7 shrink-0 items-center pr-1">
          <button type="button" title={`${name} · ${address}`} onClick={() => pane.current!.querySelector<HTMLElement>('.terminal-viewport')?.focus()}
            className={cn('flex h-full min-w-0 flex-1 items-center gap-1.5 pl-3 text-xs font-medium [&>svg]:size-4', focused ? '[&>.lucide]:text-tint' : 'text-muted-foreground')}>
            <ActionState terminals={[terminal]} />
            <span className="truncate">{name}</span>
          </button>
          <Button variant="muted" size="icon-sm" data-close-tab="" aria-label={t('Close {name}', { name })} title={t('Close {name}', { name })} disabled={close.isPending}
            className="size-6 shrink-0 focus-visible:ring-inset focus-visible:ring-offset-0" onClick={() => close.mutate(address)}>
            <X aria-hidden="true" />
          </Button>
        </div>
      )}
      {opened && (
        <Suspense fallback={<Spinner label={t('Opening terminal')} className="m-3 text-muted-foreground" />}>
          <TerminalView folder={folder} address={address} live={terminal.state === 'live'} focused={focused} />
        </Suspense>
      )}
    </div>
  );
}
