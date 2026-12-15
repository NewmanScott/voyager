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
