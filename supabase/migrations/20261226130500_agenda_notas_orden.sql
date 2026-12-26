-- Orden manual de las notas de la agenda (se arrastran para reordenar).
-- Aplicada en producción el 26/12/2026.
alter table public.agenda_notas add column orden double precision not null default extract(epoch from clock_timestamp());
update public.agenda_notas set orden = extract(epoch from creado_at);
