import { lazy, Suspense, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { useIsMutating, useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { ChevronDown, ChevronUp, Pencil, Plus, SquareTerminal, X } from 'lucide-react';
import { ResizeHandle } from '@/components/layout/ResizeHandle';
import { RenameDialog } from '@/components/project/RenameDialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Button } from '@/components/ui/button';
import { OverlayScrollbarX } from '@/components/ui/overlay-scrollbar';
import { Spinner } from '@/components/ui/spinner';
import { StatusDot } from '@/components/ui/status-dot';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { toast } from '@/components/ui/toast';
import { api, errMsg, type TerminalRef } from '@/lib/api';
import { qk } from '@/lib/queries';
import type { Folder } from '@/lib/types';
import { useUiStore } from '@/stores/useUiStore';
import { useFileStore } from '@/stores/useFileStore';
import { cn } from '@/lib/utils';

const TerminalView = lazy(() => import('./TerminalView'));

export function isNeovimTerminal(terminal: TerminalRef) {
  return !!terminal.labels?.['herdsman.nvim_socket'];
}

/** The name that the user gave a terminal, else that of its action, else its place among the terminals. */
export const terminalName = ({ address, labels }: TerminalRef, names: Record<string, string>, place: number) =>
  names[address] ?? labels?.['herdsman.action_name'] ?? `Terminal ${place}`;

/** Whether the command of an action is running or has failed. Nothing to tell after success, or after Ctrl+C (130). */
function ActionState({ labels }: TerminalRef) {
  const code = labels?.['herdsman.exit'];
  if (!labels?.['herdsman.action'] || code === '0' || code === '130') return <SquareTerminal className="shrink-0" aria-hidden="true" />;
  return <>{code === undefined ? <StatusDot status="working" label="Running" /> : <StatusDot status="error" label="Failed" />}{' '}</>;
}

export async function cacheTerminal(client: QueryClient, { path }: Folder, terminal: TerminalRef) {
  const queryKey = qk.folderTerminals(path);
  await client.cancelQueries({ queryKey });
  client.setQueryData<TerminalRef[]>(queryKey, (items = []) => items.some(({ address }) => address === terminal.address)
    ? items.map((item) => item.address === terminal.address ? terminal : item)
    : [...items, terminal]);
  void client.invalidateQueries({ queryKey });
}

/** Opens files in the one Neovim of a folder, which the drawer of the given view then shows. */
export function useNeovim() {
  const client = useQueryClient();
  const open = useMutation({
    mutationFn: ({ folder, path }: { view: string; folder: Folder; path: string }) => api.folderTerminalOpenNeovim(folder, path),
    onSuccess: async (terminal, { view, folder }) => {
      await cacheTerminal(client, folder, terminal);
      useFileStore.getState().openNeovim(view, folder, terminal.address);
    },
    onError: (error) => toast(errMsg(error), 'error'),
  });
  return {
    opening: open.isPending,
    open: (view: string, folder: Folder, path: string) =>
      useFileStore.getState().leave(view, () => open.mutate({ view, folder, path })),
  };
}

function useFolderTerminals(folder: Folder, visible: boolean) {
  const queryKey = qk.folderTerminals(folder.path);
  const createKey = [...queryKey, 'create'];
  const client = useQueryClient();
  const selected = useUiStore((s) => s.selectedTerminals[folder.path]);
  const setSelected = (address: string) => useUiStore.getState().selectTerminal(folder.path, address);
  const list = useQuery({
    queryKey,
    queryFn: () => api.folderTerminalList(folder),
    enabled: visible,
    retry: false,
    // terminals:changed and hc:connection refresh the list; each request starts an hc process.
    refetchInterval: ({ state }) => state.error ? 1000 : false,
  });
  const terminals = list.isError ? [] : (list.data ?? []).filter((terminal) => !isNeovimTerminal(terminal));
  const active = terminals.find(({ address }) => address === selected)?.address ?? terminals[0]?.address;
  const create = useMutation({
    mutationKey: createKey,
    mutationFn: api.folderTerminalCreate,
    onSuccess: async (terminal, folder: Folder) => {
      await cacheTerminal(client, folder, terminal);
      useUiStore.getState().selectTerminal(folder.path, terminal.address);
    },
  });
  const close = useMutation({
    mutationKey: [...queryKey, 'close'],
    mutationFn: ({ folder, address }: { folder: Folder; address: string }) => api.folderTerminalStop(folder, address),
    onSuccess: async (_, { folder, address }) => {
      const queryKey = qk.folderTerminals(folder.path);
      await client.cancelQueries({ queryKey });
      client.setQueryData<TerminalRef[]>(queryKey, (items) => items?.filter((item) => item.address !== address));
      const ui = useUiStore.getState();
      if (ui.selectedTerminals[folder.path] === address) ui.selectTerminal(folder.path);
      ui.setTerminalName(address);
      void client.invalidateQueries({ queryKey });
    },
    onError: (error) => toast(errMsg(error), 'error'),
  });

  const creating = useIsMutating({ mutationKey: createKey }) > 0;
  return { terminals, active, setSelected, list, create, close, creating };
}

/** The terminals of a folder, which all its sessions share. Neovim is in the drawer instead. */
export function TerminalPanel({ folder, visible }: { folder: Folder; visible: boolean }) {
  const { terminals, active, setSelected, list, create, close, creating } = useFolderTerminals(folder, visible);
  const id = useId();
  const names = useUiStore((s) => s.terminalNames);
  const [menu, setMenu] = useState<{ address: string; name: string; x: number; y: number }>();
  const [renaming, setRenaming] = useState<{ address: string; name: string }>();
  const menuTab = useRef<HTMLButtonElement | null>(null);
  const openingRename = useRef(false);
  const panel = useRef<HTMLElement>(null);
  const [availableHeight, setAvailableHeight] = useState(480);
  const [preferredHeight, setPreferredHeight] = useState<number>();
  const add = useRef<HTMLButtonElement>(null);
  const strip = useRef<HTMLDivElement>(null);
  const track = useRef<HTMLDivElement>(null);
  const open = useUiStore((s) => s.terminalsOpen);
  const setOpen = useUiStore((s) => s.setTerminalsOpen);
  const loadingTerminals = list.isPending && !list.isFetched;
  useLayoutEffect(() => {
    const parent = panel.current?.parentElement;
    if (!parent) return;
    const measure = () => {
      if (parent.clientHeight) setAvailableHeight(parent.clientHeight);
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(parent);
    return () => observer.disconnect();
  }, []);
  // A new terminal is at the end of the tabs, out of view when there are many. A tab under the pointer stays where it is,
  // or the second click of a double click would land on its delete button.
  useEffect(() => {
    const tab = strip.current?.querySelector('[aria-selected="true"]')?.parentElement;
    if (!tab?.matches(':hover')) tab?.scrollIntoView?.({ block: 'nearest' });
  }, [active]);

  const minHeight = Math.min(112, Math.floor(availableHeight / 2));
  const maxHeight = availableHeight - minHeight;
  const height = Math.min(maxHeight, Math.max(minHeight, preferredHeight ?? Math.round(availableHeight / 2)));
  function createTerminal() {
    setOpen(true);
    create.mutate(folder);
  }

  const Chevron = open ? ChevronDown : ChevronUp;
  return (
    <section ref={panel} data-terminal-panel="" aria-label="Terminal panel"
      className="relative flex min-w-0 shrink-0 flex-col border-t-[1.5px] border-edge"
      style={{ height: open ? height : undefined }}>
      {open && (
        <ResizeHandle side="right" orientation="horizontal" label="Resize terminal panel"
          value={height} min={minHeight} max={maxHeight} onChange={setPreferredHeight}
          onReset={() => setPreferredHeight(undefined)}
          className="[&>span]:h-1 hover:[&>span]:bg-ring" />
      )}
      <Tabs value={active ?? ''} onValueChange={(address) => {
        setSelected(address);
        setOpen(true);
      }} activationMode="manual" className="flex min-h-0 flex-1 flex-col">
        <header className="flex h-9 shrink-0 items-center gap-1 px-2">
          <Button variant="muted" size="icon-sm" aria-label="Terminal" aria-expanded={open} aria-controls={id}
            className="shrink-0" onClick={() => setOpen(!open)}>
            <Chevron aria-hidden="true" />
          </Button>
          {terminals.length > 0 && (
            <div className="group/scroller relative min-w-0">
              <div ref={strip} className="overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                <TabsList asChild aria-label="Terminals" className="flex h-auto w-max gap-1 border-0 bg-transparent px-0">
                  <div ref={track}>
                    {terminals.map((terminal, index) => {
                      const { address } = terminal;
                      const name = terminalName(terminal, names, index + 1);
                      return (
                        <div key={address} className="flex h-7 shrink-0 items-center rounded-md border-[1.5px] border-transparent has-[[aria-selected=true]]:border-edge has-[[aria-selected=true]]:bg-selected">
                          <TabsTrigger value={address} className="h-full max-w-40 shrink-0 select-none border-0 px-1.5 whitespace-nowrap focus-visible:ring-inset"
                            title={name === `Terminal ${index + 1}` ? address : name} onClick={() => setOpen(true)}
                            onContextMenu={(event) => {
                              event.preventDefault();
                              menuTab.current = event.currentTarget;
                              setMenu({ address, name, x: event.clientX, y: event.clientY });
                            }}
                            onKeyDown={(event) => {
                              if (event.key !== 'ContextMenu' && !(event.shiftKey && event.key === 'F10')) return;
                              event.preventDefault();
                              menuTab.current = event.currentTarget;
                              const { left, bottom } = event.currentTarget.getBoundingClientRect();
                              setMenu({ address, name, x: left, y: bottom });
                            }}>
                            <ActionState {...terminal} />
                            <span className="truncate">{name}</span>
                          </TabsTrigger>
                          <Button variant="muted" size="icon-sm" data-close-tab aria-label={`Delete ${name}`}
                            title={`Delete ${name}`} disabled={close.isPending} className="size-6 shrink-0 focus-visible:ring-inset focus-visible:ring-offset-0"
                            onClick={() => close.mutate({ folder, address }, {
                              onSuccess: () => {
                                if (terminals.length === 1) requestAnimationFrame(() => add.current?.focus());
                              },
                            })}>
                            <X aria-hidden="true" />
                          </Button>
                        </div>
                      );
                    })}
                  </div>
                </TabsList>
              </div>
              <OverlayScrollbarX target={strip} content={track} />
            </div>
          )}
          <Button ref={add} variant="muted" size="icon-sm" aria-label={open || active ? 'New terminal' : 'Create terminal'}
            title="Create terminal" className="shrink-0" disabled={creating || (!active && loadingTerminals)}
            onClick={createTerminal}>
            <Plus aria-hidden="true" />
          </Button>
        </header>
        <div id={id} hidden={!open} className={cn('min-h-0 flex-1 border-t border-border', open && 'flex flex-col')}>
          {(create.error || list.error) && (
            <p role="status" className="px-3 py-2 text-xs text-destructive">{errMsg(create.error ?? list.error)}</p>
          )}
          {!active && open && (
            creating || loadingTerminals
              ? <Spinner label="Opening terminal" className="m-3 text-muted-foreground" />
              : <div className="flex flex-1 items-center justify-center">
                  <Button variant="outline" size="sm" onClick={createTerminal}>Create terminal</Button>
                </div>
          )}
          {terminals.map((terminal) => (
            <TerminalPane key={terminal.address} folder={folder} terminal={terminal}
              visible={visible && open && active === terminal.address} />
          ))}
        </div>
      </Tabs>
      <DropdownMenu open={!!menu} onOpenChange={(open) => { if (!open) setMenu(undefined); }}>
        <DropdownMenuTrigger aria-hidden="true" tabIndex={-1} className="pointer-events-none fixed size-0"
          style={{ left: menu?.x, top: menu?.y }} />
        <DropdownMenuContent sideOffset={0} onCloseAutoFocus={(event) => {
          event.preventDefault();
          if (!openingRename.current) menuTab.current?.focus();
          openingRename.current = false;
        }}>
          <DropdownMenuGroup>
            <DropdownMenuItem onSelect={() => {
              if (!menu) return;
              openingRename.current = true;
              setRenaming(menu);
            }}>
              <Pencil aria-hidden="true" /> Rename
            </DropdownMenuItem>
          </DropdownMenuGroup>
        </DropdownMenuContent>
      </DropdownMenu>
      {renaming && (
        <RenameDialog open title="Rename terminal" initial={renaming.name}
          onOpenChange={(open) => {
            if (open) return;
            setRenaming(undefined);
            requestAnimationFrame(() => menuTab.current?.focus());
          }}
          onSave={async (name) => useUiStore.getState().setTerminalName(renaming.address, name)} />
      )}
    </section>
  );
}

function TerminalPane({ folder, terminal, visible }: {
  folder: Folder;
  terminal: TerminalRef;
  visible: boolean;
}) {
  const [opened, setOpened] = useState(visible);
  if (visible && !opened) setOpened(true);

  return (
    <TabsContent forceMount value={terminal.address} hidden={!visible}
      className={cn('min-h-0 flex-1 flex-col overflow-hidden', visible && 'flex')}>
      {opened && (
        <Suspense fallback={<Spinner label="Opening terminal" className="m-3 text-muted-foreground" />}>
          <TerminalView folder={folder} address={terminal.address} live={terminal.state === 'live'} visible={visible} />
        </Suspense>
      )}
    </TabsContent>
  );
}
