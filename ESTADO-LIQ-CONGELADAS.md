# Liquidaciones: importes congelados al confirmar (22/12/2026)

- **Problema:** la tabla Semana, los KPIs y el Excel recalculaban semanas viejas con precios, tarifas por CP, alias y colectas de hoy. El importe guardado en `pagos_cierres` no cambiaba; lo que se mostraba, sí.
- **Regla:** cierre `confirmado` → importes, método y total salen de `pagos_cierres`. Sin cierre o `borrador` → cálculo en vivo. Lógica en `src/liquidacionCierreShared.js` (con tests).
- **Excel (23/12):** TOTAL PAGADO = solo lo que Adrián marcó pagado en Pagar. "Confirmados sin pagar" y "Sin confirmar" van en secciones aparte y no suman.
- **Probado:** 6 semanas reales (ago–dic): el total del Excel coincide con lo confirmado, y no cambia al simular +20% de tarifas.
- **Limitación:** "Pagos aparte" y "Sin confirmar" siguen calculándose en vivo (no tienen importe guardado). Las semanas previas a este cambio no guardaron la cantidad de colectas de los fleteros (el importe sí).
- **Pantalla Semana (23/12, definición de Alejo):** Liquidado / Transferencia / Efectivo = solo pagado; lo confirmado sin pagar y lo sin confirmar se muestran al lado, sin sumar. El control mensual suma aparte la planilla FUERA. Las semanas 06/07, 13/07 y 20/07 casi no tienen la marca de pagado y van a dar bajo.
- **Cartel "Este navegador tenía N ajustes distintos" (23/12):** solo aparece si un ajuste no llegó a la nube por falta de conexión y el cadete no está confirmado. Las copias viejas del navegador se pisan con la nube sin avisar.
- **Alerta de semanas anteriores (23/12):** en Semana y Pagar, lista lo confirmado sin pagar o reabierto sin confirmar de semanas previas a la última cargada, desde el 14/12 (lo anterior queda como lo anotó Matías, no tocar). Se va al marcarlo pagado o sacarlo de la semana. No incluye a los que nunca se confirmaron (se pagan por FUERA).
