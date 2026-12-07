import React, { useEffect, useRef, useState } from 'react';
import type { InputManager, VirtualButtonAction } from '../core/InputManager';
import { useGameStore } from '../store/gameStore';
import { detectTouchDevice } from '../ui/MobileControls';

interface MobileControlsProps {
  input: InputManager | null;
}

interface ButtonSpec {
  action: VirtualButtonAction;
  label: string;
  className: string;
}

const ACTION_BUTTONS: readonly ButtonSpec[] = [
  { action: 'emp', label: 'EMP', className: 'touch-btn-emp' },
  { action: 'repair', label: 'REP', className: 'touch-btn-repair' },
  { action: 'rear', label: 'REAR', className: 'touch-btn-rear' },
  { action: 'evade', label: 'EVADE', className: 'touch-btn-evade' },
  { action: 'missile', label: 'MSL', className: 'touch-btn-missile' },
  { action: 'brake', label: 'BRK', className: 'touch-btn-brake' },
  { action: 'boost', label: 'BST', className: 'touch-btn-boost' },
  { action: 'fire', label: 'FIRE', className: 'touch-btn-fire' },
];

export const MobileControls: React.FC<MobileControlsProps> = ({ input }) => {
  const enabled = useGameStore((s) => s.mobileEnabled);
  const state = useGameStore((s) => s.mobileState);
  const setMobileEnabled = useGameStore((s) => s.setMobileEnabled);

  const stickBaseRef = useRef<HTMLDivElement>(null);
  const stickKnobRef = useRef<HTMLDivElement>(null);
  const stickPointerIdRef = useRef<number | null>(null);
  const buttonPointersRef = useRef<Map<number, VirtualButtonAction>>(new Map());
  const [stickActive, setStickActive] = useState(false);
  const [pressedButtons, setPressedButtons] = useState<Set<VirtualButtonAction>>(() => new Set());

  useEffect(() => {
    const params = typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : null;
    const forceDisabled = params?.get('touch') === '0';
    const initial = detectTouchDevice();
    setMobileEnabled(initial);

    if (initial || forceDisabled || typeof window === 'undefined') return;
    const onFirstTouch = (): void => {
      setMobileEnabled(true);
    };
    window.addEventListener('touchstart', onFirstTouch, { passive: true, once: true });
    return () => {
      window.removeEventListener('touchstart', onFirstTouch);
    };
  }, [setMobileEnabled]);

  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.body.classList.toggle('touch-mode', enabled);
    }
    if (!enabled && input) {
      stickPointerIdRef.current = null;
      setStickActive(false);
      if (stickKnobRef.current) {
        stickKnobRef.current.style.transform = 'translate3d(0px, 0px, 0)';
      }
      input.setVirtualStick(0, 0, false);
      for (const action of buttonPointersRef.current.values()) {
        input.setVirtualButton(action, false);
      }
      buttonPointersRef.current.clear();
      setPressedButtons(new Set());
    }
    return () => {
      if (typeof document !== 'undefined') {
        document.body.classList.remove('touch-mode');
      }
    };
  }, [enabled, input]);

  if (!enabled) {
    return null;
  }

  const updateStickFromPointer = (e: React.PointerEvent<HTMLDivElement>): void => {
    const base = stickBaseRef.current;
    const knob = stickKnobRef.current;
    if (!base || !knob || !input) return;
    const rect = base.getBoundingClientRect();
    const cx = rect.left + rect.width * 0.5;
    const cy = rect.top + rect.height * 0.5;
    const maxRadius = Math.max(28, rect.width * 0.42);
    let dx = e.clientX - cx;
    let dy = e.clientY - cy;
    const dist = Math.hypot(dx, dy);
    if (dist > maxRadius) {
      const scale = maxRadius / dist;
      dx *= scale;
      dy *= scale;
    }
    knob.style.transform = `translate3d(${dx.toFixed(1)}px, ${dy.toFixed(1)}px, 0)`;
    input.setVirtualStick(dx / maxRadius, -dy / maxRadius, true);
  };

  const releaseStick = (e: React.PointerEvent<HTMLDivElement>): void => {
    if (stickPointerIdRef.current !== e.pointerId) return;
    stickPointerIdRef.current = null;
    setStickActive(false);
    if (stickKnobRef.current) {
      stickKnobRef.current.style.transform = 'translate3d(0px, 0px, 0)';
    }
    input?.setVirtualStick(0, 0, false);
  };

  const handleButtonDown = (action: VirtualButtonAction, e: React.PointerEvent<HTMLButtonElement>): void => {
    e.stopPropagation();
    e.preventDefault();
    buttonPointersRef.current.set(e.pointerId, action);
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore if pointer capture is unavailable
    }
    setPressedButtons((prev) => new Set(prev).add(action));
    input?.setVirtualButton(action, true);
  };

  const handleButtonRelease = (action: VirtualButtonAction, e: React.PointerEvent<HTMLButtonElement>): void => {
    const bound = buttonPointersRef.current.get(e.pointerId);
    if (bound !== action) return;
    buttonPointersRef.current.delete(e.pointerId);
    setPressedButtons((prev) => {
      const next = new Set(prev);
      next.delete(action);
      return next;
    });
    input?.setVirtualButton(action, false);
  };

  const isEjecting = state.ejectionPhase !== 'idle';

  return (
    <div id="touch-controls" className={isEjecting ? 'touch-ejecting' : undefined}>
      <div
        className="touch-stick-zone"
        onPointerDown={(e) => {
          e.stopPropagation();
          e.preventDefault();
          if (stickPointerIdRef.current !== null) return;
          stickPointerIdRef.current = e.pointerId;
          try {
            e.currentTarget.setPointerCapture(e.pointerId);
          } catch {
            // Ignore
          }
          setStickActive(true);
          updateStickFromPointer(e);
        }}
        onPointerMove={(e) => {
          if (stickPointerIdRef.current !== e.pointerId) return;
          e.stopPropagation();
          e.preventDefault();
          updateStickFromPointer(e);
        }}
        onPointerUp={releaseStick}
        onPointerCancel={releaseStick}
        onLostPointerCapture={releaseStick}
      >
        <div ref={stickBaseRef} className={`touch-stick-base${stickActive ? ' active' : ''}`}>
          <div className="touch-stick-crosshair" />
          <div ref={stickKnobRef} className="touch-stick-knob" />
        </div>
      </div>

      <div className="touch-buttons">
        {ACTION_BUTTONS.map((spec) => {
          const isSkill = spec.action === 'emp' || spec.action === 'repair';
          const unlocked =
            spec.action === 'emp'
              ? state.empUnlocked
              : spec.action === 'repair'
                ? state.repairUnlocked
                : true;
          const cooldown =
            spec.action === 'emp'
              ? state.empCooldown
              : spec.action === 'repair'
                ? state.repairCooldown
                : 0;
          const onCd = isSkill ? cooldown > 0 : spec.action === 'evade' && !state.evadeReady;
          const isAlert = spec.action === 'evade' && state.inEvadeWindow && state.evadeReady;
          const isPressed = pressedButtons.has(spec.action);

          const classes = [
            'touch-btn',
            spec.className,
            !unlocked ? 'hidden' : '',
            onCd ? 'cooldown' : '',
            isAlert ? 'alert' : '',
            isPressed ? 'pressed' : '',
          ]
            .filter(Boolean)
            .join(' ');

          return (
            <button
              key={spec.action}
              type="button"
              className={classes}
              data-touch-action={spec.action}
              onPointerDown={(e) => handleButtonDown(spec.action, e)}
              onPointerUp={(e) => handleButtonRelease(spec.action, e)}
              onPointerCancel={(e) => handleButtonRelease(spec.action, e)}
              onLostPointerCapture={(e) => handleButtonRelease(spec.action, e)}
            >
              {spec.label}
              {isSkill && (
                <span className="touch-btn-sub">{cooldown > 0 ? `${Math.ceil(cooldown)}s` : 'RDY'}</span>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
};
