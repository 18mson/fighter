import React from 'react';

export type BadgeVariant = 'ok' | 'info' | 'warn' | 'danger';

interface BadgeProps {
  variant?: BadgeVariant;
  children: React.ReactNode;
  className?: string;
}

const VARIANT_CLASSES: Record<BadgeVariant, string> = {
  ok: 'bg-emerald-500/15 border-emerald-400/45 text-emerald-300',
  info: 'bg-teal-400/15 border-teal-300/40 text-teal-300',
  warn: 'bg-amber-500/15 border-amber-400/45 text-amber-300',
  danger: 'bg-red-500/15 border-red-400/45 text-red-300',
};

export const Badge: React.FC<BadgeProps> = ({ variant = 'info', children, className = '' }) => (
  <span
    className={`inline-flex items-center gap-1.5 text-xs font-semibold px-2.5 py-1 rounded-full border ${VARIANT_CLASSES[variant]} ${className}`}
  >
    {children}
  </span>
);
