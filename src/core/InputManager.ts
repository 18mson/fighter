export type VirtualButtonAction =
  | 'fire'
  | 'missile'
  | 'boost'
  | 'brake'
  | 'evade'
  | 'rear'
  | 'emp'
  | 'repair';

export class InputManager {
  private readonly downKeys = new Set<string>();
  private readonly pressedKeys = new Set<string>();
  private readonly downVirtual = new Set<VirtualButtonAction>();
  private readonly pressedVirtual = new Set<VirtualButtonAction>();
  private pointerX = 0; // Normalized [-1, 1] from canvas center
  private pointerY = 0; // Normalized [-1, 1] from canvas center
  private pointerActive = false;
  private mouseSteerEnabled = false;
  private virtualStickX = 0; // Normalized [-1, 1] (left .. right)
  private virtualStickY = 0; // Normalized [-1, 1] (down .. up)
  private virtualStickActive = false;

  private readonly onKeyDown = (e: KeyboardEvent): void => {
    if (
      e.code === 'Space' ||
      e.code === 'ArrowUp' ||
      e.code === 'ArrowDown' ||
      e.code === 'ArrowLeft' ||
      e.code === 'ArrowRight'
    ) {
      e.preventDefault();
    }
    if (!this.downKeys.has(e.code)) {
      this.pressedKeys.add(e.code);
    }
    this.downKeys.add(e.code);
  };

  private readonly onKeyUp = (e: KeyboardEvent): void => {
    this.downKeys.delete(e.code);
  };

  private readonly onBlur = (): void => {
    this.downKeys.clear();
    this.pressedKeys.clear();
    this.downVirtual.clear();
    this.pressedVirtual.clear();
    this.pointerActive = false;
    this.virtualStickActive = false;
    this.virtualStickX = 0;
    this.virtualStickY = 0;
  };

  private readonly onPointerMove = (e: PointerEvent): void => {
    const target = e.currentTarget as HTMLElement | null;
    if (!target) return;
    const rect = target.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const nx = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    const ny = ((e.clientY - rect.top) / rect.height) * 2 - 1;
    this.pointerX = Math.max(-1, Math.min(1, nx));
    this.pointerY = Math.max(-1, Math.min(1, ny));
  };

  private readonly onPointerDown = (): void => {
    this.pointerActive = true;
  };

  private readonly onPointerUp = (): void => {
    this.pointerActive = false;
  };

  attach(element: HTMLElement): void {
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', this.onBlur);
    element.addEventListener('pointermove', this.onPointerMove);
    element.addEventListener('pointerdown', this.onPointerDown);
    window.addEventListener('pointerup', this.onPointerUp);
  }

  detach(element: HTMLElement): void {
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('blur', this.onBlur);
    element.removeEventListener('pointermove', this.onPointerMove);
    element.removeEventListener('pointerdown', this.onPointerDown);
    window.removeEventListener('pointerup', this.onPointerUp);
  }

  isDown(code: string): boolean {
    return this.downKeys.has(code);
  }

  wasJustPressed(code: string): boolean {
    return this.pressedKeys.has(code);
  }

  toggleMouseSteer(): boolean {
    this.mouseSteerEnabled = !this.mouseSteerEnabled;
    return this.mouseSteerEnabled;
  }

  isMouseSteerEnabled(): boolean {
    return this.mouseSteerEnabled;
  }

  getPointerSteer(): { x: number; y: number; active: boolean } {
    const active = this.mouseSteerEnabled || this.pointerActive;
    const deadzone = 0.08;
    const applyDeadzone = (v: number): number => {
      if (Math.abs(v) < deadzone) return 0;
      return (v - Math.sign(v) * deadzone) / (1 - deadzone);
    };
    return {
      x: active ? applyDeadzone(this.pointerX) : 0,
      y: active ? applyDeadzone(this.pointerY) : 0,
      active,
    };
  }

  setVirtualStick(x: number, y: number, active: boolean): void {
    this.virtualStickX = Math.max(-1, Math.min(1, x));
    this.virtualStickY = Math.max(-1, Math.min(1, y));
    this.virtualStickActive = active;
  }

  getVirtualStick(): { x: number; y: number; active: boolean } {
    if (!this.virtualStickActive) return { x: 0, y: 0, active: false };
    const deadzone = 0.08;
    const applyDeadzone = (v: number): number => {
      if (Math.abs(v) < deadzone) return 0;
      return (v - Math.sign(v) * deadzone) / (1 - deadzone);
    };
    return {
      x: applyDeadzone(this.virtualStickX),
      y: applyDeadzone(this.virtualStickY),
      active: true,
    };
  }

  setVirtualButton(action: VirtualButtonAction, down: boolean): void {
    if (down) {
      if (!this.downVirtual.has(action)) {
        this.pressedVirtual.add(action);
      }
      this.downVirtual.add(action);
    } else {
      this.downVirtual.delete(action);
    }
  }

  isVirtualDown(action: VirtualButtonAction): boolean {
    return this.downVirtual.has(action);
  }

  wasVirtualPressed(action: VirtualButtonAction): boolean {
    return this.pressedVirtual.has(action);
  }

  endFrame(): void {
    this.pressedKeys.clear();
    this.pressedVirtual.clear();
  }

  /** Test/harness helper: feeds a synthetic key-down through the same path as a real event. */
  simulateKeyDown(code: string): void {
    this.onKeyDown({ code, preventDefault: () => undefined } as KeyboardEvent);
  }

  /** Test/harness helper: feeds a synthetic key-up. */
  simulateKeyUp(code: string): void {
    this.onKeyUp({ code } as KeyboardEvent);
  }
}
