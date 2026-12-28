import type { ReactNode } from 'react';

/** Rows that belong together lie on one fill, with a line between them. In a light theme it is brighter than the dialog,
 *  so that the hints stay readable and the controls stand out. */
export const GROUP = 'divide-y divide-border overflow-clip rounded-xl bg-card';

/** The title above a group starts where the text of its rows does. */
export const GROUP_TITLE = 'px-4 text-sm font-semibold';

/** A setting of a group, with its hint on the left and its control on the right. With the ID of the control in `htmlFor`,
 *  a click on the label reaches it, and the ID of the hint is `<htmlFor>-hint`. */
export function Row({ label, hint, htmlFor, children }: { label: string; hint?: ReactNode; htmlFor?: string; children?: ReactNode }) {
  const Label = htmlFor ? 'label' : 'span';
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 px-4 py-3">
      <div className="flex min-w-40 flex-1 flex-col gap-0.5">
        <Label htmlFor={htmlFor} className="text-sm font-medium">{label}</Label>
        {hint ? <span id={htmlFor && `${htmlFor}-hint`} className="text-xs text-muted-foreground">{hint}</span> : null}
      </div>
      <div className="flex max-w-full shrink-0 flex-col items-end gap-2">{children}</div>
    </div>
  );
}
