// CPU, memory and disk of the whole machine: in short in the status bar, with bars on hover and on the Resources screen.
import { useQuery } from '@tanstack/react-query';
import { isTauri } from '@tauri-apps/api/core';
import { Cpu, HardDrive, MemoryStick } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Meter } from '@/components/ui/meter';
import { Tooltip } from '@/components/ui/tooltip';
import { api, type SystemUsage } from '@/lib/api';
import { formatPct, levelOf } from '@/lib/usageFormat';
import { cn } from '@/lib/utils';
import { useUiStore } from '@/stores/useUiStore';
import { t } from '@/lib/i18n';

export const useSystemUsage = (refetchInterval: number) => useQuery({
  queryKey: ['system-usage'], queryFn: api.systemUsage, enabled: isTauri(), refetchInterval, retry: false,
});

export function formatBytes(bytes: number) {
  const units = ['KiB', 'MiB', 'GiB', 'TiB'];
  let value = bytes / 1024;
  let unit = 0;
  for (; value >= 1024 && unit < units.length - 1; unit++) value /= 1024;
  return `${value.toFixed(unit ? 1 : 0)} ${units[unit]}`;
}

const share = (used: number, total: number) => (total > 0 ? used / total * 100 : null);

function resources(usage: SystemUsage) {
  const { used_memory_bytes: memory, total_memory_bytes: totalMemory, disk_available_bytes: free, disk_total_bytes: disk } = usage;
  return [
    { label: 'CPU', Icon: Cpu, pct: usage.cpu_percent, detail: t('{logicalcpus} logical CPUs', { logicalcpus: usage.logical_cpus }) },
    { label: t('Memory'), Icon: MemoryStick, pct: share(memory, totalMemory), detail: `${formatBytes(memory)} / ${formatBytes(totalMemory)}` },
    { label: t('Disk'), Icon: HardDrive, pct: share(disk - free, disk), detail: disk ? t('{free} free of {disk}', { free: formatBytes(free), disk: formatBytes(disk) }) : t('Disk unavailable') },
  ];
}

export function ResourceMeters({ usage, className }: { usage: SystemUsage; className?: string }) {
  return (
    <div className={className}>
      {resources(usage).map(({ label, Icon, pct, detail }) => (
        <div key={label} className="flex min-w-0 flex-col gap-1">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 font-medium"><Icon aria-hidden="true" className="size-4" />{label}</span>
            <span className="tabular-nums">{formatPct(pct)}</span>
          </div>
          <Meter pct={pct ?? 0} />
          <span className="text-xs text-muted-foreground">{detail}</span>
        </div>
      ))}
    </div>
  );
}

const LEVEL_TEXT = { normal: '', warn: 'font-semibold text-st-blocked', danger: 'font-semibold text-st-error' };

/** An icon and the share of each. Hovering shows the names and the bars, and a click opens Resources. */
export function ResourceUsage() {
  const { data } = useSystemUsage(5_000);
  const setScreen = useUiStore((s) => s.setScreen);
  if (!data) return null;
  const shares = resources(data);
  return (
    <Tooltip side="top" align="end"
      contentClassName="w-64 rounded-2xl p-0 text-sm"
      content={<ResourceMeters usage={data} className="flex max-h-(--popup-height) overflow-y-auto flex-col gap-3 p-4" />}>
      <Button variant="ghost" size="xs" aria-label={t('Resources: {shares}', { shares: shares.map(({ label, pct }) => `${label} ${formatPct(pct)}`).join(', ') })}
        className="shrink-0 gap-3 font-normal tabular-nums" onClick={() => setScreen('processes')}>
        {shares.map(({ label, Icon, pct }) => {
          const level = levelOf(pct);
          return (
            <span key={label} className={cn('inline-flex items-center gap-1.5', LEVEL_TEXT[level])}>
              <Icon aria-hidden="true" className={cn(level === 'normal' && 'text-muted-foreground')} />{formatPct(pct)}
            </span>
          );
        })}
      </Button>
    </Tooltip>
  );
}
