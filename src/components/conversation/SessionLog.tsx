import { useEffect, useRef, useState } from 'react';
import { Download } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import { toast } from '@/components/ui/toast';
import { plainText } from '@/lib/ansi';
import { api, errMsg } from '@/lib/api';
import { t } from '@/lib/i18n';

export function SessionLog({ sessionId, terminal }: { sessionId: string; terminal: string | null }) {
  const [exporting, setExporting] = useState(false);

  async function exportDiagnostics() {
    setExporting(true);
    try {
      if (await api.sessionExportDiagnostics(sessionId)) toast(t('Thread diagnostics exported'));
    } catch (e) {
      toast(errMsg(e), 'error');
    } finally {
      setExporting(false);
    }
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3 p-4">
      <Button className="self-end" size="xs" variant="ghost" onClick={exportDiagnostics} disabled={exporting}>
        <Download /> {t('Export diagnostics')}
      </Button>
      {terminal ? (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs text-muted-foreground">{t('Terminal in hc, for debugging only')}</span>
            <code className="rounded-sm bg-secondary px-2 font-mono text-xs leading-5">{t('hc attach {terminal}', { terminal })}</code>
          </div>
          <TerminalView key={terminal} terminal={terminal} />
        </>
      ) : <p className="text-sm text-muted-foreground">{t('This thread has no terminal in hc yet.')}</p>}
    </div>
  );
}

function TerminalView({ terminal }: { terminal: string }) {
  const ref = useRef<HTMLPreElement>(null);
  const { data, error, isLoading } = useQuery({ queryKey: ['term', terminal], queryFn: () => api.terminalRead(terminal, 1500), refetchInterval: 1000 });
  useEffect(() => {
    const el = ref.current;
    if (el && el.scrollHeight - el.scrollTop - el.clientHeight < 60) el.scrollTop = el.scrollHeight;
  }, [data]);
  if (data === undefined && isLoading) return <Spinner label={t('Loading log')} />;
  if (data === undefined && error) return <Alert variant="destructive"><AlertDescription>{errMsg(error)}</AlertDescription></Alert>;
  if (!data) return <p className="text-sm text-muted-foreground">{t('No terminal output yet.')}</p>;
  return (
    <pre
      ref={ref}
      data-page-keys=""
      className="m-0 min-h-0 flex-1 overflow-auto rounded-xl bg-term-bg px-4 py-3 font-mono text-content-code leading-[1.8] whitespace-pre-wrap [overflow-wrap:anywhere] text-term-fg"
      data-testid="terminal-view"
    >
      {plainText(data)}
    </pre>
  );
}
