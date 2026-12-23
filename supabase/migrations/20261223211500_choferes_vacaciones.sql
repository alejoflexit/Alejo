-- Vacaciones de choferes: se cargan y se ven en la franja fija de la Tiquetera.
-- Aplicada en producción el 23/12/2026.
create table public.choferes_vacaciones (
  id bigint generated always as identity primary key,
  chofer text not null check (length(trim(chofer)) > 0),
  desde date not null,
  hasta date not null,
  nota text,
  creado_por text,
  creado_at timestamptz not null default now(),
  check (hasta >= desde and hasta - desde <= 366)
);
create index on public.choferes_vacaciones (hasta);
alter table public.choferes_vacaciones enable row level security;
create policy "equipo todo" on public.choferes_vacaciones for all to authenticated using (true) with check (true);
