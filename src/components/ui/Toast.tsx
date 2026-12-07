import React from 'react';

interface ToastProps {
  open: boolean;
  message: string;
}

export const Toast: React.FC<ToastProps> = ({ open, message }) => (
  <div
    className={`fixed right-5 bottom-5 z-120 px-3.5 py-2.5 rounded-lg bg-slate-900 border border-teal-300 text-cyan-50 text-xs shadow-xl transition-all duration-200 pointer-events-none ${
      open ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-2'
    }`}
  >
    {message}
  </div>
);
