import type { CameraMode, CameraState, Vector3 } from '../types';

/** Camera's unit right vector in world space, matching `worldToCameraSpace` rotation order. */
function computeCameraRightVector(camera: CameraState): Vector3 {
  const cosYaw = Math.cos(camera.yaw);
  const sinYaw = Math.sin(camera.yaw);
  const sinPitch = Math.sin(camera.pitch);
  const cosRoll = Math.cos(camera.roll);
  const sinRoll = Math.sin(camera.roll);
  return {
    x: cosRoll * cosYaw + sinRoll * sinPitch * sinYaw,
    y: -cosRoll * sinYaw + sinRoll * sinPitch * cosYaw,
    z: -sinRoll * Math.cos(camera.pitch),
  };
}

export type HeadTrackerStatus = 'off' | 'starting' | 'tracking' | 'no-face' | 'error';

export interface HeadPose {
  /** Normalized horizontal head offset [-1, 1] (+right). */
  x: number;
  /** Normalized vertical head offset [-1, 1] (+up). */
  y: number;
  /** Normalized depth head offset [-1, 1] (+closer to webcam). */
  z: number;
  /** Estimated head yaw [-1, 1]. */
  yaw: number;
  /** Estimated head pitch [-1, 1]. */
  pitch: number;
  /** Estimated head roll in radians. */
  roll: number;
  /** Tracking confidence [0, 1]. */
  confidence: number;
  /** Normalized mirrored face center & radius in [0, 1] video space for preview overlay. */
  faceBox: { cx: number; cy: number; radius: number } | null;
}

export const ZERO_HEAD_POSE: HeadPose = {
  x: 0,
  y: 0,
  z: 0,
  yaw: 0,
  pitch: 0,
  roll: 0,
  confidence: 0,
  faceBox: null,
};

/**
 * One-Euro Filter (Casiez et al.) for low-latency, jitter-free 3D head tracking.
 */
export class OneEuroFilter {
  private prevX: number | null = null;
  private prevDx = 0;
  private prevTimeMs: number | null = null;

  constructor(
    private readonly minCutoff = 1.4,
    private readonly beta = 0.08,
    private readonly dCutoff = 1.0
  ) {}

  reset(): void {
    this.prevX = null;
    this.prevDx = 0;
    this.prevTimeMs = null;
  }

  filter(x: number, timestampMs: number): number {
    if (this.prevX === null || this.prevTimeMs === null) {
      this.prevX = x;
      this.prevDx = 0;
      this.prevTimeMs = timestampMs;
      return x;
    }

    const dt = Math.max(0.001, (timestampMs - this.prevTimeMs) * 0.001);
    this.prevTimeMs = timestampMs;

    const dx = (x - this.prevX) / dt;
    const alphaD = this.smoothingFactor(dt, this.dCutoff);
    const edx = alphaD * dx + (1 - alphaD) * this.prevDx;
    this.prevDx = edx;

    const cutoff = this.minCutoff + this.beta * Math.abs(edx);
    const alpha = this.smoothingFactor(dt, cutoff);
    const filtered = alpha * x + (1 - alpha) * this.prevX;
    this.prevX = filtered;
    return filtered;
  }

  private smoothingFactor(dt: number, cutoff: number): number {
    const r = 2 * Math.PI * cutoff * dt;
    return r / (r + 1);
  }
}

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

/**
 * Computes camera forward and up vectors matching `worldToCameraSpace` in Projection.ts.
 */
function computeCameraBasis(camera: CameraState): {
  right: Vector3;
  forward: Vector3;
  up: Vector3;
} {
  const right = computeCameraRightVector(camera);
  const cosYaw = Math.cos(camera.yaw);
  const sinYaw = Math.sin(camera.yaw);
  const cosPitch = Math.cos(camera.pitch);
  const sinPitch = Math.sin(camera.pitch);
  const cosRoll = Math.cos(camera.roll);
  const sinRoll = Math.sin(camera.roll);

  // Forward = inverse rotation of (0, 1, 0)
  const forward: Vector3 = {
    x: cosPitch * sinYaw,
    y: cosPitch * cosYaw,
    z: sinPitch,
  };

  // Up = inverse rotation of (0, 0, 1)
  const up: Vector3 = {
    x: sinRoll * cosYaw - cosRoll * sinPitch * sinYaw,
    y: -sinRoll * sinYaw - cosRoll * sinPitch * cosYaw,
    z: cosRoll * cosPitch,
  };

  return { right, forward, up };
}

/**
 * Applies 3D webcam head-tracking parallax & look-around to a base CameraState.
 * Gives a "Window-to-the-World" effect in both 2D and Stereoscopic 3D modes.
 */
export function applyHeadTracking(
  camera: CameraState,
  pose: HeadPose,
  sensitivity: number,
  mode: CameraMode
): CameraState {
  if (pose.confidence <= 0.05) return camera;

  const sens = clamp(sensitivity, 0.2, 3.0);
  const { right, forward, up } = computeCameraBasis(camera);

  // Mode-tuned translation and rotation scales
  const isCockpit = mode === 'cockpit';
  const isOverhead = mode === 'overhead';

  const txScale = (isCockpit ? 4.5 : isOverhead ? 18 : 11) * sens;
  const tyScale = (isCockpit ? 3.2 : isOverhead ? 14 : 7.5) * sens;
  const tzScale = (isCockpit ? 5.0 : isOverhead ? 24 : 14) * sens;

  // Distance ahead of the original camera that stays pinned on screen (the "diorama" focus).
  const focusDist = isCockpit ? 320 : isOverhead ? 260 : 150;
  const rollScale = (isCockpit ? 0.35 : 0.18) * sens;

  const dx = pose.x * txScale;
  const dy = pose.y * tyScale;
  const dz = pose.z * tzScale;

  const position = {
    x: camera.position.x + right.x * dx + up.x * dy + forward.x * dz,
    y: camera.position.y + right.y * dx + up.y * dy + forward.y * dz,
    z: camera.position.z + right.z * dx + up.z * dy + forward.z * dz,
  };

  // Window-box: keep looking at the original focus point while the eye moves,
  // so near objects shift against far ones like peering into a diorama.
  const fx = camera.position.x + forward.x * focusDist;
  const fy = camera.position.y + forward.y * focusDist;
  const fz = camera.position.z + forward.z * focusDist;
  const vx = fx - position.x;
  const vy = fy - position.y;
  const vz = fz - position.z;

  return {
    position,
    yaw: Math.atan2(vx, vy),
    pitch: Math.atan2(vz, Math.hypot(vx, vy)),
    roll: camera.roll + pose.roll * rollScale,
    focalLength: camera.focalLength,
  };
}

interface RawDetection {
  cx: number;
  cy: number;
  radius: number;
  roll: number;
  confidence: number;
}

const PROC_W = 96;
const PROC_H = 72;

/**
 * Real-time Mac-compatible webcam 3D head tracker.
 * Uses a zero-dependency YCbCr skin-cluster + radius-gated mean-shift +
 * eye-pair roll estimator + One-Euro smoothing filter, so it runs locally at
 * 30+ FPS in Safari, Chrome, and Firefox on macOS without external downloads.
 */
export class HeadTracker {
  private status: HeadTrackerStatus = 'off';
  private errorMessage = '';
  private stream: MediaStream | null = null;
  private video: HTMLVideoElement | null = null;
  private procCtx: CanvasRenderingContext2D | null = null;

  private pose: HeadPose = { ...ZERO_HEAD_POSE };
  private neutral: { cx: number; cy: number; radius: number } | null = null;
  private lastRaw: RawDetection | null = null;
  private lastVideoTime = -1;
  private stableFrames = 0;

  private readonly filterX = new OneEuroFilter(1.5, 0.12);
  private readonly filterY = new OneEuroFilter(1.5, 0.12);
  private readonly filterZ = new OneEuroFilter(1.1, 0.08);
  private readonly filterRoll = new OneEuroFilter(1.2, 0.05);

  getStatus(): HeadTrackerStatus {
    return this.status;
  }

  getErrorMessage(): string {
    return this.errorMessage;
  }

  getPose(): HeadPose {
    return this.pose;
  }

  isActive(): boolean {
    return this.status === 'starting' || this.status === 'tracking' || this.status === 'no-face';
  }

  recenter(): void {
    if (this.lastRaw && this.lastRaw.confidence > 0.25) {
      this.neutral = {
        cx: this.lastRaw.cx,
        cy: this.lastRaw.cy,
        radius: this.lastRaw.radius,
      };
    } else {
      this.neutral = null;
    }
    this.filterX.reset();
    this.filterY.reset();
    this.filterZ.reset();
    this.filterRoll.reset();
  }

  async start(): Promise<void> {
    if (this.status === 'starting' || this.status === 'tracking' || this.status === 'no-face') {
      return;
    }

    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      this.status = 'error';
      this.errorMessage = 'Webcam API unavailable in this browser.';
      return;
    }

    this.status = 'starting';
    this.errorMessage = '';
    this.neutral = null;
    this.lastRaw = null;
    this.stableFrames = 0;
    this.filterX.reset();
    this.filterY.reset();
    this.filterZ.reset();
    this.filterRoll.reset();

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: 'user',
          width: { ideal: 640 },
          height: { ideal: 480 },
          frameRate: { ideal: 30 },
        },
        audio: false,
      });

      // Check if stopped while awaiting permission
      if (this.status !== 'starting') {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }

      this.stream = stream;
      const video = document.createElement('video');
      video.playsInline = true;
      video.muted = true;
      video.srcObject = stream;
      await video.play();

      if (this.status !== 'starting') {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }

      this.video = video;
      const procCanvas = document.createElement('canvas');
      procCanvas.width = PROC_W;
      procCanvas.height = PROC_H;
      this.procCtx = procCanvas.getContext('2d', { willReadFrequently: true });
      this.status = 'no-face';
    } catch (err) {
      this.status = 'error';
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.toLowerCase().includes('permission') || msg.toLowerCase().includes('notallowed')) {
        this.errorMessage = 'Camera permission denied. Allow webcam access in macOS / browser settings.';
      } else if (msg.toLowerCase().includes('notfound') || msg.toLowerCase().includes('device')) {
        this.errorMessage = 'No webcam found on this Mac.';
      } else {
        this.errorMessage = msg || 'Failed to access webcam.';
      }
      this.cleanupStream();
    }
  }

  stop(): void {
    this.status = 'off';
    this.errorMessage = '';
    this.pose = { ...ZERO_HEAD_POSE };
    this.neutral = null;
    this.lastRaw = null;
    this.lastVideoTime = -1;
    this.cleanupStream();
  }

  private cleanupStream(): void {
    if (this.stream) {
      this.stream.getTracks().forEach((t) => t.stop());
      this.stream = null;
    }
    if (this.video) {
      this.video.srcObject = null;
      this.video = null;
    }
    this.procCtx = null;
  }

  /**
   * Call once per animation frame. Processes the latest webcam frame if available
   * and updates `getPose()`.
   */
  update(timestampMs: number = performance.now()): HeadPose {
    if (this.status !== 'tracking' && this.status !== 'no-face') {
      return this.pose;
    }
    const video = this.video;
    const ctx = this.procCtx;
    if (!video || !ctx || video.readyState < 2) {
      return this.pose;
    }

    if (video.currentTime === this.lastVideoTime) {
      return this.pose;
    }
    this.lastVideoTime = video.currentTime;

    // Draw mirrored so +X in video corresponds to user moving right
    ctx.save();
    ctx.translate(PROC_W, 0);
    ctx.scale(-1, 1);
    ctx.drawImage(video, 0, 0, PROC_W, PROC_H);
    ctx.restore();

    const frame = ctx.getImageData(0, 0, PROC_W, PROC_H);
    return this.processFrameData(frame.data, PROC_W, PROC_H, timestampMs);
  }

  /**
   * Pure frame processor (also exposed for deterministic unit testing).
   * Expects mirrored RGBA pixel data of size `width * height * 4`.
   */
  processFrameData(
    rgba: Uint8ClampedArray,
    width: number,
    height: number,
    timestampMs: number
  ): HeadPose {
    const raw = detectFaceInRgba(rgba, width, height, this.lastRaw);
    if (!raw || raw.confidence < 0.2) {
      this.status = 'no-face';
      // Gently decay confidence while preserving last pose briefly
      this.pose = {
        ...this.pose,
        confidence: Math.max(0, this.pose.confidence * 0.85),
        faceBox: null,
      };
      return this.pose;
    }

    this.lastRaw = raw;
    this.status = 'tracking';
    this.stableFrames++;

    // Auto-calibrate neutral pose after initial stable lock
    if (!this.neutral && this.stableFrames >= 4) {
      this.neutral = { cx: raw.cx, cy: raw.cy, radius: raw.radius };
    }

    const base = this.neutral ?? { cx: 0.5, cy: 0.48, radius: raw.radius };
    // Map normalized video delta to [-1, 1] head-pose range
    const rawX = clamp((raw.cx - base.cx) * 4.2, -1, 1);
    const rawY = clamp((base.cy - raw.cy) * 4.5, -1, 1);
    const sizeRatio = base.radius > 0.01 ? (raw.radius - base.radius) / base.radius : 0;
    const rawZ = clamp(sizeRatio * 2.6, -1, 1);
    const rawRoll = clamp(raw.roll, -0.45, 0.45);

    const x = this.filterX.filter(rawX, timestampMs);
    const y = this.filterY.filter(rawY, timestampMs);
    const z = this.filterZ.filter(rawZ, timestampMs);
    const roll = this.filterRoll.filter(rawRoll, timestampMs);

    this.pose = {
      x,
      y,
      z,
      yaw: x * 0.65,
      pitch: y * 0.55,
      roll,
      confidence: raw.confidence,
      faceBox: { cx: raw.cx, cy: raw.cy, radius: raw.radius },
    };

    return this.pose;
  }

  /**
   * Renders a mirrored live mini-preview of the webcam with the tracked 3D reticle.
   */
  drawPreview(ctx: CanvasRenderingContext2D, width: number, height: number): void {
    ctx.clearRect(0, 0, width, height);
    if (!this.video || this.video.readyState < 2) {
      ctx.fillStyle = '#0b1320';
      ctx.fillRect(0, 0, width, height);
      return;
    }

    ctx.save();
    ctx.translate(width, 0);
    ctx.scale(-1, 1);
    ctx.drawImage(this.video, 0, 0, width, height);
    ctx.restore();

    // Subtle dark tint for HUD contrast
    ctx.fillStyle = 'rgba(8, 16, 28, 0.22)';
    ctx.fillRect(0, 0, width, height);

    const box = this.pose.faceBox;
    if (box) {
      const px = box.cx * width;
      const py = box.cy * height;
      const r = Math.max(8, box.radius * Math.min(width, height) * 1.35);

      ctx.strokeStyle = '#38bdf8';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(px, py, r, 0, Math.PI * 2);
      ctx.stroke();

      // Crosshair
      ctx.beginPath();
      ctx.moveTo(px - 6, py);
      ctx.lineTo(px + 6, py);
      ctx.moveTo(px, py - 6);
      ctx.lineTo(px, py + 6);
      ctx.stroke();
    }
  }
}

/**
 * Skin-tone YCbCr + radius-gated mean-shift face detector with eye-pair roll estimation.
 */
export function detectFaceInRgba(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  prev: RawDetection | null
): RawDetection | null {
  const totalPixels = width * height;
  const weights = new Float32Array(totalPixels);

  let sumW = 0;
  let sumX = 0;
  let sumY = 0;

  // Pass 1: YCbCr skin-tone likelihood
  for (let y = 0; y < height; y++) {
    const rowOffset = y * width;
    for (let x = 0; x < width; x++) {
      const idx = rowOffset + x;
      const p = idx * 4;
      const r = rgba[p];
      const g = rgba[p + 1];
      const b = rgba[p + 2];

      const luma = 0.299 * r + 0.587 * g + 0.114 * b;
      if (luma < 32) continue;

      const cb = 128 - 0.168736 * r - 0.331264 * g + 0.5 * b;
      const cr = 128 + 0.5 * r - 0.418688 * g - 0.081312 * b;

      if (cb >= 76 && cb <= 130 && cr >= 132 && cr <= 176) {
        // Soft weight peaking around typical skin chrominance
        const dCb = (cb - 105) / 26;
        const dCr = (cr - 152) / 22;
        const w = Math.max(0.1, 1 - 0.5 * (dCb * dCb + dCr * dCr));
        weights[idx] = w;

        // If we have a previous lock, bias Pass 1 toward it to reject background clutter
        let gate = 1;
        if (prev) {
          const dx = x / width - prev.cx;
          const dy = y / height - prev.cy;
          const dist2 = dx * dx + dy * dy;
          const maxR = Math.max(0.22, prev.radius * 2.6);
          if (dist2 > maxR * maxR) gate = 0.08;
        }

        const gw = w * gate;
        sumW += gw;
        sumX += x * gw;
        sumY += y * gw;
      }
    }
  }

  if (sumW < totalPixels * 0.012) {
    return null;
  }

  let cx = sumX / sumW / width;
  let cy = sumY / sumW / height;

  // Pass 2: Radius-gated refinement around Pass 1 centroid
  const gateR = prev ? Math.max(0.18, prev.radius * 2.1) : 0.28;
  const gateR2 = gateR * gateR;
  let rSumW = 0;
  let rSumX = 0;
  let rSumY = 0;
  let varX = 0;
  let varY = 0;

  for (let y = 0; y < height; y++) {
    const ny = y / height;
    const dy = ny - cy;
    const rowOffset = y * width;
    for (let x = 0; x < width; x++) {
      const w = weights[rowOffset + x];
      if (w <= 0) continue;
      const nx = x / width;
      const dx = nx - cx;
      if (dx * dx + dy * dy <= gateR2) {
        rSumW += w;
        rSumX += nx * w;
        rSumY += ny * w;
      }
    }
  }

  if (rSumW < totalPixels * 0.01) {
    return null;
  }

  cx = rSumX / rSumW;
  cy = rSumY / rSumW;

  for (let y = 0; y < height; y++) {
    const ny = y / height;
    const dy = ny - cy;
    const rowOffset = y * width;
    for (let x = 0; x < width; x++) {
      const w = weights[rowOffset + x];
      if (w <= 0) continue;
      const nx = x / width;
      const dx = nx - cx;
      if (dx * dx + dy * dy <= gateR2) {
        varX += dx * dx * w;
        varY += dy * dy * w;
      }
    }
  }

  const stdX = Math.sqrt(varX / rSumW);
  const stdY = Math.sqrt(varY / rSumW);
  const radius = clamp(Math.sqrt(stdX * stdY) * 1.6, 0.05, 0.42);
  const confidence = clamp(rSumW / (totalPixels * 0.08), 0.2, 1);

  // Estimate head roll from left-vs-right dark eye-region centroids in upper face half
  const roll = estimateEyeRoll(rgba, width, height, cx, cy, radius);

  return { cx, cy, radius, roll, confidence };
}

function estimateEyeRoll(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  cx: number,
  cy: number,
  radius: number
): number {
  const xStart = Math.max(0, Math.floor((cx - radius * 0.85) * width));
  const xEnd = Math.min(width - 1, Math.ceil((cx + radius * 0.85) * width));
  const yStart = Math.max(0, Math.floor((cy - radius * 0.55) * height));
  const yEnd = Math.min(height - 1, Math.ceil((cy + radius * 0.05) * height));
  const midX = cx * width;

  let leftDarkW = 0;
  let leftY = 0;
  let rightDarkW = 0;
  let rightY = 0;

  for (let y = yStart; y <= yEnd; y++) {
    const rowOffset = y * width;
    for (let x = xStart; x <= xEnd; x++) {
      const p = (rowOffset + x) * 4;
      const luma = 0.299 * rgba[p] + 0.587 * rgba[p + 1] + 0.114 * rgba[p + 2];
      // Eyes/brows are darker than surrounding skin
      const darkW = Math.max(0, (110 - luma) / 110);
      if (darkW <= 0.1) continue;
      if (x < midX) {
        leftDarkW += darkW;
        leftY += y * darkW;
      } else {
        rightDarkW += darkW;
        rightY += y * darkW;
      }
    }
  }

  if (leftDarkW < 1.5 || rightDarkW < 1.5) return 0;
  const ly = leftY / leftDarkW;
  const ry = rightY / rightDarkW;
  const eyeSpan = Math.max(4, radius * width * 0.8);
  return clamp(Math.atan2(ry - ly, eyeSpan), -0.4, 0.4);
}
