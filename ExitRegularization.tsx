import React, { useCallback, useEffect, useRef, useState } from 'react';
import { supabase } from './supabaseClient';
import { Employee, User } from './types';
import { argentinaDateKey, argentinaTime, dateAt, moveDate, effectiveDaySlots, shiftDay, CalendarSwap } from './calendarMath';

export const OMISSION_TYPE = 'regularizar salida';
export function exitCutoff(entry: string) {
  const key = argentinaDateKey(new Date(entry));
  const todayCutoff = dateAt(key, '04:00');
  return new Date(entry) < todayCutoff ? todayCutoff : dateAt(moveDate(key, 1), '04:00');
}
export const exitLabel = (value: string) => new Date(value).toLocaleString('es-AR', {
  timeZone: 'America/Argentina/Buenos_Aires', weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit'
});
export const localExitValue = (value: string) => argentinaDateKey(new Date(value)) + 'T' + argentinaTime(value);
const reasons = ['Olvidé marcar la salida', 'No tenía conexión a internet', 'La aplicación no me permitió marcar', 'Otro motivo'];
interface ExitShift { id: string; user_id: string; check_in: string; check_out: string | null; status: string; }
interface ExitRequest { id: string; user_id: string; status: string; reason: string; metadata: { shiftId: string; checkIn: string; cutoff: string; declaredExit: string; omissionReason: string; finalExit?: string; rejectionReason?: string; }; }

export function useExitRegularization(user: User | null, now: Date) {
  const [shifts, setShifts] = useState<ExitShift[]>([]);
  const [requests, setRequests] = useState<ExitRequest[]>([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const refresh = useCallback(async () => {
    if (!user?.id || !supabase) return;
    try {
      const own = user.id !== 'master-admin';
      const all = user.role === 'admin' || user.role === 'manager';
      const requestRows: ExitRequest[] = [], shiftRows: ExitShift[] = [];
      if (own) {
        for (let start = 0; ; start += 500) {
          const result = await supabase.from('shifts').select('id,user_id,check_in,check_out,status').eq('user_id', user.id)
            .or('check_out.is.null,status.eq.salida no informada').order('check_in').order('id').range(start,start+499);
          if (result.error) throw result.error;
          shiftRows.push(...result.data); if (result.data.length < 500) break;
        }
      }
      for (let start = 0; ; start += 500) {
        let query = supabase.from('requests').select('id,user_id,status,reason,metadata').eq('type', OMISSION_TYPE).order('created_at',{ascending:false}).order('id').range(start,start+499);
        if (!all) query=query.eq('user_id',user.id);
        const result=await query; if(result.error) throw result.error;
        requestRows.push(...result.data); if(result.data.length<500) break;
      }
      setShifts(shiftRows); setRequests(requestRows); setError('');
    } catch { setError('No se pudieron verificar las salidas pendientes. Reintentá antes de fichar.'); }
    finally { setLoading(false); }
  }, [user?.id,user?.role]);
  useEffect(() => {
    setLoading(true); setShifts([]); setRequests([]);
    void refresh();
    const timer=window.setInterval(refresh,30000);
    const focus=()=>void refresh(); window.addEventListener('focus',focus);
    return ()=>{window.clearInterval(timer);window.removeEventListener('focus',focus);};
  },[refresh]);
  const pending=shifts.filter(s=>s.status==='salida no informada'||(!s.check_out && exitCutoff(s.check_in).getTime()<=now.getTime()));
  return { pending, requests, error, loading, refresh };
}
type Workflow = ReturnType<typeof useExitRegularization>;
interface Props { workflow: Workflow; user: User; employees: Employee[]; credential: string; onChanged: ()=>Promise<void>; onRequests: ()=>void; mode: 'checkin'|'requests'; launchToken?: number; }
const control='w-full min-w-0 h-[42px] rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900';

export function ExitRegularization({workflow,user,employees,credential,onChanged,onRequests,mode,launchToken=0}:Props) {
 const [selected,setSelected]=useState<ExitShift|null>(null);
 const [review,setReview]=useState<ExitRequest|null>(null);
 const [date,setDate]=useState(''); const [time,setTime]=useState('');
 const [reason,setReason]=useState(''); const [explanation,setExplanation]=useState('');
 const [pin,setPin]=useState(''); const [reviewer,setReviewer]=useState('');
 const [decision,setDecision]=useState('approve'); const [busy,setBusy]=useState(false); const [error,setError]=useState('');
 const [expected,setExpected]=useState('');
 const dialog=useRef<HTMLFormElement>(null);
 useEffect(()=>{
   const entry=selected?.check_in||review?.metadata.checkIn;
   const employeeId=selected?.user_id||review?.user_id;
   if(!entry||!employeeId) return;
   let cancelled=false;
   setExpected('Consultando horario previsto…');
   void (async()=>{
     try {
       const {data:schedules,error}=await supabase.from('schedules').select('*').eq('user_id',employeeId);
       if(error) throw error;
       const swaps:CalendarSwap[]=[];
       for(let start=0;;start+=500){
         const result=await supabase.from('requests').select('id,user_id,peer_id,type,status,metadata').eq('type','cambio de turno').eq('status','aprobado').or('user_id.eq.'+employeeId+',peer_id.eq.'+employeeId).order('id').range(start,start+499);
         if(result.error)throw result.error;swaps.push(...result.data);if(result.data.length<500)break;
       }
       const context={userId:employeeId,swaps};
       const key=shiftDay({id:'reference',user_id:employeeId,check_in:entry,check_out:null},schedules,context);
       const effective=effectiveDaySlots(key,schedules,context);
       const slot=[...effective.slots].sort((a,b)=>Math.abs(a.start-new Date(entry).getTime())-Math.abs(b.start-new Date(entry).getTime()))[0];
       if(!cancelled)setExpected(effective.review?'Horario con cambios que requieren revisión':slot?'Salida prevista: '+exitLabel(new Date(slot.end).toISOString())+(effective.changed?' · Cambio aprobado':''):'Sin horario previsto para este turno');
     }catch{if(!cancelled)setExpected('No se pudo consultar el horario previsto. Verificá la salida real.');}
   })();
   return ()=>{cancelled=true;};
 },[selected?.id,review?.id]);
 useEffect(()=>{
   if(!selected&&!review)return;
   const previous=document.activeElement as HTMLElement|null;
   const form=dialog.current;
   const fields=()=>Array.from(form?.querySelectorAll<HTMLElement>('button:not(:disabled),input:not(:disabled),select:not(:disabled),textarea:not(:disabled)')||[]);
   fields()[0]?.focus();
   const keydown=(event:KeyboardEvent)=>{
     if(event.key==='Escape'&&!busy){setSelected(null);setReview(null);setPin('');}
     if(event.key==='Tab'){
       const items=fields(),first=items[0],last=items[items.length-1];
       if(event.shiftKey&&document.activeElement===first){event.preventDefault();last?.focus();}
       else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first?.focus();}
     }
   };
   document.addEventListener('keydown',keydown);
   return ()=>{document.removeEventListener('keydown',keydown);previous?.focus();};
 },[selected?.id,review?.id,busy]);
 const admin=user.role==='admin'||user.role==='manager';
 const open=(shift:ExitShift)=>{setSelected(shift);setDate('');setTime('');setReason('');setExplanation('');setPin(credential);setError('');};
 useEffect(()=>{if(mode==='requests'&&launchToken>0&&workflow.pending[0])open(workflow.pending[0]);},[launchToken]);
 const openReview=(req:ExitRequest)=>{setReview(req);setDecision('approve');setDate(localExitValue(req.metadata.declaredExit).slice(0,10));setTime(argentinaTime(req.metadata.declaredExit));setExplanation('');setPin(user.id==='master-admin'?'':credential);setReviewer(user.id==='master-admin'?'':user.id||'');setError('');};
 const submit=async(event:React.FormEvent<HTMLFormElement>)=>{
   event.preventDefault(); if(busy) return; setBusy(true);setError('');
   try {
     const formData=new FormData(event.currentTarget);
     const exitDate=String(formData.get('exitDate')||'');
     const exitTime=String(formData.get('exitTime')||'');
     const exit=exitDate&&exitTime?new Date(exitDate+'T'+exitTime+':00-03:00').toISOString():null;
     const result=selected?await supabase.rpc('regularize_exit',{p_user_id:user.id,p_pin:pin,p_shift_id:selected.id,p_exit:exit,p_reason:reason,p_explanation:explanation}):
       await supabase.rpc('review_exit',{p_reviewer:reviewer,p_pin:pin,p_request:review?.id,p_approve:decision==='approve',p_corrected_exit:decision==='correct'?exit:null,p_note:explanation});
     if(result.error) throw result.error;
     setSelected(null);setReview(null);setPin(''); await workflow.refresh();await onChanged();
   }catch(e:any){setError(e.message?.includes('Could not find the function')?'La regularización todavía no está habilitada en esta sucursal. Contactá al administrador.':e.message||'No se pudo guardar. Volvé a intentar.');}
   finally{setBusy(false);}
 };
 const blocked=workflow.pending.length>0;
 return <>
   {mode==='checkin'&&(blocked||workflow.error)&&<div className="mb-4 rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
     <p className="font-semibold">{blocked?'Salida no informada':'No se pudo verificar el fichaje'}</p>
     <p className="mt-1">{blocked?'Tenés una salida pendiente. Enviá la solicitud de regularización para habilitar un nuevo fichaje.':workflow.error}</p>
     <button className="mt-3 rounded-lg bg-slate-900 text-white px-3 py-2" onClick={blocked?onRequests:()=>void workflow.refresh()}>{blocked?'Ir a Solicitudes':'Reintentar'}</button>
   </div>}
   {mode==='requests'&&<div className="space-y-3 mb-4">
     {workflow.error&&<p role="alert" className="text-sm text-red-800">{workflow.error} <button onClick={()=>void workflow.refresh()} className="underline">Reintentar</button></p>}
     {workflow.pending.map(shift=><div key={shift.id} className="bg-white border border-amber-200 rounded-[10px] p-4 flex flex-wrap items-center justify-between gap-3">
       <div><h2 className="text-sm font-semibold text-slate-900">Salida no informada</h2><p className="text-xs text-slate-600 mt-1">Ingreso: {exitLabel(shift.check_in)}</p></div>
       <button className="h-[38px] px-3 bg-slate-900 text-white rounded-lg text-sm" onClick={()=>open(shift)}>Regularizar salida</button>
     </div>)}
     {workflow.requests.map(req=><div key={req.id} className="bg-white border border-slate-200 rounded-[10px] p-4 text-sm space-y-2">
       <div className="flex flex-wrap justify-between gap-2"><h2 className="font-semibold text-slate-900">Regularizar salida · {employees.find(e=>e.id===req.user_id)?.name||'Personal'}</h2><span className="text-xs bg-slate-100 text-slate-600 px-2 py-1 rounded-md">{req.status==='pendiente'?'En revisión':req.status==='aprobado'?'Aprobada':'Horario corregido'}</span></div>
       <p className="text-slate-600 text-xs">Ingreso: {exitLabel(req.metadata.checkIn)} · Salida declarada: {exitLabel(req.metadata.declaredExit)}</p>
       <p className="text-slate-700">{req.metadata.omissionReason}</p><p className="text-slate-600 whitespace-pre-wrap break-words">{req.reason}</p>
       {req.metadata.finalExit&&<p className="font-medium text-slate-900">Salida confirmada: {exitLabel(req.metadata.finalExit)}</p>}
       {req.metadata.rejectionReason&&<p className="text-xs text-red-900 bg-red-50 border-l-2 border-red-400 p-2">{req.metadata.rejectionReason}</p>}
       {admin&&req.status==='pendiente'&&<button className="h-[38px] px-3 bg-slate-900 text-white rounded-lg text-sm" onClick={()=>openReview(req)}>Revisar salida</button>}
     </div>)}
   </div>}
   {(selected||review)&&<div className="fixed inset-0 z-[200] bg-slate-900/40 flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-labelledby="exit-dialog-title">
     <form ref={dialog} onSubmit={submit} className="w-full max-w-md max-h-[90dvh] overflow-y-auto bg-white border border-slate-200 rounded-xl p-5 space-y-4">
       <h2 id="exit-dialog-title" className="text-lg font-semibold text-slate-900">{selected?'Regularizar salida no informada':'Revisar salida declarada'}</h2>
       <p className="text-xs text-slate-600">Ingreso: {exitLabel(selected?.check_in||review!.metadata.checkIn)}. Hora de Argentina.</p>
       <p className="text-xs text-slate-600">{expected}</p>
       {selected?<>
         <p className="text-sm text-slate-600">Completá la fecha y hora reales de tu salida. No se utiliza la hora del cierre automático como tiempo trabajado.</p>
         <label className="block text-xs font-medium text-slate-600">Motivo de la omisión<select required autoFocus className={control+' mt-1'} value={reason} onChange={e=>setReason(e.target.value)}><option value="">Seleccionar motivo</option>{reasons.map(r=><option key={r}>{r}</option>)}</select></label>
       </>:<>
         <p className="text-sm text-slate-600">Salida declarada: {exitLabel(review!.metadata.declaredExit)}</p>
         <label className="block text-xs font-medium text-slate-600">Decisión<select className={control+' mt-1'} value={decision} onChange={e=>setDecision(e.target.value)}><option value="approve">Aprobar horario declarado</option><option value="correct">Rechazar e indicar horario corregido</option></select></label>
       </>}
       {(selected||decision==='correct')&&<div className="grid grid-cols-1 min-[360px]:grid-cols-2 gap-3">
         <label className="block min-w-0 text-xs font-medium text-slate-600">Fecha real de salida<input required name="exitDate" type="date" className={control+' mt-1 max-w-full box-border'} defaultValue={date}/></label>
         <label className="block min-w-0 text-xs font-medium text-slate-600">Hora real de salida<input required name="exitTime" type="time" className={control+' mt-1 max-w-full box-border'} defaultValue={time}/></label>
       </div>}
       {(selected||decision==='correct')&&<label className="block text-xs font-medium text-slate-600">{selected?'Explicá qué ocurrió':'Motivo de la corrección'}<textarea required minLength={5} maxLength={2000} rows={3} className="mt-1 w-full border border-slate-300 rounded-lg p-3 text-sm" value={explanation} onChange={e=>setExplanation(e.target.value)}/></label>}
       {review&&user.id==='master-admin'&&<label className="block text-xs text-slate-600">Administrador o supervisor que autoriza<select required className={control+' mt-1'} value={reviewer} onChange={e=>setReviewer(e.target.value)}><option value="">Seleccionar personal autorizado</option>{employees.filter(e=>e.role==='admin'||e.role==='manager').map(e=><option key={e.id} value={e.id}>{e.name}</option>)}</select></label>}
       <label className="block text-xs font-medium text-slate-600">{selected?'Confirmá tu PIN':'PIN del administrador o supervisor'}<input required type="password" autoComplete="off" className={control+' mt-1'} value={pin} onChange={e=>setPin(e.target.value)}/></label>
       {selected&&<p className="text-xs text-slate-500">Al enviar, tu salida quedará En revisión y podrás volver a fichar cuando no tengas otras salidas sin informar. Las horas serán provisorias hasta su aprobación.</p>}
       {error&&<p role="alert" className="text-sm text-red-800">{error}</p>}
       <div className="flex flex-wrap justify-end gap-2"><button type="button" disabled={busy} onClick={()=>{setSelected(null);setReview(null);setPin('');}} className="rounded-lg border border-slate-200 px-3 py-2 text-sm">Cancelar</button><button disabled={busy} type="submit" className="rounded-lg bg-slate-900 text-white px-3 py-2 text-sm disabled:opacity-50">{busy?'Guardando…':selected?'Enviar y habilitar fichaje':'Confirmar revisión'}</button></div>
     </form>
   </div>}
 </>;
}
