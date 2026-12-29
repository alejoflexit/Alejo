-- Decisión explícita de no descontarle al transportista: saca el extraviado de la alerta de Liquidaciones.
alter table public.extraviados add column if not exists no_descontar boolean not null default false;
