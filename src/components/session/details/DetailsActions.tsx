import type { Folder } from '@/lib/types';

/** `folder`: where the actions run; null while they cannot. */
export function DetailsActions(_: { projectId: string; folder: Folder | null }) {
  return null;
}
