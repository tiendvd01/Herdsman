/** `loose`: any whitespace in the query also matches none, as rendered paragraphs have no line break between them. */
export function findText(text: string, query: string, { loose = false } = {}) {
  const literal = query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return Array.from(text.matchAll(new RegExp(loose ? literal.replace(/\s+/g, '\\s*') : literal, 'giu')));
}

export function renderedMatches(element: HTMLElement, query: string, occurrence?: number, options?: { loose?: boolean }) {
  if (!query) return [];
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  const nodes: { node: Text; start: number; end: number }[] = [];
  let text = '';
  for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
    if (node.parentElement?.closest('[aria-hidden="true"], .sr-only, [hidden], [data-find-ignore]')) continue;
    const start = text.length;
    text += node.data;
    nodes.push({ node, start, end: text.length });
  }
  const matches = findText(text, query, options);
  let index = 0;
  return (occurrence === undefined ? matches : matches.slice(occurrence, occurrence + 1)).map((match) => {
    const start = match.index;
    const end = start + match[0].length;
    while (nodes[index].end <= start) index++;
    const first = nodes[index];
    while (nodes[index].end < end) index++;
    const last = nodes[index];
    const range = document.createRange();
    range.setStart(first.node, start - first.start);
    range.setEnd(last.node, end - last.start);
    return range;
  });
}

/** Opens the collapsed blocks around a match, which is not on the page before. */
export function reveal(range: Range) {
  let block = range.startContainer.parentElement?.closest('details');
  for (; block; block = block.parentElement?.closest('details')) block.open = true;
}
