// The herd in front of its fence, with the herdsman. Decoration for a chat that is still empty.
import { cn } from '@/lib/utils';

/** The robots of status-dot.tsx with a body. The eyes are the ones of a state there. */
const HERD = [
  { x: 62, y: 94, scale: 3.06, eyes: 'M9.2 12.6v2.2M14.8 12.6v2.2', eyeWidth: 2.4 },
  { x: 146, y: 112, scale: 2.46, eyes: 'M7.5 14.8q1.6-2.8 3.2 0M13.3 14.8q1.6-2.8 3.2 0', eyeWidth: 1.6, resting: true },
  { x: 214, y: 82, scale: 3.47, eyes: 'M9.2 13.7h.01M14.8 13.7h.01', eyeWidth: 4.2 },
  { x: 306, y: 118, scale: 2.24, eyes: 'M7.6 14h3M13.4 14h3', eyeWidth: 1.6, resting: true },
  { x: 372, y: 58, scale: 4.28, eyes: 'M9.2 12.6v2.2M14.8 12.6v2.2', eyeWidth: 2.4, herdsman: true },
];

export function HerdDrawing({ className }: { className?: string }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 520 196" fill="none" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={cn('stroke-edge', className)}>
      <g className="fill-muted">
        <rect x="6" y="88" width="508" height="11" rx="4" />
        <rect x="6" y="116" width="508" height="11" rx="4" />
        {[34, 144, 254, 364, 474].map((x) => <rect key={x} x={x} y="72" width="12" height="74" rx="4" />)}
      </g>
      <path d="M2 184H518" />
      {HERD.map(({ x, y, scale, eyes, eyeWidth, resting, herdsman }) => (
        <g key={x} transform={`translate(${x} ${y}) scale(${scale})`}>
          {/* The outlines are as thick as the fence at every scale. */}
          <g strokeWidth={2 / scale} className={resting ? 'fill-st-idle' : 'fill-background dark:fill-foreground'}>
            <path d="M8.5 24v5.4M15.5 24v5.4" />
            <rect x="6" y="17" width="12" height="9.6" rx="4" />
            <path d="M12 7V3.6" />
            <circle cx="12" cy="2.6" r="1.9" />
            <rect x="2" y="6.6" width="20" height="15" rx="7.2" />
          </g>
          <rect x="5" y="10" width="14" height="7.4" rx="3.7" className="fill-foreground stroke-none dark:fill-background" />
          <path d={eyes} strokeWidth={eyeWidth} className="stroke-background dark:stroke-foreground" />
          {herdsman && (
            <g strokeWidth={2 / scale} className="fill-attention">
              <path d="M6 6.6C6 1 8-1.4 12-1.4S18 1 18 6.6z" />
              <rect x="-1.4" y="5" width="26.8" height="4" rx="2" />
            </g>
          )}
        </g>
      ))}
      <path d="M486 184V72c0-20 26-20 26 0" strokeWidth="9" />
      <path d="M486 184V72c0-20 26-20 26 0" strokeWidth="5" className="stroke-attention" />
    </svg>
  );
}
