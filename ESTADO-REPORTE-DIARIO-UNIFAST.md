# Estado — reportes diarios de pendientes Unifast

Actualizado: 17/12/2026, 20:20 ART. Implementador: Claude. Revisor: ChatGPT.

## Objetivo y alcance aprobado

El bot que ya está en el grupo de WhatsApp **Equipo de soporte Flexit** manda dos reportes por día, hora de Buenos Aires. Arranca el **18/12/2026**.

- **10:00:** pendientes del mes calendario de **UNIFAST (366)** y **Unistore Envíos (414)**. Flex agrupado por cadete (Sin asignar primero) y Particulares (no Flex) con cadete en cada línea.
- **17:00:** envíos con **Fecha Colecta** (fecha de retirado) **o Fecha A planta** de hoy y **sin cadete**, en cualquier estado, para ver qué pasó con ellos.

## Decisiones que se conservan

- Estados abiertos = los de Pendientes Históricos (`src/pendingPriority.js`): En camino al destinatario, En planta de procesamiento, Nadie, Nadie 2DA visita, No entregado, Reprogramado por Meli. Se excluye el cadete ficticio "devuelto deposito".
- Flex = origen Flex / ML / Mercado Libre (mismo `serviceOf` de la pantalla); el resto es Particular.
- Mes por fecha de origen: Fecha A planta; si falta, Fecha Flexit; si falta, Fecha estado. En Flex la caché casi nunca trae Fecha A planta, así que en Flex manda Fecha Flexit (la línea dice cuál usó).
- Fecha de venta: solo referencia, no decide el mes.
- 17:00 no usa Fecha Flexit.
- 17/12 20:20, Alejo: solo envíos que ya tenemos (retirados o en planta). Los "A retirar" no entran porque no son estado abierto; Fecha Flexit solo ubica en el mes a los que no tienen A planta (la mayoría de los Flex). Encabezados sin aclaración de criterio ni hora de actualización; solo aparece ⚠️ si los datos tienen más de 90 min. Se prueba el 18/12 y se ajusta.
- 17/12 20:30, Alejo: títulos "Pendientes Unistore del mes" y "Envíos Unistore sin asignar"; las cuentas 366 y 414 van juntas, solo se separa Mercado Libre / Particulares. El de las 10:00 toma del 1° del mes hasta AYER (los de hoy no son pendientes); el día 1 toma el mes anterior completo. 17:00 sin envíos dice "Ninguno ✅".
- 17/12 20:35: semáforo 🔴 +48 h / 🟡 +24 h / ⚪ por envío y conteo de rojos arriba (10:00). Los sin cadete muestran "↳ Lo tuvo X · lo desasignó Y dd/mm" desde `asignaciones`; la sync (commit `aa8d91b`) vuelve a leer la ficha de los abiertos sin cadete en cada corrida. 17:00 no lista los Entregado sin cadete.
- VERIFICADO 17/12 20:17: la sync nueva llenó `fecha_colecta` (2.802 envíos de hoy, con hora: el Excel trae la columna) y `fecha_venta` (14.292).

## "OK" de soporte (17/12 20:50)

- Alejo eligió que soporte marque gestionado respondiendo en el grupo. OpenWA no manda a qué mensaje se respondió, así que vale cualquier mensaje del grupo con "ok" y uno o más números (venta ML, tracking, id interno o UF-/DROP-).
- Workflow n8n `Flexit WA - OK de soporte (reporte Unifast)`, id `RkSZu8wkRP6e3n7w`, PUBLICADO. Webhook `flexit-soporte-ok`, alimentado por un SEGUNDO webhook de OpenWA en la sesión del agente (id `3709b124…`, evento message.received); el webhook original `flexit-agente` no se tocó. Busca el envío, guarda `envio_etiquetas` (etiqueta `gestionado`, autor = quien escribió) y contesta en el grupo "✅ Gestionado: … No vuelve a salir en el reporte" (o "⚠️ No encontré: …").
- El reporte (nodo nuevo `Gestionados`) saca esos envíos de las listas y muestra "✔️ N ya gestionados". La etiqueta también se ve en Pendientes Históricos.
- Índices nuevos en `envios_busqueda` (id_venta_ml, tracking, cod_cliente), migración `20261217235000`, APLICADA.
- Probado: ejecución manual con mensaje simulado (sin confirmar en el grupo): guardó la etiqueta y el reporte la ocultó. Sin probar con un mensaje real del grupo.
- Etiqueta de prueba en 1168738 / venta 2000020146400504 (autor "Prueba Claude"): Alejo pidió dejarla para que la saquen los chicos del grupo con "volver".
- 17/12 21:00, comandos (todos: palabra + número/s): `ok` `listo` `gestionado` `ya gestionado` `borrar` → gestionado · `avisado` → Cliente avisado · `reclamo` → En reclamo · `extraviado` → Extraviado · `deposito` → A depósito · `volver` → borra esas marcas · `info` → el bot contesta estado, cadete, quién lo tuvo y fechas (cualquier cliente, no marca nada). Las marcas guardan `estado_al_marcar` (columna nueva en `envio_etiquetas`): el reporte las respeta mientras el estado del envío sea el mismo; si cambia, vuelve a aparecer. Marcas sin ese dato (las puestas desde la app) ocultan siempre. Resumen en el reporte: "✔️ N ya gestionados: 2 cliente avisado · 1 ok".
- Probado con mensajes simulados y respuesta al grupo desactivada: avisado → guardó con estado; volver → borró; info → arma la ficha. Reporte real sin envío: muestra el resumen de gestionados. Índice nuevo `actualizado_at` (la consulta de última sincronización daba timeout). Migración `20261218000000`, APLICADA.

- 18/12 09:21, FALSO POSITIVO: un mensaje largo de Alejo al grupo (lista de envíos sin cadete para revisar) traía "depósito" y números → el bot marcó 14 envíos "A depósito". Borradas las 14 marcas a las 09:30 (antes del reporte de las 10). Arreglo publicado: el bot solo actúa si el mensaje es ÚNICAMENTE comando + números (cualquier otra palabra → se ignora; dos comandos distintos → se ignora).

- 18/12 10:00, FALLÓ el primer envío: "Leer envios" dio statement timeout (consulta REST con ilike sobre 235 mil filas mientras corría la sync). Arreglo: función `reporte_unifast_envios` (RPC, statement_timeout 60 s, ~7 s hoy) + reintentos x3 en los 4 HTTP. Segundo problema: OpenWA rechaza con 400 mensajes largos (7.390 caracteres falló; ~400 anda) → el reporte se parte en mensajes de hasta 3.500 caracteres. Reenviado a mano a las 10:18 (ejecución 296084): 4 mensajes enviados OK.

## Cómo está armado

- **n8n:** workflow `Flexit WA - Reporte diario Unifast (Equipo Soporte)`, id `uCuBDoGq2LEtx3fo`, PUBLICADO. Disparador cada hora en punto; el nodo Modo sigue solo a las 10 y 17 de Buenos Aires (no depende de la zona horaria del servidor). Lee `envios_busqueda` con la credencial "Supabase service", arma el texto y lo manda por OpenWA (sesión del agente `90b820d7…`, grupo `120363201917327544@g.us`). Si el mensaje pasa 30.000 caracteres se parte por cliente.
- **Prueba sin enviar:** webhook `POST /webhook/reporte-unifast-prueba` con `{"modo":"pendientes"}` o `{"modo":"sin_asignar"}`. Arma el mensaje y corta antes de OpenWA (filtro "Solo si no es prueba"); el texto queda en la ejecución.
- **Clientes:** lista `CLIENTES` en el nodo Modo. Para sumar Unidrop, agregar su código ahí.
- **Supabase:** columnas nuevas `envios_busqueda.fecha_colecta` y `fecha_venta` (migración `20261217230000_envios_busqueda_colecta_venta.sql`, APLICADA).
- **Sync (`automation/sync_envios_agente.js`):** en la corrida normal baja además los envíos de HOY por Fecha Colecta (`tipo_fecha=5`) y por Fecha A planta (`tipo_fecha=6`), en todos los estados; guarda `fecha_colecta` (valor de la columna del Excel si existe, si no la fecha de hoy) y `fecha_venta` si el Excel trae una columna "Fecha … venta". Los dos pedidos y los dos guardados son no bloqueantes: si fallan, la caché sigue como antes. Nueva pasada del workflow a las 16:50 ART.

## Estado real

- Migración: aplicada en producción.
- Sync: commit `145198d` en `main`, push SÍ. Corre en GitHub Actions; logs no legibles desde la sesión de Claude.
- n8n: creado y publicado. Prueba real sin envío (ejecuciones 294948 y 294950, datos reales de Supabase): 10:00 arma 234 pendientes en un mensaje de 18,6 mil caracteres; 17:00 da 0 porque `fecha_colecta` todavía estaba vacía (la sync nueva aún no había corrido).
- Envío real al grupo: SIN VERIFICAR. El primero es el 18/12 a las 10:00.

## Pendientes / riesgos

- Verificar que la sync nueva llene `fecha_colecta` (consulta: `select count(*) from envios_busqueda where fecha_colecta is not null`).
- Fecha de venta: no se sabe si el Excel de LightData la trae. Si no aparece en `fecha_venta`, el reporte simplemente no la muestra.
- Unidrop: no hay cliente con ese nombre en la caché. Hay envíos de UNIFAST (366) con identificador `DROP-…`: puede que Unidrop esté dentro de 366. Confirmar con Alejo.
- Unistore Envíos (414) trae datos de hoy: el "desvinculado" de la documentación no aplica a la caché.
- El de las 10:00 es largo (~230 líneas hoy). Si soporte lo prefiere más corto, opción: solo conteos por cadete y detalle solo de Sin asignar y de los de más de 48 h.

## Próxima acción

ChatGPT revisa contra el alcance. Alejo mira el primer envío del 18/12 10:00 y el de las 17:00.
