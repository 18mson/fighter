import React from 'react';

interface JetIconProps {
  side: 'l' | 'r';
  className?: string;
}

export const JetIcon: React.FC<JetIconProps> = ({ side, className = '' }) => (
  <svg
    className={`absolute top-1/2 w-6 h-[14px] -mt-[7px] opacity-85 ${side === 'l' ? 'left-1.5' : 'right-1.5'} ${className}`}
    viewBox="0 0 34 20"
    fill="currentColor"
    shapeRendering="crispEdges"
  >
    <path
      d="M1 10h8l5-8h3l-2 8h4l6-3h3l-3 5 3 5h-3l-6-3h-4l2 8h-3l-5-8H1z"
      transform="scale(1 .86) translate(0 .8)"
    />
  </svg>
);
