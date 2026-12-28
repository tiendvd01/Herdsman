
import { t } from '@/lib/i18n';// To Markdown, <details> is raw HTML, which the app never shows. This turns it into a block that holds the Markdown between its tags.
type Node = { type: string; value?: string; children?: Node[]; data?: { hName: string; hProperties?: { open: boolean } } };

const TAG = /<details\b([^>]*)>|<summary\b[^>]*>([\s\S]*?)<\/summary>|<\/details>/gi;
/** The nodes that hold blocks. */
const FLOW = new Set(['root', 'blockquote', 'list', 'listItem', 'footnoteDefinition']);

/** The parsed document runs no script and loads nothing. */
const words = (html: string): Node[] => [...new DOMParser().parseFromString(html, 'text/html').body.childNodes]
  .map((part) => ({ type: part.nodeName === 'CODE' ? 'inlineCode' : 'text', value: part.textContent ?? '' }));

export function remarkDetails() {
  return function visit(node: Node) {
    if (!node.children || !FLOW.has(node.type)) return;
    const top: Node[] = [];
    // The blocks that are open, each as the list of what is in it. One without an end closes with the node around it.
    const open = [top];
    const add = (child: Node) => open[open.length - 1].push(child);
    for (const child of node.children) {
      const html = child.type === 'html' ? child.value ?? '' : '';
      const tags = [...html.matchAll(TAG)];
      if (!tags.length) {
        visit(child);
        add(child);
        continue;
      }
      let from = 0;
      const addWords = (to?: number) => {
        const text = html.slice(from, to);
        if (open.length > 1 && text.trim()) add({ type: 'paragraph', children: words(text) });
      };
      for (const { 0: tag, 1: attributes, 2: title, index } of tags) {
        addWords(index);
        from = index + tag.length;
        if (attributes !== undefined) {
          const children: Node[] = [{ type: 'summary', data: { hName: 'summary' }, children: [{ type: 'text', value: t('Details') }] }];
          add({ type: 'details', data: { hName: 'details', hProperties: { open: /\bopen\b/i.test(attributes) } }, children });
          open.push(children);
        } else if (open.length > 1) {
          if (title === undefined) open.pop();
          else open[open.length - 1][0].children = words(title);
        }
      }
      addWords();
    }
    node.children = top;
  };
}

/** How many <details> a block opens, less those that it ends. */
export const openedDetails = ({ type, value = '' }: { type: string; value?: string }) =>
  type === 'html' ? (value.match(/<details\b/gi)?.length ?? 0) - (value.match(/<\/details>/gi)?.length ?? 0) : 0;

/** Claude puts a line above and below an insight. The insight becomes a block with that title. */
export function insightDetails(text: string) {
  if (!text.includes('★ Insight')) return text;
  let fence = '';
  let open = false;
  return text.split('\n').map((line) => {
    const [, mark, info] = /^ {0,3}(`{3,}|~{3,})(.*)/.exec(line) ?? [];
    if (mark && (!fence || (mark.startsWith(fence) && !info.trim()))) fence = fence ? '' : mark;
    else if (!fence && !open && /^ {0,3}`★ Insight\s+─{3,}`\s*$/.test(line)) {
      open = true;
      return '\n<details open><summary>★ Insight</summary>\n';
    } else if (open && !fence && /^ {0,3}`─{3,}`\s*$/.test(line)) {
      open = false;
      return '\n</details>\n';
    }
    return line;
  }).join('\n');
}
