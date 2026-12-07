const TEST_PAGE_CSS = `
.tp-root {
  position: fixed;
  inset: 0;
  z-index: 100;
  overflow-y: auto;
  background: radial-gradient(circle at 20% 10%, #13253e 0%, #0b1320 65%);
  color: var(--hud-fg, #f1f5f9);
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  user-select: text;
  -webkit-user-select: text;
  touch-action: auto;
  padding: 32px 20px 64px;
}

.tp-root * {
  box-sizing: border-box;
}

.tp-container {
  max-width: 960px;
  margin: 0 auto;
  display: flex;
  flex-direction: column;
  gap: 24px;
}

.tp-header {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding-bottom: 16px;
  border-bottom: 1px solid rgba(94, 234, 212, 0.25);
}

.tp-title {
  font-size: 24px;
  font-weight: 700;
  color: var(--hud-accent, #5eead4);
  letter-spacing: 0.04em;
}

.tp-subtitle {
  margin-top: 4px;
  font-size: 13px;
  color: #94a3b8;
}

.tp-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(280px, 1fr));
  gap: 16px;
}

.tp-card {
  background: var(--panel-bg, rgba(20, 34, 56, 0.78));
  border: 1px solid var(--panel-border, rgba(148, 163, 184, 0.35));
  border-radius: 10px;
  padding: 18px;
  display: flex;
  flex-direction: column;
  gap: 14px;
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.28);
}

.tp-card-title {
  font-size: 14px;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.08em;
  color: #cbd5e1;
}

.tp-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
}

.tp-btn {
  appearance: none;
  border: 1px solid rgba(148, 163, 184, 0.4);
  background: #1e293b;
  color: #f1f5f9;
  font: inherit;
  font-size: 13px;
  font-weight: 600;
  padding: 8px 14px;
  border-radius: 6px;
  cursor: pointer;
  transition: transform 0.08s ease, filter 0.15s ease, border-color 0.15s ease;
}

.tp-btn:hover:not(:disabled) {
  filter: brightness(1.15);
  border-color: #94a3b8;
}

.tp-btn:active:not(:disabled) {
  transform: translateY(1px);
}

.tp-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.tp-btn-primary {
  background: #0f766e;
  border-color: #5eead4;
  color: #ecfeff;
}

.tp-btn-danger {
  background: #7f1d1d;
  border-color: #f87171;
  color: #fef2f2;
}

.tp-badge {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  font-weight: 600;
  padding: 4px 10px;
  border-radius: 999px;
  border: 1px solid transparent;
}

.tp-badge-ok {
  background: rgba(16, 185, 129, 0.15);
  border-color: rgba(52, 211, 153, 0.45);
  color: #6ee7b7;
}

.tp-badge-warn {
  background: rgba(245, 158, 11, 0.15);
  border-color: rgba(251, 191, 36, 0.45);
  color: #fcd34d;
}

.tp-badge-danger {
  background: rgba(239, 68, 68, 0.15);
  border-color: rgba(248, 113, 113, 0.45);
  color: #fca5a5;
}

.tp-badge-info {
  background: rgba(94, 234, 212, 0.12);
  border-color: rgba(94, 234, 212, 0.4);
  color: #5eead4;
}

.tp-field {
  display: flex;
  flex-direction: column;
  gap: 6px;
  font-size: 12px;
  color: #cbd5e1;
}

.tp-input {
  width: 100%;
  background: rgba(15, 23, 42, 0.85);
  border: 1px solid rgba(148, 163, 184, 0.35);
  border-radius: 6px;
  padding: 8px 10px;
  color: #f8fafc;
  font: inherit;
  font-size: 13px;
  outline: none;
}

.tp-input:focus {
  border-color: #5eead4;
  box-shadow: 0 0 0 2px rgba(94, 234, 212, 0.18);
}

.tp-switch-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  font-size: 13px;
}

.tp-switch {
  appearance: none;
  position: relative;
  width: 42px;
  height: 22px;
  border-radius: 999px;
  background: #1e293b;
  border: 1px solid rgba(148, 163, 184, 0.5);
  cursor: pointer;
  transition: background 0.15s ease, border-color 0.15s ease;
}

.tp-switch::after {
  content: "";
  position: absolute;
  top: 2px;
  left: 2px;
  width: 16px;
  height: 16px;
  border-radius: 50%;
  background: #94a3b8;
  transition: transform 0.15s ease, background 0.15s ease;
}

.tp-switch:checked {
  background: #0f766e;
  border-color: #5eead4;
}

.tp-switch:checked::after {
  transform: translateX(20px);
  background: #ecfeff;
}

.tp-alert {
  padding: 10px 12px;
  border-radius: 8px;
  font-size: 12px;
  line-height: 1.5;
  border: 1px solid rgba(94, 234, 212, 0.35);
  background: rgba(15, 118, 110, 0.18);
  color: #ccfbf1;
}

.tp-toast {
  position: fixed;
  right: 20px;
  bottom: 20px;
  z-index: 120;
  padding: 10px 14px;
  border-radius: 8px;
  background: #0f172a;
  border: 1px solid #5eead4;
  color: #ecfeff;
  font-size: 13px;
  box-shadow: 0 10px 25px rgba(0, 0, 0, 0.45);
  opacity: 0;
  transform: translateY(8px);
  pointer-events: none;
  transition: opacity 0.18s ease, transform 0.18s ease;
}

.tp-toast.show {
  opacity: 1;
  transform: translateY(0);
}
`;

/**
 * Renders the `/test` sample component showcase page.
 */
export function showTestPage(): void {
  if (!document.getElementById('tp-style')) {
    const style = document.createElement('style');
    style.id = 'tp-style';
    style.textContent = TEST_PAGE_CSS;
    document.head.appendChild(style);
  }

  const root = document.createElement('div');
  root.className = 'tp-root';

  root.innerHTML = `
    <div class="tp-container">
      <header class="tp-header">
        <div>
          <div class="tp-title">/test — Sample Components</div>
          <div class="tp-subtitle">Halaman sandbox komponen UI untuk project Fighter</div>
        </div>
        <button type="button" class="tp-btn tp-btn-primary" id="tp-back-btn">← Kembali ke Menu</button>
      </header>

      <div class="tp-grid">
        <section class="tp-card">
          <div class="tp-card-title">Buttons &amp; Counter</div>
          <div class="tp-row">
            <button type="button" class="tp-btn tp-btn-primary" id="tp-count-btn">Primary (0)</button>
            <button type="button" class="tp-btn" id="tp-toast-btn">Show Toast</button>
            <button type="button" class="tp-btn tp-btn-danger">Danger</button>
            <button type="button" class="tp-btn" disabled>Disabled</button>
          </div>
          <div class="tp-alert" id="tp-btn-status">Klik tombol Primary atau Show Toast untuk mencoba interaksi.</div>
        </section>

        <section class="tp-card">
          <div class="tp-card-title">Status Badges</div>
          <div class="tp-row">
            <span class="tp-badge tp-badge-ok">● Online</span>
            <span class="tp-badge tp-badge-info">Co-op Mode</span>
            <span class="tp-badge tp-badge-warn">High Ping</span>
            <span class="tp-badge tp-badge-danger">Disconnected</span>
          </div>
          <div class="tp-alert">
            Komponen badge ini bisa dipakai ulang untuk status room, koneksi PeerJS, atau indikator HUD.
          </div>
        </section>

        <section class="tp-card">
          <div class="tp-card-title">Form Controls</div>
          <label class="tp-field">
            <span>Callsign / Nama Pilot</span>
            <input type="text" class="tp-input" id="tp-callsign" value="VIPER-01" maxlength="20" />
          </label>
          <label class="tp-field">
            <span>Radar Range: <strong id="tp-range-val">60%</strong></span>
            <input type="range" id="tp-range" min="0" max="100" value="60" />
          </label>
          <label class="tp-switch-row">
            <span>Auto-Lock Target</span>
            <input type="checkbox" class="tp-switch" id="tp-toggle" checked />
          </label>
          <div class="tp-alert" id="tp-form-preview">Pilot: VIPER-01 | Range: 60% | Auto-Lock: ON</div>
        </section>
      </div>
    </div>
    <div class="tp-toast" id="tp-toast">Notifikasi sample toast muncul!</div>
  `;

  document.body.appendChild(root);

  const backBtn = root.querySelector<HTMLButtonElement>('#tp-back-btn')!;
  const countBtn = root.querySelector<HTMLButtonElement>('#tp-count-btn')!;
  const toastBtn = root.querySelector<HTMLButtonElement>('#tp-toast-btn')!;
  const btnStatus = root.querySelector<HTMLDivElement>('#tp-btn-status')!;
  const toast = root.querySelector<HTMLDivElement>('#tp-toast')!;

  const callsignInput = root.querySelector<HTMLInputElement>('#tp-callsign')!;
  const rangeInput = root.querySelector<HTMLInputElement>('#tp-range')!;
  const rangeVal = root.querySelector<HTMLElement>('#tp-range-val')!;
  const toggleInput = root.querySelector<HTMLInputElement>('#tp-toggle')!;
  const formPreview = root.querySelector<HTMLDivElement>('#tp-form-preview')!;

  let count = 0;
  let toastTimer: number | undefined;

  backBtn.addEventListener('click', () => {
    window.location.href = '/';
  });

  countBtn.addEventListener('click', () => {
    count += 1;
    countBtn.textContent = `Primary (${count})`;
    btnStatus.textContent = `Tombol Primary diklik ${count} kali.`;
  });

  toastBtn.addEventListener('click', () => {
    toast.classList.add('show');
    if (toastTimer !== undefined) window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => {
      toast.classList.remove('show');
    }, 2200);
  });

  const updateFormPreview = (): void => {
    const callsign = callsignInput.value.trim() || 'UNNAMED';
    const range = rangeInput.value;
    const lock = toggleInput.checked ? 'ON' : 'OFF';
    rangeVal.textContent = `${range}%`;
    formPreview.textContent = `Pilot: ${callsign} | Range: ${range}% | Auto-Lock: ${lock}`;
  };

  callsignInput.addEventListener('input', updateFormPreview);
  rangeInput.addEventListener('input', updateFormPreview);
  toggleInput.addEventListener('change', updateFormPreview);
}
