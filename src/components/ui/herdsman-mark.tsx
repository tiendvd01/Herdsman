import { cn } from '@/lib/utils';

/** The herdsman's hat over a robot of the herd (see status-dot.tsx). */
export function HerdsmanMark({ className }: { className?: string }) {
  return (
    <svg role="img" aria-label="Herdsman" viewBox="0 0 32 32" strokeWidth="1.8" strokeLinejoin="round" className={cn('shrink-0 stroke-edge', className)}>
      <rect x="6" y="13" width="20" height="16" rx="7.5" className="fill-background dark:fill-foreground" />
      <rect x="9.4" y="18.6" width="13.2" height="6.8" rx="3.4" className="fill-foreground stroke-none dark:fill-background" />
      <path d="M13.4 21v2M18.6 21v2" strokeWidth="2.1" strokeLinecap="round" className="stroke-background dark:stroke-foreground" />
      <g className="fill-st-idle">
        <path d="M9.5 12C9.5 6.4 12 3.6 16 3.6s6.5 2.8 6.5 8.4z" />
        <rect x="2.4" y="10.4" width="27.2" height="4.6" rx="2.3" />
      </g>
    </svg>
  );
}
