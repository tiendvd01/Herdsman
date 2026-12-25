// A reply that is still being written renders block by block. The page must look exactly as if
// the whole reply had been rendered in one piece, after every piece of text that arrives.
import { cleanup, render } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { Markdown, streamBlocks, type StreamBlocks } from '@/components/conversation/Markdown';

afterEach(cleanup);

const reply = [
  '# Plan',
  '',
  'First paragraph with `code`, **bold** and a [link](https://example.com).',
  '#hashtag stays in the paragraph',
  '***strong*** too, and <b>raw html</b>',
  '',
  '- one',
  '- two',
  '',
  '    still item two',
  '',
  '  - nested',
  '',
  'Paragraph right after the list',
  '1. first',
  '2. second',
  '',
  '```ts',
  'const a = 1;',
  '',
  '# not a heading',
  '',
  'const b = 2;',
  '```',
  '',
  '| name | value |',
  '| --- | --- |',
  '| a | 1 |',
  '',
  '> quoted',
  'lazy line',
  '',
  'Setext title',
  '---',
  '',
  '$$',
  'E = mc^2',
  '$$',
  '',
  '***',
  '',
  '<details>',
  '<summary>Log of `one` <code>two</code></summary>',
  '',
  'Inside the block',
  '',
  '- still inside',
  '',
  '</details>',
  '',
  '`★ Insight ─────────`',
  '- a point',
  '`───────────────────`',
  '',
  'Last paragraph with $x^2$.',
].join('\n');

// The page as text, without what differs only because React reused an element (attribute order,
// an emptied style attribute) and without the line breaks an unsplit render puts between blocks.
function page(node: Node): string {
  if (!(node instanceof Element)) return node.textContent === '\n' ? '' : JSON.stringify(node.textContent);
  const attributes = [...node.attributes].filter(({ name, value }) => name !== 'style' || value)
    .map(({ name, value }) => `${name}=${JSON.stringify(value)}`).sort().join(' ');
  return `<${node.localName} ${attributes}>${[...node.childNodes].map(page).join('')}</${node.localName}>`;
}

// A link definition makes Markdown render the reply in one piece, and an unused one adds
// nothing to the page: this is the unsplit rendering of `text`.
function unsplit(text: string) {
  const view = render(<Markdown streaming text={`[unused]: /unused\n\n${text}`} />);
  const result = page(view.container);
  view.unmount();
  return result;
}

it('shows the same page as an unsplit render after every character', () => {
  const view = render(<Markdown streaming text="" />);
  let blocks: StreamBlocks | undefined;
  for (let length = 1; length <= reply.length; length += 1) {
    const text = reply.slice(0, length);
    view.rerender(<Markdown streaming text={text} />);
    expect(page(view.container), JSON.stringify(text)).toBe(unsplit(text));
    blocks = streamBlocks(text, blocks);
    expect(blocks.done.join('') + text.slice(blocks.doneEnd)).toBe(text);
  }
  // The split is real: most of the reply is finished blocks that are not parsed again.
  expect(blocks?.done.length).toBeGreaterThan(8);
}, 120_000);

it('keeps a reply with link or footnote definitions in one piece', () => {
  const text = 'See [the docs][docs] and a note[^1].\n\nSecond paragraph.\n\nThird paragraph.\n\nFourth.\n\n[docs]: https://example.com/docs\n\n[^1]: The note.';
  const view = render(<Markdown streaming text="" />);
  for (let length = 20; length < text.length; length += 20) view.rerender(<Markdown streaming text={text.slice(0, length)} />);
  view.rerender(<Markdown streaming text={text} />);

  expect(view.container.querySelector('a[href="https://example.com/docs"]')?.textContent).toBe('the docs');
  expect(view.container.querySelector('section.footnotes, [data-footnotes]')?.textContent).toContain('The note.');
  expect(streamBlocks(text).whole).toBe(true);
});

it('starts over when the text is not a continuation of the last one', () => {
  const first = streamBlocks('One\n\nTwo\n\nThree\n\nFour');
  expect(first.done).toEqual(['One\n\n', 'Two\n\n']);
  expect(streamBlocks('Other\n\nReply', first)).toEqual({ text: 'Other\n\nReply', done: [], doneEnd: 0, whole: false });
});
