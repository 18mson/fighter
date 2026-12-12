export const FONT = `'VT323','Silkscreen','Press Start 2P',ui-monospace,SFMono-Regular,Menlo,Consolas,monospace`;

/**
 * Custom CSS rules that Tailwind utilities cannot express cleanly:
 * pseudo-elements (:before/:after), @keyframes, range slider thumbs,
 * pixel-art image-rendering, scrollbar-color, and calibration handles.
 */
export const MENU_CSS = `
.fm-overlay{font-family:${FONT}}
.fm-overlay *{box-sizing:border-box}
.fm-scene,.fm-avatar,.fm-avatar canvas{image-rendering:pixelated}
.fm-scene{image-rendering:crisp-edges}
.fm-overlay.fm-leaving{opacity:0}.fm-overlay.fm-leaving .fm-stage{transform:var(--fm-leave)!important}
.fm-pad-focus{outline:3px solid #fff7b0!important;outline-offset:2px;box-shadow:0 0 0 5px rgba(255,247,176,.25)!important}
.fm-fx:before{content:"";position:absolute;inset:0;background:repeating-linear-gradient(0deg,rgba(0,0,0,.14) 0 1px,transparent 1px 3px);mix-blend-mode:multiply}
.fm-fx:after{content:"";position:absolute;inset:0;background:radial-gradient(ellipse at 50% 46%,transparent 55%,rgba(24,8,10,.55) 100%),linear-gradient(0deg,rgba(255,120,70,.08),rgba(255,160,90,.04))}

/* ---- hologram surfaces & animations */
.holo{position:relative;width:100%;height:100%;border:3px solid #9bfff0;background:linear-gradient(160deg,rgba(18,84,84,.66),rgba(10,48,54,.74));box-shadow:0 0 18px rgba(80,255,226,.4),inset 0 0 22px rgba(120,255,235,.22);color:#c8fff6;animation:fm-flick 5.5s infinite}
.holo:after{content:"";position:absolute;inset:6px;border:1px solid rgba(190,255,245,.16);pointer-events:none}
@keyframes fm-flick{0%,92%,100%{opacity:1}93%{opacity:.88}95%{opacity:.97}96%{opacity:.84}}

/* ---- profile monitor CRT glass */
.fm-screen{position:relative;width:100%;height:100%;background:radial-gradient(ellipse at 50% 42%,#12585c,#06262c 85%);border:3px solid #0b1a1a;border-radius:16px/14px;box-shadow:inset 0 0 34px rgba(0,16,18,.95),inset 0 0 8px rgba(120,255,235,.35);overflow:hidden;animation:fm-flick 7s infinite}
.fm-screen:before{content:"";position:absolute;inset:0;z-index:2;pointer-events:none;border-radius:inherit;background:linear-gradient(118deg,rgba(255,255,255,.2) 0,rgba(255,255,255,.06) 16%,transparent 34%),radial-gradient(ellipse at 50% 50%,transparent 52%,rgba(0,12,14,.7) 100%)}
.fm-screen:after{content:"";position:absolute;inset:0;background:repeating-linear-gradient(0deg,rgba(0,0,0,.2) 0 2px,transparent 2px 4px);pointer-events:none}

/* ---- match settings custom controls */
.fm-switch{appearance:none;position:relative;width:40px;height:20px;border:2px solid #9bfff0;background:#0b3a3c;cursor:pointer;margin:0;border-radius:11px}
.fm-switch:after{content:"";position:absolute;top:2px;left:2px;width:12px;height:12px;border-radius:50%;background:#7fbfb8;transition:transform .15s}
.fm-switch:checked{background:#16857b;box-shadow:0 0 8px #5ff}.fm-switch:checked:after{transform:translateX(20px);background:#eafffb}
.fm-dial{appearance:none;position:relative;width:54px;height:54px;border-radius:50%;border:3px solid #3b4036;background:radial-gradient(circle at 36% 30%,#c7ccb8,#7c8470 55%,#4a5044);box-shadow:0 3px 0 #1d2019,inset 0 0 0 2px rgba(255,255,255,.12);cursor:pointer;padding:0;flex:none}
.fm-dial i{position:absolute;left:50%;top:5px;width:5px;height:20px;margin-left:-2.5px;background:#1d2019;transform-origin:50% 22px;transition:transform .2s}
.fm-range{appearance:none;width:100%;height:12px;margin:0;background:#0a3436;border:2px solid #3b8f88;cursor:pointer}
.fm-range::-webkit-slider-thumb{appearance:none;width:14px;height:20px;background:#b5bba6;border:2px solid #3b4036;box-shadow:0 2px 0 #1d2019}
.fm-range::-moz-range-thumb{width:10px;height:16px;background:#b5bba6;border:2px solid #3b4036;border-radius:0}
.fm-scroll:after{content:"";position:absolute;left:0;right:0;top:0;height:70%;background:#9bfff0}

/* ---- rooms scrollbar & LCD animations */
.fm-roomlist{scrollbar-width:thin;scrollbar-color:#5fe #063}
.fm-lcd.bad{color:#ffb1a5;animation:fm-shake .3s}
.fm-lcd .cur{display:inline-block;width:14px;height:3px;background:#a8fff0;margin-left:4px;animation:fm-blink 1s steps(2) infinite;vertical-align:-8px}
@keyframes fm-blink{50%{opacity:0}}@keyframes fm-shake{25%{transform:translateX(-5px)}75%{transform:translateX(5px)}}

/* ---- calibration (used by calibrate.ts) */
.fm-cal-ref{position:absolute;left:0;top:0;width:1372px;height:784px;z-index:20;pointer-events:none;opacity:.5}
.fm-cal-h{position:absolute;z-index:30;width:14px;height:14px;margin:-7px 0 0 -7px;border-radius:50%;background:#ffe14a;border:2px solid #000;cursor:grab}.fm-cal-h.sel{background:#ff5a4a}
.fm-cal-bar{position:fixed;left:8px;bottom:8px;z-index:70;display:flex;gap:8px;align-items:center;padding:6px 10px;background:rgba(0,0,0,.82);color:#fff;font:12px ui-monospace,monospace}
.fm-cal-bar button{font:inherit;padding:3px 8px;cursor:pointer}
.fm-cal-poly{position:absolute;inset:0;z-index:25;pointer-events:none;overflow:visible}

@media(prefers-reduced-motion:reduce){.holo,.fm-screen,.fm-lcd .cur,.fm-stage{animation:none!important;transition:none!important}.fm-overlay{transition:none}}
`;
