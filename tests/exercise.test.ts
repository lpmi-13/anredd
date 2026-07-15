import { describe, expect, it } from 'vitest';
import {
  countWords,
  createHardModeExercise,
  createParagraphExercise,
  findArticleMatches,
  formatArticleForGap,
  formatArticleForHardWord,
  getHintAllowance,
  isSuitableParagraph,
  selectParagraphExercise,
  type ParagraphRecord,
} from '../src/domain/exercise';

const suitableText =
  'The ocean is a vast body of salt water that covers most of the Earth. An ocean shapes the climate, supports a remarkable range of life, and connects distant communities. For a curious reader, the movement of waves offers an everyday glimpse of the forces that influence the whole planet.';

function paragraph(id: string, text = suitableText): ParagraphRecord {
  return {
    id,
    pageId: Number.parseInt(id, 10),
    title: `Source ${id}`,
    text,
    url: `https://en.wikipedia.org/?curid=${id}`,
    license: 'CC BY-SA 4.0',
  };
}

describe('article matching', () => {
  it('finds every standalone article with its original casing', () => {
    expect(findArticleMatches('The artist bought an easel and a brush.')).toEqual([
      { answer: 'the', surface: 'The', start: 0, end: 3 },
      { answer: 'an', surface: 'an', start: 18, end: 20 },
      { answer: 'a', surface: 'a', start: 31, end: 32 },
    ]);
  });

  it('does not match articles inside other words', () => {
    expect(findArticleMatches('Another theatre has reopened.')).toEqual([]);
    expect(findArticleMatches('A theatre has reopened.')).toHaveLength(1);
  });

  it('handles articles beside punctuation', () => {
    expect(
      findArticleMatches('She said, “an apple,” and left.').map(({ answer }) => answer),
    ).toEqual(['an']);
  });
});

describe('paragraph exercises', () => {
  it('hides every article while preserving the complete surrounding paragraph', () => {
    const source = paragraph('1');
    const exercise = createParagraphExercise(source);
    const reconstructed = exercise.segments.reduce(
      (text, segment, index) => `${text}${segment}${exercise.gaps[index]?.answerSurface ?? ''}`,
      '',
    );

    expect(exercise.gaps.map(({ answer }) => answer)).toEqual(
      findArticleMatches(suitableText).map(({ answer }) => answer),
    );
    expect(reconstructed).toBe(suitableText);
  });

  it('requires a substantial paragraph with a manageable number of gaps', () => {
    expect(countWords(suitableText)).toBeGreaterThanOrEqual(45);
    expect(isSuitableParagraph(suitableText)).toBe(true);
    expect(isSuitableParagraph('The cat sat on a mat.')).toBe(false);
    expect(isSuitableParagraph(`The ${'word '.repeat(200)}`)).toBe(false);
  });

  it('rejects a paragraph without an article', () => {
    expect(() =>
      createParagraphExercise(paragraph('2', 'Nothing useful is missing here.')),
    ).toThrow('does not contain an article');
  });

  it('selects another suitable paragraph and deduplicates identical text', () => {
    const secondText = suitableText.replace('ocean', 'forest').replace('salt water', 'woodland');
    const selected = selectParagraphExercise(
      [paragraph('1'), paragraph('2'), paragraph('3', secondText)],
      { previousId: '1', random: () => 0 },
    );

    expect(selected?.paragraph.id).toBe('3');
  });

  it('preserves sentence-start capitalization in a replacement', () => {
    expect(formatArticleForGap('the', 'The')).toBe('The');
    expect(formatArticleForGap('an', 'A')).toBe('An');
    expect(formatArticleForGap('a', 'an')).toBe('a');
  });

  it('limits hard-mode hints according to the number of gaps', () => {
    expect(getHintAllowance(0)).toBe(0);
    expect(getHintAllowance(3)).toBe(1);
    expect(getHintAllowance(7)).toBe(2);
    expect(getHintAllowance(18)).toBe(3);
    expect(getHintAllowance(99)).toBe(3);
  });

  it('builds clue-free hard mode text with one target for every remaining word', () => {
    const exercise = createHardModeExercise(paragraph('1'));
    const renderedText =
      exercise.words.map((word) => `${word.prefix}${word.articleFreeText}`).join('') +
      exercise.trailing;

    expect(exercise.answerCount).toBe(findArticleMatches(suitableText).length);
    expect(renderedText).toMatch(/^Ocean\b/u);
    expect(renderedText).not.toMatch(/\b(?:a|an|the)\b/iu);
    expect(renderedText).not.toContain('  ');
    expect(exercise.words.filter((word) => word.answer)).toHaveLength(exercise.answerCount);
    expect(exercise.words.slice(0, 2)).toMatchObject([
      {
        prefix: '',
        text: 'ocean',
        articleFreeText: 'Ocean',
        answer: 'the',
        capitalizeArticle: true,
      },
      {
        prefix: ' ',
        text: 'is',
        articleFreeText: 'is',
        answer: null,
        capitalizeArticle: false,
      },
    ]);
    expect(exercise.words.find((word) => word.text === 'vast')).toMatchObject({ answer: 'a' });
    const secondWord = exercise.words[1];
    if (!secondWord) throw new Error('Expected a second hard-mode word.');
    expect(formatArticleForHardWord('a', secondWord)).toBe('a');
  });

  it('anchors an article to its following word across sentence and quotation boundaries', () => {
    const exercise = createHardModeExercise(paragraph('2', 'The owl said, “An apple is a treat.”'));
    const owl = exercise.words.find((word) => word.text === 'owl');
    const apple = exercise.words.find((word) => word.text === 'apple');
    const treat = exercise.words.find((word) => word.text === 'treat');

    expect(owl).toMatchObject({
      prefix: '',
      articleFreeText: 'Owl',
      answer: 'the',
      capitalizeArticle: true,
    });
    expect(apple).toMatchObject({
      prefix: ', “',
      articleFreeText: 'Apple',
      answer: 'an',
      capitalizeArticle: true,
    });
    expect(treat).toMatchObject({ answer: 'a', capitalizeArticle: false });
    expect(apple && formatArticleForHardWord('an', apple)).toBe('An');
  });

  it('rejects ambiguous hard-mode text when two articles map to the same word', () => {
    expect(() => createHardModeExercise(paragraph('3', 'The a cat watched the road.'))).toThrow(
      'cannot be used in hard mode',
    );
  });
});
