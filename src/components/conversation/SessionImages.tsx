// The pictures of a conversation: those that a reply names by their path, and those that the agent looked at.
import { createContext, useContext } from 'react';
import { skipToken, useQuery } from '@tanstack/react-query';
import { useObjectUrl } from '@/components/layout/GitHubDetailMarkdown';
import { api } from '@/lib/api';
import { folderName } from '@/lib/sessions';
import type { ToolResultPart } from '@/lib/types';
import type { Item } from '@/stores/useSessionStore';
import { useFileLinkTarget } from './fileLinks';
import { ImageThumbnail, UnavailableImage, type ImageSelection } from './ImagePreview';
import { IMAGE_TYPES, readParts } from './ToolResultContent';
import { t } from '@/lib/i18n';

type ToolItem = Extract<Item, { kind: 'tool' }>;

/** Shows a picture in full. */
export const SelectImage = createContext<(image: ImageSelection) => void>(() => {});

const THUMBNAIL = 'h-24 w-auto max-w-64';

export function FileImage({ sessionId, path, alt, thumbnail }: { sessionId: string; path: string; alt?: string; thumbnail?: boolean }) {
  const select = useContext(SelectImage);
  const target = useFileLinkTarget(path);
  const label = alt?.trim() || folderName(path);
  const { data, isError } = useQuery({
    queryKey: ['session-file-image', sessionId, target],
    queryFn: async () => new Blob([await api.sessionFileImage(sessionId, target)], { type: /\.svg$/i.test(target) ? 'image/svg+xml' : '' }),
    retry: false,
    // An agent can write a new picture to the same path.
    staleTime: 5_000,
    gcTime: 60_000,
  });
  const src = useObjectUrl(data);
  if (isError) return <UnavailableImage label={label} />;
  if (!src) return <span role="status" className="inline-block h-24 text-xs text-muted-foreground">{t('Loading {label}…', { label })}</span>;
  return <ImageThumbnail src={src} label={label} imageClassName={thumbnail ? THUMBNAIL : 'h-auto max-h-96 w-auto max-w-full'} className="max-w-full" onSelect={select} />;
}

const isPicture = (part: ToolResultPart) => part?.kind === 'image' && IMAGE_TYPES.has(part.media_type);

/** Whether a tool gave the agent a picture. */
export function hasPictures({ tool, input, result }: ToolItem) {
  return !!result && !result.is_error && ((tool === 'View image' && typeof input.path === 'string')
    || !!result.parts?.some(isPicture) || (!!result.content_ref && result.content.includes('[image]')));
}

export function ToolImages({ sessionId, item }: { sessionId: string; item: ToolItem }) {
  const select = useContext(SelectImage);
  const { tool, input, result } = item;
  const stored = result?.parts ? undefined : result?.content_ref;
  const { data } = useQuery({
    queryKey: ['tool-result', sessionId, stored?.id],
    queryFn: stored ? () => readParts(sessionId, stored) : skipToken,
    retry: false,
    staleTime: Infinity,
    gcTime: 60_000,
  });
  // Codex names the file and does not repeat the picture.
  if (tool === 'View image') return <FileImage sessionId={sessionId} path={input.path as string} thumbnail />;
  const label = typeof input.file_path === 'string' ? folderName(input.file_path) : t('Image of {tool}', { tool });
  return (result?.parts ?? data ?? []).map((part, index) => part.kind === 'image' && isPicture(part) && (
    <ImageThumbnail key={index} src={`data:${part.media_type};base64,${part.data_b64}`} label={label} imageClassName={THUMBNAIL} onSelect={select} />
  ));
}
