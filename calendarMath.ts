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
export interface CalendarSwap {
  id: string;
  user_id: string;
  peer_id: string | null;
  type: string;
  status: string;
  metadata?: {
    dateA?: string; dateB?: string;
    timeStartA?: string; timeEndA?: string;
    timeStartB?: string; timeEndB?: string;
  } | null;
}
export interface SwapContext { userId: string; swaps: CalendarSwap[]; }
export function effectiveDaySlots(key: string, schedules: CalendarSchedule[], context?: SwapContext) {
  let slots = scheduleSlots(key, scheduleFor(key, schedules));
  const removals: typeof slots = [], additions: typeof slots = [];
  let changed = false, review = false;
  for (const request of context?.swaps || []) {
    if (request.type !== 'cambio de turno' || request.status !== 'aprobado') continue;
    const isOwner = request.user_id === context?.userId;
    const isPeer = request.peer_id === context?.userId;
    if (!isOwner && !isPeer) continue;
    const data = request.metadata || {};
    const originDate = isOwner ? data.dateA : data.dateB;
    const destinationDate = isOwner ? data.dateB : data.dateA;
    if (originDate !== key && destinationDate !== key) continue;
    changed = true;
    const validDate = (date?: string) => !!date && /^\d{4}-\d{2}-\d{2}$/.test(date) &&
      Number.isFinite(dateAt(date).getTime()) && argentinaDateKey(dateAt(date)) === date;
    const validTime = (time?: string) => !!time && /^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/.test(time);
    if (!request.peer_id || request.peer_id === request.user_id || !validDate(data.dateA) || !validDate(data.dateB) ||
      ![data.timeStartA, data.timeEndA, data.timeStartB, data.timeEndB].every(validTime)) {
      review = true;
      continue;
    }
    const originStart = isOwner ? data.timeStartA! : data.timeStartB!;
    const originEnd = isOwner ? data.timeEndA! : data.timeEndB!;
    const destinationStart = isOwner ? data.timeStartB! : data.timeStartA!;
    const destinationEnd = isOwner ? data.timeEndB! : data.timeEndA!;
    const makeSlots = (start: string, end: string) => scheduleSlots(key, {
      user_id: context!.userId, day_index: 0, start_time: start, end_time: end, is_off: false
    });
    if (originDate === key) removals.push(...makeSlots(originStart, originEnd));
    if (destinationDate === key) additions.push(...makeSlots(destinationStart, destinationEnd));
  }
  const removed = new Set<string>();
  for (const origin of removals) {
    const identity = origin.start + ':' + origin.end;
    if (removed.has(identity)) review = true;
    removed.add(identity);
    const match = slots.findIndex(slot => slot.start === origin.start && slot.end === origin.end);
    if (match >= 0) slots.splice(match, 1);
    else if (slots.length === 1) slots = [];
    else if (slots.length > 1) review = true;
  }
  for (const incoming of additions) {
    if (slots.some(slot => incoming.start < slot.end && incoming.end > slot.start)) review = true;
    slots.push(incoming);
  }
  slots.sort((a, b) => a.start - b.start);
  return { slots, changed, review };
}

export function shiftDay(shift: CalendarShift, schedules: CalendarSchedule[], context?: SwapContext) {
  const key = argentinaDateKey(new Date(shift.check_in)), previous = moveDate(key, -1);
  const timestamp = new Date(shift.check_in).getTime();
  const overnight = effectiveDaySlots(previous, schedules, context).slots.find(slot =>
    argentinaDateKey(new Date(slot.end)) === key && timestamp >= slot.start && timestamp < slot.end
  );
  return overnight ? previous : key;
}
export function summarizeDay(key: string, shifts: CalendarShift[], schedules: CalendarSchedule[], now: number, context?: SwapContext) {
  const rows = shifts.filter(shift => shiftDay(shift, schedules, context) === key)
    .sort((a, b) => a.check_in.localeCompare(b.check_in));
  const effective = effectiveDaySlots(key, schedules, context);
  const slots = effective.slots;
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
  const missingExit = (shift: CalendarShift) => shift.status === 'salida no informada' || (!shift.check_out && now >= dateAt(moveDate(argentinaDateKey(new Date(new Date(shift.check_in).getTime() - 4 * 3600000)), 1), '04:00').getTime());
  const exitReview = rows.some(shift => missingExit(shift) || shift.status === 'en revisión');
  const intervals = rows.flatMap(shift => {
    if (missingExit(shift)) return [];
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
    isDayOff: !effective.review && slots.length === 0 && (scheduleFor(key, schedules)?.is_off === true || effective.changed),
    rows, slots, lateMinutes: effective.review ? 0 : lateMinutes, swapped: effective.changed, needsReview: effective.review || exitReview, exitPending: rows.some(missingExit), exitReview: rows.some(shift => shift.status === 'en revisión'), workedMinutes: Math.floor(elapsed / 60000),
    open: rows.some(row => !row.check_out && !missingExit(row)), unscheduled: rows.length > 0 && (slots.length === 0 || effective.review)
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

export function resolveShiftPunctuality(checkIn: string, schedules: CalendarSchedule[], context?: SwapContext) {
  const timestamp = new Date(checkIn).getTime();
  if (!Number.isFinite(timestamp)) return null;
  const date = shiftDay({ id: 'reference', user_id: context?.userId || '', check_in: checkIn, check_out: null }, schedules, context);
  const effective = effectiveDaySlots(date, schedules, context);
  const slot = effective.slots.reduce<typeof effective.slots[number] | null>((best, candidate) =>
    !best || Math.abs(candidate.start - timestamp) < Math.abs(best.start - timestamp) ? candidate : best, null);
  return {
    date, slot, swapped: effective.changed, needsReview: effective.review,
    lateMinutes: !effective.review && slot ? Math.max(0, Math.floor((timestamp - slot.start) / 60000)) : 0
  };
}
export function selectPunctualityShift(shifts: CalendarShift[], now: Date, schedules: CalendarSchedule[], context?: SwapContext) {
  const eligible = shifts.filter(shift => new Date(shift.check_in).getTime() <= now.getTime())
    .sort((a, b) => b.check_in.localeCompare(a.check_in));
  const open = eligible.find(shift => !shift.check_out);
  if (open) return open;
  const today = argentinaDateKey(now);
  return eligible.find(shift => shiftDay(shift, schedules, context) === today ||
    (!!shift.check_out && argentinaDateKey(new Date(shift.check_out)) === today));
}

