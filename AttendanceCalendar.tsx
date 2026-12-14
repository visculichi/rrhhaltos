import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, RefreshCw, Settings, X } from 'lucide-react';
import { supabase } from './supabaseClient';
import { Employee, User } from './types';
import {
  argentinaDateKey, argentinaTime, attendanceTone, buenosAiresHolidays, CalendarRules,
  CalendarSchedule, CalendarShift, dateAt, DEFAULT_CALENDAR_RULES, minutesAsHours, moveDate,
  CalendarSwap, PublicHoliday, summarizeDay
} from './calendarMath';

interface Props { employees: Employee[]; schedules: CalendarSchedule[]; currentUser: User; now: Date; }
const tones = {
  green: 'bg-emerald-50 border-emerald-200 text-emerald-800',
  yellow: 'bg-amber-50 border-amber-200 text-amber-800',
  red: 'bg-red-50 border-red-200 text-red-800',
  holiday: 'bg-violet-50 border-violet-200 text-violet-800',
  empty: 'bg-slate-50 border-slate-200 text-slate-500'
};
const validRules = (rules: CalendarRules) => Number.isInteger(rules.yellow) &&
  Number.isInteger(rules.red) && rules.yellow >= 1 && rules.red > rules.yellow && rules.red <= 1440;
const buttonClass = 'h-[38px] px-3 border border-slate-200 rounded-lg bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-50';

export function AttendanceCalendar({ employees, schedules, currentUser, now }: Props) {
  const canManage = currentUser.role === 'admin' || currentUser.role === 'manager';
  const [month, setMonth] = useState(() => argentinaDateKey(now).slice(0, 7));
  const [shifts, setShifts] = useState<CalendarShift[]>([]);
  const [swaps, setSwaps] = useState<CalendarSwap[]>([]);
  const [loadedMonth, setLoadedMonth] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  const [holidays, setHolidays] = useState<PublicHoliday[]>([]);
  const [holidayError, setHolidayError] = useState('');
  const [holidaysYear, setHolidaysYear] = useState('');
  const [rules, setRules] = useState<CalendarRules>(DEFAULT_CALENDAR_RULES);
  const [draft, setDraft] = useState<CalendarRules>(DEFAULT_CALENDAR_RULES);
  const [settingsReady, setSettingsReady] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [settingsMessage, setSettingsMessage] = useState('');
  const [selected, setSelected] = useState<{ employeeId: string; date: string } | null>(null);
  const [employeeFilter, setEmployeeFilter] = useState('');
  const [fitToScreen, setFitToScreen] = useState(false);
  const tableViewportRef = useRef<HTMLDivElement>(null);
  const tableRef = useRef<HTMLTableElement>(null);
  const [tableBounds, setTableBounds] = useState({ width: 0, height: 0 });
  const detailRef = useRef<HTMLElement>(null);
  useEffect(() => {
    if (selected) detailRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, [selected]);
  const visibleEmployees = useMemo(() => employees.filter(employee =>
    canManage ? employee.role !== 'admin' : employee.id === currentUser.id
  ), [employees, canManage, currentUser.id]);
  const employeeIds = visibleEmployees.map(employee => employee.id).sort().join(',');
  const year = month.slice(0, 4);
  const days = useMemo(() => {
    const [y, m] = month.split('-').map(Number);
    return Array.from({ length: new Date(Date.UTC(y, m, 0)).getUTCDate() },
      (_, index) => month + '-' + String(index + 1).padStart(2, '0'));
  }, [month]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError('');
    setSelected(null);
    async function load() {
      try {
        if (!supabase) throw new Error('No hay conexión con la base de datos.');
        const ids = employeeIds.split(',').filter(Boolean);
        const result: CalendarShift[] = [];
        const approvedSwaps: CalendarSwap[] = [];
        if (ids.length) {
          const from = dateAt(moveDate(days[0], -1)).toISOString();
          const until = dateAt(moveDate(days[days.length - 1], 2)).toISOString();
          for (let offset = 0; ; offset += 500) {
            const { data, error: queryError } = await supabase.from('shifts')
              .select('id,user_id,check_in,check_out,status').in('user_id', ids)
              .gte('check_in', from).lt('check_in', until)
              .order('check_in', { ascending: true }).order('id', { ascending: true })
              .range(offset, offset + 499);
            if (queryError) throw queryError;
            if (cancelled) return;
            result.push(...(data || []));
            if (!data || data.length < 500) break;
          }
        }
        if (ids.length) {
          for (let offset = 0; ; offset += 500) {
            const { data, error: swapError } = await supabase.from('requests')
              .select('id,user_id,peer_id,type,status,metadata')
              .eq('type', 'cambio de turno').eq('status', 'aprobado')
              .or('user_id.in.(' + ids.join(',') + '),peer_id.in.(' + ids.join(',') + ')')
              .order('id', { ascending: true }).range(offset, offset + 499);
            if (swapError) throw swapError;
            if (cancelled) return;
            approvedSwaps.push(...(data || []));
            if (!data || data.length < 500) break;
          }
        }
        if (!cancelled) { setShifts(result); setSwaps(approvedSwaps); setLoadedMonth(month); }
      } catch {
        if (!cancelled) setError('No se pudieron cargar los fichajes y cambios aprobados. Volvé a intentar.');
      } finally { if (!cancelled) setLoading(false); }
    }
    void load();
    return () => { cancelled = true; };
  }, [month, days, employeeIds, revision]);

  useEffect(() => {
    const controller = new AbortController();
    setHolidayError('');
    async function load() {
      try {
        const response = await fetch('https://date.nager.at/api/v3/PublicHolidays/' + year + '/AR', { signal: controller.signal });
        if (!response.ok) throw new Error('Feriados no disponibles');
        const data = await response.json();
        if (!Array.isArray(data) || !data.every(day => typeof day.date === 'string' && Array.isArray(day.types))) throw new Error('Respuesta inválida');
        if (!controller.signal.aborted) { setHolidays(buenosAiresHolidays(data)); setHolidaysYear(year); }
      } catch {
        if (!controller.signal.aborted) { setHolidays([]); setHolidaysYear(''); setHolidayError('No se pudieron verificar los feriados de este año.'); }
      }
    }
    void load();
    return () => controller.abort();
  }, [year, revision]);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        if (!supabase) throw new Error('Sin conexión');
        const { data, error: queryError } = await supabase.from('app_settings')
          .select('value').eq('key', 'calendar_rules').maybeSingle();
        if (queryError) throw queryError;
        const saved = data?.value;
        if (saved && !validRules(saved)) throw new Error('Configuración inválida');
        if (!cancelled) {
          setRules(saved || DEFAULT_CALENDAR_RULES);
          setDraft(saved || DEFAULT_CALENDAR_RULES);
          setSettingsReady(true);
          setSettingsMessage('');
        }
      } catch {
        if (!cancelled) setSettingsMessage('No se pudo leer la configuración. Los colores usan provisionalmente 5 y 16 minutos.');
      }
    }
    void load();
    return () => { cancelled = true; };
  }, [revision]);

  async function saveRules() {
    if (!canManage || !settingsReady || !supabase || !validRules(draft)) return;
    setSaving(true);
    setSettingsMessage('');
    try {
      const { error: saveError } = await supabase.from('app_settings')
        .upsert({ key: 'calendar_rules', value: draft }, { onConflict: 'key' });
      if (saveError) throw saveError;
      setRules({ ...draft });
      setSettingsMessage('Límites guardados para el local.');
    } catch { setSettingsMessage('No se guardaron los límites. Volvé a intentar.'); }
    finally { setSaving(false); }
  }
  function changeMonth(offset: number) {
    const date = dateAt(month + '-01', '12:00');
    date.setUTCMonth(date.getUTCMonth() + offset);
    setMonth(argentinaDateKey(date).slice(0, 7));
  }
  const rows = useMemo(() => visibleEmployees.filter(employee => !employeeFilter || employee.id === employeeFilter).map(employee => {
    const ownShifts = shifts.filter(shift => shift.user_id === employee.id);
    const ownSchedules = schedules.filter(schedule => schedule.user_id === employee.id);
    const cells = days.map(date => ({ date, ...summarizeDay(date, ownShifts, ownSchedules, now.getTime(), { userId: employee.id, swaps }) }));
    return { employee, cells, worked: cells.reduce((sum, cell) => sum + cell.workedMinutes, 0),
      late: cells.reduce((sum, cell) => sum + cell.lateMinutes, 0),
      reviewCount: cells.filter(cell => cell.needsReview).length,
      covered: cells.filter(cell => cell.rows.length > 0).length };
  }), [visibleEmployees, employeeFilter, shifts, swaps, schedules, days, now]);
  const holidayByDate = new Map((holidaysYear === year ? holidays : []).map(day => [day.date, day.localName]));
  const selectedRow = rows.find(row => row.employee.id === selected?.employeeId);
  const selectedCell = selectedRow?.cells.find(cell => cell.date === selected?.date);
  const ready = !loading && loadedMonth === month && !error;
  const tableWidth = 340 + days.length * 84;
  const renderedTableWidth = Math.max(tableWidth, tableBounds.width);
  const tableScale = fitToScreen && tableBounds.width ? Math.min(1, tableBounds.width / renderedTableWidth) : 1;
  useEffect(() => {
    if (!ready || !tableViewportRef.current || !tableRef.current) return;
    const measure = () => setTableBounds({
      width: tableViewportRef.current?.clientWidth || 0,
      height: tableRef.current?.offsetHeight || 0
    });
    const observer = new ResizeObserver(measure);
    observer.observe(tableViewportRef.current);
    observer.observe(tableRef.current);
    measure();
    return () => observer.disconnect();
  }, [ready, rows.length, days.length]);
  function renderCell(row: typeof rows[number], cell: typeof rows[number]['cells'][number], mobile: boolean) {
    const holiday = holidayByDate.get(cell.date);
    const hasShift = cell.rows.length > 0;
    const tone = holiday ? 'holiday' : hasShift && !cell.unscheduled ? attendanceTone(cell.lateMinutes, rules) : 'empty';
    const label = (cell.exitPending ? 'Salida no informada' : cell.exitReview ? 'En revisión · Horas provisorias' : '') || holiday || (hasShift ? cell.needsReview ? 'Revisar cambios de turno' : cell.unscheduled ? 'Sin horario previsto' : cell.lateMinutes ? cell.lateMinutes + ' min tarde' : 'En horario' : cell.isDayOff ? 'Franco' : 'Sin registro');
    return <button type="button" onClick={() => setSelected({ employeeId: row.employee.id, date: cell.date })}
      title={label} aria-label={row.employee.name + ', ' + cell.date + ', ' + label}
      className={'w-full min-w-0 border rounded-md text-center tabular-nums hover:brightness-95 focus-visible:outline focus-visible:outline-2 focus-visible:outline-slate-900 ' + (mobile ? 'aspect-square p-1 ' : hasShift || holiday ? 'h-[76px] overflow-hidden p-1.5 ' : 'p-1.5 ') + tones[tone]}>
      {mobile && <span className="block text-[10px] leading-3">{Number(cell.date.slice(-2))}</span>}
      <span className={'block leading-4 font-semibold ' + (mobile && !hasShift ? 'text-[8px]' : 'text-[11px]')}>{cell.exitPending ? '—' : hasShift ? minutesAsHours(cell.workedMinutes) + (mobile ? '' : 'h') : mobile && cell.isDayOff && !holiday ? 'Franco' : '—'}</span>
      {!mobile && hasShift && <span className="block text-[9px] leading-4 whitespace-nowrap">{argentinaTime(cell.rows[0].check_in)}–{cell.rows[cell.rows.length - 1].check_out ? cell.exitPending ? 'Pendiente' : argentinaTime(cell.rows[cell.rows.length - 1].check_out!) : '…'}</span>}
      {!mobile && <span className="block text-[9px] leading-4">{hasShift ? cell.exitPending ? 'Salida pendiente' : cell.exitReview ? 'En revisión' : cell.needsReview ? 'Revisar cambio' : cell.lateMinutes ? '+' + cell.lateMinutes + 'm' : cell.unscheduled ? 'Sin horario' : 'A tiempo' : holiday ? 'Feriado' : cell.isDayOff ? 'Franco' : 'Sin marca'}</span>}
      {cell.open && !mobile && <span className="block text-[9px]">En curso</span>}
    </button>;
  }

  return <div className="p-4 sm:p-6 lg:p-8 h-full overflow-y-auto bg-slate-50 space-y-5">
    <header className="flex flex-wrap items-start justify-start gap-x-8 gap-y-4">
      <div><h1 className="text-2xl font-semibold text-slate-900">Calendario</h1><p className="text-[13px] text-slate-500 mt-1">Horas y puntualidad del personal · Altos de San Lorenzo 4933</p></div>
      <div className="flex flex-wrap items-center gap-2">
        <button aria-label="Mes anterior" className={buttonClass} onClick={() => changeMonth(-1)}><ChevronLeft size={18} /></button>
        <input type="month" aria-label="Mes del calendario" value={month} onChange={event => {
          if (/^\d{4}-(0[1-9]|1[0-2])$/.test(event.target.value)) setMonth(event.target.value);
        }} className="min-w-0 h-[38px] px-2 border border-slate-300 rounded-lg bg-white text-sm" />
        <button aria-label="Mes siguiente" className={buttonClass} onClick={() => changeMonth(1)}><ChevronRight size={18} /></button>
        <button aria-label="Actualizar calendario" className={buttonClass} onClick={() => setRevision(value => value + 1)}><RefreshCw size={16} /></button>
        {canManage && <button className={buttonClass + ' flex items-center gap-2 text-sm'} onClick={() => setSettingsOpen(value => !value)}><Settings size={16} /> Límites</button>}
      </div>
    </header>
    <div className="hidden lg:flex flex-wrap items-center gap-3">
      <label className="flex items-center gap-2 text-sm text-slate-700">
        <input type="checkbox" checked={fitToScreen} onChange={event => setFitToScreen(event.target.checked)} className="accent-slate-900" />
        Ajustar al ancho de pantalla
      </label>
      <span className="text-xs text-slate-500">{fitToScreen ? 'Mes completo a escala reducida. Tocá un día para ver el detalle.' : 'Desplazá la barra horizontal para recorrer todo el mes.'}</span>
    </div>
    <style>{`
      .attendance-table-scroll { scrollbar-width: auto; scrollbar-color: #94a3b8 #f1f5f9; }
      .attendance-table-scroll::-webkit-scrollbar { display: block !important; height: 12px !important; width: 12px !important; background: #f1f5f9 !important; }
      .attendance-table-scroll::-webkit-scrollbar-thumb { background: #94a3b8; border: 2px solid #f1f5f9; border-radius: 6px; }
      .attendance-table-scroll::-webkit-scrollbar-track { background: #f1f5f9; }
    `}</style>
    <div className="flex flex-wrap gap-x-5 gap-y-2 text-xs text-slate-600">
      <span>🟩 Menos de {rules.yellow} min</span><span>🟨 {rules.yellow}–{rules.red - 1} min tarde</span>
      <span>🟥 Desde {rules.red} min tarde</span><span>🟪 Feriado</span><span>Gris · Sin marca o sin horario</span>
    </div>
    <p className="text-xs text-slate-500">La tardanza se acumula por cada entrada prevista. Salir después de hora no la compensa. Las horas incluyen fichajes en curso hasta el momento actual. Las salidas no informadas no suman horas; las salidas en revisión son provisorias.</p>
    <p className="text-xs text-slate-500">Se aplican los cambios de turno aprobados en sus fechas específicas. Para los demás días se usa el horario semanal vigente. Horario de Buenos Aires.</p>
    {holidayError && <p role="alert" className="text-sm text-amber-800 bg-amber-50 border border-amber-200 rounded-lg p-3">{holidayError} Los días aún pueden consultarse, pero el violeta no está disponible.</p>}
    {settingsMessage && <p role="status" className="text-sm text-slate-600">{settingsMessage}</p>}
    {settingsOpen && canManage && <section className="bg-white border border-slate-200 rounded-[10px] p-4 space-y-3">
      <h2 className="font-semibold text-sm text-slate-900">Límites de tardanza</h2>
      <div className="flex flex-wrap items-end gap-3">
        <label className="text-xs text-slate-600">Amarillo desde (min)<input type="number" min="1" max="1439" value={draft.yellow} onChange={e => setDraft({ ...draft, yellow: Number(e.target.value) })} className="block w-32 h-[38px] border border-slate-300 rounded-lg px-3 mt-1" /></label>
        <label className="text-xs text-slate-600">Rojo desde (min)<input type="number" min={draft.yellow + 1} max="1440" value={draft.red} onChange={e => setDraft({ ...draft, red: Number(e.target.value) })} className="block w-32 h-[38px] border border-slate-300 rounded-lg px-3 mt-1" /></label>
        <button disabled={saving || !settingsReady || !validRules(draft)} onClick={saveRules} className="h-[38px] px-4 rounded-lg bg-slate-900 text-white text-sm disabled:opacity-50">{saving ? 'Guardando…' : 'Guardar límites'}</button>
      </div>
      {!validRules(draft) && <p className="text-xs text-red-800">Usá minutos enteros. Rojo debe ser mayor que amarillo.</p>}
    </section>}
    {canManage && <label className="block text-xs text-slate-600">Personal<select value={employeeFilter} onChange={e => { setEmployeeFilter(e.target.value); setSelected(null); }} className="block mt-1 h-[38px] max-w-full border border-slate-300 rounded-lg px-3 bg-white text-sm">
      <option value="">Todo el personal</option>{visibleEmployees.map(employee => <option key={employee.id} value={employee.id}>{employee.name}</option>)}
    </select></label>}
    {selectedCell && selectedRow && <section ref={detailRef} className="bg-white border border-slate-200 rounded-[10px] p-4 space-y-3">
      <div className="flex items-start justify-between gap-3"><h2 className="font-semibold text-sm text-slate-900">{selectedRow.employee.name} · {dateAt(selectedCell.date, '12:00').toLocaleDateString('es-AR', { timeZone: 'America/Argentina/Buenos_Aires', weekday: 'long', day: 'numeric', month: 'long' })}</h2><button aria-label="Cerrar detalle" onClick={() => setSelected(null)}><X size={18} /></button></div>
      {holidayByDate.has(selectedCell.date) && <p className="text-sm text-violet-800">{holidayByDate.get(selectedCell.date)}</p>}
      {selectedCell.swapped && <p className="text-xs text-slate-600">Cambio de turno aprobado aplicado a esta fecha.</p>}
      {selectedCell.needsReview && <p role="alert" className="text-xs text-amber-800">Hay cambios incompletos o superpuestos. Revisá las solicitudes; la tardanza de este día queda sin calcular.</p>}
      <p className="text-sm text-slate-600">Previsto: {selectedCell.slots.map(slot => slot.label).join(' / ') || (selectedCell.isDayOff ? 'Franco' : 'Sin horario laboral definido')}</p>
      {selectedCell.rows.map(shift => <p key={shift.id} className="text-sm text-slate-600 tabular-nums">Ingreso {argentinaTime(shift.check_in)} · Egreso {shift.status === 'salida no informada' ? 'Salida no informada' : shift.check_out ? argentinaTime(shift.check_out) : 'En curso'} · {shift.status}</p>)}
      {!selectedCell.rows.length && <p className="text-sm text-slate-500">{selectedCell.isDayOff ? 'Día de descanso (Franco).' : 'Sin fichajes para este día.'}</p>}
      <p className="text-sm font-semibold text-slate-900 tabular-nums">{minutesAsHours(selectedCell.workedMinutes)} horas · {selectedCell.lateMinutes} minutos tarde</p>
      {selectedCell.unscheduled && !selectedCell.needsReview && <p className="text-xs text-amber-800">Hay fichajes, pero falta un horario previsto para calcular la tardanza.</p>}
    </section>}
    {loading && <p role="status" className="text-sm text-slate-500 py-8">Cargando fichajes del mes…</p>}
    {error && <p role="alert" className="text-sm text-red-800 bg-red-50 border border-red-200 rounded-lg p-4">{error}</p>}
    {ready && rows.length === 0 && <p className="p-5 bg-white rounded-[10px] border border-slate-200 text-sm text-slate-500">No hay personal para mostrar.</p>}
    {ready && rows.length > 0 && <>
      <div ref={tableViewportRef} className={'hidden lg:block rounded-[10px] border border-slate-200 bg-white ' + (fitToScreen ? 'overflow-hidden' : 'attendance-table-scroll overflow-x-scroll')} tabIndex={0} role="region" aria-label="Tabla mensual desplazable">
        <div style={{ width: renderedTableWidth, height: fitToScreen && tableBounds.height ? tableBounds.height * tableScale : undefined }}>
        <table ref={tableRef} style={{ width: renderedTableWidth, transform: fitToScreen ? 'scale(' + tableScale + ')' : undefined, transformOrigin: 'top left' }} className="table-fixed text-xs border-collapse"><caption className="sr-only">Calendario mensual de horas y tardanzas</caption>
          <colgroup><col style={{ width: 190 }} />{days.map(date => <col key={date} style={{ width: 84 }} />)}<col style={{ width: 150 }} /></colgroup>
          <thead><tr className="bg-slate-50 text-slate-600"><th scope="col" className={'bg-slate-50 p-3 text-left min-w-[190px] ' + (fitToScreen ? '' : 'sticky left-0 z-10')}>Personal</th>
            {days.map(date => <th scope="col" key={date} className="p-1.5 min-w-[84px] text-center"><span className="block font-medium">{dateAt(date, '12:00').toLocaleDateString('es-AR', { weekday: 'short', timeZone: 'America/Argentina/Buenos_Aires' })}</span>{Number(date.slice(-2))}</th>)}
            <th scope="col" className={'bg-slate-50 p-3 min-w-[150px] text-right ' + (fitToScreen ? '' : 'sticky right-0 z-10')}>Totales del mes</th></tr></thead>
          <tbody>{rows.map(row => <tr key={row.employee.id} className="border-t border-slate-200">
            <th scope="row" className={'bg-white p-3 text-left font-medium text-slate-900 capitalize ' + (fitToScreen ? '' : 'sticky left-0 z-10')}>{row.employee.name.toLocaleLowerCase('es-AR')}</th>
            {row.cells.map(cell => <td key={cell.date} className="p-1.5 align-top">{renderCell(row, cell, false)}</td>)}
            <td className={'bg-white p-3 text-right tabular-nums text-slate-700 ' + (fitToScreen ? '' : 'sticky right-0 z-10')}><strong className="block text-sm text-slate-900">{minutesAsHours(row.worked)} h</strong><span className="block">{row.late} min tarde{row.reviewCount > 0 ? ' · ' + row.reviewCount + ' por revisar' : ''}</span><span className="block text-slate-500">{row.covered} {row.covered === 1 ? 'día' : 'días'} con marca</span></td>
          </tr>)}</tbody>
        </table>
        </div>
      </div>

      <div className="lg:hidden space-y-4">
        {rows.map(row => <section key={row.employee.id} className="min-w-0 bg-white border border-slate-200 rounded-[10px] p-3 sm:p-4">
          <h2 className="text-sm font-semibold text-slate-900 capitalize mb-3">{row.employee.name.toLocaleLowerCase('es-AR')}</h2>
          <div className="grid grid-cols-7 gap-1 min-w-0">
            {['Lu', 'Ma', 'Mi', 'Ju', 'Vi', 'Sá', 'Do'].map(day => <span key={day} className="text-center text-[10px] text-slate-500">{day}</span>)}
            {Array.from({ length: (dateAt(days[0], '12:00').getUTCDay() + 6) % 7 }, (_, index) => <span key={'blank-' + index} />)}
            {row.cells.map(cell => <div key={cell.date} className="min-w-0">{renderCell(row, cell, true)}</div>)}
          </div>
          <div className="mt-3 pt-3 border-t border-slate-100 flex flex-wrap justify-between gap-2 text-xs text-slate-600 tabular-nums">
            <strong className="text-slate-900">{minutesAsHours(row.worked)} h trabajadas</strong>
            <span>{row.late} min tarde{row.reviewCount > 0 ? ' · ' + row.reviewCount + ' por revisar' : ''}</span>
            <span>{row.covered} {row.covered === 1 ? 'día' : 'días'} con marca</span>
          </div>
        </section>)}
      </div>
    </>}
    <p className="text-[11px] text-slate-500">Feriados públicos nacionales y, cuando la fuente los informa, provinciales AR-B. Se excluyen días no laborables, bancarios, escolares y asuetos exclusivos del sector público. Fuente: Nager.Date.</p>
  </div>;
}

