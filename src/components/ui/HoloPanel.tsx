import React from 'react';

interface HoloPanelProps extends React.HTMLAttributes<HTMLDivElement> {
  children: React.ReactNode;
}

export const HoloPanel: React.FC<HoloPanelProps> = ({ className = '', children, ...props }) => (
  <div className={`holo ${className}`} {...props}>
    {children}
  </div>
);
