import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

const oceanParagraph =
  'The ocean is a vast body of salt water that covers most of the Earth. An ocean shapes the climate, supports a remarkable range of life, and connects distant communities. For a curious reader, the movement of waves offers an everyday glimpse of the forces that influence the whole planet.';

const cinemaParagraph =
  'A film is a work of visual art that uses moving images to communicate an idea, a story, or an atmosphere. The earliest films were short and silent, but the medium developed into an international art form. Today, a cinema can offer the audience a shared experience of the same story.';

const ARTICLE_PATTERN = /\b(a|an|the)\b/gi;
const WORD_PATTERN = /[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu;

interface HardAnswer {
  article: string;
  capitalizeWord: boolean;
  wordIndex: number;
}

function wikipediaPayload(paragraphs = [oceanParagraph]): Record<string, unknown> {
  return {
    batchcomplete: true,
    query: {
      pages: paragraphs.map((extract, index) => ({
        pageid: 101 + index,
        title: index === 0 ? 'Ocean' : 'Cinema',
        extract,
        canonicalurl:
          index === 0
            ? 'https://en.wikipedia.org/wiki/Ocean'
            : 'https://en.wikipedia.org/wiki/Cinema',
      })),
    },
  };
}

async function mockWikipedia(page: Page, paragraphs = [oceanParagraph]): Promise<void> {
  await page.route('https://en.wikipedia.org/w/api.php?**', async (route) => {
    await route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify(wikipediaPayload(paragraphs)),
    });
  });
}

function answersFor(text: string): string[] {
  return Array.from(text.matchAll(ARTICLE_PATTERN), (match) => match[0].toLowerCase());
}

async function chooseAnswers(page: Page, answers: string[]): Promise<void> {
  for (const [index, answer] of answers.entries()) {
    await page.locator('.article-gap').nth(index).selectOption(answer);
  }
}

function hardAnswersFor(text: string): HardAnswer[] {
  const articles = Array.from(text.matchAll(ARTICLE_PATTERN), (match) => ({
    article: match[0].toLowerCase(),
    capitalizeWord: match[0][0] === match[0][0]?.toUpperCase(),
    start: match.index,
    end: match.index + match[0].length,
  }));
  const articleStarts = new Set(articles.map((article) => article.start));
  const contentWords = Array.from(text.matchAll(WORD_PATTERN), (match) => ({
    start: match.index,
  })).filter((word) => !articleStarts.has(word.start));

  return articles.map((article) => {
    const wordIndex = contentWords.findIndex((word) => word.start >= article.end);
    if (wordIndex < 0) throw new Error('Test paragraph has an article without a following word.');
    return {
      article: article.article,
      capitalizeWord: article.capitalizeWord || wordIndex === 0,
      wordIndex,
    };
  });
}

function hardTextFor(text: string): string {
  const articleFreeText = text
    .replace(ARTICLE_PATTERN, '')
    .replace(/\s+/gu, ' ')
    .trim()
    .replace(/\s+([,.;:!?%)\]}”’])/gu, '$1')
    .replace(/([([{“‘])\s+/gu, '$1');
  const capitalizedWordIndexes = new Set(
    hardAnswersFor(text)
      .filter((answer) => answer.capitalizeWord)
      .map((answer) => answer.wordIndex),
  );
  const words = Array.from(articleFreeText.matchAll(WORD_PATTERN));
  let cursor = 0;

  return (
    words.reduce((result, word, index) => {
      const start = word.index;
      const surface = word[0];
      const displayedSurface = capitalizedWordIndexes.has(index)
        ? `${surface[0]?.toUpperCase()}${surface.slice(1)}`
        : surface;
      const next = `${result}${articleFreeText.slice(cursor, start)}${displayedSurface}`;
      cursor = start + surface.length;
      return next;
    }, '') + articleFreeText.slice(cursor)
  );
}

async function chooseHardAnswers(page: Page, answers: HardAnswer[]): Promise<void> {
  for (const { article, wordIndex } of answers) {
    await page.locator(`.hard-word[data-word-index="${wordIndex}"]`).click();
    await page
      .locator('#hard-choice-panel')
      .getByRole('button', { name: article, exact: true })
      .click();
  }
}

test.beforeEach(async ({ page }) => {
  await mockWikipedia(page);
  await page.goto('/');
});

test('exposes complete social preview metadata', async ({ page }) => {
  await expect(page.locator('link[rel="icon"]')).toHaveAttribute('href', '/favicon.svg?v=2');
  await expect(page.locator('.brand-mark')).toHaveCount(0);
  await expect(page.locator('.site-header .brand')).toHaveText('A(n)Redd');
  await expect(page.locator('.footer-brand')).toHaveText('A(n)Redd');
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
    'href',
    'https://anredd.netlify.app/',
  );
  await expect(page.locator('meta[property="og:type"]')).toHaveAttribute('content', 'website');
  await expect(page.locator('meta[property="og:title"]')).toHaveAttribute(
    'content',
    'A(n)Redd — Read more. Notice more.',
  );
  await expect(page.locator('meta[property="og:image"]')).toHaveAttribute(
    'content',
    'https://anredd.netlify.app/social-preview.png',
  );
  await expect(page.locator('meta[property="og:image:width"]')).toHaveAttribute('content', '1200');
  await expect(page.locator('meta[property="og:image:height"]')).toHaveAttribute('content', '630');
  await expect(page.locator('meta[name="twitter:card"]')).toHaveAttribute(
    'content',
    'summary_large_image',
  );
  await expect(page.locator('meta[name="twitter:image:alt"]')).toHaveAttribute(
    'content',
    'A(n)Redd paragraph practice: Read more. Notice more.',
  );
});

test('completes an attributed whole-paragraph exercise', async ({ page }) => {
  await page.getByLabel('What would you like to read about?').fill('oceans');
  await page.getByRole('button', { name: 'Find a paragraph' }).click();

  const answers = answersFor(oceanParagraph);
  await expect(page.getByRole('heading', { name: 'A paragraph about oceans' })).toBeVisible();
  await expect(page.locator('.article-gap')).toHaveCount(answers.length);
  await expect(page.getByText('“Ocean” on Wikipedia')).toHaveAttribute(
    'href',
    'https://en.wikipedia.org/wiki/Ocean',
  );
  await expect(page.getByText('CC BY-SA 4.0')).toHaveAttribute(
    'href',
    'https://creativecommons.org/licenses/by-sa/4.0/',
  );

  await chooseAnswers(page, answers);
  await page.getByRole('button', { name: 'Check the paragraph' }).click();

  await expect(page.getByText(`${answers.length} / ${answers.length} correct`)).toBeVisible();
  await expect(
    page.getByText('Perfect paragraph — every article matches the original text.'),
  ).toBeVisible();
  await expect(page.locator('.article-gap:disabled')).toHaveCount(answers.length);
  await expect(page).toHaveURL(/\?topic=oceans$/);
});

test('requires every answer and supports correction without revealing it', async ({ page }) => {
  await page.getByRole('button', { name: 'oceans', exact: true }).click();
  const answers = answersFor(oceanParagraph);
  await expect(page.locator('.article-gap')).toHaveCount(answers.length);

  await page.locator('.article-gap').first().selectOption('a');
  await page.getByRole('button', { name: 'Check the paragraph' }).click();
  await expect(page.getByText('Restore every missing article before checking')).toBeVisible();

  await chooseAnswers(
    page,
    answers.map(() => 'a'),
  );
  await page.getByRole('button', { name: 'Check the paragraph' }).click();
  await expect(page.locator('.article-gap[aria-invalid="true"]')).not.toHaveCount(0);
  await expect(page.getByText(/correct\. Revisit the red choices/)).toBeVisible();

  for (const [index, answer] of answers.entries()) {
    const gap = page.locator(`.article-gap[data-gap-index="${index}"]`);
    if (await gap.isEnabled()) await gap.selectOption(answer);
  }
  await page.getByRole('button', { name: 'Check the paragraph' }).click();
  await expect(page.getByText(`${answers.length} / ${answers.length} correct`)).toBeVisible();
});

test('rotates to another complete paragraph from the same search', async ({ page }) => {
  await page.unroute('https://en.wikipedia.org/w/api.php?**');
  await mockWikipedia(page, [oceanParagraph, cinemaParagraph]);

  await page.getByRole('button', { name: 'oceans', exact: true }).click();
  const firstTitle = await page.locator('#source-title').textContent();
  await page.getByRole('button', { name: 'Try another paragraph' }).click();

  await expect.poll(() => page.locator('#source-title').textContent()).not.toBe(firstTitle);
  await expect(page.locator('.article-gap')).toHaveCount(
    firstTitle === 'Ocean' ? answersFor(cinemaParagraph).length : answersFor(oceanParagraph).length,
  );
});

test('renders API text as text rather than executable markup', async ({ page }) => {
  const unsafeParagraph = `<img src=x onerror="document.body.dataset.pwned=1"> ${oceanParagraph}`;
  await page.unroute('https://en.wikipedia.org/w/api.php?**');
  await mockWikipedia(page, [unsafeParagraph]);

  await page.getByRole('button', { name: 'oceans', exact: true }).click();

  await expect(page.locator('#exercise-paragraph')).toContainText('<img src=x onerror=');
  await expect(page.locator('#exercise-paragraph img')).toHaveCount(0);
  await expect(page.locator('body')).not.toHaveAttribute('data-pwned', '1');
});

test('gives useful feedback when no suitable paragraph is returned', async ({ page }) => {
  await page.unroute('https://en.wikipedia.org/w/api.php?**');
  await page.route('https://en.wikipedia.org/w/api.php?**', async (route) => {
    await route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify({ query: { pages: [] } }),
    });
  });

  await page.getByRole('button', { name: 'oceans', exact: true }).click();

  await expect(
    page.getByText(/did not return a paragraph with enough article practice/),
  ).toBeVisible();
  await expect(page.locator('#exercise-section')).toBeHidden();
});

test('supports clue-free hard mode, arbitrary placement, keyboard use, and limited hints', async ({
  page,
}) => {
  const answers = hardAnswersFor(oceanParagraph);
  const hardText = hardTextFor(oceanParagraph);
  const wordCount = Array.from(hardText.matchAll(WORD_PATTERN)).length;
  const correctWordIndexes = new Set(answers.map((answer) => answer.wordIndex));
  const wrongWordIndex = Array.from({ length: wordCount }, (_, index) => index).find(
    (index) => !correctWordIndexes.has(index),
  );
  if (wrongWordIndex === undefined) throw new Error('Test paragraph needs a non-answer word.');
  const hintAllowance = Math.min(3, Math.max(1, Math.ceil(answers.length / 6)));

  await page.getByText('Hard', { exact: true }).click();
  await expect(page.getByRole('radio', { name: /Hard/ })).toBeChecked();
  await page.getByRole('button', { name: 'oceans', exact: true }).click();

  await expect(page.locator('.article-gap')).toHaveCount(0);
  await expect(page.locator('#exercise-paragraph button')).toHaveCount(0);
  await expect(page.locator('.hard-word')).toHaveCount(wordCount);
  await expect(page.locator('.hard-word-hint, .hard-word-active, .hard-word-cursor')).toHaveCount(
    0,
  );
  await expect(page.locator('#exercise-paragraph')).toHaveText(hardText);
  await expect(page.locator('#word-count')).toHaveText(`${wordCount} words · hard mode`);
  await expect(page.locator('#practice-help')).toHaveText(
    `This paragraph needs ${answers.length} articles. No locations are marked; click the word an article should come before.`,
  );
  await expect(page.getByText(`0 of ${answers.length} placed`, { exact: true })).toBeVisible();
  await expect(page.locator('#hard-position-button')).toHaveText('Start keyboard placement');
  await expect(page.locator('#previous-word')).toBeDisabled();
  await expect(page.locator('#next-word')).toBeDisabled();
  await expect(page.getByRole('button', { name: `Hint · ${hintAllowance} left` })).toBeVisible();
  await expect(page).toHaveURL(/\?topic=oceans&mode=hard$/);

  await page.locator(`.hard-word[data-word-index="${wrongWordIndex}"]`).click();
  await expect(page.locator('#hard-choice-panel')).toBeVisible();
  await page.locator('#hard-choice-panel').getByRole('button', { name: 'a', exact: true }).click();
  await expect(page.locator('.hard-placement')).toHaveCount(1);
  await expect(page.getByText(`1 of ${answers.length} placed`, { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Check the paragraph' }).click();
  await expect(page.locator('.hard-placement-incorrect')).toHaveCount(1);
  await expect(
    page.getByText(/red placements are wrong, and some articles are still missing/),
  ).toBeVisible();
  await page.locator('.hard-placement-incorrect').click();
  await page.getByRole('button', { name: 'Remove', exact: true }).click();
  await expect(page.locator('.hard-placement')).toHaveCount(0);

  const keyboardPosition = page.locator('#hard-position-button');
  await keyboardPosition.focus();
  await expect(page.locator('.hard-word-cursor')).toHaveCount(1);
  const firstPosition = await keyboardPosition.textContent();
  await keyboardPosition.press('ArrowRight');
  await expect.poll(() => keyboardPosition.textContent()).not.toBe(firstPosition);
  await keyboardPosition.press('Enter');
  await expect(page.locator('#hard-choice-panel')).toBeVisible();
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();

  await page.getByRole('button', { name: `Hint · ${hintAllowance} left` }).click();
  const hintedWord = page.locator('.hard-word-hint');
  await expect(hintedWord).toHaveCount(1);
  await expect(page.getByText(/try placing an article before/)).toBeVisible();
  const hintedIndex = Number(await hintedWord.getAttribute('data-word-index'));
  const hintedAnswer = answers.find((answer) => answer.wordIndex === hintedIndex);
  expect(hintedAnswer).toBeDefined();
  await hintedWord.click();
  await page
    .locator('#hard-choice-panel')
    .getByRole('button', { name: hintedAnswer?.article ?? '', exact: true })
    .click();

  await chooseHardAnswers(page, answers);
  await page.getByRole('button', { name: 'Check the paragraph' }).click();

  await expect(
    page.getByText(`${answers.length} correct · ${answers.length} of ${answers.length} placed`),
  ).toBeVisible();
  await expect(page.locator('.hard-word[data-word-index="0"]')).toHaveText('ocean');
  await expect(
    page.getByText('Perfect paragraph — every article matches the original text.'),
  ).toBeVisible();
  await expect(page.locator('.hard-placement-correct')).toHaveCount(answers.length);

  const accessibility = await new AxeBuilder({ page }).analyze();
  expect(accessibility.violations).toEqual([]);
});

test('has no automatically detectable accessibility violations', async ({ page }) => {
  await page.getByRole('button', { name: 'oceans', exact: true }).click();
  await expect(page.locator('.article-gap')).toHaveCount(answersFor(oceanParagraph).length);

  const results = await new AxeBuilder({ page }).analyze();
  expect(results.violations).toEqual([]);
});
