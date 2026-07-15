import { normalizeTopic } from '../api/wikipedia';
import type { ParagraphRecord } from '../domain/exercise';

const CACHE_KEY = 'anredd:last-search';
const CACHE_VERSION = 1;
const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

interface CachedSearch {
  version: number;
  topic: string;
  savedAt: number;
  paragraphs: ParagraphRecord[];
}

export class ParagraphCache {
  constructor(private readonly storage: Storage | null = getDefaultStorage()) {}

  save(topic: string, paragraphs: ParagraphRecord[]): void {
    if (!this.storage || paragraphs.length === 0) return;

    const value: CachedSearch = {
      version: CACHE_VERSION,
      topic: normalizeTopic(topic).toLocaleLowerCase('en'),
      savedAt: Date.now(),
      paragraphs,
    };

    try {
      this.storage.setItem(CACHE_KEY, JSON.stringify(value));
    } catch {
      // Storage is an optional resilience enhancement.
    }
  }

  load(topic: string): ParagraphRecord[] | null {
    if (!this.storage) return null;

    try {
      const rawValue = this.storage.getItem(CACHE_KEY);
      if (!rawValue) return null;

      const value = JSON.parse(rawValue) as Partial<CachedSearch>;
      const normalizedTopic = normalizeTopic(topic).toLocaleLowerCase('en');

      if (
        value.version !== CACHE_VERSION ||
        value.topic !== normalizedTopic ||
        typeof value.savedAt !== 'number' ||
        Date.now() - value.savedAt > MAX_AGE_MS ||
        !Array.isArray(value.paragraphs)
      ) {
        return null;
      }

      return value.paragraphs.filter(isParagraphRecord);
    } catch {
      return null;
    }
  }
}

function getDefaultStorage(): Storage | null {
  try {
    return globalThis.localStorage;
  } catch {
    return null;
  }
}

function isParagraphRecord(value: unknown): value is ParagraphRecord {
  if (typeof value !== 'object' || value === null) return false;

  const paragraph = value as Partial<ParagraphRecord>;
  return (
    typeof paragraph.id === 'string' &&
    typeof paragraph.pageId === 'number' &&
    typeof paragraph.title === 'string' &&
    typeof paragraph.text === 'string' &&
    typeof paragraph.url === 'string' &&
    typeof paragraph.license === 'string'
  );
}
