-- Reporte diario Unifast (17/12/2026): fecha de retirado (Fecha Colecta de LightData)
-- y fecha de venta, como texto "dd/mm/aaaa hh:mm" igual que el resto de las fechas de la caché.
alter table public.envios_busqueda add column if not exists fecha_colecta text;
alter table public.envios_busqueda add column if not exists fecha_venta text;
