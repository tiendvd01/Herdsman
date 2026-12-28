
import { t } from '@/lib/i18n';

export const fileRow = 'justify-start gap-1.5 rounded-lg';
export const selectedFileRow = 'bg-selected font-semibold hover:bg-selected';
export const fileIcon = 'size-4 shrink-0';
/** The line over a file or over changes, below the tabs. */
export const filePanelHeader = 'flex h-10 shrink-0 items-center gap-2 px-2 text-xs';

const conflictStatuses = new Set(['DD', 'AU', 'UD', 'UA', 'DU', 'AA', 'UU']);
const added = 'text-diff-add-fg';
const deleted = 'text-diff-del-fg';
const changed = 'text-diff-mod-fg';
const gitStatusKinds = [
  ['D', 'Deleted', deleted],
  ['R', 'Renamed', changed],
  ['C', 'Copied', changed],
  ['A', 'Added', added],
  ['M', 'Modified', changed],
  ['T', 'Type changed', changed],
] as const;

export function gitStatusPresentation(status: string) {
  if (status === '??') {
    return { marker: 'U', label: t('Untracked'), className: added };
  }
  if (conflictStatuses.has(status)) {
    return { marker: status, label: t('Conflict'), className: deleted };
  }
  const kinds = gitStatusKinds.filter(([code]) => status.includes(code));
  return {
    marker: status,
    label: kinds.map(([, label]) => t(label)).join(', ') || t('Unknown status'),
    className: kinds[0]?.[2] ?? changed,
  };
}

export const gitStatusMarker = 'min-w-5 shrink-0 text-center font-mono text-[11px] leading-none font-semibold';
