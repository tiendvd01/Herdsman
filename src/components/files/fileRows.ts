export const fileRow = 'justify-start gap-1.5';
export const selectedFileRow = 'border-edge bg-muted font-semibold hover:bg-muted';
/** Grey, because colour here is only for the Git status. */
export const fileIcon = 'size-4 shrink-0 grayscale';
export const filePanelHeader = 'flex h-panel-bar shrink-0 items-center gap-2 border-b-[1.5px] border-edge px-3 text-xs';

const conflictStatuses = new Set(['DD', 'AU', 'UD', 'UA', 'DU', 'AA', 'UU']);
const added = 'bg-diff-add text-diff-add-fg';
const deleted = 'bg-diff-del text-diff-del-fg';
const changed = 'bg-secondary text-secondary-foreground';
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
    return { marker: 'U', label: 'Untracked', className: added };
  }
  if (conflictStatuses.has(status)) {
    return { marker: status, label: 'Conflict', className: deleted };
  }
  const kinds = gitStatusKinds.filter(([code]) => status.includes(code));
  return {
    marker: status,
    label: kinds.map(([, label]) => label).join(', ') || 'Unknown status',
    className: kinds[0]?.[2] ?? changed,
  };
}

export const gitStatusMarker = 'grid h-5 min-w-5 shrink-0 place-items-center rounded-sm px-1 font-mono text-[11px] leading-none font-semibold';
