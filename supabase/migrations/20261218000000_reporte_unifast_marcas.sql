-- Reporte Unifast (17/12/2026): estado del envío cuando soporte lo marcó desde WhatsApp.
-- Si el estado cambia después, el reporte lo vuelve a mostrar (problema nuevo).
alter table public.envio_etiquetas add column if not exists estado_al_marcar text;
-- "Última sincronización" del reporte ordena por actualizado_at: sin índice daba statement timeout.
create index if not exists envios_busqueda_actualizado_at_idx on public.envios_busqueda (actualizado_at desc nulls last);
