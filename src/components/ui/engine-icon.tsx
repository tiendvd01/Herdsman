// engine shown as an icon after the session title (icons from herdr-app).
import { Bot } from 'lucide-react';
import claudeUrl from '@/assets/engines/claude.svg';
import codexUrl from '@/assets/engines/codex.svg';
import { Tooltip } from '@/components/ui/tooltip';
import type { Engine } from '@/lib/types';
import { cn } from '@/lib/utils';
import { useProvider } from '@/stores/useProviderStore';

const ENGINE_ICON: Partial<Record<Engine, string>> = { claude: claudeUrl, codex: codexUrl };

export function EngineIcon({ engine, provider, className, tooltip = true }: {
  engine: Engine;
  /** The account that it stands for. Without one it stands for the agent. */
  provider?: string | null;
  className?: string;
  tooltip?: boolean;
}) {
  const { name, color } = useProvider(provider, engine);
  const url = ENGINE_ICON[engine];
  const cls = cn('size-3.5 shrink-0 grayscale dark:brightness-125', className);
  const icon = (
    <span role="img" aria-label={name} data-engine={engine} className="relative inline-flex shrink-0">
      {url ? <img src={url} alt="" aria-hidden="true" draggable={false} className={cls} /> : <Bot aria-hidden="true" className={cls} />}
      {color && (
        <span aria-hidden="true" style={{ background: `var(--project-${color})` }}
          className="absolute -right-0.75 -bottom-0.75 size-2 rounded-full border border-edge" />
      )}
    </span>
  );
  return tooltip ? <Tooltip content={name}>{icon}</Tooltip> : icon;
}
