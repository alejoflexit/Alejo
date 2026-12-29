# Estado — Sección Sin asignar

Actualizado: 29/12/2026. Implementó: Claude. Publicado en main el 29/12 con OK de Alejo. Probado con datos reales en un arnés local; falta verificar en producción con sesión.

- Pedido de Alejo: envíos que hoy pasaron a planta sin chofer → ver quién hizo esa zona hoy y armarle el mensaje.
- Archivos: src/SinAsignar.js (panel), src/sinAsignarShared.js (lógica y tests), sección propia "Sin asignar" (#sinasignar, grupo En vivo) desde el 29/12 a la tarde; antes era un panel de Monitoreo. Permiso: la ve quien ve Monitoreo.
- "Hoy a planta" = estado En planta con fecha_estado de hoy. fecha_a_planta viene vacía en casi todos los Flex: no usarla.
- Sugerencia: 12 paquetes de hoy más cercanos con chofer real, hasta 12 km; sin coordenadas, mismo CP. Excluye devuelto/Repro/Desasignado.
- Zona compartida: si el segundo pesa al menos 30% del primero y tiene 2 o más vecinos, el envío va a los dos (pedido de Alejo). Medido el 29/12: el chofer real queda incluido en el 83%; se comparte cerca de la mitad.
- Se habilita a las 17 hs (DESDE); antes la sección muestra un aviso y no consulta nada.
- Medición del 29/12 (1.149 envíos con chofer, escondiéndoselo): primera sugerencia correcta 68%, entre las dos primeras 87%, entre las cuatro del desplegable 95%. Se corrige a mano.
- La app copia o abre WhatsApp; no manda. No asigna en LightData.
- Los números salen de cadetes_tarifas.whatsapp, legible solo por Admin: el resto del equipo solo copia.
- Consultas: siempre con filtro actualizado_at (indexado). Sin eso, recorre 265 mil filas y supera el límite de tiempo.
- La marca "armado hh:mm" es por navegador, no la ve el resto del equipo.
