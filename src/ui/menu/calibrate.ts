import { resetPanels, savePanels, STAGE_H, STAGE_W, type PanelDef } from './layout';

/**
 * Dev-only calibration: onion-skin the reference art over the live menu and drag each panel's four
 * corners. Toggle with F2 (or ?calibrate=1). "Copy JSON" exports quads for DEFAULT_PANELS in layout.ts.
 */
export function startCalibration(stage: HTMLElement, panels: PanelDef[], apply: () => void, refUrl: string): () => void {
  const ref = document.createElement('img');
  ref.className = 'fm-cal-ref';
  ref.src = refUrl;
  ref.alt = '';
  ref.onerror = () => ref.remove();
  stage.appendChild(ref);

  const svgNS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(svgNS, 'svg');
  svg.setAttribute('class', 'fm-cal-poly');
  svg.setAttribute('width', String(STAGE_W));
  svg.setAttribute('height', String(STAGE_H));
  stage.appendChild(svg);

  const handles: HTMLElement[] = [];
  let selected = 0;
  const outlines = panels.map(() => {
    const p = document.createElementNS(svgNS, 'polygon');
    p.setAttribute('fill', 'none'); p.setAttribute('stroke', '#ffe14a'); p.setAttribute('stroke-width', '1.5'); p.setAttribute('stroke-dasharray', '4 3');
    svg.appendChild(p);
    return p;
  });
  const sync = (): void => {
    panels.forEach((pn, i) => {
      outlines[i]!.setAttribute('points', pn.quad.map((q) => `${q.x},${q.y}`).join(' '));
      pn.quad.forEach((q, k) => { const h = handles[i * 4 + k]!; h.style.left = `${q.x}px`; h.style.top = `${q.y}px`; });
    });
    apply();
    savePanels(panels);
  };

  const scaleOf = (): number => stage.getBoundingClientRect().width / STAGE_W;
  panels.forEach((pn, i) => pn.quad.forEach((_, k) => {
    const h = document.createElement('div');
    h.className = 'fm-cal-h'; h.title = `${pn.id} #${k}`;
    h.addEventListener('pointerdown', (e) => {
      e.preventDefault(); h.setPointerCapture(e.pointerId); selected = i;
      handles.forEach((x, j) => x.classList.toggle('sel', Math.floor(j / 4) === i));
      const move = (ev: PointerEvent): void => {
        const r = stage.getBoundingClientRect(), s = scaleOf();
        pn.quad[k] = { x: Math.round((ev.clientX - r.left) / s), y: Math.round((ev.clientY - r.top) / s) };
        sync();
      };
      const up = (): void => { h.removeEventListener('pointermove', move); h.removeEventListener('pointerup', up); };
      h.addEventListener('pointermove', move); h.addEventListener('pointerup', up);
    });
    stage.appendChild(h); handles.push(h);
  }));

  const bar = document.createElement('div');
  bar.className = 'fm-cal-bar';
  bar.innerHTML = `<b>CALIBRATE</b><label>ref opacity <input type="range" min="0" max="100" value="50"></label>
    <button data-a="nudge">arrows nudge selected</button><button data-a="copy">Copy JSON</button><button data-a="reset">Reset</button><span id="fm-cal-msg"></span>`;
  document.body.appendChild(bar);
  bar.querySelector('input')!.addEventListener('input', (e) => { ref.style.opacity = String(Number((e.target as HTMLInputElement).value) / 100); });
  bar.addEventListener('click', (e) => {
    const a = (e.target as HTMLElement).dataset.a;
    if (a === 'copy') {
      const json = JSON.stringify(Object.fromEntries(panels.map((p) => [p.id, p.quad.map((q) => [q.x, q.y])])), null, 1);
      void navigator.clipboard?.writeText(json);
      console.log(json);
      bar.querySelector('#fm-cal-msg')!.textContent = ' copied (also in console)';
    } else if (a === 'reset') { resetPanels(); location.reload(); }
  });
  const key = (e: KeyboardEvent): void => {
    const d: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
    const v = d[e.key];
    if (!v || !e.altKey) return;
    e.preventDefault();
    panels[selected]!.quad.forEach((q) => { q.x += v[0] * (e.shiftKey ? 5 : 1); q.y += v[1] * (e.shiftKey ? 5 : 1); });
    sync();
  };
  window.addEventListener('keydown', key);
  sync();
  return () => { window.removeEventListener('keydown', key); ref.remove(); svg.remove(); handles.forEach((h) => h.remove()); bar.remove(); };
}
