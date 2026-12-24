import { useEffect, useRef, useState } from 'react';
import { Download } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import { toast } from '@/components/ui/toast';
import { api, errMsg } from '@/lib/api';

export function SessionLog({ sessionId, terminal }: { sessionId: string; terminal: string | null }) {
  const [exporting, setExporting] = useState(false);

  async function exportDiagnostics() {
    setExporting(true);
    try {
      if (await api.sessionExportDiagnostics(sessionId)) toast('Session diagnostics exported');
    } catch (e) {
      toast(errMsg(e), 'error');
    } finally {
      setExporting(false);
    }
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3 p-4">
      <Button className="self-end" size="xs" variant="ghost" onClick={exportDiagnostics} disabled={exporting}>
        <Download /> Export diagnostics
      </Button>
      {terminal ? (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs text-muted-foreground">Terminal in hc, for debugging only</span>
            <code className="rounded-sm bg-secondary px-2 font-mono text-xs leading-5">hc attach {terminal}</code>
          </div>
          <TerminalView key={terminal} terminal={terminal} />
        </>
      ) : <p className="text-sm text-muted-foreground">This session has no terminal in hc yet.</p>}
    </div>
  );
}

// Strip ANSI/OSC control codes from text read out of hc.
// eslint-disable-next-line no-control-regex
const ANSI = /\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(\x07|\x1b\\)/g;

function TerminalView({ terminal }: { terminal: string }) {
  const ref = useRef<HTMLPreElement>(null);
  const { data, error, isLoading } = useQuery({ queryKey: ['term', terminal], queryFn: () => api.terminalRead(terminal, 1500), refetchInterval: 1000 });
  useEffect(() => {
    const el = ref.current;
    if (el && el.scrollHeight - el.scrollTop - el.clientHeight < 60) el.scrollTop = el.scrollHeight;
  }, [data]);
  if (data === undefined && isLoading) return <Spinner label="Loading log" />;
  if (data === undefined && error) return <Alert variant="destructive"><AlertDescription>{errMsg(error)}</AlertDescription></Alert>;
  if (!data) return <p className="text-sm text-muted-foreground">No terminal output yet.</p>;
  return (
    <pre
      ref={ref}
      className="m-0 min-h-0 flex-1 overflow-auto rounded-lg border border-border bg-term-bg px-3 py-3 font-mono text-content-code leading-[1.8] whitespace-pre-wrap [overflow-wrap:anywhere] text-term-fg"
      data-testid="terminal-view"
    >
      {data.replace(ANSI, '')}
    </pre>
  );
}
