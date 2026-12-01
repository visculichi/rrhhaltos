import React from 'react';

interface LayoutProps {
  children: React.ReactNode;
}

export const Layout: React.FC<LayoutProps> = ({ children }) => {
  return (
    <div className="relative w-full h-screen overflow-hidden bg-slate-50 flex font-montserrat lowercase text-slate-800">
      <div className="relative w-full h-full flex">
        {children}
      </div>
    </div>
  );
};
