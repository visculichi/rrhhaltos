import React from 'react';
import { AlertTriangle, CheckCircle } from 'lucide-react';
import {
  CalendarSchedule, CalendarShift, CalendarSwap, argentinaTime, effectiveDaySlots,
  resolveShiftPunctuality, selectPunctualityShift, shiftDay
} from './calendarMath';

interface Props {
  userId: string;
  schedules: CalendarSchedule[];
  shifts: CalendarShift[];
  swaps: CalendarSwap[];
  now: Date;
  ready: boolean;
  error: boolean;
}
export function ShiftPunctualitySummary({ userId, schedules, shifts, swaps, now, ready, error }: Props) {
  if (!userId) return <p className="text-xs text-slate-500">Seleccioná un integrante.</p>;
  if (error) return <p role="alert" className="text-xs text-amber-800">No se pudo verificar el turno. Volvé a abrir Horarios para reintentar.</p>;
  if (!ready) return <p role="status" className="text-xs text-slate-500">Verificando fichajes y cambios aprobados…</p>;
  const ownSchedules = schedules.filter(schedule => schedule.user_id === userId);
  const ownShifts = shifts.filter(shift => shift.user_id === userId);
  const context = { userId, swaps };
  const actual = selectPunctualityShift(ownShifts, now, ownSchedules, context);
  const plan = actual ? resolveShiftPunctuality(actual.check_in, ownSchedules, context) : null;
  const reference = plan?.date || shiftDay({
    id: 'reference', user_id: userId, check_in: now.toISOString(), check_out: null
  }, ownSchedules, context);
  const effective = effectiveDaySlots(reference, ownSchedules, context);
  if (effective.review) return <p className="text-xs text-amber-800">Hay cambios de turno incompletos o superpuestos. Revisá las solicitudes antes de calcular la tardanza.</p>;
  if (!effective.slots.length) return <p className="text-xs text-slate-500">No hay turno previsto para esta fecha.</p>;
  const dateLabel = new Date(reference + 'T12:00:00-03:00').toLocaleDateString('es-AR', {
    timeZone: 'America/Argentina/Buenos_Aires', weekday: 'long', day: 'numeric', month: 'short'
  });
  return <div className="flex flex-wrap items-center justify-end gap-x-5 gap-y-2 sm:ml-auto">
    <span className="text-xs text-slate-500">Turno del {dateLabel}{effective.changed ? ' · Cambio aprobado' : ''}</span>
    <div className="flex items-center gap-2"><span className="text-[10px] font-semibold text-slate-500">Horario esperado</span><span className="text-sm font-semibold text-slate-900 tabular-nums">{plan?.slot?.label || effective.slots.map(slot => slot.label).join(' / ')}</span></div>
    <div className="flex items-center gap-2"><span className="text-[10px] font-semibold text-slate-500">Ingreso real</span><span className="text-sm font-semibold text-slate-900 tabular-nums">{actual ? argentinaTime(actual.check_in) : 'Sin ingreso registrado'}</span></div>
    {actual && plan?.slot && <div className={'px-3 py-1.5 rounded-md border flex items-center gap-2 text-xs ' +
      (plan.lateMinutes > 0 ? 'bg-amber-50 text-amber-800 border-amber-200' : 'bg-emerald-50 text-emerald-800 border-emerald-200')}>
      {plan.lateMinutes > 0 ? <AlertTriangle size={16} /> : <CheckCircle size={16} />}
      <span>{plan.lateMinutes > 0 ? 'Llegada tarde: ' + plan.lateMinutes + ' min' : 'Ingreso puntual'}</span>
    </div>}
  </div>;
}
