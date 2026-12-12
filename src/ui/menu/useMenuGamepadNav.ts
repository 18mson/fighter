import { useEffect, useRef, type RefObject } from 'react';
import { pollFirstConnectedGamepad } from '../../core/GamepadSource';

const FOCUS_CLASS = 'fm-pad-focus';
const SELECTOR =
  'button:not([disabled]), input:not([disabled]), select:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])';
const AXIS_THRESHOLD = 0.5;
const REPEAT_DELAY_MS = 380;
const REPEAT_INTERVAL_MS = 130;

// Standard-mapping button indices: D-Pad 12-15, Cross/A 0, Circle/B 1, Start 9 (also confirm).
const BTN_A = 0;
const BTN_B = 1;
const BTN_START = 9;
const DPAD = { up: 12, down: 13, left: 14, right: 15 } as const;

type Dir = 'up' | 'down' | 'left' | 'right';
const DIRS: readonly Dir[] = ['up', 'down', 'left', 'right'];

function isButtonPressed(pad: Gamepad, index: number): boolean {
  const b = pad.buttons[index];
  return Boolean(b && (b.pressed || b.value > 0.5));
}

export interface NavRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

/**
 * Picks the next candidate index in a direction from rect geometry:
 * smallest primary-axis travel, penalized by perpendicular offset.
 * Pure (no DOM) so it can be unit-tested; returns null at edges (no wrap).
 */
export function pickNextNavIndex(
  current: number,
  rects: readonly NavRect[],
  dir: Dir
): number | null {
  const from = rects[current];
  if (!from) return null;
  const cx = from.left + from.width / 2;
  const cy = from.top + from.height / 2;
  let best: number | null = null;
  let bestScore = Infinity;
  rects.forEach((r, i) => {
    if (i === current) return;
    const dx = r.left + r.width / 2 - cx;
    const dy = r.top + r.height / 2 - cy;
    let primary: number;
    let perpendicular: number;
    if (dir === 'right' && dx > 4) {
      primary = dx;
      perpendicular = Math.abs(dy);
    } else if (dir === 'left' && dx < -4) {
      primary = -dx;
      perpendicular = Math.abs(dy);
    } else if (dir === 'down' && dy > 4) {
      primary = dy;
      perpendicular = Math.abs(dx);
    } else if (dir === 'up' && dy < -4) {
      primary = -dy;
      perpendicular = Math.abs(dx);
    } else {
      return;
    }
    const score = primary + perpendicular * 2 + Math.hypot(dx, dy) * 0.05;
    if (score < bestScore) {
      bestScore = score;
      best = i;
    }
  });
  return best;
}

function isFocusableVisible(el: HTMLElement): boolean {
  if (el.hasAttribute('disabled')) return false;
  const rect = el.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return false;
  const style = window.getComputedStyle(el);
  return style.display !== 'none' && style.visibility !== 'hidden';
}

export interface MenuGamepadNavOptions {
  /** B button fallback (e.g. close the controls panel). Return ignored. */
  onBack?: () => void;
  /**
   * A modal panel is open: directions/A are suspended (so gamepad capture in the
   * panel is not fought over) and only B (→ onBack) is honored.
   */
  modalOpen?: boolean;
}

/**
 * Controller navigation for the main menu DOM: D-Pad / left stick move a spatial
 * focus highlight between interactive elements, A (or Start) activates the
 * focused element, B goes back / blurs text inputs. Focus follows pointer and
 * keyboard Tab as well. Standard mapping only; gameplay bindings untouched.
 */
export function useMenuGamepadNav(
  rootRef: RefObject<HTMLElement | null>,
  options: MenuGamepadNavOptions = {}
): void {
  const onBackRef = useRef(options.onBack);
  onBackRef.current = options.onBack;
  const modalOpenRef = useRef(options.modalOpen ?? false);
  modalOpenRef.current = options.modalOpen ?? false;

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;

    let raf = 0;
    let current: HTMLElement | null = null;
    let prevA = false;
    let prevB = false;
    const held = new Map<Dir, { since: number; last: number }>();

    const collect = (): HTMLElement[] =>
      [...root.querySelectorAll<HTMLElement>(SELECTOR)].filter(isFocusableVisible);

    const applyFocus = (el: HTMLElement | null): void => {
      if (current && current !== el) current.classList.remove(FOCUS_CLASS);
      current = el;
      if (el) {
        el.classList.add(FOCUS_CLASS);
        try {
          el.focus({ preventScroll: true });
        } catch {
          el.focus();
        }
      }
    };

    const move = (dir: Dir): void => {
      const candidates = collect();
      if (candidates.length === 0) return;
      if (!current || !document.contains(current) || !candidates.includes(current)) {
        applyFocus(dir === 'up' || dir === 'left' ? candidates[candidates.length - 1] : candidates[0]);
        return;
      }
      const rects = candidates.map((el) => {
        const r = el.getBoundingClientRect();
        return { left: r.left, top: r.top, width: r.width, height: r.height };
      });
      const next = pickNextNavIndex(candidates.indexOf(current), rects, dir);
      if (next !== null) applyFocus(candidates[next]);
    };

    const activate = (): void => {
      if (!current || !document.contains(current)) {
        const candidates = collect();
        if (candidates[0]) applyFocus(candidates[0]);
        return;
      }
      if (current instanceof HTMLButtonElement) {
        current.click();
      } else {
        // Inputs/selects: put real DOM focus on them for keyboard entry.
        try {
          current.focus({ preventScroll: true });
        } catch {
          current.focus();
        }
      }
    };

    const back = (): void => {
      const ae = document.activeElement;
      if (ae instanceof HTMLInputElement || ae instanceof HTMLTextAreaElement || ae instanceof HTMLSelectElement) {
        ae.blur();
        return;
      }
      onBackRef.current?.();
    };

    const onPointerDown = (e: PointerEvent): void => {
      const target = e.target as HTMLElement | null;
      const el = target?.closest?.(SELECTOR) as HTMLElement | null;
      if (el && root.contains(el) && isFocusableVisible(el)) applyFocus(el);
    };
    root.addEventListener('pointerdown', onPointerDown);

    const poll = (): void => {
      raf = requestAnimationFrame(poll);
      const pad = pollFirstConnectedGamepad();
      if (!pad) {
        held.clear();
        prevA = false;
        prevB = false;
        return;
      }

      // Adopt keyboard-Tab focus so the highlight follows real DOM focus.
      const ae = document.activeElement;
      if (
        ae instanceof HTMLElement &&
        ae !== current &&
        root.contains(ae) &&
        ae.matches(SELECTOR) &&
        isFocusableVisible(ae)
      ) {
        applyFocus(ae);
      }

      const now = performance.now();
      const aPressed = isButtonPressed(pad, BTN_A) || isButtonPressed(pad, BTN_START);
      const bPressed = isButtonPressed(pad, BTN_B);

      if (modalOpenRef.current) {
        held.clear();
        if (bPressed && !prevB) back();
        prevA = aPressed;
        prevB = bPressed;
        return;
      }

      if (aPressed && !prevA) activate();
      if (bPressed && !prevB) back();
      prevA = aPressed;
      prevB = bPressed;

      const ax = pad.axes[0] ?? 0;
      const ay = pad.axes[1] ?? 0;
      const axisDir: Dir | null =
        Math.max(Math.abs(ax), Math.abs(ay)) > AXIS_THRESHOLD
          ? Math.abs(ax) > Math.abs(ay)
            ? ax > 0
              ? 'right'
              : 'left'
            : ay > 0
              ? 'down'
              : 'up'
          : null;

      for (const dir of DIRS) {
        const pressed =
          isButtonPressed(pad, DPAD[dir]) || axisDir === dir;
        const state = held.get(dir);
        if (!pressed) {
          held.delete(dir);
        } else if (!state) {
          held.set(dir, { since: now, last: now });
          move(dir);
        } else if (now - state.since > REPEAT_DELAY_MS && now - state.last > REPEAT_INTERVAL_MS) {
          state.last = now;
          move(dir);
        }
      }
    };
    raf = requestAnimationFrame(poll);

    return () => {
      cancelAnimationFrame(raf);
      root.removeEventListener('pointerdown', onPointerDown);
      if (current) current.classList.remove(FOCUS_CLASS);
      current = null;
    };
  }, [rootRef]);
}
