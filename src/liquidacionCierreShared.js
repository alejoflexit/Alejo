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

// Para el Excel: lo confirmado por un lado, lo que nunca se confirmó por otro. Si todavía no hay
// NADIE confirmado (export temprano), no hay nada que separar y van todas juntas.
export function separarSinConfirmar(filas) {
  if (!filas.some(f => f.congelada)) return { filas, sinConfirmar: [] };
  return { filas: filas.filter(f => f.congelada), sinConfirmar: filas.filter(f => !f.congelada) };
}

export function totalesDe(filas) {
  const suma = arr => arr.reduce((s, f) => s + (f.total || 0), 0);
  return { total: suma(filas), transferencia: suma(filas.filter(f => f.factura)), efectivo: suma(filas.filter(f => !f.factura)) };
}
