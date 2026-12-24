import { isTauri } from '@tauri-apps/api/core';
import type { ReactNode } from 'react';
import { toast } from '@/components/ui/toast';
import { api, errMsg } from '@/lib/api';

export function splitWebLinks(text: string) {
  return text.split(/(\bhttps?:\/\/[^\s<>"'()]+(?:\([^\s<>"'()]*\)[^\s<>"'()]*)*)(?<![.,!?;:])/gi);
}

export function WebLink({ href, className, children }: { href?: string; className?: string; children: ReactNode }) {
  return (
    <a href={href} className={className} target="_blank" rel="noreferrer noopener" onClick={(event) => {
      if (!href || !/^https?:\/\//i.test(href) || !isTauri()) return;
      event.preventDefault();
      void api.openWebUrl(href).catch((error) => toast(errMsg(error), 'error'));
    }}>
      {children}
    </a>
  );
}
