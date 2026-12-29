import { Terminal, type ILink, type ILinkProvider } from '@xterm/xterm';
import { expect, it, vi } from 'vitest';
import { webLinks } from '@/components/terminal/TerminalView';

const URL = 'https://github.com/owner/some-long-repository/pull/new/feature/337-training-method-edit';

async function linksOf(output: string, row: number) {
  const terminal = new Terminal({ cols: 56, rows: 10, allowProposedApi: true });
  let provider: ILinkProvider | undefined;
  vi.spyOn(terminal, 'registerLinkProvider').mockImplementation((value) => {
    provider = value;
    return { dispose() {} };
  });
  terminal.loadAddon(webLinks({ activate() {} }));
  await new Promise<void>((done) => terminal.write(output, done));
  let links: ILink[] | undefined;
  provider!.provideLinks(row, (found) => { links = found; });
  terminal.dispose();
  return links!.map(({ text, range }) => ({ text, range }));
}

const line = `remote:      ${URL}`;
const range = { start: { x: 14, y: 2 }, end: { x: line.length - 56, y: 3 } };

it.each([
  ['as the program wrote it', line],
  ['as hc replays it', `${line.slice(0, 56)}\r\n${line.slice(56)}`],
])('finds a whole address over two rows, %s', async (_, address) => {
  const output = `remote:\r\n${address}\r\nremote:\r\n`;
  expect(await linksOf(output, 2)).toEqual([{ text: URL, range }]);
  expect(await linksOf(output, 3)).toEqual([{ text: URL, range }]);
});

it('ends an address with its row when the row is not full', async () => {
  expect(await linksOf('https://example.com/a\r\nnext\r\n', 1)).toEqual([
    { text: 'https://example.com/a', range: { start: { x: 1, y: 1 }, end: { x: 21, y: 1 } } },
  ]);
});
