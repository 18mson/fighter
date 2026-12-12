import { useAppStore } from '../store/appStore';

let toastTimer: ReturnType<typeof setTimeout> | undefined;

/** Copies the run seed; returns false when the Clipboard API is unavailable or rejects. */
export async function copySeedToClipboard(seed: number): Promise<boolean> {
  try {
    if (!navigator.clipboard?.writeText) return false;
    await navigator.clipboard.writeText(String(seed));
    return true;
  } catch {
    return false;
  }
}

/** Fallback toast containing the seed so it can be copied manually. */
export function showSeedToast(seed: number): void {
  useAppStore.getState().showBanner('info', `Run seed: ${seed} (salin manual)`);
  if (toastTimer !== undefined) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => useAppStore.getState().hideBanner(), 6000);
}

/** Copies the seed, or toasts it for manual copying when the clipboard fails. */
export async function copySeedWithFallback(seed: number): Promise<boolean> {
  const ok = await copySeedToClipboard(seed);
  if (!ok) showSeedToast(seed);
  return ok;
}
