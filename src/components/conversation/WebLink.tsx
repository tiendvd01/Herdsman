import { isTauri } from '@tauri-apps/api/core';
import type { ReactNode } from 'react';
import { toast } from '@/components/ui/toast';
import { api, errMsg } from '@/lib/api';

export function splitWebLinks(text: string) {
  return text.split(/(\bhttps?:\/\/[^\s<>"'()]+(?:\([^\s<>"'()]*\)[^\s<>"'()]*)*)(?<![.,!?;:])/gi);
}

export function openWeb(url: string) {
  if (isTauri()) void api.openWebUrl(url).catch((error) => toast(errMsg(error), 'error'));
  else window.open(url, '_blank', 'noreferrer');
}

/** `onOpen` takes the place of the browser, which Cmd or Ctrl still opens. */
export function WebLink({ href, className, onOpen, children }: { href?: string; className?: string; onOpen?: () => void; children: ReactNode }) {
  return (
    <a href={href} className={className} target="_blank" rel="noreferrer noopener" onClick={(event) => {
      if (onOpen && !event.metaKey && !event.ctrlKey) {
        event.preventDefault();
        onOpen();
        return;
      }
      if (!href || !/^https?:\/\//i.test(href) || !isTauri()) return;
      event.preventDefault();
      openWeb(href);
    }}>
      {children}
    </a>
  );
}
