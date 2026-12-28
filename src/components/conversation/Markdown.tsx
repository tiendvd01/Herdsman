// Safe markdown: GFM, KaTeX, code highlighting, Mermaid, ```chart. Never injects raw agent HTML.
import { Children, createContext, memo, useContext, useMemo, useRef, type ReactNode } from 'react';
import { ChevronRight } from 'lucide-react';
import ReactMarkdown, { type Components, type Options } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import remarkParse from 'remark-parse';
import { unified } from 'unified';
import rehypeKatex from 'rehype-katex';
import rehypeSanitize, { defaultSchema } from 'rehype-sanitize';
import { GitHubImage, InLink } from '@/components/layout/GitHubDetailMarkdown';
import { TaskBox } from '@/components/ui/checkbox';
import { CodeBlock } from './CodeBlock';
import { CopyButton } from './CopyButton';
import { Mermaid } from './Mermaid';
import { Chart } from './Chart';
import { FileImage } from './SessionImages';
import { ConversationLink } from './ConversationLink';
import { WebLink } from './WebLink';
import { FileLink, fileReference, type OpenFile, markdownFilePath, rehypeFileLinks } from './fileLinks';
import { insightDetails, openedDetails, remarkDetails } from './markdownDetails';
import { t } from '@/lib/i18n';

const schema = {
  ...defaultSchema,
  attributes: {
    ...defaultSchema.attributes,
    code: [...(defaultSchema.attributes?.code ?? []), ['className', /^language-./, 'math-inline', 'math-display']],
  },
};

/** The Markdown of the block that is shown. */
const Source = createContext('');

function Table({ start, end, children }: { start?: number; end?: number; children: ReactNode }) {
  const source = useContext(Source);
  const table = useRef<HTMLTableElement>(null);
  /** Pasted into a chat or a sheet it is a table, and in an editor its Markdown. */
  async function copy() {
    // In a list or a quote, the marks of those come before each line.
    const markdown = source.slice(start, end).replace(/\n[ \t>]*(?=\|)/g, '\n');
    const html = table.current!.cloneNode(true) as HTMLTableElement;
    html.border = '1';
    for (const button of html.querySelectorAll('button')) button.replaceWith(button.textContent ?? '');
    await navigator.clipboard.write([new ClipboardItem({
      'text/plain': new Blob([markdown], { type: 'text/plain' }),
      'text/html': new Blob([html.outerHTML], { type: 'text/html' }),
    })]);
  }
  return (
    <div className="group/table relative">
      <div className="hs-table">
        <table ref={table}>{children}</table>
      </div>
      <div data-find-ignore="" className="absolute right-1 top-1 rounded-full bg-secondary opacity-0 backdrop-blur-xl transition-opacity motion-reduce:transition-none focus-within:opacity-100 group-hover/table:opacity-100">
        <CopyButton what={t('table')} text={t('Copy table')} copy={copy} />
      </div>
    </div>
  );
}

function makeComponents(streaming: boolean, sessionId?: string, openFile?: OpenFile): Components {
  return {
    a: ({ href, children }) => {
      const path = openFile && markdownFilePath(href);
      return (
        <InLink.Provider value>
          {path && sessionId && openFile ? (
            <FileLink sessionId={sessionId} {...fileReference(path)} open={openFile}>{children}</FileLink>
          ) : sessionId ? <ConversationLink href={href}>{children}</ConversationLink> : <WebLink href={href}>{children}</WebLink>}
        </InLink.Provider>
      );
    },
    pre: ({ node, children }) => {
      const code = node?.children[0];
      if (code?.type !== 'element' || code.tagName !== 'code') return <pre>{children}</pre>;
      const classes = code.properties.className;
      const lang = Array.isArray(classes)
        ? classes.find((name) => typeof name === 'string' && name.startsWith('language-'))
        : undefined;
      const language = typeof lang === 'string' ? lang.slice('language-'.length).toLowerCase() : undefined;
      const text = code.children.map((part) => part.type === 'text' ? part.value : '').join('').replace(/\n$/, '');
      if (!streaming && language === 'mermaid') return <Mermaid code={text} />;
      if (!streaming && (language === 'chart' || language === 'vega-lite' || language === 'vega')) return <Chart code={text} />;
      return <CodeBlock code={text} lang={language} plain={streaming}
        preview={!streaming && (language === 'markdown' || language === 'md') && text.trim()
          ? <Markdown text={text} sessionId={sessionId} openFile={openFile} /> : undefined} />;
    },
    table: ({ node, children }) => <Table start={node?.position?.start.offset} end={node?.position?.end.offset}>{children}</Table>,
    details: ({ open, children }) => {
      const [summary, ...content] = Children.toArray(children);
      return (
        <details open={open} className="hs-opens rounded-xl bg-card">
          {summary}
          <div className="prose-hs px-3 pb-3">{content}</div>
        </details>
      );
    },
    summary: ({ children }) => (
      <summary className="flex cursor-pointer list-none items-center gap-2 rounded-xl px-3 py-2 font-medium hover:bg-accent/50">
        <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground [details[open]>summary>&]:rotate-90" />
        <span className="min-w-0">{children}</span>
      </summary>
    ),
    input: ({ checked }) => <TaskBox checked={checked} />,
    img: ({ src, alt }) => {
      const path = markdownFilePath(src);
      if (path) return sessionId ? <FileImage sessionId={sessionId} path={path} alt={alt} /> : <img src={src} alt={alt} />;
      return <>{src ? <GitHubImage src={src} alt={alt} /> : alt}</>;
    },
  };
}

const remarkPlugins = [remarkGfm, remarkMath, remarkDetails];
const blockParser = unified().use(remarkParse).use(remarkGfm).use(remarkMath);

type MarkdownNode = { type: string; children?: MarkdownNode[] };

function definesLinks(node: MarkdownNode): boolean {
  return node.type === 'definition' || node.type === 'footnoteDefinition' || !!node.children?.some(definesLinks);
}

export type StreamBlocks = { text: string; done: string[]; doneEnd: number; whole: boolean };

/**
 * Splits a growing reply into its finished top-level blocks and the end that is still being written,
 * so each new piece of text only parses that end again. `done` is the source of each finished block
 * and `doneEnd` is where the unfinished end starts in `text`.
 */
export function streamBlocks(text: string, previous?: StreamBlocks): StreamBlocks {
  const kept = previous && text.startsWith(previous.text) ? previous : { done: [], doneEnd: 0, whole: false };
  if (kept.whole) return { ...kept, text };
  const end = text.slice(kept.doneEnd);
  const root = blockParser.parse(end);
  // A link or footnote definition applies to the whole reply, so such a reply stays in one piece.
  if (definesLinks(root)) return { text, done: [], doneEnd: 0, whole: true };
  const starts = root.children.map((node) => {
    const offset = node.position?.start.offset ?? 0;
    return offset && end.lastIndexOf('\n', offset - 1) + 1;
  });
  const done = [...kept.done];
  let from = 0;
  let details = 0;
  // The last two blocks stay open: a half-written line can still join the block before it.
  for (let next = 1; next < starts.length - 1; next += 1) {
    details = Math.max(0, details + openedDetails(root.children[next - 1]));
    if (details) continue;
    done.push(end.slice(from, starts[next]));
    from = starts[next];
  }
  return { text, done, doneEnd: kept.doneEnd + from, whole: false };
}

const Block = memo(function Block({ text, components, rehypePlugins }: {
  text: string;
  components: Components;
  rehypePlugins: Options['rehypePlugins'];
}) {
  return (
    <Source.Provider value={text}>
      <ReactMarkdown remarkPlugins={remarkPlugins} rehypePlugins={rehypePlugins} components={components}>{text}</ReactMarkdown>
    </Source.Provider>
  );
});

export const Markdown = memo(function Markdown({ text, streaming = false, sessionId, openFile }: {
  text: string;
  streaming?: boolean;
  sessionId?: string;
  openFile?: OpenFile;
}) {
  const components = useMemo(() => makeComponents(streaming, sessionId, openFile), [streaming, sessionId, openFile]);
  const rehypePlugins = useMemo<Options['rehypePlugins']>(
    () => [[rehypeSanitize, schema], ...(sessionId && openFile ? [rehypeFileLinks] : []), rehypeKatex],
    [sessionId, openFile],
  );
  const stream = useRef<StreamBlocks>();
  const blocks = useMemo(() => {
    const source = insightDetails(text);
    if (!streaming) return [source];
    stream.current = streamBlocks(source, stream.current);
    return [...stream.current.done, source.slice(stream.current.doneEnd)];
  }, [text, streaming]);
  return (
    <div className="prose-hs text-content">
      {blocks.map((block, index) => <Block key={index} text={block} components={components} rehypePlugins={rehypePlugins} />)}
    </div>
  );
});
