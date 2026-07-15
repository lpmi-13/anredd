import type { ParagraphSource } from '../api/paragraph-source';
import { normalizeTopic, WikipediaParagraphSource } from '../api/wikipedia';
import { ParagraphCache } from '../data/paragraph-cache';
import {
  ARTICLES,
  countWords,
  createHardModeExercise,
  formatArticleForGap,
  formatArticleForHardWord,
  getHintAllowance,
  selectParagraphExercise,
  type Article,
  type HardModeExercise,
  type ParagraphExercise,
  type ParagraphRecord,
} from '../domain/exercise';

type Grade = 'idle' | 'correct' | 'incorrect';
type PracticeMode = 'guided' | 'hard';
type StatusTone = 'neutral' | 'success' | 'error';

interface GapState {
  selection: Article | null;
  grade: Grade;
}

interface HardPlacementState {
  selection: Article;
  grade: Grade;
}

interface AppElements {
  form: HTMLFormElement;
  input: HTMLInputElement;
  modeInputs: NodeListOf<HTMLInputElement>;
  formError: HTMLElement;
  searchButton: HTMLButtonElement;
  globalStatus: HTMLElement;
  exerciseSection: HTMLElement;
  exerciseTopic: HTMLElement;
  practiceHelp: HTMLElement;
  readingCard: HTMLElement;
  sourceTitle: HTMLElement;
  wordCount: HTMLElement;
  exerciseParagraph: HTMLElement;
  hardNavigator: HTMLElement;
  previousWordButton: HTMLButtonElement;
  nextWordButton: HTMLButtonElement;
  hardPositionButton: HTMLButtonElement;
  hardPositionStatus: HTMLElement;
  hardChoicePanel: HTMLElement;
  hardChoiceCancel: HTMLButtonElement;
  hardChoiceRemove: HTMLButtonElement;
  readingSource: HTMLElement;
  scorePill: HTMLElement;
  checkButton: HTMLButtonElement;
  newParagraphButton: HTMLButtonElement;
  hintButton: HTMLButtonElement;
  changeTopicButton: HTMLButtonElement;
}

const CANDIDATE_COUNT = 18;
const REQUEST_TIMEOUT_MS = 12_000;
const LICENSE_URL = 'https://creativecommons.org/licenses/by-sa/4.0/';

export class AnreddApp {
  private readonly elements: AppElements;
  private readonly source: ParagraphSource;
  private readonly cache: ParagraphCache;
  private currentTopic = '';
  private candidates: ParagraphRecord[] = [];
  private exercise: ParagraphExercise | null = null;
  private hardExercise: HardModeExercise | null = null;
  private gaps: GapState[] = [];
  private hardPlacements = new Map<number, HardPlacementState>();
  private hintedHardWords = new Set<number>();
  private mode: PracticeMode = 'guided';
  private activeHardWord: number | null = null;
  private keyboardWordIndex = 0;
  private keyboardCursorVisible = false;
  private hintsRemaining = 0;
  private requestSequence = 0;
  private activeRequest: AbortController | null = null;

  constructor(
    source: ParagraphSource = new WikipediaParagraphSource(),
    cache: ParagraphCache = new ParagraphCache(),
    private readonly document: Document = globalThis.document,
  ) {
    this.source = source;
    this.cache = cache;
    this.elements = this.getElements();
  }

  mount(): void {
    this.elements.form.addEventListener('submit', (event) => {
      event.preventDefault();
      void this.startSearch(this.elements.input.value);
    });

    this.document.querySelectorAll<HTMLButtonElement>('[data-topic]').forEach((button) => {
      button.addEventListener('click', () => {
        const topic = button.dataset.topic ?? '';
        this.elements.input.value = topic;
        void this.startSearch(topic);
      });
    });

    this.elements.modeInputs.forEach((input) => {
      input.addEventListener('change', () => {
        if (input.checked && isPracticeMode(input.value)) this.setMode(input.value);
      });
    });

    this.elements.exerciseParagraph.addEventListener('change', (event) =>
      this.handleArticleChange(event),
    );
    this.elements.exerciseParagraph.addEventListener('click', (event) =>
      this.handleHardWordClick(event),
    );
    this.elements.hardChoicePanel.addEventListener('click', (event) =>
      this.handleHardChoice(event),
    );
    this.elements.hardChoiceCancel.addEventListener('click', () => this.closeHardChoicePanel());
    this.elements.hardChoiceRemove.addEventListener('click', () => this.removeHardPlacement());
    this.elements.previousWordButton.addEventListener('click', () => this.moveKeyboardCursor(-1));
    this.elements.nextWordButton.addEventListener('click', () => this.moveKeyboardCursor(1));
    this.elements.hardPositionButton.addEventListener('click', () =>
      this.openHardChoiceForWord(this.keyboardWordIndex),
    );
    this.elements.hardPositionButton.addEventListener('focus', () => {
      this.keyboardCursorVisible = true;
      this.renderParagraph();
      this.updateKeyboardNavigator(true);
    });
    this.elements.hardPositionButton.addEventListener('keydown', (event) =>
      this.handleKeyboardCursor(event),
    );
    this.elements.checkButton.addEventListener('click', () => this.checkAnswers());
    this.elements.newParagraphButton.addEventListener('click', () => this.showNextParagraph());
    this.elements.hintButton.addEventListener('click', () => this.useHint());
    this.elements.changeTopicButton.addEventListener('click', () => this.focusTopicInput());

    const searchParams = new URL(globalThis.location.href).searchParams;
    if (searchParams.get('mode') === 'hard') {
      this.mode = 'hard';
      this.elements.modeInputs.forEach((input) => {
        input.checked = input.value === 'hard';
      });
    }

    const initialTopic = searchParams.get('topic');
    if (initialTopic) {
      this.elements.input.value = initialTopic;
      void this.startSearch(initialTopic, false);
    }
  }

  private async startSearch(rawTopic: string, updateHistory = true): Promise<void> {
    const topic = normalizeTopic(rawTopic);

    if (!topic) {
      this.elements.formError.textContent = 'Enter a topic with at least one letter or number.';
      this.elements.input.setAttribute('aria-invalid', 'true');
      this.elements.input.focus();
      return;
    }

    this.elements.formError.textContent = '';
    this.elements.input.removeAttribute('aria-invalid');
    this.elements.input.value = topic;
    this.activeRequest?.abort();

    const requestId = ++this.requestSequence;
    const controller = new AbortController();
    this.activeRequest = controller;
    let timedOut = false;
    const timeout = globalThis.setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, REQUEST_TIMEOUT_MS);

    this.setLoading(true);
    this.showStatus(`Finding a complete paragraph about “${topic}”…`, 'neutral');

    try {
      const result = await this.source.search(topic, {
        count: CANDIDATE_COUNT,
        signal: controller.signal,
      });

      if (requestId !== this.requestSequence) return;

      if (!this.showParagraph(topic, result.paragraphs)) {
        this.hideExercise();
        this.showStatus(
          `Wikipedia did not return a paragraph with enough article practice for “${topic}”. Try a broader topic such as oceans, cinema, or history.`,
          'error',
        );
        return;
      }

      this.cache.save(topic, result.paragraphs);
      this.showStatus(
        this.mode === 'hard'
          ? `Hard mode is ready. Click the word an article should come before.`
          : `Your paragraph about “${topic}” is ready.`,
        'success',
      );
      if (updateHistory) this.updateTopicInUrl(topic);
    } catch (error) {
      if (requestId !== this.requestSequence) return;

      const cachedParagraphs = this.cache.load(topic);
      if (cachedParagraphs?.length && this.showParagraph(topic, cachedParagraphs)) {
        this.showStatus(
          'Wikipedia is temporarily unavailable, so this is your most recently saved paragraph.',
          'neutral',
        );
        return;
      }

      this.hideExercise();
      this.showStatus(
        timedOut
          ? 'The paragraph search took too long. Check your connection and try again.'
          : 'We could not reach Wikipedia just now. Please try again in a moment.',
        'error',
      );

      if (!(error instanceof DOMException && error.name === 'AbortError')) {
        console.error(error);
      }
    } finally {
      globalThis.clearTimeout(timeout);
      if (requestId === this.requestSequence) {
        this.activeRequest = null;
        this.setLoading(false);
      }
    }
  }

  private showParagraph(topic: string, paragraphs: ParagraphRecord[]): boolean {
    const previousId = this.currentTopic === topic ? this.exercise?.paragraph.id : null;
    const exercise = selectParagraphExercise(paragraphs, { previousId });
    if (!exercise) return false;

    this.currentTopic = topic;
    this.candidates = paragraphs;
    this.exercise = exercise;
    this.resetExerciseState();

    this.elements.exerciseTopic.textContent = topic;
    this.elements.exerciseSection.hidden = false;
    this.elements.checkButton.disabled = false;
    this.elements.sourceTitle.textContent = exercise.paragraph.title;
    this.updateExerciseMetadata();
    this.renderParagraph();
    this.renderAttribution();
    this.updateScore();

    globalThis.requestAnimationFrame(() => {
      this.elements.exerciseSection.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });

    return true;
  }

  private showNextParagraph(): void {
    if (!this.exercise) return;

    const previousId = this.exercise.paragraph.id;
    const next = selectParagraphExercise(this.candidates, { previousId });

    if (!next || next.paragraph.id === previousId) {
      this.showStatus(
        `This search found only one suitable paragraph about “${this.currentTopic}”. Try a broader topic for more variety.`,
        'neutral',
      );
      return;
    }

    this.exercise = next;
    this.resetExerciseState();
    this.elements.checkButton.disabled = false;
    this.elements.sourceTitle.textContent = next.paragraph.title;
    this.updateExerciseMetadata();
    this.renderParagraph();
    this.renderAttribution();
    this.updateScore();
    this.showStatus(`Here is another paragraph about “${this.currentTopic}”.`, 'success');
    this.elements.readingCard.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  private hideExercise(): void {
    this.exercise = null;
    this.hardExercise = null;
    this.gaps = [];
    this.hardPlacements.clear();
    this.hintedHardWords.clear();
    this.candidates = [];
    this.activeHardWord = null;
    this.keyboardCursorVisible = false;
    this.elements.hardPositionStatus.textContent = '';
    this.hintsRemaining = 0;
    this.elements.hardChoicePanel.hidden = true;
    this.elements.hardNavigator.hidden = true;
    this.elements.hintButton.hidden = true;
    this.elements.exerciseSection.hidden = true;
  }

  private resetExerciseState(): void {
    if (!this.exercise) return;

    this.gaps = this.exercise.gaps.map(() => ({
      selection: null,
      grade: 'idle',
    }));
    this.hardExercise = createHardModeExercise(this.exercise.paragraph);
    this.hardPlacements.clear();
    this.hintedHardWords.clear();
    this.activeHardWord = null;
    this.keyboardWordIndex = 0;
    this.keyboardCursorVisible = false;
    this.elements.hardPositionStatus.textContent = '';
    this.hintsRemaining =
      this.mode === 'hard' ? getHintAllowance(this.hardExercise.answerCount) : 0;
    this.elements.hardChoicePanel.hidden = true;
    this.elements.hardNavigator.hidden = this.mode !== 'hard';
    this.elements.readingCard.classList.toggle('reading-card-hard', this.mode === 'hard');
    this.elements.exerciseParagraph.classList.toggle(
      'exercise-paragraph-hard',
      this.mode === 'hard',
    );
    this.updateKeyboardNavigator();
    this.updateHintButton();
  }

  private updateExerciseMetadata(): void {
    if (!this.exercise) return;

    const wordCount =
      this.mode === 'hard'
        ? (this.hardExercise?.words.length ?? 0)
        : countWords(this.exercise.paragraph.text);
    const detail = this.mode === 'hard' ? 'hard mode' : `${this.exercise.gaps.length} visible gaps`;
    this.elements.wordCount.textContent = `${wordCount} words · ${detail}`;
    this.elements.practiceHelp.textContent =
      this.mode === 'hard'
        ? `This paragraph needs ${this.hardExercise?.answerCount ?? 0} articles. No locations are marked; click the word an article should come before.`
        : 'Use each inline menu to restore the original article, then check the paragraph.';
  }

  private renderParagraph(focusIndex?: number): void {
    if (!this.exercise) return;

    if (this.mode === 'hard') {
      this.renderHardParagraph();
    } else {
      this.renderGuidedParagraph();
    }

    const hasIncorrect =
      this.mode === 'hard'
        ? [...this.hardPlacements.values()].some((placement) => placement.grade === 'incorrect')
        : this.gaps.some((gap) => gap.grade === 'incorrect');
    const isComplete =
      this.mode === 'hard'
        ? this.isHardModeComplete()
        : this.gaps.length > 0 && this.gaps.every((gap) => gap.grade === 'correct');
    this.elements.readingCard.classList.toggle('reading-card-errors', hasIncorrect);
    this.elements.readingCard.classList.toggle('reading-card-complete', isComplete);

    if (focusIndex !== undefined && this.mode === 'guided') {
      this.elements.exerciseParagraph
        .querySelector<HTMLElement>(`[data-gap-index="${focusIndex}"]`)
        ?.focus({ preventScroll: true });
    }
  }

  private renderGuidedParagraph(): void {
    if (!this.exercise) return;

    const fragment = this.document.createDocumentFragment();

    this.exercise.gaps.forEach((_, index) => {
      fragment.append(this.document.createTextNode(this.exercise?.segments[index] ?? ''));

      const state = this.gaps[index];
      if (!state) return;
      fragment.append(this.createGuidedGapControl(state, index));
    });

    fragment.append(
      this.document.createTextNode(this.exercise.segments[this.exercise.segments.length - 1] ?? ''),
    );
    this.elements.exerciseParagraph.replaceChildren(fragment);
  }

  private renderHardParagraph(): void {
    if (!this.hardExercise) return;

    const fragment = this.document.createDocumentFragment();
    this.hardExercise.words.forEach((word, index) => {
      fragment.append(this.document.createTextNode(word.prefix));

      const unit = this.document.createElement('span');
      unit.className = 'hard-word-unit';

      const placement = this.hardPlacements.get(index);
      if (placement) unit.append(this.createHardPlacementControl(index, placement));

      const wordTarget = this.document.createElement('span');
      wordTarget.className = [
        'hard-word',
        this.hintedHardWords.has(index) ? 'hard-word-hint' : '',
        this.activeHardWord === index ? 'hard-word-active' : '',
        this.keyboardCursorVisible && this.keyboardWordIndex === index ? 'hard-word-cursor' : '',
        placement?.grade === 'correct' ? 'hard-word-locked' : '',
      ]
        .filter(Boolean)
        .join(' ');
      wordTarget.dataset.wordIndex = String(index);
      wordTarget.textContent = placement ? word.text : word.articleFreeText;
      unit.append(wordTarget);
      fragment.append(unit);
    });
    fragment.append(this.document.createTextNode(this.hardExercise.trailing));
    this.elements.exerciseParagraph.replaceChildren(fragment);
  }

  private createGuidedGapControl(state: GapState, index: number): HTMLSelectElement {
    const gap = this.exercise?.gaps[index];
    if (!gap) throw new Error(`Missing exercise gap ${index}.`);

    const select = this.document.createElement('select');
    select.className = `article-gap article-gap-${state.grade}`;
    select.dataset.gapIndex = String(index);
    select.setAttribute('aria-label', `Missing article ${index + 1} of ${this.gaps.length}`);
    select.disabled = state.grade === 'correct';
    if (state.grade === 'incorrect') select.setAttribute('aria-invalid', 'true');

    const placeholder = this.document.createElement('option');
    placeholder.value = '';
    placeholder.textContent = '···';
    placeholder.selected = state.selection === null;
    select.append(placeholder);

    ARTICLES.forEach((article) => {
      const option = this.document.createElement('option');
      option.value = article;
      option.textContent = formatArticleForGap(article, gap.answerSurface);
      option.selected = state.selection === article;
      select.append(option);
    });

    return select;
  }

  private createHardPlacementControl(index: number, state: HardPlacementState): HTMLButtonElement {
    const word = this.hardExercise?.words[index];
    if (!word) throw new Error(`Missing hard-mode word ${index}.`);
    const button = this.document.createElement('button');
    button.type = 'button';
    button.className = `hard-placement hard-placement-${state.grade}`;
    button.dataset.wordIndex = String(index);
    button.textContent = formatArticleForHardWord(state.selection, word);
    button.setAttribute(
      'aria-label',
      `Change article before ${word.text}, currently ${state.selection}`,
    );
    button.disabled = state.grade === 'correct';
    if (state.grade === 'incorrect') button.setAttribute('aria-invalid', 'true');

    return button;
  }

  private renderAttribution(): void {
    if (!this.exercise) return;

    const sourceLink = this.document.createElement('a');
    sourceLink.href = this.exercise.paragraph.url;
    sourceLink.target = '_blank';
    sourceLink.rel = 'external noopener';
    sourceLink.textContent = `“${this.exercise.paragraph.title}” on Wikipedia`;

    const licenseLink = this.document.createElement('a');
    licenseLink.href = LICENSE_URL;
    licenseLink.target = '_blank';
    licenseLink.rel = 'license external noopener';
    licenseLink.textContent = this.exercise.paragraph.license;

    this.elements.readingSource.replaceChildren(
      this.document.createTextNode('Adapted for article practice from '),
      sourceLink,
      this.document.createTextNode(' · '),
      licenseLink,
    );
  }

  private handleArticleChange(event: Event): void {
    const target = event.target;
    if (!(target instanceof HTMLSelectElement)) return;

    const index = Number(target.dataset.gapIndex);
    const state = this.gaps[index];
    if (!state || state.grade === 'correct') return;

    state.selection = isArticle(target.value) ? target.value : null;
    state.grade = 'idle';
    this.renderParagraph(index);
    this.updateScore();
  }

  private handleHardWordClick(event: Event): void {
    if (this.mode !== 'hard') return;

    const target = event.target;
    if (!(target instanceof Element)) return;

    const placement = target.closest<HTMLElement>('.hard-placement');
    const word = target.closest<HTMLElement>('.hard-word');
    const index = Number((placement ?? word)?.dataset.wordIndex);
    if (!Number.isInteger(index)) return;

    this.openHardChoiceForWord(index);
  }

  private openHardChoiceForWord(index: number): void {
    const word = this.hardExercise?.words[index];
    const placement = this.hardPlacements.get(index);
    if (!word || placement?.grade === 'correct') return;

    this.hintedHardWords.delete(index);
    this.activeHardWord = index;
    this.keyboardWordIndex = index;
    this.keyboardCursorVisible = true;
    this.elements.hardChoicePanel.hidden = false;
    this.elements.hardChoiceRemove.hidden = !placement;
    this.renderParagraph();
    this.updateKeyboardNavigator();
    this.updateHintButton();

    globalThis.requestAnimationFrame(() => {
      this.elements.hardChoicePanel
        .querySelector<HTMLButtonElement>('[data-hard-article]')
        ?.focus({ preventScroll: true });
    });
  }

  private handleHardChoice(event: Event): void {
    if (this.mode !== 'hard' || this.activeHardWord === null) return;

    const target = event.target;
    if (!(target instanceof Element)) return;

    const button = target.closest<HTMLButtonElement>('[data-hard-article]');
    const article = button?.dataset.hardArticle;
    if (!article || !isArticle(article)) return;

    const index = this.activeHardWord;
    if (!this.hardExercise?.words[index]) return;

    this.hardPlacements.set(index, { selection: article, grade: 'idle' });
    this.hintedHardWords.delete(index);
    this.activeHardWord = null;
    this.elements.hardChoicePanel.hidden = true;
    this.renderParagraph();
    this.updateScore();
    this.updateHintButton();
    this.elements.hardPositionButton.focus({ preventScroll: true });
  }

  private closeHardChoicePanel(): void {
    this.activeHardWord = null;
    this.elements.hardChoicePanel.hidden = true;
    this.renderParagraph();
    this.elements.hardPositionButton.focus({ preventScroll: true });
  }

  private removeHardPlacement(): void {
    if (this.activeHardWord === null) return;

    this.hardPlacements.delete(this.activeHardWord);
    this.activeHardWord = null;
    this.elements.hardChoicePanel.hidden = true;
    this.renderParagraph();
    this.updateScore();
    this.updateHintButton();
    this.elements.hardPositionButton.focus({ preventScroll: true });
  }

  private moveKeyboardCursor(offset: number): void {
    const wordCount = this.hardExercise?.words.length ?? 0;
    if (wordCount === 0) return;

    this.keyboardWordIndex = Math.min(Math.max(this.keyboardWordIndex + offset, 0), wordCount - 1);
    this.keyboardCursorVisible = true;
    this.activeHardWord = null;
    this.elements.hardChoicePanel.hidden = true;
    this.renderParagraph();
    this.updateKeyboardNavigator(true);
  }

  private handleKeyboardCursor(event: KeyboardEvent): void {
    if (event.key === 'ArrowLeft') {
      event.preventDefault();
      this.moveKeyboardCursor(-1);
    } else if (event.key === 'ArrowRight') {
      event.preventDefault();
      this.moveKeyboardCursor(1);
    } else if (event.key === 'Home') {
      event.preventDefault();
      this.moveKeyboardCursor(-this.keyboardWordIndex);
    } else if (event.key === 'End') {
      event.preventDefault();
      this.moveKeyboardCursor((this.hardExercise?.words.length ?? 1) - 1 - this.keyboardWordIndex);
    }
  }

  private updateKeyboardNavigator(announce = false): void {
    const words = this.hardExercise?.words ?? [];
    const word = words[this.keyboardWordIndex];
    this.elements.hardNavigator.hidden = this.mode !== 'hard' || words.length === 0;
    if (!word) return;

    this.elements.previousWordButton.disabled =
      !this.keyboardCursorVisible || this.keyboardWordIndex === 0;
    this.elements.nextWordButton.disabled =
      !this.keyboardCursorVisible || this.keyboardWordIndex === words.length - 1;
    if (!this.keyboardCursorVisible) {
      this.elements.hardPositionButton.textContent = 'Start keyboard placement';
      return;
    }

    const wordSurface = this.hardPlacements.has(this.keyboardWordIndex)
      ? word.text
      : word.articleFreeText;
    const description = `Place before “${wordSurface}” · word ${this.keyboardWordIndex + 1} of ${words.length}`;
    this.elements.hardPositionButton.textContent = description;
    if (announce) this.elements.hardPositionStatus.textContent = description;
  }

  private useHint(): void {
    if (this.mode !== 'hard' || this.hintsRemaining <= 0 || !this.hardExercise) return;

    const candidates = this.hardExercise.words.flatMap((word, index) =>
      word.answer && !this.hardPlacements.has(index) && !this.hintedHardWords.has(index)
        ? [index]
        : [],
    );
    const index = candidates[Math.floor(Math.random() * candidates.length)];
    const word = index === undefined ? undefined : this.hardExercise.words[index];
    if (index === undefined || !word) return;

    this.hintedHardWords.add(index);
    this.hintsRemaining -= 1;
    this.activeHardWord = null;
    this.keyboardWordIndex = index;
    this.keyboardCursorVisible = false;
    this.elements.hardChoicePanel.hidden = true;
    this.renderParagraph();
    this.updateKeyboardNavigator(true);
    this.updateHintButton();
    this.showStatus(
      `Hint used: try placing an article before “${word.articleFreeText}”. You still choose the article.`,
      'neutral',
    );
    this.elements.hardPositionButton.focus({ preventScroll: true });
  }

  private setMode(mode: PracticeMode): void {
    if (mode === this.mode) return;

    this.mode = mode;
    if (this.exercise) {
      this.resetExerciseState();
      this.elements.checkButton.disabled = false;
      this.updateExerciseMetadata();
      this.renderParagraph();
      this.updateScore();
      this.showStatus(
        mode === 'hard'
          ? 'Hard mode is on. No locations are marked; click the word an article should come before.'
          : 'Guided mode is on. Every missing article is visible again.',
        'neutral',
      );
    }

    if (this.currentTopic) this.updateTopicInUrl(this.currentTopic);
  }

  private checkAnswers(): void {
    if (!this.exercise) return;
    if (this.mode === 'hard') {
      this.checkHardModeAnswers();
      return;
    }

    const firstMissingIndex = this.gaps.findIndex((gap) => gap.selection === null);
    if (firstMissingIndex >= 0) {
      this.showStatus('Restore every missing article before checking the paragraph.', 'error');
      this.elements.exerciseParagraph
        .querySelector<HTMLSelectElement>(`[data-gap-index="${firstMissingIndex}"]`)
        ?.focus();
      return;
    }

    this.gaps.forEach((state, index) => {
      state.grade =
        state.selection === this.exercise?.gaps[index]?.answer ? 'correct' : 'incorrect';
    });
    this.renderParagraph();
    this.updateScore();

    const correct = this.countCorrect();
    if (correct === this.gaps.length) {
      this.elements.checkButton.disabled = true;
      this.showStatus('Perfect paragraph — every article matches the original text.', 'success');
    } else {
      this.showStatus(
        `${correct} of ${this.gaps.length} correct. Revisit the red choices and check again.`,
        'neutral',
      );
    }
  }

  private checkHardModeAnswers(): void {
    if (!this.hardExercise) return;

    this.hardPlacements.forEach((placement, index) => {
      placement.grade =
        placement.selection === this.hardExercise?.words[index]?.answer ? 'correct' : 'incorrect';
    });
    this.activeHardWord = null;
    this.elements.hardChoicePanel.hidden = true;
    this.renderParagraph();
    this.updateScore();
    this.updateHintButton();

    const correct = this.countHardModeCorrect();
    const incorrect = [...this.hardPlacements.values()].filter(
      (placement) => placement.grade === 'incorrect',
    ).length;
    const missing = this.hardExercise.words.some(
      (word, index) => word.answer && this.hardPlacements.get(index)?.grade !== 'correct',
    );

    if (!missing && incorrect === 0) {
      this.elements.checkButton.disabled = true;
      this.showStatus('Perfect paragraph — every article matches the original text.', 'success');
    } else if (incorrect > 0 && missing) {
      this.showStatus(
        `${correct} correct. Some red placements are wrong, and some articles are still missing.`,
        'neutral',
      );
    } else if (incorrect > 0) {
      this.showStatus(
        `${correct} correct. Remove or revise the red placements and check again.`,
        'neutral',
      );
    } else {
      this.showStatus(
        `${correct} correct. Some articles are still missing; read closely or use a hint.`,
        'neutral',
      );
      if (!this.elements.hintButton.disabled) this.elements.hintButton.focus();
    }
  }

  private updateScore(): void {
    if (this.mode === 'hard') {
      const correct = this.countHardModeCorrect();
      const placed = this.hardPlacements.size;
      const total = this.hardExercise?.answerCount ?? 0;
      const placementProgress = `${placed} of ${total} placed`;
      this.elements.scorePill.textContent =
        correct > 0 ? `${correct} correct · ${placementProgress}` : placementProgress;
      this.elements.scorePill.classList.toggle('score-complete', this.isHardModeComplete());
      return;
    }

    const correct = this.countCorrect();
    this.elements.scorePill.textContent = `${correct} / ${this.gaps.length} correct`;
    this.elements.scorePill.classList.toggle(
      'score-complete',
      this.gaps.length > 0 && correct === this.gaps.length,
    );
  }

  private countCorrect(): number {
    return this.gaps.filter((gap) => gap.grade === 'correct').length;
  }

  private countHardModeCorrect(): number {
    return [...this.hardPlacements.values()].filter((placement) => placement.grade === 'correct')
      .length;
  }

  private isHardModeComplete(): boolean {
    if (!this.hardExercise) return false;

    const allAnswersCorrect = this.hardExercise.words.every(
      (word, index) => !word.answer || this.hardPlacements.get(index)?.grade === 'correct',
    );
    const hasIncorrectPlacement = [...this.hardPlacements.values()].some(
      (placement) => placement.grade === 'incorrect',
    );
    return allAnswersCorrect && !hasIncorrectPlacement;
  }

  private setLoading(isLoading: boolean): void {
    this.elements.searchButton.disabled = isLoading;
    this.elements.newParagraphButton.disabled = isLoading;
    this.elements.searchButton.classList.toggle('is-loading', isLoading);
    const buttonLabel = this.elements.searchButton.querySelector('.button-label');
    if (buttonLabel) {
      buttonLabel.textContent = isLoading ? 'Finding a paragraph…' : 'Find a paragraph';
    }
    this.updateHintButton(isLoading);
  }

  private updateHintButton(isLoading = false): void {
    const availableHint =
      this.hardExercise?.words.some(
        (word, index) =>
          word.answer && !this.hardPlacements.has(index) && !this.hintedHardWords.has(index),
      ) ?? false;
    this.elements.hintButton.hidden = this.mode !== 'hard' || !this.exercise;
    this.elements.hintButton.disabled = isLoading || this.hintsRemaining === 0 || !availableHint;
    this.elements.hintButton.textContent =
      this.hintsRemaining > 0 ? `Hint · ${this.hintsRemaining} left` : 'No hints left';
  }

  private showStatus(message: string, tone: StatusTone): void {
    this.elements.globalStatus.hidden = false;
    this.elements.globalStatus.className = `status-banner status-${tone}`;
    this.elements.globalStatus.textContent = message;
  }

  private focusTopicInput(): void {
    this.elements.input.focus();
    this.elements.input.select();
    this.elements.input.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  private updateTopicInUrl(topic: string): void {
    const url = new URL(globalThis.location.href);
    url.searchParams.set('topic', topic);
    if (this.mode === 'hard') {
      url.searchParams.set('mode', 'hard');
    } else {
      url.searchParams.delete('mode');
    }
    globalThis.history.replaceState({}, '', url);
  }

  private getElements(): AppElements {
    const modeInputs = this.document.querySelectorAll<HTMLInputElement>('input[name="mode"]');
    if (modeInputs.length !== 2) throw new Error('Missing practice mode controls.');

    return {
      form: getRequiredElement(this.document, '#topic-form', HTMLFormElement),
      input: getRequiredElement(this.document, '#topic-input', HTMLInputElement),
      modeInputs,
      formError: getRequiredElement(this.document, '#topic-error', HTMLElement),
      searchButton: getRequiredElement(this.document, '#search-button', HTMLButtonElement),
      globalStatus: getRequiredElement(this.document, '#global-status', HTMLElement),
      exerciseSection: getRequiredElement(this.document, '#exercise-section', HTMLElement),
      exerciseTopic: getRequiredElement(this.document, '#exercise-topic', HTMLElement),
      practiceHelp: getRequiredElement(this.document, '#practice-help', HTMLElement),
      readingCard: getRequiredElement(this.document, '#reading-card', HTMLElement),
      sourceTitle: getRequiredElement(this.document, '#source-title', HTMLElement),
      wordCount: getRequiredElement(this.document, '#word-count', HTMLElement),
      exerciseParagraph: getRequiredElement(this.document, '#exercise-paragraph', HTMLElement),
      hardNavigator: getRequiredElement(this.document, '#hard-navigator', HTMLElement),
      previousWordButton: getRequiredElement(this.document, '#previous-word', HTMLButtonElement),
      nextWordButton: getRequiredElement(this.document, '#next-word', HTMLButtonElement),
      hardPositionButton: getRequiredElement(
        this.document,
        '#hard-position-button',
        HTMLButtonElement,
      ),
      hardPositionStatus: getRequiredElement(this.document, '#hard-position-status', HTMLElement),
      hardChoicePanel: getRequiredElement(this.document, '#hard-choice-panel', HTMLElement),
      hardChoiceCancel: getRequiredElement(this.document, '#hard-choice-cancel', HTMLButtonElement),
      hardChoiceRemove: getRequiredElement(this.document, '#hard-choice-remove', HTMLButtonElement),
      readingSource: getRequiredElement(this.document, '#reading-source', HTMLElement),
      scorePill: getRequiredElement(this.document, '#score-pill', HTMLElement),
      checkButton: getRequiredElement(this.document, '#check-answers', HTMLButtonElement),
      newParagraphButton: getRequiredElement(this.document, '#new-paragraph', HTMLButtonElement),
      hintButton: getRequiredElement(this.document, '#hint-button', HTMLButtonElement),
      changeTopicButton: getRequiredElement(this.document, '#change-topic', HTMLButtonElement),
    };
  }
}

function isArticle(value: string): value is Article {
  return ARTICLES.some((article) => article === value);
}

function isPracticeMode(value: string): value is PracticeMode {
  return value === 'guided' || value === 'hard';
}

function getRequiredElement<T extends typeof Element>(
  document: Document,
  selector: string,
  elementType: T,
): InstanceType<T> {
  const element = document.querySelector(selector);
  if (!(element instanceof elementType)) throw new Error(`Missing required element: ${selector}`);
  return element as InstanceType<T>;
}
