import type { ParagraphRecord } from '../domain/exercise';

export interface ParagraphSearchOptions {
  count?: number;
  signal?: AbortSignal;
}

export interface ParagraphSearchResult {
  paragraphs: ParagraphRecord[];
}

export interface ParagraphSource {
  search(topic: string, options?: ParagraphSearchOptions): Promise<ParagraphSearchResult>;
}

export class ParagraphSourceError extends Error {
  constructor(
    message: string,
    override readonly cause?: unknown,
  ) {
    super(message);
    this.name = 'ParagraphSourceError';
  }
}
