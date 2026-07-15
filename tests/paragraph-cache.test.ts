import { describe, expect, it, vi } from 'vitest';
import { ParagraphCache } from '../src/data/paragraph-cache';
import type { ParagraphRecord } from '../src/domain/exercise';

const paragraphs: ParagraphRecord[] = [
  {
    id: '1-0',
    pageId: 1,
    title: 'Ocean',
    text: 'The ocean is a large body of water with an important role in the climate and a remarkable range of life across the whole planet today.',
    url: 'https://en.wikipedia.org/?curid=1',
    license: 'CC BY-SA 4.0',
  },
];

describe('ParagraphCache', () => {
  it('restores recent paragraphs for the same normalized topic', () => {
    const cache = new ParagraphCache(localStorage);
    cache.save('  Oceans! ', paragraphs);

    expect(cache.load('oceans')).toEqual(paragraphs);
    expect(cache.load('cinema')).toBeNull();
  });

  it('ignores expired data', () => {
    const cache = new ParagraphCache(localStorage);
    const now = vi.spyOn(Date, 'now');
    now.mockReturnValue(1_000_000_000);
    cache.save('oceans', paragraphs);
    now.mockReturnValue(1_000_000_000 + 8 * 24 * 60 * 60 * 1000);

    expect(cache.load('oceans')).toBeNull();
    now.mockRestore();
  });
});
