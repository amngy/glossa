import type { FoundRow } from '@glossa/core';

export interface PictureWorkerRequest {
  id: number;
  image: string;
}

export type PictureReply = { id: number; rows: FoundRow[] } | { id: number; error: string };
