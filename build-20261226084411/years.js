// Lets the years of a page pass: each line of its history appears when its year comes, and the line to the next
// grows until then.
//
//    0 o  The Sun is one star among many now.
//      |
//   43 o  A berth has gone quiet...
//      |      <- grows from year 43 to year 44

// In ms. A long wait feels longer, but every line leaves time to read it.
const PER_LINE = 900;
const PER_YEAR = 25;

// Whoever looks away for a while misses nothing.
const LONGEST_FRAME = 100;

export class Years {
  #isStill = matchMedia('(prefers-reduced-motion: reduce)');
  #container;
  #onYear;
  #onEnd;

  // The year of each line, and when it appears. The last time is the end.
  #years = [];
  #times = [];
  #passed = 0;
  #last = 0;
  #frame = 0;
  #shown = 0;

  /**
   * @param {HTMLElement} container Holds the lines, and what is told after them.
   * @param {(year: number) => void} onYear
   * @param {() => void} onEnd
   */
  constructor(container, onYear, onEnd) {
    this.#container = container;
    this.#onYear = onYear;
    this.#onEnd = onEnd;
  }

  get isPassing() {
    return this.#frame !== 0;
  }

  /** Starts over with other lines. Without any, or for who wants no motion, nothing passes. */
  start(years) {
    cancelAnimationFrame(this.#frame);
    this.#frame = 0;
    this.#container.classList.remove('passing', 'passed');
    if (years.length === 0 || this.#isStill.matches) {
      return;
    }

    this.#years = years;
    this.#times = [0];
    years.forEach((year, i) => this.#times.push(this.#times[i] + PER_LINE + (((years[i + 1] ?? year) - year) * PER_YEAR)));
    this.#passed = 0;
    this.#shown = 0;
    this.#last = performance.now();
    this.#container.classList.add('passing');
    this.#frame = requestAnimationFrame(now => this.#pass(now));
  }

  finish() {
    if (!this.isPassing) {
      return;
    }

    cancelAnimationFrame(this.#frame);
    this.#frame = 0;
    this.#passed = this.#times.at(-1);
    this.show();
    this.#container.classList.replace('passing', 'passed');
    this.#onEnd();
  }

  /** Brings what is drawn up to the year. Whoever draws the lines anew has to call it. */
  show() {
    if (!this.#container.classList.contains('passing')) {
      return;
    }

    const lines = [...this.#container.querySelectorAll('.event')];
    const last = this.#times.findLastIndex((time, i) => i < this.#years.length && time <= this.#passed);
    const part = Math.min((this.#passed - this.#times[last]) / (this.#times[last + 1] - this.#times[last]), 1);
    lines.forEach((line, i) => {
      line.classList.toggle('to-come', i > last);
      line.style.setProperty('--grown', i < last ? 1 : part);
    });
    if (last >= this.#shown) {
      this.#shown = last + 1;
      lines[last]?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }

    const year = this.#years[last];
    this.#onYear(Math.floor(year + (((this.#years[last + 1] ?? year) - year) * part)));
  }

  #pass(now) {
    this.#passed += Math.min(Math.max(now - this.#last, 0), LONGEST_FRAME);
    this.#last = now;
    if (this.#passed >= this.#times.at(-1)) {
      this.finish();
      return;
    }

    this.show();
    this.#frame = requestAnimationFrame(next => this.#pass(next));
  }
}
