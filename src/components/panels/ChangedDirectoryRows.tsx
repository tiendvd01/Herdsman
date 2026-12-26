import { useState, type KeyboardEvent } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { fileRow } from '@/components/files/fileRows';
import { Button } from '@/components/ui/button';
import { TruncatedText } from '@/components/ui/truncated-text';
import type { ChangedFile } from '@/lib/types';
import { cn } from '@/lib/utils';

export function navigateChangedFiles(event: KeyboardEvent<HTMLUListElement>) {
  const rows = Array.from(event.currentTarget.querySelectorAll('button')).filter((row) => !row.closest('[hidden]'));
  const index = rows.findIndex((row) => row === event.target);
  if (index < 0) return;
  let next: number;
  switch (event.key) {
    case 'ArrowDown': next = Math.min(index + 1, rows.length - 1); break;
    case 'ArrowUp': next = Math.max(index - 1, 0); break;
    case 'Home': next = 0; break;
    case 'End': next = rows.length - 1; break;
    default: return;
  }
  event.preventDefault();
  rows[next].focus();
}

interface ChangedDirectory<File extends ChangedFile> {
  folders: Map<string, ChangedDirectory<File>>;
  files: File[];
}

export function groupChangedFiles<File extends ChangedFile>(files: File[]) {
  const root: ChangedDirectory<File> = { folders: new Map(), files: [] };
  for (const file of files) {
    const parts = file.path.split('/');
    parts.pop();
    let directory = root;
    for (const name of parts) {
      let child = directory.folders.get(name);
      if (!child) {
        child = { folders: new Map(), files: [] };
        directory.folders.set(name, child);
      }
      directory = child;
    }
    directory.files.push(file);
  }
  return root;
}

/** The files in the order in which the tree shows them. */
export function inTreeOrder<File extends ChangedFile>(files: File[]): File[] {
  const list = ({ folders, files }: ChangedDirectory<File>): File[] => [...[...folders.values()].flatMap(list), ...files];
  return list(groupChangedFiles(files));
}

export const changedFileRow = 'h-[30px] w-full px-2 focus-visible:border-ring focus-visible:ring-inset focus-visible:ring-offset-0';

function ChangedFolder<File extends ChangedFile>({ name, directory, renderFile }: {
  name: string;
  directory: ChangedDirectory<File>;
  renderFile: (file: File) => JSX.Element;
}) {
  const [expanded, setExpanded] = useState(true);
  const Icon = expanded ? ChevronDown : ChevronRight;
  return (
    <li>
      <Button variant="ghost" size="xs" aria-expanded={expanded} title={name}
        className={cn(changedFileRow, fileRow)} onClick={() => setExpanded((value) => !value)}>
        <Icon data-icon="inline-start" />
        <TruncatedText className="min-w-0 flex-1 truncate text-left">{name}</TruncatedText>
      </Button>
      <ul hidden={!expanded} className="pl-4">
        <ChangedDirectoryRows directory={directory} renderFile={renderFile} />
      </ul>
    </li>
  );
}

export function ChangedDirectoryRows<File extends ChangedFile>({ directory, renderFile }: {
  directory: ChangedDirectory<File>;
  renderFile: (file: File) => JSX.Element;
}) {
  return (
    <>
      {Array.from(directory.folders, ([name, child]) => (
        <ChangedFolder key={'folder:' + name} name={name} directory={child} renderFile={renderFile} />
      ))}
      {directory.files.map(renderFile)}
    </>
  );
}
