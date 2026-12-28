// ⌘B / ⌘R toggle the two sidebars — key matching, no default action, no effect while a dialog is open.
import { cleanup, render } from '@testing-library/react';
import { createElement } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { CommandDialog } from '@/components/command/CommandDialog';
import { IS_MAC } from '@/lib/platform';
import { matchShortcut } from '@/lib/keyboardShortcuts';
import { useUiStore } from '@/stores/useUiStore';

const modifier = IS_MAC ? { metaKey: true } : { ctrlKey: true };

describe('sidebar bindings', () => {
  it('matches the physical key and the platform modifier', () => {
    const match = (code: string, modifiers: KeyboardEventInit) =>
      matchShortcut(new KeyboardEvent('keydown', { key: 'и', code, ...modifiers }));
    expect(match('KeyB', modifier)).toBe('sidebar');
    expect(match('KeyR', modifier)).toBe('side-panel');
    expect(match('KeyB', {})).toBeUndefined();
    expect(match('KeyB', { metaKey: true, ctrlKey: true })).toBeUndefined();
    expect(match('KeyB', { ...modifier, shiftKey: true })).toBeUndefined();
    expect(match('KeyR', { ...modifier, altKey: true })).toBeUndefined();
  });
  const press = (target: EventTarget, k: string, mods: Partial<KeyboardEventInit> = {}) => {
    const e = new KeyboardEvent('keydown', { key: k, code: `Key${k.toUpperCase()}`, ...modifier, bubbles: true, cancelable: true, ...mods });
    target.dispatchEvent(e);
    return e;
  };

  beforeAll(() => {
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      cb(0);
      return 1;
    });
  });
  beforeEach(() => {
    useUiStore.setState({ sidebarOpen: true, rightOpen: true, panelMaximized: false, rightWidth: 500, cmdOpen: false });
    render(createElement(QueryClientProvider, { client: new QueryClient() }, createElement(CommandDialog)));
  });
  afterAll(() => vi.unstubAllGlobals());
  afterEach(() => {
    cleanup();
    document.body.innerHTML = '';
  });

  it('toggles the left sidebar from inside a text field without touching its text', () => {
    const ta = document.createElement('textarea');
    ta.value = 'hello';
    document.body.append(ta);
    ta.focus();
    const typed = vi.fn();
    ta.addEventListener('keydown', typed);
    const e = press(ta, 'b');
    expect(e.defaultPrevented).toBe(true);
    expect(typed).not.toHaveBeenCalled();
    expect(ta.value).toBe('hello');
    expect(useUiStore.getState().sidebarOpen).toBe(false);
    press(ta, 'b', { repeat: true });
    expect(useUiStore.getState().sidebarOpen).toBe(false);
    press(ta, 'b');
    expect(useUiStore.getState().sidebarOpen).toBe(true);
  });

  it('toggles the right panel, blocks reload and keeps its width', () => {
    const e = press(window, 'r');
    expect(e.defaultPrevented).toBe(true);
    expect(useUiStore.getState()).toMatchObject({ rightOpen: false, rightWidth: 500 });
    press(window, 'r');
    expect(useUiStore.getState().rightOpen).toBe(true);
  });

  it('does nothing while a dialog is open', () => {
    const dlg = document.createElement('div');
    dlg.setAttribute('role', 'dialog');
    dlg.setAttribute('data-state', 'open');
    document.body.append(dlg);
    const e = press(dlg, 'b');
    expect(e.defaultPrevented).toBe(false);
    expect(useUiStore.getState().sidebarOpen).toBe(true);
    useUiStore.setState({ cmdOpen: true });
    dlg.remove();
    press(window, 'r');
    expect(useUiStore.getState().rightOpen).toBe(true);
  });

  it('works beside the open details of a pull request', () => {
    const details = document.createElement('div');
    details.setAttribute('role', 'dialog');
    details.dataset.state = 'open';
    details.dataset.beside = '';
    document.body.append(details);
    press(details, 'b');
    expect(useUiStore.getState().sidebarOpen).toBe(false);
  });

  it('still works while an inline (non-modal) permission card is shown', () => {
    const card = document.createElement('div');
    card.setAttribute('role', 'alertdialog');
    document.body.append(card);
    press(window, 'b');
    expect(useUiStore.getState().sidebarOpen).toBe(false);
  });

  it('moves focus to the composer when the focused column is hidden', () => {
    document.body.insertAdjacentHTML('beforeend', '<aside aria-label="Sidebar"><input id="search" /></aside><main tabindex="-1"><div class="cm-scroller"><div id="composer-s1" contenteditable="true" tabindex="0"></div></div></main>');
    (document.getElementById('search') as HTMLInputElement).focus();
    press(document.activeElement!, 'b');
    expect(document.activeElement?.id).toBe('composer-s1');
  });

  describe('areas', () => {
    const focused = () => document.activeElement?.id || document.activeElement?.tagName;
    const move = (arrow: 'ArrowLeft' | 'ArrowRight') => {
      press(document.activeElement!, arrow, { code: arrow, altKey: true });
      return focused();
    };
    const page = (key: 'PageUp' | 'PageDown') => press(document.activeElement!, key, { code: key, metaKey: false, ctrlKey: false });
    const element = (id: string) => document.getElementById(id)!;

    beforeEach(() => {
      document.body.insertAdjacentHTML('beforeend', `
        <aside aria-label="Sidebar"><button data-new-session id="new"></button><button aria-current="page" id="row"></button></aside>
        <main tabindex="-1">
          <div inert><div data-slot="chat"><div data-page-keys></div><div class="cm-scroller"><div id="composer-hidden" contenteditable="true" tabindex="0"></div></div></div></div>
          <div data-slot="chat"><div data-page-keys id="conversation"></div><div class="cm-scroller"><div id="composer-s1" contenteditable="true" tabindex="0"></div></div></div>
        </main>
        <section data-panel-tabs id="panel" tabindex="-1">
          <button role="tab" id="tab"></button><input id="search" />
          <div hidden><div data-page-keys></div><div data-terminal-pane><div class="terminal-viewport" tabindex="0" id="hidden"></div></div></div>
          <div data-terminal-pane><div class="terminal-viewport" tabindex="0" id="one"></div></div><div data-terminal-pane><div class="terminal-viewport" tabindex="0" id="two"></div></div>
        </section>`);
    });

    it('leads from the threads to the message box, the side panel and each terminal of its tab, and back', () => {
      // Without a focus it starts from the conversation.
      expect(move('ArrowRight')).toBe('one');
      expect(move('ArrowRight')).toBe('two');
      expect(move('ArrowRight')).toBe('two');
      expect(move('ArrowLeft')).toBe('one');
      expect(move('ArrowLeft')).toBe('composer-s1');
      expect(move('ArrowLeft')).toBe('row');
      expect(move('ArrowLeft')).toBe('row');
      expect(move('ArrowRight')).toBe('composer-s1');
      element('tab').focus();
      expect(move('ArrowLeft')).toBe('composer-s1');
    });

    it('passes over what is hidden, and gives an empty side panel the focus itself', () => {
      element('row').closest('aside')!.setAttribute('inert', '');
      element('composer-s1').focus();
      expect(move('ArrowLeft')).toBe('composer-s1');
      element('panel').innerHTML = '<button>Files</button>';
      expect(move('ArrowRight')).toBe('panel');
      // A maximized panel lies over the conversation.
      document.querySelector('main')!.setAttribute('inert', '');
      element('row').closest('aside')!.removeAttribute('inert');
      expect(move('ArrowLeft')).toBe('row');
      expect(move('ArrowRight')).toBe('panel');
    });

    it('gives the focus to the text of a file, also when it can only be read', () => {
      const file = (editable: boolean) => {
        element('panel').innerHTML = `<button role="tab"></button><div class="cm-scroller" id="scroller" tabindex="-1">
          <div class="cm-content" id="text" ${editable ? 'contenteditable="true" tabindex="0"' : 'contenteditable="false"'}></div></div>
          <div role="tree" id="tree" tabindex="0"></div>`;
        element('composer-s1').focus();
        return move('ArrowRight');
      };
      expect(file(true)).toBe('text');
      expect(file(false)).toBe('scroller');
    });

    it('scrolls the conversation by a page from the message box, unless the message is longer than the box', () => {
      const conversation = element('conversation');
      Object.defineProperty(conversation, 'clientHeight', { value: 500 });
      conversation.scrollTop = 1000;
      // The conversation goes on following its end until the wheel turns.
      const wheel = vi.fn();
      conversation.addEventListener('wheel', wheel);
      const box = element('composer-s1');
      box.focus();
      expect(page('PageUp').defaultPrevented).toBe(true);
      expect(conversation.scrollTop).toBe(550);
      expect(wheel).toHaveBeenCalledOnce();
      expect(page('PageDown').defaultPrevented).toBe(true);
      expect(conversation.scrollTop).toBe(1000);
      expect(focused()).toBe('composer-s1');
      Object.defineProperty(box.parentElement, 'scrollHeight', { value: 300 });
      expect(page('PageUp').defaultPrevented).toBe(false);
      expect(conversation.scrollTop).toBe(1000);
    });

    it('scrolls the changes from the side panel, and leaves the keys to a field, a terminal and the sidebar', () => {
      element('panel').insertAdjacentHTML('beforeend', '<div data-page-keys id="changes"><button id="file"></button></div>');
      Object.defineProperty(element('changes'), 'clientHeight', { value: 100 });
      for (const id of ['panel', 'tab']) {
        element(id).focus();
        expect(page('PageDown').defaultPrevented).toBe(true);
      }
      expect(element('changes').scrollTop).toBe(180);
      // Inside of the changes the browser scrolls them.
      for (const id of ['file', 'search', 'one', 'row']) {
        element(id).focus();
        expect(page('PageDown').defaultPrevented).toBe(false);
      }
      expect(element('changes').scrollTop).toBe(180);
    });
  });
});
