import React from 'react';
import { homeDir } from '@tauri-apps/api/path';
import { HomeDirectory } from './lib/homePath';
import ReactDOM from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import './styles/globals.css';

function HomeDirectoryProvider({ directory, children }: { directory: Promise<string | undefined>; children: React.ReactNode }) {
  const [home, setHome] = React.useState<string>();
  React.useEffect(() => { void directory.then(setHome); }, [directory]);
  return <HomeDirectory.Provider value={home}>{children}</HomeDirectory.Provider>;
}

async function boot() {
  // Keep files dropped outside a drop target from opening in the webview.
  window.addEventListener('drop', (event) => {
    if (event.dataTransfer?.files.length) event.preventDefault();
  });
  // Dev in a browser only (no Tauri): add ?mock to preview the UI with sample data.
  if (import.meta.env.DEV && !('__TAURI_INTERNALS__' in window) && location.search.includes('mock')) {
    const { installDevMock } = await import('./lib/devMock');
    installDevMock();
  }
  // apply the saved zoom and text size before the first render, so the default size never flashes.
  const { useUiStore } = await import('./stores/useUiStore');
  const { applyZoom, applyCodeFontSize, applyContentStep } = await import('./lib/uiZoom');
  // paint the chosen theme (cached resolved colours, else built-in) before React renders, so no theme flashes.
  const { applyFonts, bootTheme } = await import('./lib/theme');
  bootTheme();
  const { zoom, contentStep, uiFont, codeFont, codeFontSize } = useUiStore.getState();
  applyFonts(uiFont, codeFont);
  applyContentStep(contentStep);
  applyCodeFontSize(codeFontSize);
  await applyZoom(zoom); // later changes: useZoomEffect in AppShell
  const root = ReactDOM.createRoot(document.getElementById('root')!);
  const address = (window as Window & { __HERDSMAN_TERMINAL__?: string }).__HERDSMAN_TERMINAL__;
  if (address) {
    const { default: TerminalWindow } = await import('./components/terminal/TerminalWindow');
    root.render(<TerminalWindow address={address} />);
    return;
  }
  const { default: App } = await import('./App');
  // Before the first render, so that no provider that is off is asked for its models or its usage.
  const { loadProviders } = await import('./stores/useProviderStore');
  await loadProviders().catch(console.error);
  const queryClient = new QueryClient({ defaultOptions: { queries: { staleTime: 2000, refetchOnWindowFocus: true, retry: 1 } } });
  const directory = homeDir().catch(() => undefined);
  root.render(
    <React.StrictMode>
      <QueryClientProvider client={queryClient}>
        <HomeDirectoryProvider directory={directory}><App /></HomeDirectoryProvider>
      </QueryClientProvider>
    </React.StrictMode>,
  );
}
boot();
