-- Agenda: compartir una nota con compañeros. Solo el dueño la edita, la mueve o la borra;
-- con quien se comparte la ve, la puede marcar hecha (para todos) o sacarla de su agenda.
-- Aplicada en producción el 26/12/2026.
alter table public.agenda_notas add column compartida uuid[] not null default '{}' check (cardinality(compartida) <= 50);
create index agenda_notas_compartida_idx on public.agenda_notas using gin (compartida);
create policy "ve lo compartido" on public.agenda_notas for select to authenticated
  using (compartida @> array[(select auth.uid())]);

-- Con quién se puede compartir: usuarios de la app, sin los que solo tienen el escáner de Palermo.
create function public.agenda_equipo() returns table (id uuid, nombre text, yo boolean)
language sql stable security definer set search_path = '' as $$
  with e as (select p.user_id, coalesce(nullif(trim(p.nombre),''), split_part(p.email,'@',1)) as nombre
             from public.usuarios_permisos p
             where p.rol = 'admin' or p.secciones is null or p.secciones::text[] <> array['palermo'])
  select e.user_id, e.nombre, e.user_id = auth.uid() from e
  where exists (select 1 from e x where x.user_id = auth.uid()) order by e.nombre
$$;
create function public.agenda_hecha(nota uuid, valor boolean) returns void
language sql security definer set search_path = '' as $$
  update public.agenda_notas set hecha = valor where id = nota and auth.uid() = any(compartida)
$$;
create function public.agenda_salir(nota uuid) returns void
language sql security definer set search_path = '' as $$
  update public.agenda_notas set compartida = array_remove(compartida, auth.uid()) where id = nota and auth.uid() = any(compartida)
$$;
revoke all on function public.agenda_equipo(), public.agenda_hecha(uuid, boolean), public.agenda_salir(uuid) from public, anon;
grant execute on function public.agenda_equipo(), public.agenda_hecha(uuid, boolean), public.agenda_salir(uuid) to authenticated;
