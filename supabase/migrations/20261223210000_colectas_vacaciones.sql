-- Modo vacaciones: período en que un cliente no opera. El trigger marca esos días en rojo (Sin envíos),
-- así el bot, Arribos, Home y Liquidaciones ya lo respetan. Al borrar/acortar el período, los días se liberan.
-- Aplicada en producción el 23/12/2026.
create table public.colectas_vacaciones (
  id bigint generated always as identity primary key,
  cliente_id uuid not null references public.colectas_clientes(id) on delete cascade,
  desde date not null,
  hasta date not null,
  creado_por text,
  creado_at timestamptz not null default now(),
  check (hasta >= desde and hasta - desde <= 366)
);
create index on public.colectas_vacaciones (cliente_id);
alter table public.colectas_vacaciones enable row level security;
create policy "equipo todo" on public.colectas_vacaciones for all to authenticated using (true) with check (true);

-- null = no lo marcó el modo vacaciones · 'nueva' = fila creada por vacaciones · otro = estado que tenía antes
alter table public.colectas_registros add column vac_prev text;

create or replace function public.colectas_vac_recalcular(p_cliente uuid)
returns void language plpgsql security definer set search_path = public as $$
declare c record; hoy date := ar_now()::date; d date; r record; chs text[];
begin
  for c in select * from colectas_clientes where id = p_cliente or ficha_semana_id = p_cliente loop
    -- 1) liberar días que ya no están de vacaciones (nunca días pasados)
    for r in select x.* from colectas_registros x
              where x.cliente_id = c.id and x.fecha >= hoy and x.vac_prev is not null
                and not exists (select 1 from colectas_vacaciones v
                                 where (v.cliente_id = c.id or v.cliente_id = c.ficha_semana_id) and x.fecha between v.desde and v.hasta) loop
      if r.estado is distinct from 'rojo' then
        update colectas_registros set vac_prev = null where id = r.id;         -- el equipo ya lo cambió a mano
      elsif r.vac_prev = 'nueva' and r.fecha > hoy + 1 and r.link_respuesta is null then
        delete from colectas_registros where id = r.id;
      else
        update colectas_registros set estado = case when r.vac_prev = 'nueva' then 'blanco' else r.vac_prev end, vac_prev = null where id = r.id;
      end if;
    end loop;
    -- 2) marcar los días de vacaciones desde hoy
    for d in select distinct g::date from colectas_vacaciones v, generate_series(greatest(v.desde, hoy), v.hasta, interval '1 day') g
              where (v.cliente_id = c.id or v.cliente_id = c.ficha_semana_id) order by 1 loop
      if extract(isodow from d) = 7
         or (extract(isodow from d) = 6 and c.seccion <> 'SABADOS' and not coalesce(c.opera_sabados, false))
         or (extract(isodow from d) < 6 and c.seccion = 'SABADOS') then continue; end if;
      select * into r from colectas_registros where cliente_id = c.id and fecha = d for update;
      if found then
        if r.vac_prev is null and coalesce(r.estado, case when r.confirmado then 'verde' else 'blanco' end) in ('blanco', 'amarillo') then
          update colectas_registros set vac_prev = coalesce(r.estado, 'blanco'), estado = 'rojo', confirmado_por = '[]'::jsonb where id = r.id;
        end if;
      else
        chs := null;
        select choferes into chs from colectas_registros
         where cliente_id = c.id and fecha < d and (extract(isodow from fecha) = 6) = (extract(isodow from d) = 6) and array_length(choferes, 1) > 0
         order by fecha desc limit 1;
        insert into colectas_registros (fecha, cliente_id, choferes, estado, confirmado_por, vac_prev)
        values (d, c.id, coalesce(chs, array['A coordinar']), 'rojo', '[]'::jsonb, 'nueva');
      end if;
    end loop;
  end loop;
end $$;
revoke all on function public.colectas_vac_recalcular(uuid) from public, anon, authenticated;

create or replace function public.colectas_vacaciones_trg() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op <> 'INSERT' then perform colectas_vac_recalcular(old.cliente_id); end if;
  if tg_op = 'INSERT' or (tg_op = 'UPDATE' and new.cliente_id <> old.cliente_id) then perform colectas_vac_recalcular(new.cliente_id); end if;
  return null;
end $$;
revoke all on function public.colectas_vacaciones_trg() from public, anon, authenticated;
create trigger colectas_vacaciones_aplicar after insert or update or delete on public.colectas_vacaciones
  for each row execute function public.colectas_vacaciones_trg();
