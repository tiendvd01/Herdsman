// khối mermaid/chart được chuyển sang component vẽ; khi đang stream thì hiện code thô;
// khối lỗi hiện lại mã nguồn. Việc vẽ SVG thật kiểm trong app (quickstart #2, #3).
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { TooltipProvider } from '@/components/ui/tooltip';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ToolCard } from '@/components/conversation/ToolCard';
import { Markdown } from '@/components/conversation/Markdown';
import { app } from '../../src-tauri/tauri.conf.json';

describe('Markdown', () => {
  it('bảng GFM và không chạy HTML thô', () => {
    const { container } = render(<Markdown text={'| a | b |\n|---|---|\n| 1 | 2 |\n\n<img src=x onerror="alert(1)">'} />);
    expect(container.querySelector('table')).not.toBeNull();
    expect(container.querySelector('img')).toBeNull();
  });

  it('```mermaid và ```chart đi vào component vẽ', () => {
    render(<Markdown text={'```mermaid\ngraph TD; A-->B\n```\n\n```chart\n{"mark":"bar","data":{"values":[{"a":1}]}}\n```'} />);
    expect(screen.getByTestId('mermaid')).toBeTruthy();
    expect(screen.getByTestId('chart')).toBeTruthy();
  });

  it('đang stream thì chưa vẽ, hiện code', () => {
    const { container } = render(<Markdown streaming text={'```mermaid\ngraph TD; A-->B\n```'} />);
    expect(screen.queryByTestId('mermaid')).toBeNull();
    expect(container.textContent).toContain('graph TD');
  });

  it('chart JSON lỗi → hiện mã nguồn', async () => {
    render(<Markdown text={'```chart\n{không phải json\n```'} />);
    await waitFor(() => expect(screen.getByText(/Chart error/)).toBeTruthy());
  });

  it('renders chart expressions while keeping the app embed options', async () => {
    const spec = {
      width: 100,
      height: 100,
      mark: 'bar',
      data: { values: [{ amount: 2 }] },
      transform: [{ calculate: 'datum.amount * 2', as: 'total' }],
      encoding: { y: { field: 'total', type: 'quantitative' } },
      usermeta: { embedOptions: { ast: false, renderer: 'canvas', actions: true } },
    };
    render(<Markdown text={'```chart\n' + JSON.stringify(spec) + '\n```'} />);
    const chart = screen.getByTestId('chart');
    await waitFor(() => expect(chart.querySelector('svg')).not.toBeNull());
    expect(chart.querySelector('canvas')).toBeNull();
    expect(chart.querySelector('.vega-actions')).toBeNull();
  });

  it('shows malformed math as source and renders neighboring content', () => {
    const { container } = render(<Markdown text={'$$\\frac{$$\n\n# Next heading'} />);
    expect(container.querySelector('.katex-error')?.textContent).toBe('\\frac{');
    expect(screen.getByRole('heading', { name: 'Next heading' })).toBeTruthy();
  });

  it('loads no picture from the web but those on GitHub', () => {
    const { container } = render(
      <QueryClientProvider client={new QueryClient()}>
        <Markdown text={'![Plan](https://example.com/a.png?q=1) [![CI](https://example.com/ci.svg)](https://example.com/ci) ![Logo](https://raw.githubusercontent.com/acme/api/main/logo.png)'} />
      </QueryClientProvider>,
    );
    expect(Array.from(container.querySelectorAll('img'), (image) => image.src)).toEqual(['https://raw.githubusercontent.com/acme/api/main/logo.png']);
    expect(screen.getAllByRole<HTMLAnchorElement>('link').map((link) => [link.textContent, link.href]))
      .toEqual([['Plan', 'https://example.com/a.png?q=1'], ['CI', 'https://example.com/ci']]);
  });

  it('draws charts and diagrams under a policy that names every host', () => {
    const sources = Object.values(app.security.csp).join(' ').split(' ').filter((source) => /^(https?|wss?):|\*/.test(source));
    expect(sources).toEqual([
      'https://github.com', 'https://avatars.githubusercontent.com', 'https://user-images.githubusercontent.com', 'https://raw.githubusercontent.com',
      'http://ipc.localhost', 'https://ipc.localhost',
    ]);
  });

  it('công thức KaTeX', () => {
    const { container } = render(<Markdown text={'$$E = mc^2$$'} />);
    expect(container.querySelector('.katex')).not.toBeNull();
  });
});

describe('Collapsed blocks', () => {
  const blocks = (text: string) => {
    const { container } = render(<Markdown text={text} />);
    return [...container.querySelectorAll('details')].map((block) => [
      block.querySelector(':scope > summary')?.textContent, block.open, block.querySelector(':scope > div')?.textContent?.trim(),
    ]);
  };

  it('holds the Markdown between the tags, with the title and the code in it', () => {
    const { container } = render(<Markdown text={'<details>\n<summary>Log of <code>a.ts</code></summary>\n\n- one\n- two\n\n</details>\n\nAfter'} />);
    const block = container.querySelector('details')!;
    expect(block.open).toBe(false);
    expect(block.querySelector('summary code')?.textContent).toBe('a.ts');
    expect([...block.querySelectorAll('li')].map((item) => item.textContent)).toEqual(['one', 'two']);
    expect(container.querySelector('.prose-hs > p')?.textContent).toBe('After');
  });

  it('reads every form that agents and GitHub write', () => {
    expect(blocks('> <details open><summary>Quoted</summary>\n>\n> text\n>\n> </details>')).toEqual([['Quoted', true, 'text']]);
    expect(blocks('- item\n\n  <details>\n\n  <summary>In a list</summary>\n\n  text\n\n  </details>')).toEqual([['In a list', false, 'text']]);
    expect(blocks('<details><summary>Tight</summary>words <b>here</b></details>')).toEqual([['Tight', false, 'words here']]);
    expect(blocks('<details>\n\nno title, no end')).toEqual([['Details', false, 'no title, no end']]);
    expect(blocks('<details><summary>Outer</summary>\n\n<details><summary>Inner</summary>\n\ndeep\n\n</details>\n\n</details>'))
      .toEqual([['Outer', false, 'Innerdeep'], ['Inner', false, 'deep']]);
    expect(blocks('</details>\n\ntext')).toEqual([]);
  });

  it('shows no other raw HTML from inside a block', () => {
    const { container } = render(<Markdown text={'<details onclick="x()"><summary><img src=x onerror="alert(1)">Title</summary>\n\n<script>alert(1)</script>\n\n</details>'} />);
    expect(container.querySelector('img, script, [onclick]')).toBeNull();
    expect(container.querySelector('summary')?.textContent).toBe('Title');
  });

  it('frames an insight of Claude, but not one in a code block', () => {
    const insight = '`★ Insight ─────────`\n- first\n- second\n`───────────────────`';
    expect(blocks(`Before\n\n${insight}\nAfter`)).toEqual([['★ Insight', true, 'first\nsecond']]);
    expect(blocks('```text\n' + insight + '\n```')).toEqual([]);
  });
});

describe('Tables and Markdown blocks', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('copies a table as its Markdown and as a table', async () => {
    const write = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { clipboard: { write } });
    vi.stubGlobal('ClipboardItem', class { constructor(readonly data: Record<string, Blob>) {} });
    render(<Markdown text={'Intro\n\n> | a | b |\n> |---|---|\n> | **1** | `x|y` |\n\nOutro'} />);
    fireEvent.click(screen.getByRole('button', { name: 'Copy table' }));
    expect(await screen.findByText('Copied')).toBeTruthy();
    const { data } = write.mock.calls[0][0][0];
    expect(await data['text/plain'].text()).toBe('| a | b |\n|---|---|\n| **1** | `x|y` |');
    expect(await data['text/html'].text()).toContain('<strong>1</strong>');
  });

  it('shows what a Markdown block makes, and its source on request', () => {
    const { container } = render(<Markdown text={'```markdown\n## Title\n- point\n```'} />);
    expect(screen.getByRole('heading', { name: 'Title' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Wrap lines' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Source' }));
    expect(container.querySelector('pre')?.textContent).toBe('## Title\n- point');
    fireEvent.click(screen.getByRole('button', { name: 'Preview' }));
    expect(container.querySelector('pre')).toBeNull();
  });
});

describe('Rich Conversation code', () => {
  it('highlights a completed one-line block and keeps streaming and fallback source visible', async () => {
    const text = '```C++\n  int value = 1;\n```';
    const { container, rerender } = render(<Markdown text={text} streaming />);
    expect(container.querySelector('pre.text-content-code')?.textContent).toBe('  int value = 1;');
    rerender(<Markdown text={text} />);
    await waitFor(() => expect([...container.querySelectorAll('pre code .shiki-token')].find((t) => t.textContent === '1')?.getAttribute('style')).toContain('--syntax-number'));
    expect(container.querySelector('pre code')?.textContent).toBe('  int value = 1;');
    rerender(<Markdown text={'Inline `value`\n\n```\n  untagged\n```\n\n```unknown-language\n  unknown\n```'} />);
    expect(container.querySelector('p > code')?.textContent).toBe('value');
    expect([...container.querySelectorAll('pre.text-content-code')].map((pre) => pre.textContent))
      .toEqual(['  untagged', '  unknown']);
    expect(container.querySelector('pre code')).toBeNull();
  });

  it('highlights supported files in a multi-file tool diff and preserves other lines', async () => {
    render(<TooltipProvider><ToolCard item={{
      kind: 'tool', key: 'edit', tool_use_id: 'edit', tool: 'Edit', steps: 0, ts: 0,
      input: {
        file_path: 'sample.ts, sample.unknown-language',
        unified_diff: '--- sample.ts\n@@ -1,2 +1,2 @@\n const kept = true;\n-  const old = 1;\n+  const next = 2;\n--- sample.unknown-language\n@@ -0,0 +1 @@\n+  plain text',
      },
    }} /></TooltipProvider>);
    const pre = screen.getByTestId('diff').querySelector('pre.text-content-code');
    expect(pre).not.toBeNull();
    await waitFor(() => {
      const coloredRows = [...pre!.children].filter((row) => row.querySelector('.shiki-token[style*="--syntax-"]'));
      expect(coloredRows.map((row) => row.textContent)).toEqual([
        ' const kept = true;', '−  const old = 1;', '+  const next = 2;',
      ]);
    });
    expect(pre?.lastElementChild?.textContent).toBe('+  plain text');
  });
});
