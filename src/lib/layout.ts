// resizable sidebars — width limits and the layout math that keeps the main column usable.

export interface WidthLimits {
  min: number;
  max: number;
  def: number;
}

export const LEFT = { min: 184, max: 440, def: 232 } as const satisfies WidthLimits;
/** Width of the open navigation rail with the ground on both sides (px); the folded rail has a fixed width. */
export const RAIL = { min: 172, max: 320, def: 184 } as const satisfies WidthLimits;
/** The conversation limits the side panel before `max` does. */
export const RIGHT = { min: 240, max: 2400, def: 600 } as const satisfies WidthLimits;
/** With less room than this beside the session, what opens in the side panel lies over the session. */
export const PANEL_BESIDE_MIN = 420;
/** The card with the details of a session, with the ground at its right (px). */
export const DETAILS = 292;
/** With less room than this beside the card, it lies over the conversation. */
export const DETAILS_BESIDE_MIN = 640;
/** height of the expanded composer editor (px). */
export const COMPOSER = { min: 120, max: 1200, def: 300 } as const satisfies WidthLimits;
/** The expanded editor never takes more than this share of the window height. */
export const COMPOSER_VIEWPORT_SHARE = 0.8;
/** The conversation column never gets narrower than this. */
export const MAIN_MIN = 396;
/** Arrow-key step on a resize handle. */
export const KEY_STEP = 16;

/** Round and clamp a width into [min, max]; anything that is not a finite number becomes the default. */
export function clampWidth(px: unknown, { min, max, def }: WidthLimits): number {
  if (typeof px !== 'number' || !Number.isFinite(px)) return def;
  return Math.min(max, Math.max(min, Math.round(px)));
}

export interface LayoutInput {
  left: number;
  right: number;
  leftOpen: boolean;
  rightOpen: boolean;
  viewport: number;
  /** What `railRoom` gives. Only the side panel leaves room for it, so that the sidebar stays in the smallest window. */
  rail?: number;
}

export interface LayoutWidths {
  left: number;
  right: number;
  /** Largest width the left sidebar can take right now and still leave MAIN_MIN for the main column. */
  leftMax: number;
  rightMax: number;
  /** What is left between the two for the session. */
  centre: number;
}

/** The navigation rail and the ground at the right edge of the window. */
export const railRoom = (open: boolean, width: number) => (open ? clampWidth(width, RAIL) : 64) + 8;

/**
 * Display widths for the two sidebars. The saved widths are what the user asked for; when the window
 * is too narrow, the right panel shrinks first, then the left sidebar, never below their minimums.
 * Closed sidebars count as 0px; a width of 0 for an open sidebar means it is hidden for lack of room.
 */
export function layoutWidths({ left, right, leftOpen, rightOpen, viewport, rail = 0 }: LayoutInput): LayoutWidths {
  let l = leftOpen ? clampWidth(left, LEFT) : 0;
  let r = rightOpen ? clampWidth(right, RIGHT) : 0;
  let room = Math.max(0, viewport - MAIN_MIN);
  const beside = Math.max(0, room - rail);
  if (r > 0) {
    const most = beside - (leftOpen ? LEFT.min : 0);
    // Even both minimums may not fit. Hide the right panel for now (then the left sidebar) instead of squeezing
    // the conversation; the saved open state is untouched, so it comes back as soon as there is room again.
    if (most < RIGHT.min) r = 0;
    else {
      room = beside;
      r = Math.max(RIGHT.min, Math.min(r, beside - l));
    }
  }
  if (l > room - r) l = room - r >= LEFT.min ? room - r : 0;
  return {
    left: l,
    right: r,
    leftMax: Math.max(LEFT.min, Math.min(LEFT.max, room - r)),
    rightMax: Math.max(RIGHT.min, Math.min(RIGHT.max, beside - l)),
    centre: Math.max(0, viewport - rail - l - r),
  };
}

/** Whether the details have room beside the conversation. */
export const detailsFit = ({ centre }: Pick<LayoutWidths, 'centre'>) => centre - DETAILS >= DETAILS_BESIDE_MIN;

/** saved editor height, clamped to its limits and to what the window currently allows (the saved value is untouched). */
export function effectiveComposerHeight(saved: unknown, viewportHeight: number): number {
  const cap = Math.max(COMPOSER.min, Math.floor(COMPOSER_VIEWPORT_SHARE * viewportHeight));
  return Math.min(cap, clampWidth(saved, COMPOSER));
}
