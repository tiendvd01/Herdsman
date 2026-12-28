import { ProjectsSettingsSection } from './ProjectsSettingsSection';
import { ProvidersSettingsSection } from './ProvidersSettingsSection';
import { GROUP, Row } from './Row';
import { GitHubSettingsSection } from './GitHubSettingsSection';
import { KeyboardShortcutsSection } from './KeyboardShortcutsSection';
import { IntegrationsSettingsSection } from './IntegrationsSettingsSection';
import { effectiveShortcut, shortcutLabel, useShortcutBindings } from '@/lib/keyboardShortcuts';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { TruncatedText } from '@/components/ui/truncated-text';
import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { Bell, Bot, Check, ChevronDown, Folder, GitPullRequest, Info, Keyboard, Minus, Monitor, Moon, Paintbrush, Plug, Plus, NotebookPen, Search, Sun, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { api } from '@/lib/api';
import { toast } from '@/components/ui/toast';
import { DEFAULT_FONT, fontChoices, fontOption, fontStack, sameFont, type FontKind, type FontOption } from '@/lib/fonts';
import { useFontFamilies } from '@/lib/queries';
import { CODE_FONT_SIZE } from '@/lib/uiZoom';
import { useUiStore, type Theme } from '@/stores/useUiStore';
import { useThemeCatalog, useThemeColors } from '@/lib/theme';
import { SYSTEM_BLUR } from '@/lib/windowGlass';
import { useThemeFiles } from '@/theme/files';
import { useAppInfo } from '@/lib/queries';
import { pickTheme } from '@/theme/catalog';
import { cssVars, solidColors } from '@/theme/resolve';
import { Tooltip } from '@/components/ui/tooltip';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { Dialog, DialogClose, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { AboutSettingsSection } from './AboutSettingsSection';
import { NotesSettingsSection } from './NotesSettingsSection';

const SECTIONS = [
  { id: 'appearance', label: 'Appearance', Icon: Paintbrush, Content: AppearanceSection },
  { id: 'keyboard-shortcuts', label: 'Keyboard Shortcuts', Icon: Keyboard, Content: KeyboardShortcutsSection },
  { id: 'notifications', label: 'Notifications', Icon: Bell, Content: NotificationsSection },
  { id: 'projects', label: 'Projects', Icon: Folder, Content: ProjectsSettingsSection },
  { id: 'providers', label: 'Providers', Icon: Bot, Content: ProvidersSettingsSection },
  { id: 'integrations', label: 'Integrations', Icon: Plug, Content: IntegrationsSettingsSection },
  { id: 'github', label: 'GitHub', Icon: GitPullRequest, Content: GitHubSettingsSection },
  { id: 'notes', label: 'Notes', Icon: NotebookPen, Content: NotesSettingsSection },
  { id: 'about', label: 'About', Icon: Info, Content: AboutSettingsSection },
] as const;
type SettingsSection = (typeof SECTIONS)[number]['id'];

/** Lies over the screen on view, which stays as it was. */
export function SettingsDialog() {
  const open = useUiStore((s) => s.settingsOpen);
  const setOpen = useUiStore((s) => s.setSettingsOpen);
  const opener = useRef<Element | null>(null);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent hideClose aria-describedby={undefined} overlayClassName="backdrop-blur-sm"
        className="h-[min(860px,calc(100%-4rem))] max-h-none w-[min(1200px,calc(100%-6rem))]"
        bodyClassName="flex-1 flex-row gap-0 overflow-hidden p-0"
        onEscapeKeyDown={(event) => {
          // While a shortcut is recorded, Esc only ends the recording.
          if (document.querySelector('[data-record-shortcut]')) event.preventDefault();
        }}
        onOpenAutoFocus={(event) => {
          opener.current = document.activeElement;
          // Who looks up a shortcut goes on typing.
          const search = useUiStore.getState().settingsSection && (event.target as HTMLElement).querySelector<HTMLElement>('input[type="search"]');
          if (!search) return;
          event.preventDefault();
          search.focus();
        }}
        onCloseAutoFocus={(event) => {
          // The dialog has no trigger, so it would leave the focus nowhere.
          event.preventDefault();
          const target = opener.current?.isConnected ? opener.current : document.querySelector('main');
          if (target instanceof HTMLElement) target.focus({ preventScroll: true });
        }}>
        <SettingsView />
      </DialogContent>
    </Dialog>
  );
}

function SettingsView() {
  const [section, setSection] = useState<SettingsSection>(useUiStore.getState().settingsSection ?? 'appearance');
  const { label, Content } = SECTIONS.find((item) => item.id === section) ?? SECTIONS[0];
  return (
    <>
      <nav aria-label="Settings sections" className="flex w-57 shrink-0 flex-col gap-0.5 overflow-y-auto border-r border-border p-3">
        {SECTIONS.map(({ id, label, Icon }) => (
          <Button key={id} variant="ghost" size="sm"
            aria-current={section === id ? 'page' : undefined} onClick={() => setSection(id)}
            className="h-9 shrink-0 justify-start gap-2 rounded-lg px-2 aria-[current]:bg-selected aria-[current]:font-semibold aria-[current]:[&_svg]:text-tint">
            <Icon aria-hidden="true" />
            {label}
          </Button>
        ))}
      </nav>
      <div className="flex min-w-0 flex-1 flex-col">
        {/* As high as the first section and its padding, and over the text of the groups. */}
        <header className="relative flex h-15 shrink-0 items-center px-6">
          <DialogTitle className="mx-auto flex w-full max-w-[820px] items-center gap-2 px-4 text-lg font-bold">
            Settings <span aria-hidden="true" className="font-normal text-muted-foreground">/</span> {label}
          </DialogTitle>
          <DialogClose asChild>
            <Button variant="outline" size="icon-sm" className="absolute right-3" aria-label="Close"><X aria-hidden="true" /></Button>
          </DialogClose>
        </header>
        <div key={section} className="min-h-0 flex-1 overflow-y-auto px-4 pt-1 pb-6 [scrollbar-gutter:stable_both-edges]">
          <div className="mx-auto max-w-[820px]">
            <Content />
          </div>
        </div>
      </div>
    </>
  );
}

function NotificationsSection() {
  const enabled = useUiStore((s) => s.completionNotifications);
  const sound = useUiStore((s) => s.completionSound);
  const setEnabled = useUiStore((s) => s.setCompletionNotifications);
  const setSound = useUiStore((s) => s.setCompletionSound);
  const completionLabel = 'Agent completion notifications';
  const soundLabel = 'Play completion sound';

  function setOption(setValue: (value: boolean) => void, value: boolean) {
    setValue(value);
    if (value) {
      void api.notificationsRequestPermission().catch(() => toast('Could not request notification permission.', 'error'));
    }
  }

  return (
    <div className={GROUP}>
      <Row label={completionLabel} hint="Send a notification when an agent finishes a turn.">
        <Switch aria-label={completionLabel} checked={enabled} onCheckedChange={(value) => setOption(setEnabled, value)} />
      </Row>
      <Row label={soundLabel} hint="Play a short chime with completion notifications.">
        <Switch aria-label={soundLabel} checked={sound} onCheckedChange={(value) => setOption(setSound, value)} disabled={!enabled} />
      </Row>
    </div>
  );
}

function AppearanceSection() {
  const themeKey = effectiveShortcut('theme', useShortcutBindings());
  return (
    <div className="flex flex-col gap-4">
      <div className={GROUP}>
        <Row label="Theme" hint={`System follows your macOS appearance. Shortcut ${shortcutLabel(themeKey)}.`}>
          <ThemePicker />
        </Row>
        <ThemePreviewGroup dark />
        <ThemePreviewGroup dark={false} />
        <CustomThemes />
        <WindowTransparency />
        <BackgroundBlur />
      </div>
      <div className={GROUP}>
        <Row label="Interface font" hint="Menus, sidebar and conversation text.">
          <FontPicker kind="ui" />
        </Row>
        <Row label="Code font" hint="Code blocks, diffs, paths, commands, logs and terminals.">
          <FontPicker kind="code" />
        </Row>
        <Row label="Code font size" hint="Code snippets, file editor, diffs, logs and terminals.">
          <CodeFontSizePicker />
        </Row>
      </div>
    </div>
  );
}

function WindowTransparency() {
  const { ground } = useThemeColors().colors;
  // The last two digits of `#rrggbbaa` are the cover.
  const own = Math.round(100 - parseInt(ground.slice(7) || 'ff', 16) / 2.55);
  return (
    <PercentRow id="window-transparency" label="Window transparency" hint="How much of the desktop shows through, in every theme."
      own={own} chosen={useUiStore((s) => s.windowTransparency)} onChange={useUiStore((s) => s.setWindowTransparency)} />
  );
}

function BackgroundBlur() {
  return (
    <PercentRow id="background-blur" label="Background blur" hint="How soft the desktop looks behind the window."
      own={SYSTEM_BLUR} chosen={useUiStore((s) => s.backgroundBlur)} onChange={useUiStore((s) => s.setBackgroundBlur)} />
  );
}

/** Shows its own value until the user chooses one. */
function PercentRow({ id, label, hint, own, chosen, onChange }: {
  id: string; label: string; hint: string; own: number; chosen: number | null; onChange: (percent: number | null) => void;
}) {
  const value = chosen ?? own;
  return (
    <Row label={label} htmlFor={id} hint={hint}>
      <div className="flex items-center gap-1.5">
        {chosen !== null && (
          <Button variant="ghost" size="sm" onClick={() => onChange(null)} aria-label={`Reset ${label.toLowerCase()}`}>
            Reset
          </Button>
        )}
        <input id={id} type="range" min={0} max={100} value={value} aria-valuetext={`${value}%`} aria-describedby={`${id}-hint`}
          onChange={(event) => onChange(event.currentTarget.valueAsNumber)}
          className="h-7 w-40 accent-primary focus-visible:outline-2 focus-visible:outline-ring" />
        <span aria-hidden="true" className="w-10 text-right text-sm tabular-nums">{value}%</span>
      </div>
    </Row>
  );
}

function CodeFontSizePicker() {
  const size = useUiStore((s) => s.codeFontSize);
  const contentStep = useUiStore((s) => s.contentStep);
  const setSize = useUiStore((s) => s.setCodeFontSize);
  const displayedSize = size ?? CODE_FONT_SIZE.base + contentStep;
  return (
    <div className="flex items-center gap-1.5">
      {size !== null && (
        <Button variant="ghost" size="sm" onClick={() => setSize(null)} aria-label="Reset code font size">
          Reset
        </Button>
      )}
      <div
        role="group"
        aria-label="Code font size"
        className="flex shrink-0 items-center rounded-full bg-surface p-0.5"
      >
        <Button variant="ghost" size="icon-sm" aria-label="Decrease code font size" disabled={displayedSize <= CODE_FONT_SIZE.min} onClick={() => setSize(displayedSize - 1)}>
          <Minus />
        </Button>
        <output aria-label="Current code font size" className="w-10 text-center font-mono text-sm font-semibold tabular-nums">
          {displayedSize}
        </output>
        <Button variant="ghost" size="icon-sm" aria-label="Increase code font size" disabled={displayedSize >= CODE_FONT_SIZE.max} onClick={() => setSize(displayedSize + 1)}>
          <Plus />
        </Button>
      </div>
    </div>
  );
}

const THEMES: { value: Theme; label: string; Icon: typeof Sun }[] = [
  { value: 'system', label: 'System', Icon: Monitor },
  { value: 'light', label: 'Light', Icon: Sun },
  { value: 'dark', label: 'Dark', Icon: Moon },
];

function ThemePreviewGroup({ dark }: { dark: boolean }) {
  const catalog = useThemeCatalog();
  const stored = useUiStore((s) => (dark ? s.darkTheme : s.lightTheme));
  const setTheme = useUiStore((s) => (dark ? s.setDarkTheme : s.setLightTheme));
  const options = catalog.themes.filter((t) => t.appearance === (dark ? 'dark' : 'light'));
  const value = pickTheme(catalog, stored, dark).id; // a missing or wrong-brightness choice shows the default
  const label = dark ? 'Dark' : 'Light';
  // An agent that works, is done, waits or has failed.
  const fills = ['bg-info', 'bg-success', 'bg-attention', 'bg-failed'];
  return (
    <div className="flex flex-col gap-1 px-4 py-3">
      <h3 className="text-sm font-medium">{label}</h3>
      <RadioGroup
        aria-label={`${label} themes`}
        value={value}
        onValueChange={setTheme}
        className="-mx-2 grid grid-cols-[repeat(auto-fill,minmax(min(100%,12rem),1fr))] gap-2"
      >
        {options.map((theme) => (
          <Tooltip key={theme.id} content={theme.name} contentClassName="max-w-[min(28rem,90vw)] [overflow-wrap:anywhere]">
            <RadioGroupItem
              value={theme.id}
              aria-label={theme.name}
              className="group flex min-w-0 cursor-pointer flex-col gap-1.5 rounded-xl p-2 text-left text-foreground hover:bg-accent"
            >
              {/* A small window of the theme: a panel, and the content beside it. */}
              <span aria-hidden="true" style={cssVars({ ...theme, colors: solidColors(theme) }) as CSSProperties}
                className="flex h-24 w-full gap-2 rounded-lg bg-ground p-1.5 shadow-sm">
                <span className="flex w-[34%] flex-col gap-1.5 rounded-md bg-surface p-1.5 shadow-[inset_0_0_0_0.5px_var(--selected)]">
                  <span className="h-3 rounded-sm bg-selected" />
                  <span className="mx-1 h-1 w-3/5 rounded-full bg-muted-foreground" />
                  <span className="mx-1 h-1 w-2/5 rounded-full bg-muted-foreground" />
                </span>
                <span className="flex min-w-0 flex-1 flex-col gap-1.5 py-1 pr-1">
                  <span className="h-1.5 w-3/5 rounded-full bg-foreground" />
                  <span className="h-1 w-4/5 rounded-full bg-muted-foreground" />
                  <span className="lit mt-auto h-3.5 w-9 rounded-full" />
                  <span className="flex gap-1">
                    {fills.map((fill) => <span key={fill} className={cn('size-2 rounded-full', fill)} />)}
                  </span>
                </span>
              </span>
              <span className="flex w-full items-center gap-1.5 px-0.5 text-sm font-medium group-aria-checked:font-semibold">
                <span className="truncate">{theme.name}</span>
                <Check aria-hidden="true" className="invisible size-4 shrink-0 text-tint group-aria-checked:visible" />
              </span>
            </RadioGroupItem>
          </Tooltip>
        ))}
      </RadioGroup>
    </div>
  );
}

/** Where custom theme files go, plus what was wrong with the ones that were skipped. */
function CustomThemes() {
  const catalog = useThemeCatalog();
  const load = useThemeFiles((s) => s.load);
  useEffect(() => void load(), [load]); // the section mounts each time Settings opens
  const dir = useAppInfo().data?.data_dir;
  const problems = catalog.errors.length + catalog.warnings.length;
  return (
    <>
      <Row label="Custom themes" hint={<>Drop a <code className="font-mono text-foreground">.json</code> file with <code className="font-mono text-foreground">background</code> and <code className="font-mono text-foreground">foreground</code> in <code className="font-mono wrap-anywhere text-foreground">{dir ? `${dir}/themes` : 'the themes folder'}</code>. Reopen Settings to reload.</>}>
        {!problems && <span className="text-xs text-muted-foreground">No problems found</span>}
      </Row>
      {!!problems && (
        <ul className="flex flex-col gap-1 px-4 py-3 text-xs" aria-label="Theme problems">
          {catalog.errors.map((e, i) => (
            <li key={`e${i}`} className="rounded-lg bg-failed/15 px-2 py-1 wrap-anywhere text-st-error">
              {e.file}
              {e.field ? ` · ${e.field}` : ''} · {e.message} (skipped)
            </li>
          ))}
          {catalog.warnings.map((w, i) => (
            <li key={`w${i}`} className="rounded-lg bg-secondary px-2 py-1 wrap-anywhere text-secondary-foreground">
              {w.file}
              {w.field ? ` · ${w.field}` : ''} · {w.message}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

export function ThemePicker() {
  const theme = useUiStore((s) => s.theme);
  const setTheme = useUiStore((s) => s.setTheme);
  return (
    <RadioGroup orientation="horizontal" value={theme} onValueChange={(value) => setTheme(value as typeof theme)} aria-label="Theme" className="inline-flex gap-0.5 rounded-full bg-surface p-0.5">
      {THEMES.map(({ value, label, Icon }) => (
        <RadioGroupItem
          key={value}
          value={value}
          className="flex h-7 items-center gap-1.5 px-3 text-xs font-medium text-foreground hover:bg-accent aria-checked:font-semibold [&_svg]:size-4"
        >
          <Icon />
          {label}
        </RadioGroupItem>
      ))}
    </RadioGroup>
  );
}

export function FontPicker({ kind }: { kind: FontKind }) {
  const id = useUiStore((s) => (kind === 'ui' ? s.uiFont : s.codeFont));
  const set = useUiStore((s) => (kind === 'ui' ? s.setUiFont : s.setCodeFont));
  const { data: families } = useFontFamilies();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const listRef = useRef<HTMLDivElement>(null);
  const current = fontOption(kind, id);
  const label = kind === 'ui' ? 'Interface font' : 'Code font';
  const choices = useMemo(() => (open ? fontChoices(kind, families, id) : []), [open, kind, families, id]);
  const needle = query.trim().toLowerCase();
  const shown = needle ? choices.filter((f) => f.label.toLowerCase().includes(needle)) : choices;

  const pick = (f: FontOption) => {
    set(f.id);
    setOpen(false);
  };
  const focusOption = (from: number, step: number) => {
    const items = listRef.current?.querySelectorAll<HTMLButtonElement>('[role="option"]');
    if (!items?.length) return;
    items[Math.max(0, Math.min(items.length - 1, from + step))]?.focus();
  };

  return (
    <div className="flex flex-wrap items-center justify-end gap-1.5">
      {current.id !== DEFAULT_FONT[kind] ? (
        <Button variant="ghost" size="sm" onClick={() => set(DEFAULT_FONT[kind])} aria-label={`Reset ${label.toLowerCase()}`}>
          Reset
        </Button>
      ) : null}
      <Popover
        open={open}
        onOpenChange={(o) => {
          setOpen(o);
          if (!o) setQuery('');
        }}
      >
        <PopoverTrigger
          aria-label={label}
          className="inline-flex h-8 w-[220px] items-center justify-between gap-2 rounded-full bg-surface px-3 text-sm hover:bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <TruncatedText className="truncate" style={{ fontFamily: fontStack(kind, current.id) }}>
            {current.label}
          </TruncatedText>
          <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" />
        </PopoverTrigger>
        <PopoverContent align="end" sideOffset={4} className="flex w-[280px] flex-col gap-1">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search fonts"
              aria-label={`Search ${label.toLowerCase()}`}
              className="h-8 pl-8"
              onKeyDown={(e) => {
                if (e.key === 'ArrowDown') {
                  e.preventDefault();
                  focusOption(-1, 1);
                } else if (e.key === 'Enter' && shown[0]) {
                  e.preventDefault();
                  pick(shown[0]);
                }
              }}
            />
          </div>
          <div ref={listRef} role="listbox" aria-label={label} className="min-h-0 max-h-72 overflow-y-auto">
            {shown.length === 0 ? <p className="m-0 px-2 py-3 text-center text-xs text-muted-foreground">No fonts found</p> : null}
            {shown.map((f, i) => {
              const selected = sameFont(f, current);
              return (
                <button
                  key={f.id}
                  type="button"
                  role="option"
                  aria-selected={selected}
                  onClick={() => pick(f)}
                  onKeyDown={(e) => {
                    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                      e.preventDefault();
                      focusOption(i, e.key === 'ArrowDown' ? 1 : -1);
                    }
                  }}
                  className="flex min-h-8 w-full items-center gap-2 rounded-lg px-2 py-1 text-left text-sm hover:bg-accent focus-visible:bg-accent focus-visible:outline-none"
                >
                  <TruncatedText className="min-w-0 flex-1 truncate" style={{ fontFamily: fontStack(kind, f.id) }}>
                    {f.label}
                  </TruncatedText>
                  {f.id === DEFAULT_FONT[kind] ? <span className="text-xs text-muted-foreground">Default</span> : null}
                  {selected ? <Check className="size-4 shrink-0" /> : <span className="size-4 shrink-0" />}
                </button>
              );
            })}
          </div>
        </PopoverContent>
      </Popover>
    </div>
  );
}
