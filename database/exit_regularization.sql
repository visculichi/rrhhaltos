-- Server-enforced omitted exits. Local cutoff: 04:00 America/Argentina/Buenos_Aires.
create schema if not exists hr_private;
revoke all on schema hr_private from public, anon, authenticated;
alter table public.shifts add column if not exists omission_closed_at timestamptz;
do $$ begin
 if exists(select 1 from pg_constraint where conrelid='public.requests'::regclass and conname='requests_type_check') then
   alter table public.requests drop constraint requests_type_check;
   alter table public.requests add constraint requests_type_check check(type in ('vacaciones','licencia médica','cambio de turno','regularizar salida'));
 end if;
end $$;
create table if not exists hr_private.exit_audit (
 id bigint generated always as identity primary key, shift_id uuid not null,
 request_id uuid, actor_id uuid, action text not null, recorded_at timestamptz not null default now(), details jsonb not null
);
alter table hr_private.exit_audit enable row level security;
revoke all on hr_private.exit_audit from public, anon, authenticated;

create or replace function hr_private.exit_cutoff(entry_at timestamptz) returns timestamptz
language sql immutable set search_path='' as $$
 select ((date_trunc('day', entry_at at time zone 'America/Argentina/Buenos_Aires' - interval '4 hours') + interval '1 day 4 hours') at time zone 'America/Argentina/Buenos_Aires')
$$;

create or replace function hr_private.close_missing_exits() returns integer
language plpgsql security definer set search_path='' as $$
declare n integer;
begin
 perform pg_catalog.set_config('hr.exit_workflow','on',true);
 with closed as (
 update public.shifts set check_out=hr_private.exit_cutoff(check_in), omission_closed_at=hr_private.exit_cutoff(check_in),status='salida no informada'
 where check_out is null and hr_private.exit_cutoff(check_in)<=now() returning *
 ) insert into hr_private.exit_audit(shift_id,action,details) select id,'cierre automático',jsonb_build_object('cutoff',check_out,'check_in',check_in) from closed;
 get diagnostics n=row_count;
 update public.profiles p set status='ausente' where exists(select 1 from public.shifts s where s.user_id=p.id and s.status='salida no informada') and not exists(select 1 from public.shifts s where s.user_id=p.id and s.check_out is null);
 perform pg_catalog.set_config('hr.exit_workflow','off',true);
 return n;
end $$;
revoke all on function hr_private.exit_cutoff(timestamptz),hr_private.close_missing_exits() from public,anon,authenticated;

create or replace function hr_private.guard_exit_workflow() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if coalesce(current_setting('hr.exit_workflow',true),'')='on' then
   if TG_OP='DELETE' then return old; end if; return new;
 end if;
 if TG_TABLE_NAME='requests' then
   if (TG_OP<>'INSERT' and old.type='regularizar salida') or (TG_OP<>'DELETE' and new.type='regularizar salida') then raise exception 'Usá el formulario de regularización para modificar esta solicitud.'; end if;
 elsif TG_OP='INSERT' then
   perform 1 from public.profiles where id=new.user_id for update;
   if exists(select 1 from public.shifts where user_id=new.user_id and (status='salida no informada' or (check_out is null and hr_private.exit_cutoff(check_in)<=now()))) then
     raise exception 'Salida no informada. Enviá la solicitud de regularización antes de fichar.';
   end if;
   if exists(select 1 from public.shifts where user_id=new.user_id and check_out is null) then raise exception 'Ya existe un turno abierto.'; end if;
   if new.omission_closed_at is not null or new.status in ('salida no informada','en revisión') then raise exception 'Estado reservado al circuito de regularización.'; end if;
 else
   if old.omission_closed_at is not null or old.status in ('salida no informada','en revisión') or (TG_OP='UPDATE' and (new.omission_closed_at is not null or new.status in ('salida no informada','en revisión'))) then raise exception 'Este turno sólo se modifica desde su solicitud de regularización.'; end if;
   if TG_OP='UPDATE' and old.check_out is null and hr_private.exit_cutoff(old.check_in)<=now() then raise exception 'Salida no informada. Regularizá el turno desde Solicitudes.'; end if;
 end if;
 if TG_OP='DELETE' then return old; end if; return new;
end $$;
revoke all on function hr_private.guard_exit_workflow() from public,anon,authenticated;
drop trigger if exists guard_exit_workflow on public.shifts;
create trigger guard_exit_workflow before insert or update or delete on public.shifts for each row execute function hr_private.guard_exit_workflow();
drop trigger if exists guard_exit_request on public.requests;
create trigger guard_exit_request before insert or update or delete on public.requests for each row execute function hr_private.guard_exit_workflow();

create or replace function public.regularize_exit(p_user_id uuid,p_pin text,p_shift_id uuid,p_exit timestamptz,p_reason text,p_explanation text) returns uuid
language plpgsql security definer set search_path='' as $$
declare s public.shifts%rowtype; request_id uuid;
begin
 perform 1 from public.profiles where id=p_user_id and pin=p_pin for update;
 if not found then raise exception 'PIN incorrecto.'; end if;
 perform hr_private.close_missing_exits();
 select * into s from public.shifts where id=p_shift_id and user_id=p_user_id for update;
 if not found or s.status<>'salida no informada' then raise exception 'Este turno ya fue regularizado o no está pendiente.'; end if;
 if p_exit is null or p_exit<=s.check_in or p_exit>now() or p_exit>s.omission_closed_at then raise exception 'La salida debe ser posterior al ingreso y anterior al cierre automático.'; end if;
 if p_reason is null or p_reason not in ('Olvidé marcar la salida','No tenía conexión a internet','La aplicación no me permitió marcar','Otro motivo') or length(trim(coalesce(p_explanation,'')))<5 or length(p_explanation)>2000 then raise exception 'Seleccioná el motivo y explicá qué ocurrió (entre 5 y 2000 caracteres).'; end if;
 if exists(select 1 from public.shifts where user_id=p_user_id and id<>s.id and check_in<p_exit and coalesce(check_out,now())>s.check_in and status<>'salida no informada') then raise exception 'El horario se superpone con otro fichaje.'; end if;
 perform pg_catalog.set_config('hr.exit_workflow','on',true);
 insert into public.requests(user_id,type,reason,status,metadata) values(p_user_id,'regularizar salida',trim(p_explanation),'pendiente',jsonb_build_object('shiftId',s.id,'checkIn',s.check_in,'cutoff',s.omission_closed_at,'declaredExit',p_exit,'omissionReason',p_reason)) returning id into request_id;
 update public.shifts set check_out=p_exit,status='en revisión' where id=s.id;
 insert into hr_private.exit_audit(shift_id,request_id,actor_id,action,details) values(s.id,request_id,p_user_id,'declaración',jsonb_build_object('exit',p_exit,'reason',p_reason,'explanation',trim(p_explanation)));
 perform pg_catalog.set_config('hr.exit_workflow','off',true);
 return request_id;
end $$;

create or replace function public.review_exit(p_reviewer uuid,p_pin text,p_request uuid,p_approve boolean,p_corrected_exit timestamptz default null,p_note text default null) returns void
language plpgsql security definer set search_path='' as $$
declare r public.requests%rowtype; s public.shifts%rowtype; final_exit timestamptz;
begin
 perform 1 from public.profiles where id=p_reviewer and pin=p_pin and role in ('admin','manager');
 if not found then raise exception 'Se requiere el PIN de un administrador o supervisor.'; end if;
 select * into r from public.requests where id=p_request and type='regularizar salida' for update;
 if not found or r.status<>'pendiente' then raise exception 'La solicitud ya fue resuelta.'; end if;
 select * into s from public.shifts where id=(r.metadata->>'shiftId')::uuid for update;
 if not found or s.status<>'en revisión' then raise exception 'El turno no está en revisión.'; end if;
 if p_approve is null then raise exception 'Indicá la decisión.'; end if;
 final_exit=case when p_approve then (r.metadata->>'declaredExit')::timestamptz else p_corrected_exit end;
 if final_exit is null or final_exit<=s.check_in or final_exit>now() or final_exit>s.omission_closed_at then raise exception 'Indicá una salida válida, posterior al ingreso y anterior al cierre automático.'; end if;
 if not p_approve and length(trim(coalesce(p_note,'')))<5 then raise exception 'Explicá la corrección del horario.'; end if;
 if exists(select 1 from public.shifts where user_id=s.user_id and id<>s.id and check_in<final_exit and coalesce(check_out,now())>s.check_in and status<>'salida no informada') then raise exception 'El horario se superpone con otro fichaje.'; end if;
 perform pg_catalog.set_config('hr.exit_workflow','on',true);
 update public.shifts set check_out=final_exit,status=case when p_approve then 'completo · salida aprobada' else 'completo · salida corregida' end where id=s.id;
 update public.requests set status=case when p_approve then 'aprobado' else 'rechazado' end,metadata=metadata||jsonb_build_object('finalExit',final_exit,'reviewedBy',p_reviewer,'reviewedAt',now(),'rejectionReason',case when p_approve then null else trim(p_note) end) where id=r.id;
 insert into hr_private.exit_audit(shift_id,request_id,actor_id,action,details) values(s.id,r.id,p_reviewer,case when p_approve then 'aprobación' else 'corrección' end,jsonb_build_object('declaredExit',r.metadata->>'declaredExit','finalExit',final_exit,'note',p_note));
 perform pg_catalog.set_config('hr.exit_workflow','off',true);
end $$;
revoke all on function public.regularize_exit(uuid,text,uuid,timestamptz,text,text),public.review_exit(uuid,text,uuid,boolean,timestamptz,text) from public;
grant execute on function public.regularize_exit(uuid,text,uuid,timestamptz,text,text),public.review_exit(uuid,text,uuid,boolean,timestamptz,text) to anon,authenticated;
create extension if not exists pg_cron;
select cron.schedule('close-missing-exits','0 7 * * *','select hr_private.close_missing_exits()');
-- Activate only after the new UI is deployed: select hr_private.close_missing_exits();
