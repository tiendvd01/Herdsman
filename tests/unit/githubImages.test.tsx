import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { GitHubDetail } from '@/components/layout/GitHubDetail';
import { GitHubDetailMarkdown } from '@/components/layout/GitHubDetailMarkdown';
import { TooltipProvider } from '@/components/ui/tooltip';

const invoke = vi.hoisted(() => vi.fn());
vi.mock('@tauri-apps/api/core', () => ({ isTauri: () => true, invoke, Channel: class {} }));

const upload = (digit: number) => `https://github.com/user-attachments/assets/0b9c1f3e-52a7-4c1d-9e00-7f6a5b4c3d2${digit}`;
const pasted = (digit: number) => `<img width="1070" height="238" alt="Image" src="${upload(digit)}" />`;
/** Those of the texts, without the picture of the account above them. */
const textImages = () => [...screen.getByRole('tabpanel').querySelectorAll('img')];
const read = () => invoke.mock.calls.filter(([command]) => command === 'github_attachment').map(([, args]) => args as { account: string; url: string });

function renderTexts(...bodies: string[]) {
  const client = new QueryClient();
  const details = (texts: string[]) => (
    <QueryClientProvider client={client}><TooltipProvider>
      <GitHubDetail account="work" repository="acme/api" number={7} title="Crash" headingRef={null} onOpen={() => {}} actions={null} footer={null}
        tabs={[{ id: 'summary', label: 'Summary', content: texts.map((body, index) => <GitHubDetailMarkdown key={index} body={body} />) }]} />
    </TooltipProvider></QueryClientProvider>
  );
  const { rerender, unmount } = render(details(bodies));
  return { unmount, update: (...texts: string[]) => rerender(details(texts)) };
}

beforeEach(() => {
  let created = 0;
  Object.assign(URL, { createObjectURL: vi.fn(() => `blob:${++created}`), revokeObjectURL: vi.fn() });
  invoke.mockResolvedValue(new ArrayBuffer(3));
});
afterEach(() => {
  cleanup();
  invoke.mockReset();
});

it('shows Markdown and pasted images with the account of the item, and keeps other HTML hidden', async () => {
  renderTexts([
    `Before ![Login form](${upload(1)}) after.`,
    `Inline ${pasted(2)} too.`,
    pasted(3),
    `<p align="center">\n  <b>Hidden</b>\n  <img width="33.3%" src="${upload(4)}"><img height="40" src="${upload(5)}">\n</p>`,
    `<details><summary>More</summary>\n\n- ${pasted(6)}\n\n</details>`,
    `<table><tr><td>${pasted(7)}</td></tr></table>`,
    `<!-- ${pasted(8)} -->`,
    `\`${pasted(9)}\``,
  ].join('\n\n'));
  // The place of an image is kept while it loads.
  const loading = screen.getAllByRole('status');
  expect(loading.map((place) => place.getAttribute('aria-label') ?? place.textContent)).toEqual(['Loading Login form…', ...Array(6).fill('Loading Image…')]);
  expect(['width', 'height', 'viewBox'].map((name) => loading[1].getAttribute(name))).toEqual(['1070', '238', '0 0 1070 238']);

  await waitFor(() => expect(screen.queryAllByRole('status')).toHaveLength(0));
  const images = screen.getAllByRole('button', { name: /^View / });
  expect(images.map((button) => button.getAttribute('aria-label'))).toEqual(['View Login form', ...Array(6).fill('View Image')]);
  expect(read()).toEqual([1, 2, 3, 4, 5, 6, 7].map((digit) => ({ account: 'work', url: upload(digit) })));
  const [, inline, , half, low] = images.map((button) => button.querySelector('img')!);
  expect([inline.getAttribute('width'), inline.getAttribute('height')]).toEqual(['1070', '238']);
  expect(half.parentElement!.style.width).toBe('33.3%');
  expect(low.style.maxHeight).toBe('40px');
  expect(images[1].closest('p')?.textContent).toBe('Inline  too.');
  expect(screen.queryByText(/Hidden|More/)).toBeNull();
});

it.each(['\n', '\r\n'])('keeps the words around a pasted image that have no blank line in between (%j)', async (line) => {
  renderTexts([pasted(1), 'Fish &amp; chips.', '<b>Hidden</b>', pasted(2), 'Last words.', '', '<i>', 'Not shown before.', '', 'End'].join(line));
  await waitFor(() => expect(screen.getAllByRole('button', { name: 'View Image' })).toHaveLength(2));
  const [first, second] = textImages().map((image) => image.closest('button')!);
  const order = [...first.closest('p')!.childNodes].map((node) => node === first ? 1 : node === second ? 2 : node.textContent!.trim());
  expect(order.filter(Boolean)).toEqual([1, 'Fish & chips.', 2, 'Last words.']);
  expect(screen.getByText('End')).toBeTruthy();
  expect(screen.queryByText(/Hidden|Not shown/)).toBeNull();
});

it('enlarges an image and returns to it', async () => {
  renderTexts(pasted(1));
  const button = await screen.findByRole('button', { name: 'View Image' });
  fireEvent.click(button);
  const dialog = within(screen.getByRole('dialog', { name: 'Image' }));
  expect(dialog.getByRole('img', { name: 'Image' }).getAttribute('src')).toBe('blob:1');
  fireEvent.click(dialog.getByRole('button', { name: 'Close' }));
  await waitFor(() => expect(document.activeElement).toBe(button));
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('loads public images of GitHub directly and gives a link for every other host', async () => {
  const others = ['https://evil.test/pixel.png', 'https://github.com.evil.test/a.png', 'https://user-images.githubusercontent.com.evil.test/a.png', 'http://raw.githubusercontent.com/acme/api/main/a.png'];
  renderTexts([
    '![Logo](https://raw.githubusercontent.com/acme/api/main/logo.png)',
    '<img src="https://user-images.githubusercontent.com/1/old.png">',
    `![Build](${others[0]})`,
    ...others.slice(1).map((url) => `<img src="${url}">`),
    '![Local](docs/a.png) ![Data](data:image/png;base64,AQID)',
  ].join('\n\n'));
  expect(textImages().map((image) => image.src)).toEqual([
    'https://raw.githubusercontent.com/acme/api/main/logo.png', 'https://user-images.githubusercontent.com/1/old.png',
  ]);
  const links = screen.getAllByRole('link');
  expect(links.map((link) => [link.textContent, link.getAttribute('href')])).toEqual(others.map((url, index) => [index ? 'Image' : 'Build', url]));
  expect(screen.getByText('Local Data')).toBeTruthy();
  expect(invoke).not.toHaveBeenCalled();

  fireEvent.click(links[0]);
  expect(invoke).toHaveBeenCalledWith('open_web_url', { url: others[0] });
});

it('links to an image on GitHub that cannot be read or shown', async () => {
  invoke.mockImplementation(async (_command, { url }) => {
    if (url === upload(1)) throw { code: 'access', message: 'Not found' };
    return new ArrayBuffer(3);
  });
  renderTexts(`![Gone](${upload(1)})\n\n![Broken](${upload(2)})`);
  expect((await screen.findByRole('link', { name: 'Gone' })).getAttribute('href')).toBe(upload(1));
  fireEvent.error((await screen.findByRole('button', { name: 'View Broken' })).querySelector('img')!);
  expect(screen.getByRole('link', { name: 'Broken' }).getAttribute('href')).toBe(upload(2));
  expect(read()).toHaveLength(2);
});

it('puts no button and no second link in a link', async () => {
  invoke.mockImplementation(async (_command, { url }) => {
    if (url === upload(2)) throw { code: 'access', message: 'Not found' };
    return new ArrayBuffer(3);
  });
  renderTexts(`[![Shown](${upload(1)})](https://acme.test/1) [![Gone](${upload(2)})](https://acme.test/2) [${pasted(3)}](https://acme.test/3) [![Other](https://evil.test/a.png)](https://acme.test/4)`);
  await waitFor(() => expect(screen.getAllByRole('img')).toHaveLength(2));
  const links = screen.getAllByRole('link');
  expect(links.map((link) => link.getAttribute('href'))).toEqual([1, 2, 3, 4].map((number) => `https://acme.test/${number}`));
  expect(within(links[0]).getByRole('img', { name: 'Shown' })).toBeTruthy();
  expect(links[1].textContent).toBe('Gone');
  expect(within(links[2]).getByRole('img', { name: 'Image' })).toBeTruthy();
  expect(links[3].textContent).toBe('Other');
  expect(document.querySelector('a button, a a')).toBeNull();
});

it('reads an image once for all its places, and leaves it alone when the details refresh', async () => {
  const { update, unmount } = renderTexts(pasted(1), `Again ![Same](${upload(1)})`);
  await waitFor(() => expect(textImages()).toHaveLength(2));
  const images = textImages();
  const sources = images.map((image) => image.src);
  update(pasted(1), `Again ![Same](${upload(1)})`, 'A new comment.');
  expect(screen.getByText('A new comment.')).toBeTruthy();
  expect(textImages()).toEqual(images);
  expect(images.map((image) => image.src)).toEqual(sources);
  expect(read()).toHaveLength(1);
  expect(URL.revokeObjectURL).not.toHaveBeenCalled();

  unmount();
  expect(vi.mocked(URL.revokeObjectURL).mock.calls.flat().sort()).toEqual(sources.sort());
});

it('waits for the new image when a text gets another one in the same place', async () => {
  const { update } = renderTexts(`![Old](${upload(1)})`);
  fireEvent.error((await screen.findByRole('button', { name: 'View Old' })).querySelector('img')!);
  update(`![Next](${upload(2)})`);
  expect((await screen.findByRole('button', { name: 'View Next' })).querySelector('img')!.getAttribute('src')).toBe('blob:2');
  update(`![New](${upload(3)})`);
  expect(screen.getByRole('status').textContent).toBe('Loading New…');
  expect(textImages()).toHaveLength(0);
  expect((await screen.findByRole('button', { name: 'View New' })).querySelector('img')!.getAttribute('src')).toBe('blob:3');
});
