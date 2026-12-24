import { useContext, useEffect, useId, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Search } from 'lucide-react';
import { fileReference } from '@/components/conversation/fileLinks';
import { TruncatedText } from '@/components/ui/truncated-text';
import { api, errMsg } from '@/lib/api';
import { HomeDirectory, usePathLabel } from '@/lib/homePath';
import { eventBinding } from '@/lib/keyboardShortcuts';
import { useView } from '@/lib/sessions';
import { cn } from '@/lib/utils';
import { useFileStore } from '@/stores/useFileStore';
import { useUiStore } from '@/stores/useUiStore';
import { fileIcon } from './fileRows';
import { materialFileIcon } from './materialFileIcons';

export function quickOpenNavigation(event: KeyboardEvent) {
  const binding = eventBinding(event);
  if (binding === 'Control+KeyN') return 1;
  if (binding === 'Control+KeyG') return -1;
  return 0;
}

export function QuickOpenFiles({ close }: { close: () => void }) {
  const { folder, view } = useView();
  const root = folder?.path;
  const home = useContext(HomeDirectory);
  const pathLabel = usePathLabel();
  const [input, setInput] = useState('');
  const [debounced, setDebounced] = useState('');
  const [index, setIndex] = useState(0);
  const listId = useId();
  const list = useRef<HTMLDivElement>(null);
  const { path, position } = fileReference(input.trim());
  const query = path.startsWith('~/') && home ? home.replace(/\/+$/, '') + path.slice(1)
    : /^(\.\.|\.)(\/|$)/.test(path) && root ? root.replace(/\/+$/, '') + '/' + path : path;
  const absolute = query.startsWith('/');
  const enabled = (!query || debounced === query) && (absolute || !!folder);
  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(query), 150);
    return () => window.clearTimeout(timer);
  }, [query]);

  const search = useQuery({
    queryKey: ['quick-open-files', root, query],
    queryFn: () => absolute ? api.absoluteFilesSearch(query, true)
      : api.projectFilesSearch(folder!, query, true),
    enabled,
    retry: false,
    gcTime: 0,
  });

  const pending = view === undefined || (absolute || !!folder) && (!enabled || search.isPending);
  const results = enabled ? search.data ?? [] : [];
  const selected = Math.min(index, results.length - 1);
  useEffect(() => {
    list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView?.({ block: 'nearest' });
  }, [selected, results[selected]?.path]);

  function pick(file: { path: string }) {
    if (view === undefined) return;
    const prefix = root && root.replace(/\/+$/, '') + '/';
    const relative = prefix && file.path.startsWith(prefix) ? file.path.slice(prefix.length) : '';
    const target = relative && relative.split('/').every((part) => part && part !== '.' && part !== '..')
      ? relative : file.path;
    useUiStore.getState().setScreen('projects');
    void useFileStore.getState().openFile(view, folder, target, position);
    close();
  }

  return (
    <>
      <div className="flex h-13 shrink-0 items-center gap-2 border-b-[1.5px] border-edge pr-3 pl-4 has-[input:focus-visible]:inset-shadow-[0_-1.5px_0_var(--edge)]">
        <Search aria-hidden="true" className="size-4.5 shrink-0" />
        <input
          type="text"
          role="combobox"
          aria-label="Quick Open File"
          aria-autocomplete="list"
          aria-expanded={results.length > 0}
          aria-controls={listId}
          aria-activedescendant={selected >= 0 ? listId + '-' + selected : undefined}
          placeholder="Search by name or path"
          value={input}
          onChange={(event) => { setInput(event.target.value); setIndex(0); }}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return;
            const direction = quickOpenNavigation(event.nativeEvent)
              || (event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0);
            if (direction) {
              event.preventDefault();
              if (results.length) setIndex((selected + direction + results.length) % results.length);
            }
            if (event.key === 'Enter' && selected >= 0) {
              event.preventDefault();
              pick(results[selected]);
            }
          }}
          className="h-full min-w-0 flex-1 bg-transparent text-base text-foreground placeholder:text-muted-foreground focus:outline-none"
        />
      </div>
      <div ref={list} id={listId} role="listbox" aria-label="Files" className="min-h-0 max-h-[420px] overflow-y-auto p-2">
        {results.map((file, i) => (
          <button key={file.path} id={listId + '-' + i} type="button" role="option" tabIndex={-1}
            aria-selected={i === selected} onMouseMove={() => setIndex(i)} onClick={() => pick(file)}
            className={cn('flex min-h-8.5 w-full items-center gap-2 rounded-md border-[1.5px] border-transparent px-2 text-left', i === selected && 'border-edge bg-muted')}>
            <img src={materialFileIcon(file.name, false)} alt="" className={fileIcon} />
            <TruncatedText className={cn('max-w-[55%] shrink-0 truncate text-sm font-medium', i === selected && 'font-semibold')}>{file.name}</TruncatedText>
            <TruncatedText className="min-w-0 truncate text-xs text-muted-foreground">
              {pathLabel(file.path.slice(0, file.path.lastIndexOf('/') + 1))}
            </TruncatedText>
          </button>
        ))}
      </div>
      {!results.length && (
        <p role={enabled && search.isError ? 'alert' : 'status'} className="px-4 pb-4 text-xs text-muted-foreground">
          {pending ? 'Searching files…' : enabled && search.isError ? errMsg(search.error)
            : !folder || !query ? 'Use an absolute path or ~/ to find files outside the project.'
            : 'No matching files.'}
        </p>
      )}
    </>
  );
}
