// Safe markdown: GFM, KaTeX, code highlighting, Mermaid, ```chart. Never injects raw agent HTML.
import { memo, useMemo, useRef } from 'react';
import ReactMarkdown, { type Components, type Options } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import remarkParse from 'remark-parse';
import { unified } from 'unified';
import rehypeKatex from 'rehype-katex';
import rehypeSanitize, { defaultSchema } from 'rehype-sanitize';
import { TaskBox } from '@/components/ui/checkbox';
import { CodeBlock } from './CodeBlock';
import { Mermaid } from './Mermaid';
import { Chart } from './Chart';
import { WebLink } from './WebLink';
import { FileLink, fileReference, type OpenFile, markdownFilePath, rehypeFileLinks } from './fileLinks';

const schema = {
  ...defaultSchema,
  attributes: {
    ...defaultSchema.attributes,
    code: [...(defaultSchema.attributes?.code ?? []), ['className', /^language-./, 'math-inline', 'math-display']],
  },
};

function makeComponents(streaming: boolean, sessionId?: string, openFile?: OpenFile): Components {
  return {
    a: ({ href, children }) => {
      const path = openFile && markdownFilePath(href);
      return path && sessionId && openFile ? (
        <FileLink sessionId={sessionId} {...fileReference(path)} open={openFile}>{children}</FileLink>
      ) : (
        <WebLink href={href}>{children}</WebLink>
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
      return <CodeBlock code={text} lang={language} plain={streaming} />;
    },
    table: ({ children }) => (
      <div className="hs-table">
        <table>{children}</table>
      </div>
    ),
    input: ({ checked }) => <TaskBox checked={checked} />,
  };
}

const remarkPlugins = [remarkGfm, remarkMath];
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
  // The last two blocks stay open: a half-written line can still join the block before it.
  for (let next = 1; next < starts.length - 1; next += 1) {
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
  return <ReactMarkdown remarkPlugins={remarkPlugins} rehypePlugins={rehypePlugins} components={components}>{text}</ReactMarkdown>;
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
    if (!streaming) return [text];
    stream.current = streamBlocks(text, stream.current);
    return [...stream.current.done, text.slice(stream.current.doneEnd)];
  }, [text, streaming]);
  return (
    <div className="prose-hs text-content">
      {blocks.map((block, index) => <Block key={index} text={block} components={components} rehypePlugins={rehypePlugins} />)}
    </div>
  );
});
