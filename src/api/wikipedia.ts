import { isSuitableParagraph, type ParagraphRecord } from '../domain/exercise';
import {
  ParagraphSourceError,
  type ParagraphSearchOptions,
  type ParagraphSearchResult,
  type ParagraphSource,
} from './paragraph-source';

const API_ORIGIN = 'https://en.wikipedia.org';
const API_PATH = '/w/api.php';
const MAX_SEARCH_RESULTS = 10;
const LICENSE = 'CC BY-SA 4.0';

interface WikipediaPage {
  pageid: number;
  title: string;
  extract: string;
  canonicalurl?: string;
  pageprops?: Record<string, unknown>;
}

interface WikipediaPayload {
  query: {
    pages: WikipediaPage[];
  };
}

type Fetcher = typeof fetch;

export function normalizeTopic(input: string): string {
  const tokens = input
    .normalize('NFKC')
    .replaceAll('’', "'")
    .match(/[\p{L}\p{N}]+(?:['-][\p{L}\p{N}]+)*/gu);

  return (tokens ?? []).slice(0, 8).join(' ').slice(0, 80).trim();
}

export function buildWikipediaSearchUrl(topic: string): URL {
  const normalizedTopic = normalizeTopic(topic);

  if (!normalizedTopic) {
    throw new RangeError('Enter a topic containing at least one letter or number.');
  }

  const url = new URL(API_PATH, API_ORIGIN);
  url.search = new URLSearchParams({
    action: 'query',
    generator: 'search',
    gsrsearch: normalizedTopic,
    gsrnamespace: '0',
    gsrlimit: String(MAX_SEARCH_RESULTS),
    prop: 'extracts|info|pageprops',
    exintro: '1',
    explaintext: '1',
    inprop: 'url',
    ppprop: 'disambiguation',
    redirects: '1',
    format: 'json',
    formatversion: '2',
    origin: '*',
  }).toString();

  return url;
}

export class WikipediaParagraphSource implements ParagraphSource {
  constructor(private readonly fetcher: Fetcher = globalThis.fetch.bind(globalThis)) {}

  async search(
    topic: string,
    options: ParagraphSearchOptions = {},
  ): Promise<ParagraphSearchResult> {
    const count = Math.min(Math.max(Math.trunc(options.count ?? 12), 1), 24);

    try {
      const response = await this.fetcher(buildWikipediaSearchUrl(topic), {
        headers: { Accept: 'application/json' },
        signal: options.signal,
      });

      if (!response.ok) {
        throw new ParagraphSourceError(`Wikipedia returned HTTP ${response.status}.`);
      }

      const payload = parsePayload(await response.json());
      const paragraphs = payload.query.pages
        .filter((page) => !page.pageprops || !('disambiguation' in page.pageprops))
        .flatMap((page) => paragraphsFromPage(page))
        .filter((paragraph) => isSuitableParagraph(paragraph.text));

      return { paragraphs: deduplicateParagraphs(paragraphs).slice(0, count) };
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') throw error;
      if (error instanceof ParagraphSourceError) throw error;
      throw new ParagraphSourceError('Unable to load paragraphs from Wikipedia.', error);
    }
  }
}

function parsePayload(value: unknown): WikipediaPayload {
  if (!isRecord(value) || !isRecord(value.query) || !Array.isArray(value.query.pages)) {
    throw new ParagraphSourceError('Wikipedia returned an unexpected response.');
  }

  return {
    query: {
      pages: value.query.pages.filter(isWikipediaPage),
    },
  };
}

function isWikipediaPage(value: unknown): value is WikipediaPage {
  return (
    isRecord(value) &&
    Number.isInteger(value.pageid) &&
    typeof value.title === 'string' &&
    typeof value.extract === 'string' &&
    (value.canonicalurl === undefined || typeof value.canonicalurl === 'string') &&
    (value.pageprops === undefined || isRecord(value.pageprops))
  );
}

function paragraphsFromPage(page: WikipediaPage): ParagraphRecord[] {
  return page.extract
    .split(/\n+/u)
    .map((text) => text.replace(/\s+/gu, ' ').trim())
    .filter(Boolean)
    .map((text, index) => ({
      id: `${page.pageid}-${index}`,
      pageId: page.pageid,
      title: page.title,
      text,
      url: safeArticleUrl(page.canonicalurl, page.pageid),
      license: LICENSE,
    }));
}

function safeArticleUrl(value: string | undefined, pageId: number): string {
  if (value) {
    try {
      const url = new URL(value);
      if (url.origin === API_ORIGIN && url.protocol === 'https:') return url.toString();
    } catch {
      // Fall through to Wikipedia's stable page-id URL.
    }
  }

  return `${API_ORIGIN}/?curid=${pageId}`;
}

function deduplicateParagraphs(paragraphs: ParagraphRecord[]): ParagraphRecord[] {
  const unique = new Map<string, ParagraphRecord>();

  paragraphs.forEach((paragraph) => {
    const key = paragraph.text.toLocaleLowerCase('en');
    if (!unique.has(key)) unique.set(key, paragraph);
  });

  return [...unique.values()];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}
