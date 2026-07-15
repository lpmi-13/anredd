# A(n)Redd

A(n)Redd is a static English-learning app for practicing the articles **a**, **an**, and
**the** in context. A learner searches for a topic, reads a complete paragraph, restores every
missing article inline, and checks their work without leaving the reading flow.

The original project used an Express server to retrieve long responses from Reddit's
`r/WritingPrompts` community. Reddit's anonymous JSON endpoint is no longer reliable for a
browser-only application, so this version searches attributed introductory paragraphs through the
public [Wikipedia API](https://www.mediawiki.org/wiki/API:Main_page). The name still fits the goal:
read more, and notice the small words that shape English.

## Stack

- Node.js 24.17.0 LTS and npm 12.0.1
- Vite 8 and TypeScript 7
- Vitest for unit tests
- Playwright CLI with axe-core for desktop, mobile, security, and accessibility flows
- Biome for linting and formatting

There are no runtime npm dependencies, API credentials, server processes, or Netlify Functions.

## Development

Install the Node version declared in `.nvmrc`, then run:

```sh
npm ci
npm run dev
```

Useful commands:

```sh
npm run lint       # static analysis
npm test           # unit tests
npm run test:e2e   # Playwright tests using installed Chrome
npm run build      # type-check and create dist/
npm run check      # lint, unit tests, build, and formatting
```

## Paragraph selection

`WikipediaParagraphSource` searches English Wikipedia's stable Action API for up to ten relevant
article introductions. It requests plain text, excludes disambiguation pages, validates every
response field, accepts source links only from `en.wikipedia.org`, and renders all remote content
through safe DOM text nodes.

The client separates extracts into real paragraphs and keeps blocks with:

- 45–190 words, so the exercise has meaningful context without becoming unwieldy
- 3–18 standalone instances of **a**, **an**, or **the**
- no embedded web addresses

The app offers two practice modes:

- **Guided** displays an inline replacement menu at every missing article.
- **Hard** removes the articles and closes up the text so no gap or unusual spacing reveals their
  locations. Every remaining word is an equal insertion target: the learner clicks the word an
  article should come before, then chooses the article in a separate tray. Inserted articles stay
  attached to that word across line wraps. Sentence case is adjusted while a sentence-opening
  article is absent so capitalization does not reveal its location. A compact keyboard navigator
  provides the same operation without turning a long paragraph into dozens of tab stops. Depending
  on the number of answers, one to three hints can highlight a target word without revealing its
  article. The instructions and progress score show the total number of articles to place, so the
  learner knows when to stop searching without being shown where those articles belong.

Correct answers lock in; incorrect choices remain editable and are never automatically revealed.
Another-paragraph mode rotates through the current result set without immediately repeating the
same block. The latest successful topic is cached locally for seven days so practice can survive a
temporary API outage.

## Attribution

Each exercise links to its source Wikipedia article and the CC BY-SA 4.0 license, and states that the
paragraph was adapted by removing articles. Keep that attribution behavior if the content source or
exercise presentation changes.

## Netlify

`netlify.toml` configures:

- build command: `npm run build`
- publish directory: `dist`
- an SPA fallback to `index.html`
- exact Node and npm versions
- a restrictive Content Security Policy and common security headers
- immutable caching for hashed Vite assets

Connect this repository to a Netlify project and deploy. No environment variables are required.

## Project layout

```text
src/api/       Wikipedia and replaceable paragraph-source boundary
src/data/      local fallback cache
src/domain/    article matching and paragraph exercise creation
src/ui/        application state and safe DOM rendering
tests/         Vitest unit tests
e2e/           Playwright browser and accessibility tests
static/        files copied directly into the production build
```
