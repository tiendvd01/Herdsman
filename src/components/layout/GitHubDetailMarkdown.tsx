import type { ComponentProps, ReactNode } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { TaskBox } from '@/components/ui/checkbox';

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
  return href ? <a href={href} target="_blank" rel="noopener noreferrer" className="wrap-anywhere text-foreground underline underline-offset-2">{children}</a> : null;
}

const markdownComponents: ComponentProps<typeof ReactMarkdown>['components'] = {
  a: ({ href, children }) => <>{safeUrl(href) ? <GitHubDetailLink url={href}>{children}</GitHubDetailLink> : children}</>,
  img: ({ alt }) => <>{alt}</>,
  table: ({ children }) => <div className="hs-table"><table>{children}</table></div>,
  input: ({ checked }) => <TaskBox checked={checked} />,
};

export function GitHubDetailMarkdown({ body }: { body: string }) {
  return (
    <div className="prose-hs min-w-0 wrap-anywhere [&_pre]:overflow-x-auto [&_pre]:rounded-lg [&_pre]:border [&_pre]:border-border [&_pre]:bg-code [&_pre]:px-3 [&_pre]:py-2 [&_pre]:text-xs [&>:first-child]:mt-0!">
      <ReactMarkdown skipHtml remarkPlugins={[remarkGfm]} urlTransform={(url) => safeUrl(url) ?? ''} components={markdownComponents}>
        {body}
      </ReactMarkdown>
    </div>
  );
}
