import { useAccountLimits } from '@/components/layout/AccountUsage';
import { Meter } from '@/components/ui/meter';
import type { Provider } from '@/lib/types';
import { isOn } from '@/stores/useProviderStore';
import { DetailsBlock, detailsLine } from './DetailsBlock';
import { t } from '@/lib/i18n';

/** The limits of the account that the session on view uses. */
export function DetailsUsage({ provider }: { provider: Provider }) {
  const { fiveHour, week } = useAccountLimits(provider.id);
  const windows = [{ label: t('5 hours'), view: fiveHour }, { label: t('Week'), view: week }].filter(({ view }) => view?.pct != null);
  if (!isOn(provider) || !provider.usage || !windows.length) return null;
  return (
    <DetailsBlock title={t('Usage')} aside={<span className="max-w-48 truncate">{provider.name}</span>}>
      {windows.map(({ label, view }) => (
        <div key={label} className={detailsLine}>
          <span>{label}</span>
          <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground tabular-nums">
            {view!.resetText && <><span className="sr-only">{t('Resets in')} </span>{view!.resetText}</>}
          </span>
          <Meter pct={view!.pct!} className="w-18" />
          <span className="w-10 text-right text-xs tabular-nums">{view!.text}</span>
        </div>
      ))}
    </DetailsBlock>
  );
}
