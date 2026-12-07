import QRCode from 'qrcode';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { BannerState } from '../../store/appStore';

interface RoomBannerProps {
  banner: BannerState;
}

type CopiedField = 'code' | 'url' | null;

export const RoomBanner: React.FC<RoomBannerProps> = ({ banner }) => {
  const [copied, setCopied] = useState<CopiedField>(null);
  const [qrOpen, setQrOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const qrCanvasRef = useRef<HTMLCanvasElement>(null);
  const timerRef = useRef<number | undefined>(undefined);

  const joinUrl = useMemo(() => {
    if (!banner.roomCode || typeof window === 'undefined') return '';
    return `${window.location.origin}${window.location.pathname}?join=${encodeURIComponent(banner.roomCode)}`;
  }, [banner.roomCode]);

  useEffect(() => {
    setQrOpen(false);
    setCopied(null);
  }, [banner.roomCode]);

  useEffect(() => {
    return () => {
      if (timerRef.current !== undefined) window.clearTimeout(timerRef.current);
    };
  }, []);

  useEffect(() => {
    if (!qrOpen || !joinUrl || !qrCanvasRef.current) return;
    void QRCode.toCanvas(qrCanvasRef.current, joinUrl, {
      width: 200,
      margin: 2,
      color: {
        dark: '#0b1320',
        light: '#ffffff',
      },
    });
  }, [qrOpen, joinUrl]);

  useEffect(() => {
    if (!qrOpen) return;
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') setQrOpen(false);
    };
    const onPointerDown = (e: PointerEvent): void => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setQrOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('pointerdown', onPointerDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('pointerdown', onPointerDown);
    };
  }, [qrOpen]);

  const copyText = (field: Exclude<CopiedField, null>, value: string, btn: HTMLButtonElement): void => {
    btn.blur();
    const markCopied = (): void => {
      setCopied(field);
      if (timerRef.current !== undefined) window.clearTimeout(timerRef.current);
      timerRef.current = window.setTimeout(() => setCopied(null), 1500);
    };
    if (navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(value).then(markCopied, () => {
        /* ignore clipboard rejection */
      });
    }
  };

  if (!banner.roomCode) {
    return (
      <div
        className={`fixed top-2 left-1/2 -translate-x-1/2 bg-[#0c1d1f]/95 border px-3 py-1.75 z-60 font-mono text-xs pointer-events-none ${
          banner.kind === 'error'
            ? 'border-[#ff8e7e] text-[#ffb1a5]'
            : 'border-[#94dad1]/55 text-slate-100'
        }`}
      >
        {banner.text}
      </div>
    );
  }

  return (
    <div ref={containerRef} className="fixed top-2 left-1/2 -translate-x-1/2 z-60 font-mono text-xs">
      <div className="pointer-events-auto flex items-center gap-2 bg-[#0c1d1f]/95 border border-[#94dad1]/55 px-3 py-1.5 text-slate-100 shadow-lg whitespace-nowrap">
        <span>
          Room code: <strong className="text-teal-300 tracking-wider">{banner.roomCode}</strong>
        </span>

        <div className="flex items-center gap-1 border-l border-[#94dad1]/25 pl-2">
          {/* Copy Room Code */}
          <button
            type="button"
            title={copied === 'code' ? 'Code copied!' : 'Copy room code'}
            aria-label="Copy room code"
            onClick={(e) => {
              e.stopPropagation();
              copyText('code', banner.roomCode!, e.currentTarget);
            }}
            className={`inline-flex items-center gap-1 px-1.5 py-1 rounded border text-[11px] cursor-pointer transition ${
              copied === 'code'
                ? 'border-emerald-400 bg-emerald-950/70 text-emerald-300'
                : 'border-[#94dad1]/35 bg-[#102b2e] hover:border-teal-300 text-teal-100'
            }`}
          >
            {copied === 'code' ? (
              <svg className="w-3.5 h-3.5" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M3 8.5l3.2 3.2L13 4.8" />
              </svg>
            ) : (
              <svg className="w-3.5 h-3.5" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
                <rect x="5" y="5" width="8" height="9" rx="1" />
                <path d="M3 11V3a1 1 0 0 1 1-1h6" />
              </svg>
            )}
            <span>{copied === 'code' ? 'Copied' : 'Code'}</span>
          </button>

          {/* Copy Join URL */}
          <button
            type="button"
            title={copied === 'url' ? 'URL copied!' : 'Copy invite URL'}
            aria-label="Copy invite URL"
            onClick={(e) => {
              e.stopPropagation();
              copyText('url', joinUrl, e.currentTarget);
            }}
            className={`inline-flex items-center gap-1 px-1.5 py-1 rounded border text-[11px] cursor-pointer transition ${
              copied === 'url'
                ? 'border-emerald-400 bg-emerald-950/70 text-emerald-300'
                : 'border-[#94dad1]/35 bg-[#102b2e] hover:border-teal-300 text-teal-100'
            }`}
          >
            {copied === 'url' ? (
              <svg className="w-3.5 h-3.5" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M3 8.5l3.2 3.2L13 4.8" />
              </svg>
            ) : (
              <svg className="w-3.5 h-3.5" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
                <path d="M6.5 9.5l3-3" />
                <path d="M7.5 11.5l-1.2 1.2a2.5 2.5 0 0 1-3.5-3.5L4 8" />
                <path d="M8.5 4.5l1.2-1.2a2.5 2.5 0 0 1 3.5 3.5L12 8" />
              </svg>
            )}
            <span>{copied === 'url' ? 'Copied' : 'URL'}</span>
          </button>

          {/* Toggle Large QR Code Dropdown */}
          <button
            type="button"
            title="Show QR code"
            aria-label="Show QR code"
            aria-expanded={qrOpen}
            onClick={(e) => {
              e.stopPropagation();
              e.currentTarget.blur();
              setQrOpen((o) => !o);
            }}
            className={`inline-flex items-center justify-center p-1 rounded border cursor-pointer transition ${
              qrOpen
                ? 'border-teal-300 bg-teal-900/80 text-white'
                : 'border-[#94dad1]/35 bg-[#102b2e] hover:border-teal-300 text-teal-100'
            }`}
          >
            <svg className="w-4 h-4" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
              <path d="M2 2h5v5H2V2zm1.5 1.5v2h2v-2h-2zM9 2h5v5H9V2zm1.5 1.5v2h2v-2h-2zM2 9h5v5H2V9zm1.5 1.5v2h2v-2h-2zM9 9h2v2H9V9zm3 0h2v2h-2V9zm-3 3h2v2H9v-2zm3 1h2v1h-2v-1zm1-2h1v2h-1v-2z" />
            </svg>
          </button>
        </div>
      </div>

      {qrOpen && (
        <div className="pointer-events-auto mt-2 mx-auto w-60 rounded-md border border-[#94dad1]/65 bg-[#0b191c]/98 p-3 shadow-2xl flex flex-col items-center gap-2 text-center">
          <div className="w-full flex items-center justify-between text-[11px] text-teal-200">
            <span>SCAN TO JOIN ({banner.roomCode})</span>
            <button
              type="button"
              aria-label="Close QR dropdown"
              onClick={(e) => {
                e.stopPropagation();
                e.currentTarget.blur();
                setQrOpen(false);
              }}
              className="px-1.5 py-0.5 rounded border border-[#94dad1]/30 hover:border-teal-300 text-slate-300 hover:text-white cursor-pointer"
            >
              ✕
            </button>
          </div>
          <div className="rounded bg-white p-1.5">
            <canvas ref={qrCanvasRef} width={200} height={200} className="block w-50 h-50" />
          </div>
          <div className="w-full truncate text-[10px] text-slate-400" title={joinUrl}>
            {joinUrl}
          </div>
        </div>
      )}
    </div>
  );
};
