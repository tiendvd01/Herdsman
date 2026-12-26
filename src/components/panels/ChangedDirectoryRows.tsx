import { useState } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { fileRow } from '@/components/files/fileRows';
import { Button } from '@/components/ui/button';
import { TruncatedText } from '@/components/ui/truncated-text';
import type { ChangedFile } from '@/lib/types';
import { cn } from '@/lib/utils';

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
