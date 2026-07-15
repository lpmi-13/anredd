export const ARTICLES = ['a', 'an', 'the'] as const;

export type Article = (typeof ARTICLES)[number];

export interface ParagraphRecord {
  id: string;
  pageId: number;
  title: string;
  text: string;
  url: string;
  license: string;
}

export interface ArticleMatch {
  answer: Article;
  surface: string;
  start: number;
  end: number;
}

export interface ArticleGap {
  answer: Article;
  answerSurface: string;
}

export interface ParagraphExercise {
  paragraph: ParagraphRecord;
  segments: string[];
  gaps: ArticleGap[];
}

export interface HardModeWord {
  prefix: string;
  text: string;
  articleFreeText: string;
  answer: Article | null;
  capitalizeArticle: boolean;
}

export interface HardModeExercise {
  words: HardModeWord[];
  trailing: string;
  answerCount: number;
}

export interface SelectParagraphOptions {
  previousId?: string | null;
  random?: () => number;
}

const ARTICLE_PATTERN = /\b(a|an|the)\b/gi;
const WORD_PATTERN = /[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu;
const MIN_WORDS = 45;
const MAX_WORDS = 190;
const MIN_GAPS = 3;
const MAX_GAPS = 18;

export function findArticleMatches(text: string): ArticleMatch[] {
  return Array.from(text.matchAll(ARTICLE_PATTERN), (match) => {
    const surface = match[0];
    const start = match.index;

    return {
      answer: surface.toLocaleLowerCase('en') as Article,
      surface,
      start,
      end: start + surface.length,
    };
  });
}

export function countWords(text: string): number {
  return text.trim().split(/\s+/u).filter(Boolean).length;
}

export function getHintAllowance(gapCount: number): number {
  const normalizedCount = Math.max(0, Math.trunc(gapCount));
  if (normalizedCount === 0) return 0;
  return Math.min(3, Math.max(1, Math.ceil(normalizedCount / 6)));
}

export function isSuitableParagraph(text: string): boolean {
  const wordCount = countWords(text);
  const gapCount = findArticleMatches(text).length;

  return (
    wordCount >= MIN_WORDS &&
    wordCount <= MAX_WORDS &&
    gapCount >= MIN_GAPS &&
    gapCount <= MAX_GAPS &&
    canCreateHardModeExercise(text) &&
    !/(?:https?:\/\/|www\.)/iu.test(text)
  );
}

export function createParagraphExercise(paragraph: ParagraphRecord): ParagraphExercise {
  const matches = findArticleMatches(paragraph.text);

  if (matches.length === 0) {
    throw new Error(`Paragraph ${paragraph.id} does not contain an article.`);
  }

  const segments: string[] = [];
  let cursor = 0;

  matches.forEach((match) => {
    segments.push(paragraph.text.slice(cursor, match.start));
    cursor = match.end;
  });
  segments.push(paragraph.text.slice(cursor));

  return {
    paragraph,
    segments,
    gaps: matches.map((match) => ({
      answer: match.answer,
      answerSurface: match.surface,
    })),
  };
}

export function createHardModeExercise(paragraph: ParagraphRecord): HardModeExercise {
  const exercise = buildHardModeExercise(paragraph.text);
  if (!exercise) {
    throw new Error(`Paragraph ${paragraph.id} cannot be used in hard mode.`);
  }
  return exercise;
}

export function selectParagraphExercise(
  paragraphs: ParagraphRecord[],
  options: SelectParagraphOptions = {},
): ParagraphExercise | null {
  const { previousId = null, random = Math.random } = options;
  const seen = new Set<string>();
  const suitable = paragraphs.filter((paragraph) => {
    const key = paragraph.text.toLocaleLowerCase('en');
    if (seen.has(key) || !isSuitableParagraph(paragraph.text)) return false;
    seen.add(key);
    return true;
  });

  const available =
    suitable.length > 1 && previousId
      ? suitable.filter((paragraph) => paragraph.id !== previousId)
      : suitable;
  if (available.length === 0) return null;

  const index = Math.min(
    Math.max(Math.floor(random() * available.length), 0),
    available.length - 1,
  );
  const selected = available[index];

  return selected ? createParagraphExercise(selected) : null;
}

export function formatArticleForGap(article: Article, answerSurface: string): string {
  return answerSurface[0] === answerSurface[0]?.toLocaleUpperCase('en')
    ? `${article[0]?.toLocaleUpperCase('en')}${article.slice(1)}`
    : article;
}

export function formatArticleForHardWord(article: Article, word: HardModeWord): string {
  return word.capitalizeArticle
    ? `${article[0]?.toLocaleUpperCase('en')}${article.slice(1)}`
    : article;
}

interface WordMatch {
  surface: string;
  start: number;
  end: number;
}

function canCreateHardModeExercise(text: string): boolean {
  return buildHardModeExercise(text) !== null;
}

function buildHardModeExercise(text: string): HardModeExercise | null {
  const articleMatches = findArticleMatches(text);
  if (articleMatches.length === 0) return null;

  const articleStarts = new Set(articleMatches.map((match) => match.start));
  const contentWords = findWordMatches(text).filter((word) => !articleStarts.has(word.start));
  const answerByWordIndex = new Map<number, ArticleMatch>();

  for (const article of articleMatches) {
    const wordIndex = contentWords.findIndex((word) => word.start >= article.end);
    if (wordIndex < 0 || answerByWordIndex.has(wordIndex)) return null;
    answerByWordIndex.set(wordIndex, article);
  }

  const articleFreeText = normalizeArticleFreeText(removeMatches(text, articleMatches));
  const articleFreeWords = findWordMatches(articleFreeText);
  if (articleFreeWords.length !== contentWords.length || articleFreeWords.length === 0) return null;

  let cursor = 0;
  const words = articleFreeWords.map((word, index): HardModeWord => {
    const prefix = articleFreeText.slice(cursor, word.start);
    const answer = answerByWordIndex.get(index);
    const capitalizeArticle =
      (answer !== undefined && answer.surface[0] === answer.surface[0]?.toLocaleUpperCase('en')) ||
      index === 0 ||
      /[.!?]\s*[“‘"'([{]*$/u.test(prefix);
    cursor = word.end;

    return {
      prefix,
      text: word.surface,
      articleFreeText:
        answer && capitalizeArticle ? capitalizeFirstLetter(word.surface) : word.surface,
      answer: answer?.answer ?? null,
      capitalizeArticle,
    };
  });

  return {
    words,
    trailing: articleFreeText.slice(cursor),
    answerCount: articleMatches.length,
  };
}

function findWordMatches(text: string): WordMatch[] {
  return Array.from(text.matchAll(WORD_PATTERN), (match) => ({
    surface: match[0],
    start: match.index,
    end: match.index + match[0].length,
  }));
}

function removeMatches(text: string, matches: ArticleMatch[]): string {
  const segments: string[] = [];
  let cursor = 0;

  matches.forEach((match) => {
    segments.push(text.slice(cursor, match.start));
    cursor = match.end;
  });
  segments.push(text.slice(cursor));
  return segments.join('');
}

function normalizeArticleFreeText(text: string): string {
  return text
    .replace(/\s+/gu, ' ')
    .trim()
    .replace(/\s+([,.;:!?%)\]}”’])/gu, '$1')
    .replace(/([([{“‘])\s+/gu, '$1');
}

function capitalizeFirstLetter(text: string): string {
  return `${text[0]?.toLocaleUpperCase('en')}${text.slice(1)}`;
}
