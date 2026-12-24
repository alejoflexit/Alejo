// Congelado de la liquidación: un cadete CONFIRMADO vale lo que se guardó al confirmarlo
// (pagos_cierres.total + detalle), no lo que da el cálculo de hoy.
//
// Por qué: la fila en vivo se recalcula siempre con los precios, tarifas por CP, alias y colectas
// ACTUALES. Al abrir o exportar una semana vieja, un aumento de tarifa posterior cambiaba el importe
// que ya se había pagado (22/12/2026). La tabla Semana, los totales y el Excel leen de acá.
//
// Puro (sin React ni red) para poder testearlo.

export function norm(s) {
  return String(s || '')
    .toLowerCase()
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

const num = (v, siNo) => (v === null || v === undefined || Number.isNaN(Number(v)) ? siNo : Number(v));

export function estaCongelado(cierre) {
  return !!(cierre && cierre.estado === 'confirmado' && cierre.total != null);
}

// Pisa los importes de una fila calculada con los del cierre. Lo que NO es importe (detalle por CP,
// lista de descuentos, cantidadOriginal) sigue en vivo: cantidadOriginal es lo que permite avisar
// "entraron entregas después de confirmar".
export function congelarFila(fila, cierre) {
  if (!estaCongelado(cierre)) return fila;
  const d = cierre.detalle || {};
  return {
    ...fila,
    cantidad: num(d.cantidad, fila.cantidad),
    monto: num(d.monto, fila.monto),
    colecta: num(d.colecta, fila.colecta),
    ajusteTotal: num(d.ajuste, fila.ajusteTotal),
    total: Number(cierre.total),
    factura: cierre.metodo ? cierre.metodo === 'transferencia' : fila.factura,
    faltaPrecio: d.falta_precio != null ? !!d.falta_precio : fila.faltaPrecio,
    modo: d.modo || fila.modo,
    esFletero: d.modo ? d.modo === 'fletero' : fila.esFletero,
    colectasCant: num(d.colectas_cant, fila.colectasCant),
    montoEnVivo: fila.monto, // para el aviso ⚠️ de entregas nuevas
    precioFijo: null, // el precio que se muestra sale de monto/cantidad guardados, no de Config
    congelada: true,
    pagado: !!cierre.pagado, // lo marca Adrián en Pagar; un pago dividido cuenta recién con todas las partes pagas
    pagoVia: cierre.pagado_via || null,
    partes: Array.isArray(cierre.pagos) && cierre.pagos.length > 1 ? cierre.pagos : null,
  };
}

// Cadete confirmado que el cálculo de hoy ya no trae (se lo dio de baja, se renombró, se ocultó o
// cambió un alias): la plata se pagó igual, así que la fila se arma solo con el cierre.
export function filaDesdeCierre(cierre) {
  const d = cierre.detalle || {};
  const auto = d.auto || {};
  return congelarFila({
    key: norm(cierre.cadete), nombre: cierre.cadete,
    cantidad: 0, cantidadOriginal: num(auto.cantidad, num(d.cantidad, 0)),
    monto: 0, faltaPrecio: false, fallbackInfo: null, cpBreakdown: null,
    colecta: 0, colectaOriginal: num(auto.colecta, num(d.colecta, 0)),
    ajusteRows: [], ajusteTotal: 0, total: 0,
    factura: false, activo: true, modo: 'fijo', precioFijo: null, tarifaId: null,
    split: null, puedeSplit: false, soloCierre: true,
  }, cierre);
}

export function congelarFilas(filas, cierres) {
  const porCadete = new Map((cierres || []).map(c => [norm(c.cadete), c]));
  const vistos = new Set();
  const out = filas.map(f => {
    const k = norm(f.nombre);
    vistos.add(k);
    return congelarFila(f, porCadete.get(k));
  });
  for (const [k, c] of porCadete) {
    if (!vistos.has(k) && estaCongelado(c)) out.push(filaDesdeCierre(c));
  }
  return out;
}

// "Liquidado" = lo que se pagó (Alejo, 23/12). Lo demás se muestra al lado, sin sumar.
export function separarPorPago(filas) {
  return {
    pagadas: filas.filter(f => f.congelada && f.pagado),
    sinPagar: filas.filter(f => f.congelada && !f.pagado),
    sinConfirmar: filas.filter(f => !f.congelada),
  };
}

export const sumaTotal = filas => filas.reduce((s, f) => s + (f.total || 0), 0);

// Total de las filas pagadas y por dónde salió. Un pago dividido reparte cada parte en su medio; si
// las partes no suman justo el total (redondeo), la diferencia va a la primera.
export function resumenPagado(pagadas) {
  const r = { total: 0, transferencia: 0, efectivo: 0, galicia: 0, mercadopago: 0, otros: 0 };
  pagadas.forEach(f => {
    const total = f.total || 0;
    const partes = f.partes
      ? f.partes.map(p => ({ via: p.via, monto: Number(p.monto) || 0 }))
      : [{ via: f.factura ? f.pagoVia : 'efectivo', monto: total }];
    partes[0].monto += total - partes.reduce((s, p) => s + p.monto, 0);
    r.total += total;
    partes.forEach(({ via, monto }) => {
      if (via === 'efectivo') { r.efectivo += monto; return; }
      r.transferencia += monto;
      r[via === 'galicia' || via === 'mercadopago' ? via : 'otros'] += monto;
    });
  });
  return r;
}

// La alerta vale de acá en adelante. Lo anterior ya está anotado en el control mensual y Alejo pidió
// no tocarlo (23/12), aunque queden cuatro confirmados sin marca de pagado.
export const PENDIENTES_DESDE = '2026-12-14';

// Pagos que quedaron abiertos en semanas ANTERIORES a la última cargada: confirmados que Adrián no
// marcó como pagados, o reabiertos que nunca se volvieron a confirmar.
export function pendientesAnteriores(cierres, ultimaSemana) {
  return (cierres || [])
    .filter(c => !c.pagado && (c.estado === 'confirmado' || c.estado === 'borrador') && Number(c.total) > 0
      && c.semana_label >= PENDIENTES_DESDE && c.semana_label < ultimaSemana)
    .sort((a, b) => a.semana_label.localeCompare(b.semana_label) || a.cadete.localeCompare(b.cadete, 'es'));
}
