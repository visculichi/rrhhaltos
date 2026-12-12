import { useEffect, useState } from 'react';
import { supabase } from './supabaseClient';
import { CalendarShift, CalendarSwap, argentinaDateKey } from './calendarMath';

interface Scope { id?: string; role: string; }
export function useShiftPunctuality(
  loggedIn: boolean, user: Scope | null, selectedUserId: string, loadSelected: boolean,
  now: Date, requestsRevision: unknown, shiftsRevision: unknown, staffRevision: unknown
) {
  const [swaps, setSwaps] = useState<CalendarSwap[]>([]);
  const [swapScope, setSwapScope] = useState('');
  const [swapLoading, setSwapLoading] = useState(true);
  const [swapError, setSwapError] = useState(false);
  const [shifts, setShifts] = useState<CalendarShift[]>([]);
  const [shiftUser, setShiftUser] = useState('');
  const [shiftLoading, setShiftLoading] = useState(true);
  const [shiftError, setShiftError] = useState(false);
  const scope = loggedIn && user?.id ? user.id + ':' + user.role : '';
  const today = argentinaDateKey(now);
  useEffect(() => {
    let cancelled = false;
    setSwapLoading(true);
    setSwapError(false);
    async function load() {
      try {
        if (!scope || !supabase) return;
        const result: CalendarSwap[] = [];
        for (let offset = 0; ; offset += 500) {
          let query = supabase.from('requests').select('id,user_id,peer_id,type,status,metadata')
            .eq('type', 'cambio de turno').eq('status', 'aprobado');
          if (user?.role !== 'admin' && user?.role !== 'manager') {
            query = query.or('user_id.eq.' + user!.id + ',peer_id.eq.' + user!.id);
          }
          const { data, error } = await query.order('id', { ascending: true }).range(offset, offset + 499);
          if (error) throw error;
          if (cancelled) return;
          result.push(...(data || []));
          if (!data || data.length < 500) break;
        }
        if (!cancelled) { setSwaps(result); setSwapScope(scope); }
      } catch { if (!cancelled) setSwapError(true); }
      finally { if (!cancelled) setSwapLoading(false); }
    }
    void load();
    return () => { cancelled = true; };
  }, [scope, requestsRevision, today, loadSelected]);
  useEffect(() => {
    let cancelled = false;
    setShiftLoading(true);
    setShiftError(false);
    async function load() {
      try {
        if (!loggedIn || !loadSelected || !selectedUserId || !supabase) return;
        const since = new Date(now.getTime() - 48 * 60 * 60 * 1000).toISOString();
        const result: CalendarShift[] = [];
        for (let offset = 0; ; offset += 500) {
          const { data, error } = await supabase.from('shifts')
            .select('id,user_id,check_in,check_out,status').eq('user_id', selectedUserId)
            .or('check_in.gte.' + since + ',check_out.is.null')
            .order('check_in', { ascending: false }).order('id', { ascending: true })
            .range(offset, offset + 499);
          if (error) throw error;
          if (cancelled) return;
          result.push(...(data || []));
          if (!data || data.length < 500) break;
        }
        if (!cancelled) { setShifts(result); setShiftUser(selectedUserId); }
      } catch { if (!cancelled) setShiftError(true); }
      finally { if (!cancelled) setShiftLoading(false); }
    }
    void load();
    return () => { cancelled = true; };
  }, [loggedIn, loadSelected, selectedUserId, today, shiftsRevision, staffRevision]);
  return {
    swaps, swapsReady: !!scope && swapScope === scope && !swapLoading && !swapError, swapError,
    shifts, shiftsReady: loadSelected && shiftUser === selectedUserId && !shiftLoading && !shiftError, shiftError
  };
}
