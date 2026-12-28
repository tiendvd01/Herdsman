import { createContext, useContext, useLayoutEffect, useState, type ComponentProps, type ReactNode } from 'react';
import { skipToken, useQuery } from '@tanstack/react-query';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { ImagePreview, type ImageSelection } from '@/components/conversation/ImagePreview';
import { WebLink } from '@/components/conversation/WebLink';
import { TaskBox } from '@/components/ui/checkbox';
import { api } from '@/lib/api';
import { t } from '@/lib/i18n';

function safeUrl(value?: string) {
  if (!value) return;
  try {
    const url = new URL(value);
    if ((url.protocol === 'https:' || url.protocol === 'http:') && !url.username && !url.password) return url.href;
  } catch {
    // Invalid or relative URL.
  }
}

export function GitHubDetailLink({ url, children }: { url?: string; children: ReactNode }) {
  const href = safeUrl(url);
  return href ? <WebLink href={href} className="wrap-anywhere text-foreground underline underline-offset-2">{children}</WebLink> : null;
}

/** The account that reads the images of the texts. */
export const GitHubAccountContext = createContext('');
/** Whether a text is in a link, which must not hold a button or another link. */
export const InLink = createContext(false);

export function useObjectUrl(blob?: Blob | null) {
  const [url, setUrl] = useState<string>();
  useLayoutEffect(() => {
    if (!blob) return;
    const created = URL.createObjectURL(blob);
    setUrl(created);
    return () => URL.revokeObjectURL(created);
  }, [blob]);
  return url;
}

const publicImage = /^https:\/\/(user-images|raw)\.githubusercontent\.com\//;

/** Shows only images on GitHub: loading one tells its host who reads the text and when, and what the address holds.
 *  The policy in tauri.conf.json allows no other host, for whatever else a text can draw. */
export function GitHubImage({ src, alt, width, height }: { src: string } & Pick<ComponentProps<'img'>, 'alt' | 'width' | 'height'>) {
  const account = useContext(GitHubAccountContext);
  const linked = useContext(InLink);
  const [failed, setFailed] = useState(false);
  const [preview, setPreview] = useState<ImageSelection | null>(null);
  // GitHub gives the images of a private repository only to an account that can open it.
  const attachment = src.startsWith('https://github.com/');
  const { data, isError } = useQuery({
    queryKey: ['github-attachment', account, src],
    queryFn: attachment ? async () => new Blob([await api.githubAttachment(account, src)]) : skipToken,
    staleTime: Infinity,
    retry: false,
    refetchOnWindowFocus: false,
  });
  const objectUrl = useObjectUrl(data);
  const shown = attachment ? objectUrl : src;
  const label = alt?.trim() || t('Image');
  if (isError || failed || !attachment && !publicImage.test(src)) {
    return linked ? <>{label}</> : <WebLink href={src}>{label}</WebLink>;
  }
  if (!shown) {
    const loading = t('Loading {label}…', { label });
    // An SVG takes the same place as the image that follows, also in a cell of a table.
    return typeof width === 'number' && typeof height === 'number'
      ? <svg role="status" aria-label={loading} width={width} height={height} viewBox={`0 0 ${width} ${height}`} className="inline-block h-auto max-w-full rounded-lg bg-muted align-middle" />
      : <span role="status" className="text-xs text-muted-foreground">{loading}</span>;
  }
  // A share of the text is the width of the frame, which the image then fills.
  const share = typeof width === 'string' ? width : undefined;
  const image = (
    <img src={shown} alt={linked ? label : ''} width={share ? '100%' : width} height={height} referrerPolicy="no-referrer"
      style={{ maxHeight: width ? undefined : height }} className="h-auto max-w-full rounded-lg" onError={() => setFailed(true)} />
  );
  if (linked) return <span style={{ width: share }} className="inline-block max-w-full align-middle">{image}</span>;
  return (
    <>
      <button type="button" aria-label={t('View {label}', { label })} style={{ width: share }}
        className="inline-block max-w-full cursor-zoom-in rounded-lg align-middle focus-visible:outline-offset-1"
        onClick={(event) => setPreview({ src: shown, label, trigger: event.currentTarget })}>
        {image}
      </button>
      <ImagePreview image={preview} onClose={() => setPreview(null)} />
    </>
  );
}

type MarkdownNode = { type: string; value?: string; children?: MarkdownNode[]; url?: string; alt?: string; data?: { hProperties: object } };

/** The nodes that hold paragraphs, and not words. */
const blocks = ['root', 'blockquote', 'listItem', 'footnoteDefinition'];

/** Pixels, or a share of the text such as 50%. */
function dimension(value: string | null) {
  const size = /^\d+(\.\d+)?%?/.exec(value?.trim() ?? '')?.[0];
  return size?.endsWith('%') ? size : size && Number(size);
}

/** Finds the images in raw HTML, which is how GitHub inserts a pasted one. The rest of the HTML stays hidden. */
function htmlImages() {
  return function visit(node: MarkdownNode) {
    if (!node.children) return;
    node.children = node.children.flatMap((child) => {
      if (child.type !== 'html') {
        visit(child);
        return child;
      }
      // The parsed document runs no script and loads nothing.
      const { body, images } = new DOMParser().parseFromString(child.value ?? '', 'text/html');
      if (!images.length) return [];
      // Markdown counts the lines right below a pasted image as its HTML, so the words outside every element stay.
      const parts = [...body.childNodes].flatMap((part) => part instanceof Text || part instanceof HTMLImageElement ? part
        : part instanceof Element ? [...part.querySelectorAll('img')] : []);
      const nodes = parts.flatMap((part, index): MarkdownNode[] => [
        ...(index ? [{ type: 'text', value: ' ' }] : []),
        part instanceof Text ? { type: 'text', value: part.data } : {
          type: 'image', url: part.getAttribute('src') ?? '', alt: part.alt,
          data: { hProperties: { width: dimension(part.getAttribute('width')), height: dimension(part.getAttribute('height')) } },
        },
      ]);
      return blocks.includes(node.type) ? { type: 'paragraph', children: nodes } : nodes;
    });
  };
}

const markdownComponents: ComponentProps<typeof ReactMarkdown>['components'] = {
  a: ({ href, children }) => <>{safeUrl(href) ? <InLink.Provider value><GitHubDetailLink url={href}>{children}</GitHubDetailLink></InLink.Provider> : children}</>,
  // The key keeps the previous image from showing as the one that takes its place in the text.
  img: ({ src, alt, width, height }) => <>{src ? <GitHubImage key={src} src={src} alt={alt} width={width} height={height} /> : alt}</>,
  table: ({ children }) => <div className="hs-table"><table>{children}</table></div>,
  input: ({ checked }) => <TaskBox checked={checked} />,
};

export function GitHubDetailMarkdown({ body }: { body: string }) {
  return (
    <div className="prose-hs min-w-0 wrap-anywhere [&_pre]:overflow-x-auto [&_pre]:rounded-xl [&_pre]:bg-code [&_pre]:px-3 [&_pre]:py-2 [&_pre]:text-xs [&>:first-child]:mt-0!">
      <ReactMarkdown skipHtml remarkPlugins={[remarkGfm, htmlImages]} urlTransform={(url) => safeUrl(url) ?? ''} components={markdownComponents}>
        {body}
      </ReactMarkdown>
    </div>
  );
}
