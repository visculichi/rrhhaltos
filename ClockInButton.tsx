import React, { useState } from 'react';
import { Fingerprint, Loader2, LogOut } from 'lucide-react';

interface ClockInButtonProps {
  onClockIn: () => void;
  onClockOut: () => void;
  isClockedIn: boolean;
  isLoading?: boolean;
  blocked?: boolean;
  startTime?: string | null;
}

export const ClockInButton: React.FC<ClockInButtonProps> = ({ onClockIn, onClockOut, isClockedIn, isLoading, startTime, blocked }) => {
  const [hoverIn, setHoverIn] = useState(false);
  const [hoverOut, setHoverOut] = useState(false);

  const formattedTime = startTime ? new Date(startTime).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : null;

  return (
    <div className="w-full">
      <div className="grid grid-cols-2 gap-3 w-full">
        {/* Ingreso Button */}
        <button
          onClick={onClockIn}
          disabled={blocked || isLoading || isClockedIn}
          onMouseEnter={() => setHoverIn(true)}
          onMouseLeave={() => setHoverIn(false)}
          className={`
            disabled:opacity-50 w-full min-w-0 h-[68px] rounded-[10px] flex gap-2 items-center justify-center px-2 sm:px-4 border 
            transition-colors duration-150 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-500
            ${isClockedIn ? 'cursor-not-allowed border-slate-200 bg-slate-50 text-slate-400' : 'bg-emerald-600 text-white hover:bg-emerald-700 border-emerald-600'}
            ${isLoading ? 'cursor-wait' : ''}
          `}
        >
          {isLoading && !isClockedIn ? (
            <Loader2 size={22} className="animate-spin opacity-80 shrink-0" />
          ) : (
            <Fingerprint size={22} strokeWidth={isClockedIn ? 1 : 2} className={`${hoverIn && !isClockedIn ? 'opacity-100 text-white' : 'opacity-90'} transition-opacity shrink-0`} />
          )}
          <span className="min-w-0 text-left">
            <span className="block text-base leading-5 font-bold">Ingreso</span>
            <span className="block text-xs leading-[14px] opacity-90 line-clamp-2">{isLoading && !isClockedIn ? 'Procesando...' : isClockedIn ? `Turno iniciado: ${formattedTime}` : 'Marcar entrada al local'}</span>
          </span>
        </button>

        {/* Egreso Button */}
        <button
          onClick={onClockOut}
          disabled={blocked || isLoading || !isClockedIn}
          onMouseEnter={() => setHoverOut(true)}
          onMouseLeave={() => setHoverOut(false)}
          className={`
            disabled:opacity-50 w-full min-w-0 h-[68px] rounded-[10px] flex gap-2 items-center justify-center px-2 sm:px-4 border 
            transition-colors duration-150 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-500
            ${!isClockedIn ? 'cursor-not-allowed border-slate-200 bg-slate-50 text-slate-400' : 'bg-slate-900 text-white hover:bg-slate-800 border-slate-900'}
            ${isLoading ? 'cursor-wait' : ''}
          `}
        >
          {isLoading && isClockedIn ? (
            <Loader2 size={22} className="animate-spin opacity-80 shrink-0" />
          ) : (
            <LogOut size={22} strokeWidth={!isClockedIn ? 1 : 2} className={`${hoverOut && isClockedIn ? 'opacity-100 text-white' : 'opacity-90'} transition-opacity shrink-0`} />
          )}
          <span className="min-w-0 text-left">
            <span className="block text-base leading-5 font-semibold">Egreso</span>
            <span className="block text-xs leading-[14px] opacity-90 line-clamp-2">{isLoading && isClockedIn ? 'Procesando...' : isClockedIn ? 'Marcar salida del local' : 'Disponible al iniciar turno'}</span>
          </span>
        </button>
      </div>


    </div>
  );
};
