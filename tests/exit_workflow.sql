begin;
do $$
declare
 employee uuid:=gen_random_uuid(); supervisor uuid:=gen_random_uuid(); shift_id uuid:=gen_random_uuid(); second_shift uuid:=gen_random_uuid(); req uuid; req2 uuid; denied boolean;
 entry timestamptz:=((now() at time zone 'America/Argentina/Buenos_Aires')::date-3+time '18:00') at time zone 'America/Argentina/Buenos_Aires';
 declared timestamptz; corrected timestamptz; state text;
begin
 declared:=entry+interval '6 hours 30 minutes'; corrected:=entry+interval '6 hours 10 minutes';
 insert into public.profiles(id,full_name,pin,role,email,status) values(employee,'TEST transaccional omisión','fixture-employee','empleado',employee||'@example.invalid','presente'),(supervisor,'TEST transaccional supervisor','fixture-supervisor','admin',supervisor||'@example.invalid','ausente');
 insert into public.shifts(id,user_id,check_in,status) values(shift_id,employee,entry,'en curso');
 perform hr_private.close_missing_exits();
 select status into state from public.shifts where id=shift_id;
 if state<>'salida no informada' then raise exception 'TEST: no se cerró la omisión';end if;
 denied:=false;begin insert into public.shifts(user_id,check_in,status)values(employee,now(),'en curso');exception when others then denied:=true;end;
 if not denied then raise exception 'TEST: permitió fichaje bloqueado';end if;
 denied:=false;begin perform public.regularize_exit(employee,'wrong',shift_id,declared,'Olvidé marcar la salida','Olvido al terminar el turno');exception when others then denied:=true;end;
 if not denied then raise exception 'TEST: aceptó PIN inválido';end if;
 req:=public.regularize_exit(employee,'fixture-employee',shift_id,declared,'Olvidé marcar la salida','Olvido al terminar el turno');
 if not exists(select 1 from public.shifts where id=shift_id and status='en revisión' and check_out=declared)then raise exception 'TEST: no guardó la declaración';end if;
 denied:=false;begin perform public.regularize_exit(employee,'fixture-employee',shift_id,declared,'Olvidé marcar la salida','Duplicada');exception when others then denied:=true;end;
 if not denied then raise exception 'TEST: duplicó solicitud';end if;
 insert into public.shifts(user_id,check_in,status) values(employee,now(),'en curso');
 denied:=false;begin perform public.review_exit(employee,'fixture-employee',req,true);exception when others then denied:=true;end;
 if not denied then raise exception 'TEST: empleado aprobó su salida';end if;
 denied:=false;begin perform public.review_exit(supervisor,'fixture-supervisor',req,false,null,'Falta corrección');exception when others then denied:=true;end;
 if not denied then raise exception 'TEST: rechazó sin hora corregida';end if;
 perform public.review_exit(supervisor,'fixture-supervisor',req,false,corrected,'Se verificó la salida con supervisor');
 if not exists(select 1 from public.shifts where id=shift_id and check_out=corrected and status='completo · salida corregida')then raise exception 'TEST: corrección incorrecta';end if;
 if not exists(select 1 from public.requests where id=req and status='rechazado' and metadata->>'declaredExit' is not null and metadata->>'finalExit' is not null)then raise exception 'TEST: falta trazabilidad';end if;
 -- A second historical shift verifies approval independently of correction.
 perform set_config('hr.exit_workflow','on',true);
 insert into public.shifts(id,user_id,check_in,check_out,omission_closed_at,status)values(second_shift,employee,entry-interval '1 day',hr_private.exit_cutoff(entry-interval '1 day'),hr_private.exit_cutoff(entry-interval '1 day'),'salida no informada');
 perform set_config('hr.exit_workflow','off',true);
 req2:=public.regularize_exit(employee,'fixture-employee',second_shift,declared-interval '1 day','No tenía conexión a internet','No había señal al salir');
 perform public.review_exit(supervisor,'fixture-supervisor',req2,true);
 if not exists(select 1 from public.shifts where id=second_shift and check_out=declared-interval '1 day' and status='completo · salida aprobada') then raise exception 'TEST: aprobación incorrecta';end if;
 denied:=false;begin update public.shifts set check_out=now() where id=shift_id;exception when others then denied:=true;end;
 if not denied then raise exception 'TEST: permitió modificar salida fuera del circuito';end if;
 if (select count(*) from hr_private.exit_audit where actor_id=employee)=0 then raise exception 'TEST: falta auditoría';end if;
 raise notice 'PASS: cierre, bloqueo, PIN, solicitud, desbloqueo, duplicados, permisos, corrección, aprobación y auditoría';
end $$;
rollback;
select 'PASS: todos los casos verificados; datos de prueba revertidos' as result;
