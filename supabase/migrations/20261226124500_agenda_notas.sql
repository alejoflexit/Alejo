-- Agenda personal: cada usuario ve y edita SOLO sus notas (no es la Pizarra, que es del equipo).
-- Aplicada en producción el 26/12/2026.
create table public.agenda_notas (
  id uuid primary key default gen_random_uuid(),
  usuario uuid not null default auth.uid() references auth.users(id) on delete cascade,
  texto text not null check (length(trim(texto)) between 1 and 2000),
  dia date,
  minuto smallint check (minuto between 0 and 1439),
  dura smallint not null default 30 check (dura between 15 and 1440),
  hecha boolean not null default false,
  creado_at timestamptz not null default now(),
  check (minuto is null or dia is not null)
);
create index on public.agenda_notas (usuario, dia);
alter table public.agenda_notas enable row level security;
revoke all on public.agenda_notas from anon;
grant select, insert, update, delete on public.agenda_notas to authenticated;
create policy "solo el dueño" on public.agenda_notas for all to authenticated
  using (usuario = (select auth.uid())) with check (usuario = (select auth.uid()));
