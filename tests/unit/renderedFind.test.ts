import { afterEach, expect, it } from 'vitest';
import { renderedMatches } from '@/lib/renderedFind';

afterEach(() => { document.body.innerHTML = ''; });

function render(html: string) {
  const element = document.createElement('div');
  element.innerHTML = html;
  document.body.append(element);
  return element;
}

it('finds as before without options, case aside', () => {
  const element = render('<p>Run the <b>tests</b> now.</p><p>run again</p>');
  expect(renderedMatches(element, 'run').map(String)).toEqual(['Run', 'run']);
  expect(renderedMatches(element, 'the tests', 0).map(String)).toEqual(['the tests']);
  expect(renderedMatches(element, 'now.\nrun')).toEqual([]);
});

it('finds a selection over two paragraphs when loose', () => {
  const element = render('<p>First part.</p><ul><li>Second part</li></ul>');
  const [range] = renderedMatches(element, 'part.\n\nSecond', 0, { loose: true });
  expect(String(range)).toBe('part.Second');
});

it('skips text inside an element marked to be ignored', () => {
  const element = render('<button data-find-ignore><span>cited word</span></button><p>own word</p>');
  expect(renderedMatches(element, 'word').map((range) => range.startContainer.parentElement?.tagName)).toEqual(['P']);
});
