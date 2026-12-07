import React from 'react';

interface MenuLabelProps {
  children: React.ReactNode;
  className?: string;
}

export const MenuLabel: React.FC<MenuLabelProps> = ({ children, className = '' }) => (
  <div
    className={`flex items-center justify-center w-full h-full text-[20px] tracking-[0.03em] text-[#a6fff0] [text-shadow:0_0_8px_rgba(100,255,230,0.7),0_2px_0_rgba(0,40,40,0.7)] whitespace-nowrap ${className}`}
  >
    {children}
  </div>
);
