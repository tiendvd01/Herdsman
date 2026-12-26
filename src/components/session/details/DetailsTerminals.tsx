import type { Folder } from '@/lib/types';

/** The terminals of the folder that belong to none of the actions of the project. */
export function DetailsTerminals(_: { projectId: string; folder: Folder }) {
  return null;
}
