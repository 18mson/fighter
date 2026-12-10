import React, { useEffect, useRef, useState } from 'react';
import {
  BINDABLE_ACTIONS,
  MAX_BIND_SLOTS,
  RESERVED_GAMEPAD_BUTTON,
  RESERVED_KEY_CODES,
  defaultBindings,
  formatGamepadButton,
  formatKeyLabel,
  setGamepadSlot,
  setKeyboardSlot,
  type AllBindings,
  type BindableActionId,
} from '../core/KeyBindings';
import { pollAnyGamepadButtonPressed } from '../core/GamepadSource';

interface ControlsPanelProps {
  open: boolean;
  bindings: AllBindings;
  onChange: (next: AllBindings) => void;
  onClose: () => void;
}

type Capture =
  | { device: 'keyboard'; action: BindableActionId; slot: number }
  | { device: 'gamepad'; action: BindableActionId; slot: number }
  | null;

const SLOT_LABELS = ['PRIMARY', 'SECONDARY', 'TERTIARY'] as const;

/**
 * Control remapping panel (Home menu + pause menu). Each action has up to
 * three keyboard slots and three gamepad buttons; alternatives are fully
 * rebindable. Pause (Esc / Start) is fixed and cannot be remapped.
 */
export const ControlsPanel: React.FC<ControlsPanelProps> = ({ open, bindings, onChange, onClose }) => {
  const [capture, setCapture] = useState<Capture>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const captureRef = useRef<Capture>(null);
  captureRef.current = capture;

  // Keyboard capture: capture-phase listener runs before the game's
  // InputManager, so the captured key never triggers gameplay or pause.
  useEffect(() => {
    if (!capture || capture.device !== 'keyboard') return;
    const onKeyDown = (e: KeyboardEvent): void => {
      e.preventDefault();
      e.stopPropagation();
      const current = captureRef.current;
      if (!current || current.device !== 'keyboard') return;
      if (e.code === 'Escape') {
        setCapture(null);
        return;
      }
      if (RESERVED_KEY_CODES.has(e.code)) {
        setNotice(`${formatKeyLabel(e.code)} is reserved and cannot be bound`);
        return;
      }
      onChange({
        ...bindings,
        keyboard: setKeyboardSlot(bindings.keyboard, current.action, current.slot, e.code),
      });
      setCapture(null);
      setNotice(null);
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [capture, bindings, onChange]);

  // Gamepad capture: poll for the first newly pressed button.
  useEffect(() => {
    if (!capture || capture.device !== 'gamepad') return;
    let raf = 0;
    const poll = (): void => {
      const current = captureRef.current;
      if (!current || current.device !== 'gamepad') return;
      const index = pollAnyGamepadButtonPressed();
      if (index !== null) {
        if (index === RESERVED_GAMEPAD_BUTTON) {
          setNotice('Start is reserved for Pause and cannot be bound');
        } else {
          onChange({
            ...bindings,
            gamepad: setGamepadSlot(bindings.gamepad, current.action, current.slot, index),
          });
          setCapture(null);
          setNotice(null);
          return;
        }
      }
      raf = requestAnimationFrame(poll);
    };
    raf = requestAnimationFrame(poll);
    return () => cancelAnimationFrame(raf);
  }, [capture, bindings, onChange]);

  if (!open) return null;

  const groups = ['Flight', 'Weapons', 'System'] as const;

  const resetAll = (): void => {
    setCapture(null);
    onChange(defaultBindings());
    setNotice('All mappings reset to defaults');
  };

  const slotLabel = (slot: number): string => SLOT_LABELS[slot] ?? `SLOT ${slot + 1}`;

  const renderKeyChips = (action: BindableActionId) => {
    const slots = bindings.keyboard[action] ?? [];
    const shown = Math.max(slots.length, 1);
    const chips: React.ReactNode[] = [];
    for (let slot = 0; slot < shown; slot++) {
      const code = slots[slot] ?? '';
      const capturingThis = capture?.device === 'keyboard' && capture.action === action && capture.slot === slot;
      chips.push(
        <span key={`k${slot}`} className="inline-flex flex-col items-start gap-0.5">
          <span className="text-[8px] leading-none tracking-[0.18em] text-slate-500">{slotLabel(slot)}</span>
          <span className="inline-flex items-center gap-0.5">
            <button
              type="button"
              className={`hud-btn pointer-events-auto min-w-[52px] text-center ${capturingThis ? 'border-yellow-300 text-yellow-200' : ''}`}
              onClick={() => { setCapture({ device: 'keyboard', action, slot }); setNotice(null); }}
              aria-label={`Rebind keyboard ${slotLabel(slot).toLowerCase()} slot`}
              title={slotLabel(slot)}
            >
              {capturingThis ? 'PRESS…' : code ? formatKeyLabel(code) : '—'}
            </button>
            {code !== '' && (
              <button
                type="button"
                className="hud-btn pointer-events-auto px-1"
                onClick={() => onChange({ ...bindings, keyboard: setKeyboardSlot(bindings.keyboard, action, slot, null) })}
                aria-label={`Clear slot ${slot + 1}`}
                title="Clear"
              >
                ×
              </button>
            )}
          </span>
        </span>
      );
    }
    if (slots.length < MAX_BIND_SLOTS) {
      chips.push(
        <button
          key="kadd"
          type="button"
          className="hud-btn pointer-events-auto px-2"
          onClick={() => { setCapture({ device: 'keyboard', action, slot: slots.length }); setNotice(null); }}
          aria-label="Add alternative key"
          title="Add alternative"
        >
          +
        </button>
      );
    }
    return chips;
  };

  const renderPadChips = (action: BindableActionId) => {
    const slots = bindings.gamepad[action] ?? [];
    const shown = Math.max(slots.length, 1);
    const chips: React.ReactNode[] = [];
    for (let slot = 0; slot < shown; slot++) {
      const btn = slots[slot] ?? -1;
      const capturingThis = capture?.device === 'gamepad' && capture.action === action && capture.slot === slot;
      chips.push(
        <span key={`p${slot}`} className="inline-flex flex-col items-start gap-0.5">
          <span className="text-[8px] leading-none tracking-[0.18em] text-slate-500">{slotLabel(slot)}</span>
          <span className="inline-flex items-center gap-0.5">
            <button
              type="button"
              className={`hud-btn pointer-events-auto min-w-[64px] text-center ${capturingThis ? 'border-yellow-300 text-yellow-200' : ''}`}
              onClick={() => { setCapture({ device: 'gamepad', action, slot }); setNotice(null); }}
              aria-label={`Rebind gamepad ${slotLabel(slot).toLowerCase()} slot`}
              title={slotLabel(slot)}
            >
              {capturingThis ? 'PRESS…' : btn >= 0 ? formatGamepadButton(btn) : '—'}
            </button>
            {btn >= 0 && (
              <button
                type="button"
                className="hud-btn pointer-events-auto px-1"
                onClick={() => onChange({ ...bindings, gamepad: setGamepadSlot(bindings.gamepad, action, slot, null) })}
                aria-label={`Clear gamepad slot ${slot + 1}`}
                title="Clear"
              >
                ×
              </button>
            )}
          </span>
        </span>
      );
    }
    if (slots.length < MAX_BIND_SLOTS) {
      chips.push(
        <button
          key="padd"
          type="button"
          className="hud-btn pointer-events-auto px-2"
          onClick={() => { setCapture({ device: 'gamepad', action, slot: slots.length }); setNotice(null); }}
          aria-label="Add alternative gamepad button"
          title="Add alternative"
        >
          +
        </button>
      );
    }
    return chips;
  };

  return (
    <div className="absolute inset-0 z-40 flex items-center justify-center bg-black/70 overflow-y-auto" role="dialog" aria-label="Controls">
      <div className="w-full max-w-2xl m-3 my-6 px-5 py-4 bg-slate-900/95 border-2 border-cyan-300 text-slate-200 max-h-full overflow-y-auto">
        <div className="sticky top-0 z-10 -mx-5 px-5 -mt-4 pt-4 pb-2 bg-slate-900">
          <div className="flex items-center justify-between gap-2">
            <div className="font-bold tracking-[0.25em] text-cyan-200 text-base">CONTROLS</div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                className="hud-btn pointer-events-auto"
                onClick={resetAll}
                aria-label="Reset all mappings to defaults"
                title="Reset all mappings to defaults"
              >
                RESET MAPPING
              </button>
              <button type="button" className="hud-btn pointer-events-auto" onClick={onClose} aria-label="Close controls">
                ✕
              </button>
            </div>
          </div>
          <div className="text-[11px] tracking-widest text-slate-400 mt-1">
            CLICK A SLOT, THEN PRESS A KEY OR GAMEPAD BUTTON · ESC CANCELS CAPTURE · PAUSE (ESC / START) IS FIXED
          </div>
          {notice && <div className="text-[11px] tracking-widest text-amber-300 mt-2">{notice}</div>}
        </div>

        {groups.map((group) => (
          <div key={group} className="mt-4">
            <div className="flex items-baseline gap-x-3 text-[11px] font-bold tracking-[0.25em] text-cyan-300 border-b border-slate-700 pb-1">
              <span className="w-44 shrink-0">{group.toUpperCase()}</span>
              <span>KEYBOARD</span>
              <span className="ml-auto">CONTROLLER</span>
            </div>
            {BINDABLE_ACTIONS.filter((d) => d.group === group).map((def) => (
              <div key={def.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-1.5 border-b border-slate-800/70">
                <span className="w-44 text-[12px] tracking-wider">{def.label}</span>
                <span className="inline-flex flex-wrap items-end gap-1.5">{renderKeyChips(def.id)}</span>
                {def.gamepadDefaults && (
                  <span className="inline-flex flex-wrap items-end gap-1.5 ml-auto">{renderPadChips(def.id)}</span>
                )}
              </div>
            ))}
          </div>
        ))}

        <div className="sticky bottom-0 -mx-5 px-5 -mb-4 py-3 mt-5 flex items-center gap-2 bg-slate-900 border-t border-slate-700">
          <button
            type="button"
            className="hud-btn pointer-events-auto"
            onClick={resetAll}
            aria-label="Reset all mappings to defaults"
          >
            RESET MAPPING
          </button>
          <button type="button" className="hud-btn pointer-events-auto ml-auto" onClick={onClose}>
            DONE
          </button>
        </div>
      </div>
    </div>
  );
};
