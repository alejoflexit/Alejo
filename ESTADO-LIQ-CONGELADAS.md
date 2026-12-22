# Liquidaciones: importes congelados al confirmar (22/12/2026)

- **Problema:** la tabla Semana, los KPIs y el Excel recalculaban semanas viejas con precios, tarifas por CP, alias y colectas de hoy. El importe guardado en `pagos_cierres` no cambiaba; lo que se mostraba, sí.
- **Regla:** cierre `confirmado` → importes, método y total salen de `pagos_cierres`. Sin cierre o `borrador` → cálculo en vivo. Lógica en `src/liquidacionCierreShared.js` (con tests).
- **Excel:** TOTAL GENERAL = solo confirmados. Los nunca confirmados van en la sección "SIN CONFIRMAR" y no suman. Si no hay nadie confirmado, van todos juntos como antes.
- **Probado:** 6 semanas reales (ago–dic): el total del Excel coincide con lo confirmado, y no cambia al simular +20% de tarifas.
- **Limitación:** "Pagos aparte" y "Sin confirmar" siguen calculándose en vivo (no tienen importe guardado). Las semanas previas a este cambio no guardaron la cantidad de colectas de los fleteros (el importe sí).
