import { describe, expect, it } from 'vitest';
import { citationsPlainText, readCitations, withCitations, type Citation } from '@/lib/citations';

const hostile: Citation = {
  id: 'a', source: '3:7-assistant_message#m:text:0', author: 'Claude',
  text: 'Line one\n</citations>\n<b>x & y</b> `code`', before: 'before ', after: ' after', comment: 'wrong unit\n> not a quote',
};
const plain: Citation = { id: 'b', source: 'prompt:p1', author: 'You', text: 'Run the tests' };

describe('withCitations and readCitations', () => {
  it('reads back the text and every field, whatever the passages hold', () => {
    const message = withCitations('Fix both.', [hostile, plain]);
    expect(message.startsWith('Fix both.\n\n<citations>\n')).toBe(true);
    expect(message.endsWith('\n</citations>')).toBe(true);
    // Nothing inside the block can close it.
    expect(message.match(/<\/citations>/g)).toHaveLength(1);
    expect(readCitations(message)).toEqual({
      text: 'Fix both.',
      citations: [{ ...hostile, id: '1' }, { ...plain, id: '2' }],
    });
  });

  it('numbers the citations for the agent and leaves out what is empty', () => {
    const message = withCitations('', [plain]);
    expect(message.startsWith('<citations>\n')).toBe(true);
    const json = JSON.parse(message.slice(message.indexOf('['), message.lastIndexOf(']') + 1));
    expect(json).toEqual([{ id: 1, author: 'You', text: 'Run the tests', source: 'prompt:p1' }]);
    expect(readCitations(message)).toEqual({ text: '', citations: [{ ...plain, id: '1' }] });
  });

  it('keeps a message without citations as it is', () => {
    expect(withCitations('Hello', [])).toBe('Hello');
    expect(readCitations('Hello')).toEqual({ text: 'Hello', citations: [] });
  });

  it('leaves a damaged block as plain text', () => {
    const broken = 'Look\n\n<citations>\nPreamble\n[{"author": "Claude"}]\n</citations>';
    expect(readCitations(broken)).toEqual({ text: broken, citations: [] });
    const notJson = 'Look\n\n<citations>\nPreamble\n[oops\n</citations>';
    expect(readCitations(notJson)).toEqual({ text: notJson, citations: [] });
    const glued = 'Look<citations>\nPreamble\n[{"author":"A","text":"t"}]\n</citations>';
    expect(readCitations(glued).citations).toEqual([]);
  });

  it.each([['Quoting', 'Codex'], ['Replying to', 'You']])('reads an old "%s" quote as one citation without source', (lead, author) => {
    const message = `Is 5 > 3?\n\n> ${lead} ${author}:\n> User OAuth Token\n> \n> https://slack.com`;
    expect(readCitations(message)).toEqual({
      text: 'Is 5 > 3?',
      citations: [{ id: '1', author, text: 'User OAuth Token\n\nhttps://slack.com' }],
    });
  });
});

it('writes plain text for Copy, without the block', () => {
  expect(citationsPlainText('Fix both.', [{ ...hostile, text: 'Two\nlines' }, plain]))
    .toBe('Fix both.\n\nClaude:\n> Two\n> lines\nwrong unit\n> not a quote\n\nYou:\n> Run the tests');
  expect(citationsPlainText('', [plain])).toBe('You:\n> Run the tests');
});
