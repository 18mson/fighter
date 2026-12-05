import type { InputManager, VirtualButtonAction } from '../core/InputManager';
import type { EjectionPhase } from '../entities/EjectionSequence';

export interface MobileControlsState {
  empUnlocked: boolean;
  empCooldown: number;
  repairUnlocked: boolean;
  repairCooldown: number;
  evadeReady: boolean;
  inEvadeWindow: boolean;
  ejectionPhase: EjectionPhase;
}

interface ButtonSpec {
  action: VirtualButtonAction;
  label: string;
  className: string;
}

const ACTION_BUTTONS: readonly ButtonSpec[] = [
  { action: 'emp', label: 'EMP', className: 'touch-btn-emp hidden' },
  { action: 'repair', label: 'REP', className: 'touch-btn-repair hidden' },
  { action: 'rear', label: 'REAR', className: 'touch-btn-rear' },
  { action: 'evade', label: 'EVADE', className: 'touch-btn-evade' },
  { action: 'brake', label: 'BRK', className: 'touch-btn-brake' },
  { action: 'boost', label: 'BST', className: 'touch-btn-boost' },
  { action: 'fire', label: 'FIRE', className: 'touch-btn-fire' },
];

export function detectTouchDevice(): boolean {
  if (typeof window === 'undefined') return false;
  const params = new URLSearchParams(window.location.search);
  if (params.get('touch') === '1') return true;
  if (params.get('touch') === '0') return false;
  const coarse = window.matchMedia?.('(pointer: coarse)').matches ?? false;
  const touchPoints = typeof navigator !== 'undefined' && navigator.maxTouchPoints > 0;
  return coarse || touchPoints || 'ontouchstart' in window;
}

/**
 * Virtual analog stick + gamepad action buttons for mobile/touch screens.
 * Uses PointerEvents with pointer capture for reliable multi-touch steering + firing.
 */
export class MobileControls {
  private readonly container: HTMLElement;
  private readonly input: InputManager;
  private enabled = false;
  private stickBase!: HTMLElement;
  private stickKnob!: HTMLElement;
  private stickPointerId: number | null = null;
  private readonly buttonElements = new Map<VirtualButtonAction, HTMLButtonElement>();
  private readonly buttonPointers = new Map<number, VirtualButtonAction>();
  private readonly forceDisabled: boolean;

  private readonly onFirstTouch = (): void => {
    if (!this.enabled && !this.forceDisabled) {
      this.setEnabled(true);
    }
  };

  constructor(container: HTMLElement, input: InputManager) {
    this.container = container;
    this.input = input;
    const params =
      typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : null;
    this.forceDisabled = params?.get('touch') === '0';

    this.buildDom();
    this.setEnabled(detectTouchDevice());

    if (!this.enabled && !this.forceDisabled && typeof window !== 'undefined') {
      window.addEventListener('touchstart', this.onFirstTouch, { passive: true, once: true });
    }
  }

  isEnabled(): boolean {
    return this.enabled;
  }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    this.container.classList.toggle('hidden', !enabled);
    if (typeof document !== 'undefined') {
      document.body.classList.toggle('touch-mode', enabled);
    }
    if (!enabled) {
      this.resetAllInputs();
    }
  }

  update(state: MobileControlsState): void {
    if (!this.enabled) return;

    const isEjecting = state.ejectionPhase !== 'idle';
    this.container.classList.toggle('touch-ejecting', isEjecting);

    const evadeBtn = this.buttonElements.get('evade');
    if (evadeBtn) {
      evadeBtn.classList.toggle('alert', state.inEvadeWindow && state.evadeReady);
      evadeBtn.classList.toggle('cooldown', !state.evadeReady);
    }

    this.updateSkillButton('emp', 'EMP', state.empUnlocked, state.empCooldown);
    this.updateSkillButton('repair', 'REP', state.repairUnlocked, state.repairCooldown);
  }

  destroy(): void {
    if (typeof window !== 'undefined') {
      window.removeEventListener('touchstart', this.onFirstTouch);
    }
    if (typeof document !== 'undefined') {
      document.body.classList.remove('touch-mode');
    }
    this.resetAllInputs();
    this.container.innerHTML = '';
  }

  private updateSkillButton(
    action: VirtualButtonAction,
    baseLabel: string,
    unlocked: boolean,
    cooldown: number
  ): void {
    const btn = this.buttonElements.get(action);
    if (!btn) return;
    btn.classList.toggle('hidden', !unlocked);
    if (!unlocked) return;
    const onCd = cooldown > 0;
    btn.classList.toggle('cooldown', onCd);
    const sub = btn.querySelector('.touch-btn-sub');
    const nextText = onCd ? `${Math.ceil(cooldown)}s` : 'RDY';
    if (sub && sub.textContent !== nextText) {
      sub.textContent = nextText;
    } else if (!sub) {
      btn.innerHTML = `${baseLabel}<span class="touch-btn-sub">${nextText}</span>`;
    }
  }

  private buildDom(): void {
    this.container.innerHTML = '';

    // Left: Virtual Analog Stick
    const stickZone = document.createElement('div');
    stickZone.className = 'touch-stick-zone';

    const stickBase = document.createElement('div');
    stickBase.className = 'touch-stick-base';
    stickBase.innerHTML =
      '<div class="touch-stick-crosshair"></div><div class="touch-stick-knob"></div>';

    this.stickBase = stickBase;
    this.stickKnob = stickBase.querySelector('.touch-stick-knob') as HTMLElement;

    stickZone.appendChild(stickBase);
    this.bindStickEvents(stickZone);

    // Right: Gamepad Action Buttons
    const btnCluster = document.createElement('div');
    btnCluster.className = 'touch-buttons';

    for (const spec of ACTION_BUTTONS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `touch-btn ${spec.className}`;
      btn.dataset.touchAction = spec.action;
      if (spec.action === 'emp' || spec.action === 'repair') {
        btn.innerHTML = `${spec.label}<span class="touch-btn-sub">RDY</span>`;
      } else {
        btn.textContent = spec.label;
      }
      this.bindButtonEvents(btn, spec.action);
      this.buttonElements.set(spec.action, btn);
      btnCluster.appendChild(btn);
    }

    this.container.appendChild(stickZone);
    this.container.appendChild(btnCluster);
  }

  private bindStickEvents(zone: HTMLElement): void {
    const updateFromPointer = (e: PointerEvent): void => {
      const rect = this.stickBase.getBoundingClientRect();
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
      this.stickKnob.style.transform = `translate3d(${dx.toFixed(1)}px, ${dy.toFixed(1)}px, 0)`;
      // Screen Y down is negative pitch, screen Y up is positive pitch
      this.input.setVirtualStick(dx / maxRadius, -dy / maxRadius, true);
    };

    const releaseStick = (e: PointerEvent): void => {
      if (this.stickPointerId !== e.pointerId) return;
      this.stickPointerId = null;
      this.stickBase.classList.remove('active');
      this.stickKnob.style.transform = 'translate3d(0px, 0px, 0)';
      this.input.setVirtualStick(0, 0, false);
    };

    zone.addEventListener('pointerdown', (e: PointerEvent) => {
      e.stopPropagation();
      e.preventDefault();
      if (this.stickPointerId !== null) return;
      this.stickPointerId = e.pointerId;
      try {
        zone.setPointerCapture(e.pointerId);
      } catch {
        // Ignore if pointer capture is unavailable in synthetic environments
      }
      this.stickBase.classList.add('active');
      updateFromPointer(e);
    });

    zone.addEventListener('pointermove', (e: PointerEvent) => {
      if (this.stickPointerId !== e.pointerId) return;
      e.stopPropagation();
      e.preventDefault();
      updateFromPointer(e);
    });

    zone.addEventListener('pointerup', releaseStick);
    zone.addEventListener('pointercancel', releaseStick);
    zone.addEventListener('lostpointercapture', releaseStick);
  }

  private bindButtonEvents(btn: HTMLButtonElement, action: VirtualButtonAction): void {
    const release = (e: PointerEvent): void => {
      const boundAction = this.buttonPointers.get(e.pointerId);
      if (boundAction !== action) return;
      this.buttonPointers.delete(e.pointerId);
      btn.classList.remove('pressed');
      this.input.setVirtualButton(action, false);
    };

    btn.addEventListener('pointerdown', (e: PointerEvent) => {
      e.stopPropagation();
      e.preventDefault();
      this.buttonPointers.set(e.pointerId, action);
      try {
        btn.setPointerCapture(e.pointerId);
      } catch {
        // Ignore if pointer capture is unavailable
      }
      btn.classList.add('pressed');
      this.input.setVirtualButton(action, true);
    });

    btn.addEventListener('pointerup', release);
    btn.addEventListener('pointercancel', release);
    btn.addEventListener('lostpointercapture', release);
  }

  private resetAllInputs(): void {
    this.stickPointerId = null;
    if (this.stickBase) this.stickBase.classList.remove('active');
    if (this.stickKnob) this.stickKnob.style.transform = 'translate3d(0px, 0px, 0)';
    this.input.setVirtualStick(0, 0, false);
    for (const action of this.buttonPointers.values()) {
      this.input.setVirtualButton(action, false);
    }
    this.buttonPointers.clear();
    for (const btn of this.buttonElements.values()) {
      btn.classList.remove('pressed');
    }
  }
}
