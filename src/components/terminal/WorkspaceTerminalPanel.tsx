import { lazy, Suspense, useId, useLayoutEffect, useRef, useState } from 'react';
import { useIsMutating, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronDown, ChevronUp, Pencil, Plus, SquareTerminal, X } from 'lucide-react';
import { ResizeHandle } from '@/components/layout/ResizeHandle';
import { RenameDialog } from '@/components/project/RenameDialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { toast } from '@/components/ui/toast';
import { api, errMsg, type WorkspaceTerminalRef } from '@/lib/api';
import { qk } from '@/lib/queries';
import { useUiStore } from '@/stores/useUiStore';
import { useFileStore } from '@/stores/useFileStore';
import { cn } from '@/lib/utils';

const WorkspaceTerminal = lazy(() => import('./WorkspaceTerminal'));

export function isNeovimTerminal(terminal: WorkspaceTerminalRef) {
  return !!terminal.labels?.['herdsman.nvim_socket'];
}

export function activateWorkspaceTerminalTab(workspaceId: string, address: string) {
  void useFileStore.getState().activate(workspaceId);
  useUiStore.getState().selectWorkspaceTerminalTab(workspaceId, address);
}

export function useWorkspaceTerminals(workspaceId: string | undefined, visible: boolean, inTab = false) {
  const queryKey = qk.workspaceTerminals(workspaceId ?? '');
  const createKey = [...queryKey, inTab ? 'create-tab' : 'create'];
  const client = useQueryClient();
  const [selected, setSelected] = useState<string>();
  const list = useQuery({
    queryKey,
    queryFn: () => api.workspaceTerminalList(workspaceId!),
    enabled: visible && !!workspaceId,
    retry: false,
    // terminals:changed and hc:connection refresh the list; each request starts an hc process.
    refetchInterval: ({ state }) => state.error ? 1000 : false,
  });
  const terminals = list.isError ? [] : (list.data ?? []).filter((terminal) =>
    (isNeovimTerminal(terminal) || terminal.labels?.['herdsman.terminal_view'] === 'tab') === inTab);
  const active = terminals.find(({ address }) => address === selected)?.address ?? terminals[0]?.address;
  async function cacheTerminal(terminal: WorkspaceTerminalRef, id: string) {
    const queryKey = qk.workspaceTerminals(id);
    await client.cancelQueries({ queryKey });
    client.setQueryData<WorkspaceTerminalRef[]>(queryKey, (items = []) => items.some(({ address }) => address === terminal.address)
      ? items.map((item) => item.address === terminal.address ? terminal : item)
      : [...items, terminal]);
    void client.invalidateQueries({ queryKey });
  }
  const create = useMutation({
    mutationKey: createKey,
    mutationFn: (id: string) => inTab ? api.workspaceTerminalCreateTab(id) : api.workspaceTerminalCreate(id),
    onSuccess: async (terminal, id) => {
      await cacheTerminal(terminal, id);
      if (useUiStore.getState().workspaceId !== id) return;
      if (inTab) activateWorkspaceTerminalTab(id, terminal.address);
      else setSelected(terminal.address);
    },
    onError: (error) => { if (inTab) toast(errMsg(error), 'error'); },
  });
  const openNeovim = useMutation({
    mutationFn: ({ id, path }: { id: string; path: string }) => api.workspaceTerminalOpenNeovim(id, path),
    onSuccess: async (terminal, { id }) => {
      await cacheTerminal(terminal, id);
      const ui = useUiStore.getState();
      if (ui.workspaceId !== id || ui.screen !== 'projects') return;
      activateWorkspaceTerminalTab(id, terminal.address);
    },
    onError: (error) => toast(errMsg(error), 'error'),
  });
  const close = useMutation({
    mutationKey: [...queryKey, 'close'],
    mutationFn: ({ id, address }: { id: string; address: string }) => api.workspaceTerminalStop(id, address),
    onSuccess: async (_, { id, address }) => {
      const queryKey = qk.workspaceTerminals(id);
      await client.cancelQueries({ queryKey });
      client.setQueryData<WorkspaceTerminalRef[]>(queryKey, (items) => items?.filter((item) => item.address !== address));
      setSelected((current) => current === address ? undefined : current);
      useUiStore.getState().setWorkspaceTerminalName(address);
      void client.invalidateQueries({ queryKey });
    },
    onError: (error) => toast(errMsg(error), 'error'),
  });

  const creating = useIsMutating({ mutationKey: createKey }) > 0;
  return { terminals, active, setSelected, list, create, close, creating, openNeovim };
}

export function WorkspaceTerminalPanel({ workspaceId, visible, terminals, active, setSelected, list, create, close, creating }:
  ReturnType<typeof useWorkspaceTerminals> & { workspaceId: string; visible: boolean }) {
  const id = useId();
  const names = useUiStore((s) => s.workspaceTerminalNames);
  const [menu, setMenu] = useState<{ address: string; name: string; x: number; y: number }>();
  const [renaming, setRenaming] = useState<{ address: string; name: string }>();
  const menuTab = useRef<HTMLButtonElement | null>(null);
  const openingRename = useRef(false);
  const panel = useRef<HTMLElement>(null);
  const [availableHeight, setAvailableHeight] = useState(480);
  const [preferredHeight, setPreferredHeight] = useState<number>();
  const add = useRef<HTMLButtonElement>(null);
  const open = useUiStore((s) => s.workspaceTerminalOpen);
  const setOpen = useUiStore((s) => s.setWorkspaceTerminalOpen);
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

  const minHeight = Math.min(112, Math.floor(availableHeight / 2));
  const maxHeight = availableHeight - minHeight;
  const height = Math.min(maxHeight, Math.max(minHeight, preferredHeight ?? Math.round(availableHeight / 2)));
  function createTerminal() {
    setOpen(true);
    create.mutate(workspaceId);
  }

  const Chevron = open ? ChevronDown : ChevronUp;
  return (
    <section ref={panel} data-workspace-terminal-panel aria-label="Workspace terminal panel"
      className="relative flex min-w-0 shrink-0 flex-col border-t border-border"
      style={{ height: open ? height : undefined }}>
      {open && (
        <ResizeHandle side="right" orientation="horizontal" label="Resize terminal panel"
          value={height} min={minHeight} max={maxHeight} onChange={setPreferredHeight}
          onReset={() => setPreferredHeight(undefined)}
          className="[&>span]:h-0.5 [&>span]:w-8 [&>span]:rounded-full [&>span]:bg-muted-foreground/40" />
      )}
      <Tabs value={active ?? ''} onValueChange={(address) => {
        setSelected(address);
        setOpen(true);
      }} activationMode="manual" className="flex min-h-0 flex-1 flex-col">
        <header className="flex h-9 shrink-0 items-center gap-1 bg-surface px-2">
          <Button variant="ghost" size="icon-sm" aria-label="Terminal" aria-expanded={open} aria-controls={id}
            className="shrink-0" onClick={() => setOpen(!open)}>
            <Chevron aria-hidden="true" />
          </Button>
          {terminals.length > 0 && (
            <TabsList variant="line" aria-label="Workspace terminals" className="min-w-0 overflow-x-auto">
              {terminals.map(({ address }, index) => {
                const name = names[address] ?? `Terminal ${index + 1}`;
                return (
                  <div key={address} className="flex h-full shrink-0 items-center">
                    <TabsTrigger value={address} className="max-w-40 shrink-0 whitespace-nowrap"
                      title={names[address] ?? address} onClick={() => setOpen(true)}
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
                      <SquareTerminal className="shrink-0" aria-hidden="true" />
                      <span className="truncate">{name}</span>
                    </TabsTrigger>
                    <Button variant="ghost" size="icon-sm" data-close-tab aria-label={`Delete ${name}`}
                      title={`Delete ${name}`} disabled={close.isPending} className="size-6 shrink-0"
                      onClick={() => close.mutate({ id: workspaceId, address }, {
                        onSuccess: () => {
                          if (terminals.length === 1) requestAnimationFrame(() => add.current?.focus());
                        },
                      })}>
                      <X aria-hidden="true" />
                    </Button>
                  </div>
                );
              })}
            </TabsList>
          )}
          <Button ref={add} variant="ghost" size="icon-sm" aria-label={open || active ? 'New terminal' : 'Create terminal'}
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
            <TerminalPane key={terminal.address} workspaceId={workspaceId} terminal={terminal}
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
          onSave={async (name) => useUiStore.getState().setWorkspaceTerminalName(renaming.address, name)} />
      )}
    </section>
  );
}

function TerminalPane({ workspaceId, terminal, visible }: {
  workspaceId: string;
  terminal: WorkspaceTerminalRef;
  visible: boolean;
}) {
  const [opened, setOpened] = useState(visible);
  if (visible && !opened) setOpened(true);

  return (
    <TabsContent forceMount value={terminal.address} hidden={!visible}
      className={cn('min-h-0 flex-1 flex-col overflow-hidden', visible && 'flex')}>
      {opened && (
        <Suspense fallback={<Spinner label="Opening terminal" className="m-3 text-muted-foreground" />}>
          <WorkspaceTerminal workspaceId={workspaceId} address={terminal.address}
            live={terminal.state === 'live'} visible={visible} />
        </Suspense>
      )}
    </TabsContent>
  );
}
