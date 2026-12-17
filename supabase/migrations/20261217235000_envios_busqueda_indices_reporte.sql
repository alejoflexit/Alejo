-- Reporte diario Unifast / OK de soporte (17/12/2026): búsqueda por número de venta, tracking y cliente.
-- Sin estos índices el "ok <número>" daba statement timeout sobre ~235 mil filas.
create index if not exists envios_busqueda_id_venta_ml_idx on public.envios_busqueda (id_venta_ml);
create index if not exists envios_busqueda_tracking_idx on public.envios_busqueda (tracking);
create index if not exists envios_busqueda_cod_cliente_idx on public.envios_busqueda (cod_cliente);
