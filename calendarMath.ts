export interface CalendarShift {
  id: string;
  user_id: string;
  check_in: string;
  check_out: string | null;
  status?: string;
}
export interface CalendarSchedule {
  user_id: string;
  day_index: number;
  start_time: string;
  end_time: string;
  is_off: boolean;
  is_double_shift?: boolean;
  start_time_2?: string;
  end_time_2?: string;
}
export interface CalendarRules { yellow: number; red: number; }
export const DEFAULT_CALENDAR_RULES: CalendarRules = { yellow: 5, red: 16 };
export const argentinaDateKey = (date: Date) => new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Argentina/Buenos_Aires', year: 'numeric', month: '2-digit', day: '2-digit'
}).format(date);
export const argentinaTime = (date: string) => new Date(date).toLocaleTimeString('es-AR', {
  timeZone: 'America/Argentina/Buenos_Aires', hour: '2-digit', minute: '2-digit', hour12: false
});
export const minutesAsHours = (minutes: number) => (minutes / 60).toLocaleString('en-US', { maximumFractionDigits: 2, useGrouping: false });
export const dateAt = (key: string, time = '00:00') => new Date(key + 'T' + time.slice(0, 5) + ':00-03:00');
export const moveDate = (key: string, offset: number) => {
  const date = dateAt(key, '12:00');
  date.setUTCDate(date.getUTCDate() + offset);
  return argentinaDateKey(date);
};
export function scheduleSlots(key: string, schedule?: CalendarSchedule) {
  if (!schedule || schedule.is_off) return [];
  const times = [[schedule.start_time, schedule.end_time]];
  if (schedule.is_double_shift) times.push([schedule.start_time_2 || '', schedule.end_time_2 || '']);
  return times.flatMap(([start, end]) => {
    if (!/^\d{2}:\d{2}/.test(start) || !/^\d{2}:\d{2}/.test(end)) return [];
    const from = dateAt(key, start), to = dateAt(key, end);
    if (to < from) to.setUTCDate(to.getUTCDate() + 1);
    return [{ start: from.getTime(), end: to.getTime(), label: start.slice(0, 5) + '–' + end.slice(0, 5) }];
  });
}
function scheduleFor(key: string, schedules: CalendarSchedule[]) {
  const weekday = (dateAt(key, '12:00').getUTCDay() + 6) % 7;
  return schedules.find(schedule => schedule.day_index === weekday);
}
export function shiftDay(shift: CalendarShift, schedules: CalendarSchedule[]) {
  const key = argentinaDateKey(new Date(shift.check_in)), previous = moveDate(key, -1);
  const timestamp = new Date(shift.check_in).getTime();
  const overnight = scheduleSlots(previous, scheduleFor(previous, schedules)).find(slot =>
    argentinaDateKey(new Date(slot.end)) === key && timestamp >= slot.start && timestamp < slot.end
  );
  return overnight ? previous : key;
}
export function summarizeDay(key: string, shifts: CalendarShift[], schedules: CalendarSchedule[], now: number) {
  const rows = shifts.filter(shift => shiftDay(shift, schedules) === key)
    .sort((a, b) => a.check_in.localeCompare(b.check_in));
  const slots = scheduleSlots(key, scheduleFor(key, schedules));
  const available = [...slots];
  let lateMinutes = 0;
  for (const shift of rows) {
    if (!available.length) break;
    const actual = new Date(shift.check_in).getTime();
    // Each planned entry is matched once, including the second entry of a split shift.
    const index = available.reduce((best, slot, i) =>
      Math.abs(slot.start - actual) < Math.abs(available[best].start - actual) ? i : best, 0);
    const [slot] = available.splice(index, 1);
    lateMinutes += Math.max(0, Math.floor((actual - slot.start) / 60000));
  }
  const intervals = rows.flatMap(shift => {
    const start = new Date(shift.check_in).getTime();
    const end = shift.check_out ? new Date(shift.check_out).getTime() : now;
    return Number.isFinite(end) && end > start ? [[start, Math.min(end, now)]] : [];
  }).sort((a, b) => a[0] - b[0]);
  let elapsed = 0, coveredEnd = 0;
  for (const [start, end] of intervals) {
    elapsed += Math.max(0, end - Math.max(start, coveredEnd));
    coveredEnd = Math.max(coveredEnd, end);
  }
  return {
    rows, slots, lateMinutes, workedMinutes: Math.floor(elapsed / 60000),
    open: rows.some(row => !row.check_out), unscheduled: rows.length > 0 && slots.length === 0
  };
}
export function attendanceTone(lateMinutes: number, rules: CalendarRules) {
  if (lateMinutes >= rules.red) return 'red';
  return lateMinutes >= rules.yellow ? 'yellow' : 'green';
}
export interface PublicHoliday {
  date: string; localName: string; global: boolean; counties: string[] | null; types: string[];
}
export function buenosAiresHolidays(holidays: PublicHoliday[]) {
  return holidays.filter(day => day.types?.includes('Public') &&
    (day.global || day.counties?.includes('AR-B')));
}
