import type { DiffLine } from '@/components/conversation/lineDiff';
import type { GitIndexArea } from '@/lib/api';
import type { Text } from '@/lib/i18n';

export const gitIndexAreaLabel: Record<GitIndexArea, Text> = {
  staged: 'Staged',
  unstaged: 'Unstaged',
  conflicts: 'Conflicts',
};

export type GitPatchLine = DiffLine & { oldLine?: number; newLine?: number };

export function parsePatch(patch: string): GitPatchLine[] {
  if (!patch) return [];
  const rows = patch.split('\n');
  if (rows[rows.length - 1] === '') rows.pop();
  let hunk: number | undefined = patch.startsWith('diff --git ') ? undefined : 0;
  let oldLine: number | undefined;
  let newLine: number | undefined;
  return rows.flatMap((row, index): GitPatchLine[] => {
    if (row.startsWith('diff --git ')) {
      hunk = oldLine = newLine = undefined;
      return [];
    }
    if (row.startsWith('@@')) {
      hunk = index + 1;
      const range = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(row);
      oldLine = range ? Number(range[1]) : undefined;
      newLine = range ? Number(range[2]) : undefined;
      return [{ kind: 'ctx', text: row }];
    }
    if (hunk === undefined) {
      return /^(index |--- |\+\+\+ )/.test(row) ? [] : [{ kind: 'ctx', text: row }];
    }
    if (row.startsWith('+')) return [{ kind: 'add', text: row.slice(1), hunk, newLine: newLine === undefined ? undefined : newLine++ }];
    if (row.startsWith('-')) return [{ kind: 'del', text: row.slice(1), hunk, oldLine: oldLine === undefined ? undefined : oldLine++ }];
    if (row.startsWith(' ')) {
      const line = { kind: 'ctx' as const, text: row.slice(1), hunk, oldLine, newLine };
      if (oldLine !== undefined) oldLine++;
      if (newLine !== undefined) newLine++;
      return [line];
    }
    return [{ kind: 'ctx', text: row }];
  });
}
