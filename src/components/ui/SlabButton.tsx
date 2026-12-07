import React from 'react';

export const SlabButton: React.FC<React.ButtonHTMLAttributes<HTMLButtonElement>> = ({
  className = '',
  children,
  ...props
}) => (
  <button
    type="button"
    className={`appearance-none relative flex flex-col items-center justify-center gap-0.5 w-full h-full px-2 py-1.5 font-[inherit] text-[24px] leading-none tracking-[0.03em] text-center text-[#e8efd8] [text-shadow:0_2px_0_#1f241c] cursor-pointer border-4 border-t-[#9ca58a] border-r-[#3a4034] border-b-[#3a4034] border-l-[#9ca58a] bg-[linear-gradient(180deg,#68725c,#555e4b)] shadow-[inset_0_0_0_2px_rgba(0,0,0,0.25),inset_0_-8px_0_rgba(0,0,0,0.18),0_5px_0_#20241d] transition-[transform,filter,box-shadow] duration-75 hover:brightness-[1.18] active:translate-y-1 active:shadow-[inset_0_0_0_2px_rgba(0,0,0,0.3),0_1px_0_#20241d] focus-visible:outline-[3px] focus-visible:outline-[#fff7b0] focus-visible:outline-offset-2 ${className}`}
    {...props}
  >
    {children}
  </button>
);
