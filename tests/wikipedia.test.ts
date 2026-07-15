import { describe, expect, it, vi } from 'vitest';
import {
  buildWikipediaSearchUrl,
  normalizeTopic,
  WikipediaParagraphSource,
} from '../src/api/wikipedia';

const validParagraph =
  'The ocean is a vast body of salt water that covers most of the Earth. An ocean shapes the climate, supports a remarkable range of life, and connects distant communities. For a curious reader, the movement of waves offers an everyday glimpse of the forces that influence the whole planet.';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function payload(
  extract = validParagraph,
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    batchcomplete: true,
    query: {
      pages: [
        {
          pageid: 42,
          title: 'Ocean',
          extract,
          canonicalurl: 'https://en.wikipedia.org/wiki/Ocean',
          ...overrides,
        },
      ],
    },
  };
}

describe('Wikipedia query construction', () => {
  it('normalizes user text without exposing search operators', () => {
    expect(normalizeTopic('  oceans | cinema! <script>  ')).toBe('oceans cinema script');
  });

  it('requests plain-text English article introductions with browser CORS enabled', () => {
    const url = buildWikipediaSearchUrl('ocean currents');

    expect(url.origin).toBe('https://en.wikipedia.org');
    expect(url.pathname).toBe('/w/api.php');
    expect(url.searchParams.get('gsrsearch')).toBe('ocean currents');
    expect(url.searchParams.get('exintro')).toBe('1');
    expect(url.searchParams.get('explaintext')).toBe('1');
    expect(url.searchParams.get('origin')).toBe('*');
    expect(url.searchParams.get('ppprop')).toBe('disambiguation');
  });

  it('rejects punctuation-only topics', () => {
    expect(() => buildWikipediaSearchUrl('!!!')).toThrow('at least one letter or number');
  });
});

describe('WikipediaParagraphSource', () => {
  it('maps a suitable paragraph to an attributed source record', async () => {
    const source = new WikipediaParagraphSource(
      vi.fn<typeof fetch>().mockResolvedValue(jsonResponse(payload())),
    );

    await expect(source.search('ocean')).resolves.toEqual({
      paragraphs: [
        {
          id: '42-0',
          pageId: 42,
          title: 'Ocean',
          text: validParagraph,
          url: 'https://en.wikipedia.org/wiki/Ocean',
          license: 'CC BY-SA 4.0',
        },
      ],
    });
  });

  it('splits extracts into paragraphs and skips short and disambiguation content', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(
      jsonResponse({
        query: {
          pages: [
            {
              pageid: 42,
              title: 'Ocean',
              extract: `A short note.\n${validParagraph}`,
              canonicalurl: 'https://en.wikipedia.org/wiki/Ocean',
            },
            {
              pageid: 43,
              title: 'Ocean (disambiguation)',
              extract: validParagraph,
              pageprops: { disambiguation: '' },
            },
          ],
        },
      }),
    );
    const source = new WikipediaParagraphSource(fetcher);

    const result = await source.search('ocean');

    expect(result.paragraphs).toHaveLength(1);
    expect(result.paragraphs[0]?.id).toBe('42-1');
  });

  it('falls back to a stable page-id URL when an API URL is untrusted', async () => {
    const source = new WikipediaParagraphSource(
      vi
        .fn<typeof fetch>()
        .mockResolvedValue(
          jsonResponse(payload(validParagraph, { canonicalurl: 'https://evil.test' })),
        ),
    );

    const result = await source.search('ocean');

    expect(result.paragraphs[0]?.url).toBe('https://en.wikipedia.org/?curid=42');
  });

  it('reports HTTP and malformed-response failures', async () => {
    const httpFailure = new WikipediaParagraphSource(
      vi.fn<typeof fetch>().mockResolvedValue(jsonResponse({}, 503)),
    );
    const malformed = new WikipediaParagraphSource(
      vi.fn<typeof fetch>().mockResolvedValue(jsonResponse({ unexpected: true })),
    );

    await expect(httpFailure.search('ocean')).rejects.toThrow('HTTP 503');
    await expect(malformed.search('ocean')).rejects.toThrow('unexpected response');
  });
});
