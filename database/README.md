# Salidas no informadas

`exit_regularization.sql` instala el circuito en la base de cada sucursal. El trabajo `close-missing-exits` se ejecuta diariamente a las 07:00 UTC (04:00 de Argentina), aunque la app esté cerrada. El corte se calcula con `America/Argentina/Buenos_Aires`: un ingreso entre las 00:00 y las 03:59 vence a las 04:00 de ese mismo día; desde las 04:00 vence al día siguiente.

- `salida no informada`: cierre técnico, sin horas computables; bloquea nuevos fichajes.
- `en revisión`: salida declarada mediante `regularize_exit`, desbloqueo inmediato si no quedan otras omisiones; horas provisorias.
- Aprobación: `review_exit` confirma la salida declarada.
- Rechazo: `review_exit` exige fecha/hora corregidas y explicación; cierra el caso con ese horario.

Las dos operaciones validan el PIN en el servidor. La revisión exige un perfil real con rol `admin` o `manager`. Desde el acceso maestro se selecciona ese perfil y se confirma su PIN. Los disparadores impiden cambiar o borrar los casos por los formularios comunes y conservan la hora declarada, la final y la decisión. El registro interno `hr_private.exit_audit` no está expuesto al cliente.

Las funciones de API usan SECURITY DEFINER porque el ingreso actual de la aplicación se basa en PIN, sin una sesión Supabase Auth. Sus comprobaciones de identidad, propiedad y rol son obligatorias; las funciones internas y la auditoría no tienen permisos públicos. Los avisos del asesor sobre estas dos funciones públicas son esperables por ese modelo de acceso. No se modifican las políticas de las tablas existentes.

Después de desplegar la UI se puede ejecutar `select hr_private.close_missing_exits();` para procesar pendientes anteriores. La próxima ejecución diaria también los procesa. No se utiliza la hora de corte como hora de salida real en calendario, historial o reportes.

Pruebas de servidor: `tests/exit_workflow.sql`, dentro de una transacción que termina con ROLLBACK. No conservar perfiles de prueba ni ejecutar sin ese ROLLBACK. Pruebas de cálculo: `node tests/exit_math.cjs`.
