import { cloneElement, createContext, isValidElement, useContext, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { SidebarContextMenu } from '@/components/layout/SidebarContextMenu';
import { DropdownMenuItem } from '@/components/ui/dropdown-menu';
import { toast } from '@/components/ui/toast';
import { api, errMsg } from '@/lib/api';
import { HomeDirectory, usePathLabel } from '@/lib/homePath';
import { IS_MAC } from '@/lib/platform';
import type { Folder } from '@/lib/types';
import { usePanelStore, viewOf, type FilePosition } from '@/stores/usePanelStore';
import { useUiStore } from '@/stores/useUiStore';
import { t } from '@/lib/i18n';

export type OpenFile = (path: string, position?: FilePosition) => void;

/** The folder of the session on view, from which its relative paths start. */
export const SessionFolder = createContext<Folder | null>(null);

export function fileReference(reference: string) {
  const match = /^(.+?):([1-9]\d*)(?::([1-9]\d*))?$/.exec(reference);
  return match ? { path: match[1], position: { line: Number(match[2]), column: match[3] ? Number(match[3]) : undefined } }
    : { path: reference };
}

/** The whole path of a file, and the one in the folder when it is there. */
export function pathsIn(folder: Folder | null | undefined, path: string) {
  const full = path.startsWith('/') || !folder ? path : `${folder.path}/${path.replace(/^\.\//, '')}`;
  return { full, inFolder: folder && full.startsWith(`${folder.path}/`) ? full.slice(folder.path.length + 1) : undefined };
}

export function copyPath(path: string) {
  navigator.clipboard.writeText(path).then(() => toast(t('Path copied')), () => toast(t('Could not copy path. Try again.'), 'error'));
}

export const revealFailed = (error: unknown) => toast(t('Could not reveal file: {error}', { error: errMsg(error) }), 'error');

export async function openFileChanges(folder: Folder, path: string) {
  try {
    const status = await api.gitIndexStatus(folder);
    const area = (['conflicts', 'unstaged', 'staged'] as const).find((area) => status?.[area].some((change) => change.path === path));
    if (!area) return toast(t('This file has no uncommitted changes.'));
    usePanelStore.getState().openDiff(viewOf(folder), { path, area });
    // The changes of a worker beside its session are in the panel of the worker.
    if (folder.sessionId) useUiStore.getState().showSession(folder.projectId, folder.sessionId);
  } catch (error) {
    toast(errMsg(error), 'error');
  }
}

export function useFileLinkTarget(path: string) {
  const home = useContext(HomeDirectory);
  return home?.startsWith('/') && path.startsWith('~/') ? home.replace(/\/+$/, '') + path.slice(1) : path;
}

export function FileLink({ sessionId, path, position, open, children }: {
  sessionId: string;
  path: string;
  position?: FilePosition;
  open: OpenFile;
  children: ReactNode;
}) {
  const pathLabel = usePathLabel();
  const target = useFileLinkTarget(path);
  const { data: exists } = useQuery({
    queryKey: ['session-file-exists', sessionId, target, true],
    queryFn: () => api.sessionFileExists(sessionId, target, true),
    retry: false,
    staleTime: 5_000,
  });
  if (exists !== true) return <>{children}</>;
  const label = isValidElement<{ children?: ReactNode }>(children) && children.type === 'code' && children.props.children === path
    ? cloneElement(children, {}, pathLabel(path))
    : children === path ? pathLabel(path) : children;
  return (
    <FileLinkButton
      sessionId={sessionId}
      path={target}
      open={open}
      position={position}
      className="max-w-full cursor-pointer wrap-anywhere text-left text-primary underline underline-offset-2 focus-visible:outline-offset-1"
    >
      {label}
    </FileLinkButton>
  );
}

export function FileLinkButton({ sessionId, path, position, open, className, children }: {
  sessionId?: string;
  path: string;
  position?: FilePosition;
  open: OpenFile;
  className: string;
  children: ReactNode;
}) {
  const folder = useContext(SessionFolder);
  const openInHerdsman = () => position ? open(path, position) : open(path);
  const { full, inFolder } = pathsIn(folder, path);
  const link = (
    <button type="button" role="link" aria-haspopup="menu" className={className} onClick={openInHerdsman}>
      {children}
    </button>
  );
  return (
    <SidebarContextMenu row={link} label={t('File actions')}>
      {IS_MAC && sessionId && (
        <DropdownMenuItem onSelect={() => void api.sessionFileReveal(sessionId, path).catch(revealFailed)}>{t('Reveal in Finder')}</DropdownMenuItem>
      )}
      <DropdownMenuItem onSelect={openInHerdsman}>{t('Open in Herdsman')}</DropdownMenuItem>
      {folder && inFolder && <DropdownMenuItem onSelect={() => void openFileChanges(folder, inFolder)}>{t('Open changes')}</DropdownMenuItem>}
      <DropdownMenuItem onSelect={() => copyPath(full)}>{t('Copy path')}</DropdownMenuItem>
    </SidebarContextMenu>
  );
}

export function markdownFilePath(href?: string) {
  if (!href || /^(?:[a-z][a-z\d+.-]*:|\/\/|#|\?)/i.test(href)) return;
  try {
    return decodeURIComponent(href);
  } catch {
    return;
  }
}

const pathToken = /^(?:\.{1,2}\/|\/)?(?:[\p{L}\p{N}_@.+~-]+\/)+[\p{L}\p{N}_@.+~-]+$|^\/[\p{L}\p{N}_@.+~-]+$/u;
// shortcut: bare home and absolute paths with spaces end at a file extension, use Markdown links for ambiguous names.
const absoluteFile = /(?<![^\s"'“”‘’`()[\]{}<>,;!?])(~?\/(?:[\p{L}\p{N}_@.+~-]+(?: +[\p{L}\p{N}_@.+~-]+)*\/)*?[\p{L}\p{N}_@.+~-]+?(?: +[\p{L}\p{N}_@.+~-]+?)*\.[\p{L}\p{N}_+-]+(?::[1-9]\d*){0,2}(?![\/\p{L}\p{N}_@+~-]|\.[\p{L}\p{N}]))/u;

export function fileParts(text: string) {
  return text.split(absoluteFile).flatMap((part, index) =>
    index % 2 ? [{ text: part, path: part }] : fileTokens(part));
}

function fileTokens(text: string) {
  return text.split(/([\s"'“”‘’`()[\]{}<>,;!?]+)/u).flatMap((token) => {
    const candidate = token.replace(/[.:]+$/, '');
    const { path, position } = fileReference(candidate);
    return (pathToken.test(path) || (position && /^[\w.-]+\.[\w-]+$/.test(path)))
      ? [{ text: candidate, path: candidate }, { text: token.slice(candidate.length) }]
      : [{ text: token }];
  });
}

export function ToolOutputLinks({ text, tool, sessionId, open }: {
  text: string;
  tool: string;
  sessionId: string;
  open: OpenFile;
}) {
  return text.split('\n').map((line, index) => {
    const match = tool === 'Grep' ? /^([^:]+:[1-9]\d*)(?=:|$)/.exec(line) : null;
    const reference = match?.[1] ?? (tool === 'Glob' && /^[^:*?{}[\]]*[^/:*?{}[\]\s]$/.test(line) ? line : undefined);
    const parts = reference
      ? [{ text: reference, path: reference }, { text: line.slice(reference.length) }]
      : fileParts(line);
    return (
      <span key={index}>{index ? '\n' : ''}{parts.map(({ text, path }, part) => path
        ? <FileLink key={part} sessionId={sessionId} {...fileReference(path)} open={open}>{text}</FileLink>
        : text)}</span>
    );
  });
}

type MarkdownNode =
  | { type: 'text'; value: string }
  | { type: 'element'; tagName: string; properties?: { href?: string; className?: string[] }; children: MarkdownNode[] };

function fileAnchor(path: string, children: MarkdownNode[]): MarkdownNode {
  const href = path.split('/').map(encodeURIComponent).join('/');
  return { type: 'element', tagName: 'a', properties: { href }, children };
}

function linkNode(node: MarkdownNode): MarkdownNode[] {
  if (node.type === 'text') {
    return fileParts(node.value).filter(({ text }) => text).map(({ text, path }) => {
      const label: MarkdownNode = { type: 'text', value: text };
      return path ? fileAnchor(path, [label]) : label;
    });
  }
  if (['a', 'pre', 'script', 'style', 'math'].includes(node.tagName)) return [node];
  if (node.tagName === 'code') {
    const child = node.children[0];
    if (node.properties?.className?.some((name) => name.includes('math'))) return [node];
    if (node.children.length === 1 && child?.type === 'text') {
      const path = child.value;
      if (!/^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(fileReference(path).path) && /^(?:\.{1,2}\/|\/|[^/]+\/|[^/]+\.[^/]+$)/.test(path)) {
        return [fileAnchor(path, [node])];
      }
    }
    return [node];
  }
  node.children = node.children.flatMap(linkNode);
  return [node];
}

export function rehypeFileLinks() {
  return (tree: { children: MarkdownNode[] }) => {
    tree.children = tree.children.flatMap(linkNode);
  };
}
