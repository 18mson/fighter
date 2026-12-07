export const FONT = `'VT323','Silkscreen','Press Start 2P',ui-monospace,SFMono-Regular,Menlo,Consolas,monospace`;

export const MENU_CSS = `
.fm-overlay{position:fixed;inset:0;z-index:50;overflow:hidden;color:#d9fff8;font-family:${FONT};font-weight:700;background:#1d1a1b;user-select:none;-webkit-user-select:none;transition:opacity .36s ease}
.fm-overlay *{box-sizing:border-box}
.fm-scene{position:absolute;left:0;top:0;image-rendering:pixelated;image-rendering:crisp-edges}
.fm-stage{position:absolute;left:0;top:0;width:1372px;height:784px;transform-origin:0 0;transition:transform .36s cubic-bezier(.5,0,.8,.4)}
.fm-overlay.fm-leaving{opacity:0}.fm-overlay.fm-leaving .fm-stage{transform:var(--fm-leave)!important}
.fm-p{position:absolute;left:0;top:0;transform-origin:0 0;will-change:transform;overflow:visible}
.fm-fx{position:absolute;inset:0;pointer-events:none;z-index:5}
.fm-fx:before{content:"";position:absolute;inset:0;background:repeating-linear-gradient(0deg,rgba(0,0,0,.14) 0 1px,transparent 1px 3px);mix-blend-mode:multiply}
.fm-fx:after{content:"";position:absolute;inset:0;background:radial-gradient(ellipse at 50% 46%,transparent 55%,rgba(24,8,10,.55) 100%),linear-gradient(0deg,rgba(255,120,70,.08),rgba(255,160,90,.04))}
.fm-bloom{position:absolute;inset:0;pointer-events:none;z-index:4;background:radial-gradient(ellipse 36% 30% at 56% 52%,rgba(120,255,230,.09),transparent 70%)}

/* ---- hologram surfaces */
.holo{position:relative;width:100%;height:100%;border:3px solid #9bfff0;background:linear-gradient(160deg,rgba(18,84,84,.66),rgba(10,48,54,.74));box-shadow:0 0 18px rgba(80,255,226,.4),inset 0 0 22px rgba(120,255,235,.22);color:#c8fff6;animation:fm-flick 5.5s infinite}
.holo:after{content:"";position:absolute;inset:6px;border:1px solid rgba(190,255,245,.16);pointer-events:none}
@keyframes fm-flick{0%,92%,100%{opacity:1}93%{opacity:.88}95%{opacity:.97}96%{opacity:.84}}
.fm-label{display:flex;align-items:center;justify-content:center;width:100%;height:100%;font-size:20px;letter-spacing:.03em;color:#a6fff0;text-shadow:0 0 8px rgba(100,255,230,.7),0 2px 0 rgba(0,40,40,.7);white-space:nowrap}
.fm-title{display:flex;align-items:center;justify-content:center;font-size:54px;letter-spacing:.01em;color:#b4fff0;text-shadow:0 0 14px rgba(100,255,230,.75),0 4px 0 rgba(0,60,60,.6);white-space:nowrap;padding-top:6px}

/* ---- physical slab buttons */
.fm-slab{appearance:none;position:relative;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:2px;width:100%;height:100%;padding:6px 8px;font:inherit;font-size:24px;line-height:1;letter-spacing:.03em;text-align:center;color:#e8efd8;text-shadow:0 2px 0 #1f241c;cursor:pointer;border:4px solid;border-color:#9ca58a #3a4034 #3a4034 #9ca58a;background:linear-gradient(180deg,#68725c,#555e4b);box-shadow:inset 0 0 0 2px rgba(0,0,0,.25),inset 0 -8px 0 rgba(0,0,0,.18),0 5px 0 #20241d;transition:transform .08s,filter .12s,box-shadow .08s}
.fm-slab:hover{filter:brightness(1.18)}.fm-slab:active,.fm-slab.fm-down{transform:translateY(4px);box-shadow:inset 0 0 0 2px rgba(0,0,0,.3),0 1px 0 #20241d}
.fm-slab:focus-visible,.fm-key:focus-visible,.fm-opt:focus-visible,.fm-dial:focus-visible,.fm-pbtn:focus-visible{outline:3px solid #fff7b0;outline-offset:2px}
.fm-slab small{font-size:12px;letter-spacing:.14em;color:#c3cdb0;text-shadow:none}
.fm-slab svg{position:absolute;top:50%;width:24px;height:14px;margin-top:-7px;opacity:.85}.fm-slab svg.l{left:6px}.fm-slab svg.r{right:6px}
.fm-host{display:grid;grid-template-columns:1fr 1fr;gap:26px;padding:34px 30px 26px 30px}
.fm-host .cell{position:relative}

/* ---- profile monitor */
.fm-screen{position:relative;width:100%;height:100%;background:radial-gradient(ellipse at 50% 42%,#12585c,#06262c 85%);border:3px solid #0b1a1a;border-radius:16px/14px;box-shadow:inset 0 0 34px rgba(0,16,18,.95),inset 0 0 8px rgba(120,255,235,.35);overflow:hidden;animation:fm-flick 7s infinite}
.fm-screen:before{content:"";position:absolute;inset:0;z-index:2;pointer-events:none;border-radius:inherit;background:linear-gradient(118deg,rgba(255,255,255,.2) 0,rgba(255,255,255,.06) 16%,transparent 34%),radial-gradient(ellipse at 50% 50%,transparent 52%,rgba(0,12,14,.7) 100%)}
.fm-screen:after{content:"";position:absolute;inset:0;background:repeating-linear-gradient(0deg,rgba(0,0,0,.2) 0 2px,transparent 2px 4px);pointer-events:none}
.fm-avatar{position:absolute;left:50%;top:8px;width:84px;height:84px;margin-left:-42px;image-rendering:pixelated;cursor:pointer;border:0;background:none;padding:0}
.fm-avatar canvas{width:100%;height:100%;image-rendering:pixelated;display:block}
.fm-namebar{position:absolute;left:8px;right:8px;bottom:8px;display:flex;align-items:center;gap:4px;height:28px;padding:0 6px;background:rgba(2,24,28,.9);border:2px solid #2e8f89;color:#d9fff8;font-size:15px}
.fm-namebar span{color:#7fe6d6}.fm-namebar input{flex:1;min-width:0;background:transparent;border:0;outline:0;color:#e9fffb;font:inherit;font-size:15px;padding:0;caret-color:#9bfff0}
.fm-namebar:focus-within{border-color:#c8fff6;box-shadow:0 0 8px rgba(120,255,235,.6)}

/* ---- match settings */
.fm-set{padding:10px 20px 8px 12px;font-size:14px;display:flex;flex-direction:column;gap:6px}
.fm-set h3{margin:0;font-size:14px;line-height:1.1;letter-spacing:.06em;color:#bafff4;font-weight:700}
.fm-row{display:flex;align-items:center;justify-content:space-between}
.fm-switch{appearance:none;position:relative;width:40px;height:20px;border:2px solid #9bfff0;background:#0b3a3c;cursor:pointer;margin:0;border-radius:11px}
.fm-switch:after{content:"";position:absolute;top:2px;left:2px;width:12px;height:12px;border-radius:50%;background:#7fbfb8;transition:transform .15s}
.fm-switch:checked{background:#16857b;box-shadow:0 0 8px #5ff}.fm-switch:checked:after{transform:translateX(20px);background:#eafffb}
.fm-end{display:flex;align-items:center;gap:8px;padding-left:6px}
.fm-dial{appearance:none;position:relative;width:54px;height:54px;border-radius:50%;border:3px solid #3b4036;background:radial-gradient(circle at 36% 30%,#c7ccb8,#7c8470 55%,#4a5044);box-shadow:0 3px 0 #1d2019,inset 0 0 0 2px rgba(255,255,255,.12);cursor:pointer;padding:0;flex:none}
.fm-dial i{position:absolute;left:50%;top:5px;width:5px;height:20px;margin-left:-2.5px;background:#1d2019;transform-origin:50% 22px;transition:transform .2s}
.fm-opts{display:flex;flex-direction:column;gap:0;flex:1}
.fm-opt{appearance:none;background:none;border:0;padding:0 0 0 2px;margin:0;font:inherit;font-size:14px;text-align:left;color:#7fcfc4;cursor:pointer;line-height:1.2;white-space:nowrap}
.fm-opt.on{color:#fff;text-shadow:0 0 8px #5fffe6}.fm-opt:disabled{opacity:.4;cursor:not-allowed}
.fm-limit{display:grid;grid-template-columns:24px 1fr 46px;align-items:center;gap:6px;font-size:15px;white-space:nowrap}
.fm-limit .v{color:#7fcfc4}.fm-limit .v.on{color:#fff;text-shadow:0 0 8px #5fffe6}
.fm-range{appearance:none;width:100%;height:12px;margin:0;background:#0a3436;border:2px solid #3b8f88;cursor:pointer}
.fm-range::-webkit-slider-thumb{appearance:none;width:14px;height:20px;background:#b5bba6;border:2px solid #3b4036;box-shadow:0 2px 0 #1d2019}
.fm-range::-moz-range-thumb{width:10px;height:16px;background:#b5bba6;border:2px solid #3b4036;border-radius:0}
.fm-desc{font-size:13px;line-height:1.1;color:#a4efe3;margin-top:2px}
.fm-scroll{position:absolute;right:6px;top:12px;bottom:12px;width:6px;border:1px solid #6fe;background:rgba(0,0,0,.2)}.fm-scroll:after{content:"";position:absolute;left:0;right:0;top:0;height:70%;background:#9bfff0}

/* ---- rooms */
.fm-rooms{padding:6px 8px;font-size:13px;display:flex;flex-direction:column;gap:3px}
.fm-rooms h4{margin:0;font-size:13px;line-height:1;color:#c8fff6;font-weight:700}
.fm-roomlist{flex:1;overflow:auto;display:flex;flex-direction:column;gap:3px;scrollbar-width:thin;scrollbar-color:#5fe #063}
.fm-room{overflow:hidden;display:flex;align-items:center;justify-content:space-between;gap:4px;padding:2px 4px;background:rgba(2,26,30,.7);border:1px solid rgba(140,255,240,.3);font-size:11px;white-space:nowrap}
.fm-room>span{min-width:0;overflow:hidden;text-overflow:ellipsis}.fm-room button{flex:none}.fm-room b{color:#ffe58a}.fm-room button{font:inherit;font-size:12px;padding:0 6px;height:16px;border:2px solid #9bfff0;background:#0d5a58;color:#eafffb;cursor:pointer}.fm-room button:disabled{opacity:.4;cursor:default}
.fm-note{font-size:12px;color:#8fe0d4;line-height:1.1}.fm-note.err{color:#ffb1a5}
.fm-pbtn{appearance:none;width:100%;height:100%;font:inherit;font-size:15px;letter-spacing:0;white-space:nowrap;color:#e8fffb;cursor:pointer;border:3px solid #9bfff0;background:linear-gradient(160deg,rgba(20,100,98,.8),rgba(10,60,62,.85));box-shadow:0 0 12px rgba(80,255,226,.45),inset 0 0 14px rgba(120,255,235,.25)}
.fm-pbtn:hover{filter:brightness(1.25)}.fm-pbtn:active{transform:translateY(2px)}.fm-pbtn:disabled{opacity:.5;cursor:default}
.fm-globe{width:100%;height:100%;display:block}

/* ---- join */
.fm-lcd{position:relative;width:100%;height:100%;display:flex;align-items:center;padding:0 22px;background:linear-gradient(180deg,#0c2b30,#06171b);border:4px solid #1c3837;box-shadow:inset 0 0 22px rgba(60,255,225,.22);color:#a8fff0;font-size:22px;letter-spacing:.05em;text-shadow:0 0 8px rgba(100,255,230,.6);white-space:nowrap;overflow:hidden}
.fm-lcd.ph{color:#6ac9bd}.fm-lcd.bad{color:#ffb1a5;animation:fm-shake .3s}
.fm-lcd .cur{display:inline-block;width:14px;height:3px;background:#a8fff0;margin-left:4px;animation:fm-blink 1s steps(2) infinite;vertical-align:-8px}
@keyframes fm-blink{50%{opacity:0}}@keyframes fm-shake{25%{transform:translateX(-5px)}75%{transform:translateX(5px)}}
.fm-pad{display:grid;grid-template-columns:repeat(3,1fr);grid-auto-rows:1fr;gap:6px;width:100%;height:100%;padding:3px}
.fm-key{appearance:none;font:inherit;font-size:20px;color:#e8efd8;cursor:pointer;border:3px solid;border-color:#a3ac90 #3a4034 #3a4034 #a3ac90;background:linear-gradient(180deg,#68725c,#515a47);box-shadow:0 3px 0 #1c201a;text-shadow:0 2px 0 #1f241c;padding:0}
.fm-key:hover{filter:brightness(1.2)}.fm-key:active,.fm-key.fm-down{transform:translateY(3px);box-shadow:0 0 0 #1c201a}
.fm-status{display:flex;align-items:center;width:100%;height:100%;padding:0 10px;font-size:15px;letter-spacing:.04em;color:#9fe9dc;background:rgba(5,24,26,.72);border:2px solid #2a6a66;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.fm-status.err{color:#ffb1a5;border-color:#a55}

/* ---- calibration */
.fm-cal-ref{position:absolute;left:0;top:0;width:1372px;height:784px;z-index:20;pointer-events:none;opacity:.5}
.fm-cal-h{position:absolute;z-index:30;width:14px;height:14px;margin:-7px 0 0 -7px;border-radius:50%;background:#ffe14a;border:2px solid #000;cursor:grab}.fm-cal-h.sel{background:#ff5a4a}
.fm-cal-bar{position:fixed;left:8px;bottom:8px;z-index:70;display:flex;gap:8px;align-items:center;padding:6px 10px;background:rgba(0,0,0,.82);color:#fff;font:12px ui-monospace,monospace}
.fm-cal-bar button{font:inherit;padding:3px 8px;cursor:pointer}
.fm-cal-poly{position:absolute;inset:0;z-index:25;pointer-events:none;overflow:visible}
.fm-banner{position:fixed;top:8px;left:50%;transform:translateX(-50%);background:rgba(12,29,31,.95);border:1px solid rgba(148,218,209,.55);padding:7px 12px;z-index:60;font:12px ui-monospace,Menlo,Consolas,monospace;color:#f1f5f9;pointer-events:none}.fm-banner.err{border-color:#ff8e7e;color:#ffb1a5}
@media(prefers-reduced-motion:reduce){.holo,.fm-screen,.fm-lcd .cur,.fm-stage{animation:none!important;transition:none!important}.fm-overlay{transition:none}}
`;
