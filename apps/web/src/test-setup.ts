import { beforeEach, vi } from 'vitest';

/**
 * jsdom has neither scrollIntoView nor matchMedia. Every test gets fresh stubs of both, so the
 * components can call them as in a browser; a test that cares spies on them with `vi.spyOn`.
 * matchMedia matches no query unless a test says otherwise. jsdom's <dialog> can't open either, so it
 * gets the least of the browser's: showModal opens it, close shuts it and fires "close".
 */
if (typeof HTMLDialogElement.prototype.showModal !== 'function') {
  HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
    if (!this.open) return;
    this.open = false;
    this.dispatchEvent(new Event('close'));
  };
}

/*
 * The page tests render the whole App in jsdom. Under the full parallel run the first test of a page
 * spec file (cold: the App's components compiled for the first time) takes 6-7 s on build/mvp, past
 * Vitest's 5 s default (seen on walkthrough-flow's first test, #76); alone it takes under 2 s.
 */
vi.setConfig({ testTimeout: 15_000 });

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn<(options?: boolean | ScrollIntoViewOptions) => void>();
  window.matchMedia = vi.fn(
    (media: string): MediaQueryList => ({
      matches: false,
      media,
      onchange: null,
      // MediaQueryList still declares its deprecated listener methods.
      // eslint-disable-next-line @typescript-eslint/no-deprecated
      addListener: () => undefined,
      // eslint-disable-next-line @typescript-eslint/no-deprecated
      removeListener: () => undefined,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      dispatchEvent: () => false,
    }),
  );
});
