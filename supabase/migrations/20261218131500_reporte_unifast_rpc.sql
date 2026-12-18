-- Reporte Unifast (18/12/2026): la consulta REST con ilike daba statement timeout a las 10:00 (con la sync corriendo).
-- Función con statement_timeout propio de 60 s; solo service_role.
create or replace function public.reporte_unifast_envios(clientes text[], modo text, hoy text)
returns setof jsonb
language sql stable
security definer
set search_path = public
set statement_timeout = '60s'
as $$
  select to_jsonb(e) - 'direccion' - 'nombre' - 'telefono' - 'latitud' - 'longitud'
  from (
    select id_interno, id_venta_ml, tracking, estado, fecha_estado, fecha_flexit, fecha_a_planta,
           fecha_colecta, fecha_venta, cadete, cod_cliente, origen, asignaciones
    from envios_busqueda
    where cod_cliente = any(clientes)
      and case when modo = 'pendientes'
            then lower(trim(estado)) in ('en camino al destinatario','en planta de procesamiento','nadie','nadie 2da visita','no entregado','reprogramado por meli')
            else (fecha_colecta like hoy || '%' or fecha_a_planta like hoy || '%')
          end
  ) e;
$$;
revoke all on function public.reporte_unifast_envios(text[], text, text) from public, anon, authenticated;
grant execute on function public.reporte_unifast_envios(text[], text, text) to service_role;
