import { afterEach, describe, expect, it, vi } from 'vitest';
import { copySeedWithFallback } from './copySeed';
import { useAppStore } from '../store/appStore';

const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');

function stubNavigator(value: unknown): void {
  Object.defineProperty(globalThis, 'navigator', { value, configurable: true });
}

afterEach(() => {
  if (originalNavigator) Object.defineProperty(globalThis, 'navigator', originalNavigator);
  useAppStore.getState().hideBanner();
  vi.useRealTimers();
});

describe('Copy seed fallback toast (phase 4 polish)', () => {
  it('succeeds silently when the Clipboard API works', async () => {
    useAppStore.getState().hideBanner();
    const writeText = vi.fn(async () => undefined);
    stubNavigator({ clipboard: { writeText } });
    await expect(copySeedWithFallback(12345)).resolves.toBe(true);
    expect(writeText).toHaveBeenCalledWith('12345');
    expect(useAppStore.getState().banner).toBeNull();
  });

  it('shows a toast containing the seed when the clipboard rejects', async () => {
    vi.useFakeTimers();
    useAppStore.getState().hideBanner();
    stubNavigator({
      clipboard: {
        writeText: async () => {
          throw new Error('denied');
        },
      },
    });
    await expect(copySeedWithFallback(98765)).resolves.toBe(false);
    expect(useAppStore.getState().banner?.text).toContain('98765');
  });

  it('shows a toast containing the seed when the Clipboard API is absent', async () => {
    vi.useFakeTimers();
    useAppStore.getState().hideBanner();
    stubNavigator({});
    await expect(copySeedWithFallback(42)).resolves.toBe(false);
    expect(useAppStore.getState().banner?.text).toContain('42');
  });
});
