// devolucionesShared.js — en qué etapa está cada devolución y cuántos días lleva.
// Datos: tabla devoluciones (sync de LightData) + devoluciones_gestion (lo que marca el equipo).
//
// Etapas:
//   calle     → todavía no volvió al depósito
//               cancelado: no tiene chofer "devuelto deposito" · cambio: retirado y sin ingreso marcado
//   retiro    → cambio que el cadete todavía no retiró al comprador (no cuenta como "en la calle")
//   deposito  → en el depósito, falta devolverlo al cliente
//               cancelado: chofer "devuelto deposito" · cambio: ingreso marcado en la app
//   devuelto  → estado LightData 14 "Devuelto al cliente"
// Días: en la calle desde la cancelación (cambios: desde el retiro); en depósito desde el ingreso.

export const LIMITE_CALLE = 7;
export const LIMITE_DEPOSITO = 15;
export const MARCAS = {
  reclamado: "Reclamado al cadete",
  extraviado: "Extraviado",
  descartado: "Descartado",
};
// Marcas que cierran el caso: no se cuentan en los totales (no hay nada más que hacer)
export const MARCAS_CIERRAN = ["extraviado", "descartado"];

const DIA = 24 * 3600 * 1000;
const RETIRADO = [5, 9]; // Entregado / Entregado 2da visita

export function diasDesde(iso, ahora = Date.now()) {
  const t = iso ? Date.parse(iso) : NaN;
  return Number.isFinite(t) ? Math.max(0, Math.floor((ahora - t) / DIA)) : null;
}

// Nombre corto del tipo para mostrar
export const tipoTxt = (t) => (t === "CAMBIO" ? "Cambio" : t === "NO_ENTREGADO" ? "No entregado" : t === "DUPLICADO" ? "Duplicado" : t ? "Cancelado" : "—");
export function armarCaso(d, g = {}, ahora = Date.now()) {
  const tipo = g.tipo_override || d.tipo;
  if (tipo === "NO_ES") return null;
  let etapa, desde;
  // devuelto_ld = marcado devuelto en la sección Devoluciones de LightData (lo hace el remito firmado). Desde el
  // 22/12/2026 un "Entregado" no puede pasar al estado 14: el cambio devuelto queda "Entregado" + esa marca.
  if (d.estado_ld === 14 || d.devuelto_ld) {
    etapa = "devuelto"; desde = d.fecha_devuelto_cliente || d.fecha_dev_ld;
  } else if (tipo === "CANCELADO" || tipo === "NO_ENTREGADO") {
    // En depósito: asignado a "devuelto deposito" en LightData, o marcado "Ingresó a depósito" en la app
    if (d.en_deposito_ld || g.ingreso_deposito_at) { etapa = "deposito"; desde = (d.en_deposito_ld && d.fecha_deposito) || g.ingreso_deposito_at || d.fecha_cancelado || d.fecha_alta; }
    else { etapa = "calle"; desde = d.fecha_cancelado || d.fecha_alta; }
  } else if (g.ingreso_deposito_at || d.en_deposito_ld) {
    etapa = "deposito"; desde = g.ingreso_deposito_at || d.fecha_deposito || d.fecha_retiro;
  } else if (d.fecha_retiro || RETIRADO.includes(d.estado_ld)) {
    etapa = "calle"; desde = d.fecha_retiro || d.fecha_alta;
  } else {
    etapa = "retiro"; desde = d.fecha_alta;
  }
  // Volvió a salir (12/11/2026): ya estuvo en depósito y DESPUÉS se le asignó a un cadete (reintento de
  // entrega o devolución al seller). LightData le saca "devuelto deposito", pero no hay que reclamárselo
  // como si nunca hubiera vuelto. Los días cuentan desde la nueva asignación: si pasa LIMITE_CALLE sin
  // resolverse (ni entregado ni de vuelta en depósito), ahí sí se reclama.
  let volvioASalir = false;
  if (etapa === "calle") {
    const dep = Math.max(Date.parse(d.fecha_deposito || "") || 0, Date.parse(g.ingreso_deposito_at || "") || 0);
    const asig = Date.parse(d.cadete_asignado_at || "") || 0;
    if (dep && asig > dep && d.cadete && !CHOFER_FICTICIO.test(d.cadete)) { volvioASalir = true; desde = d.cadete_asignado_at; }
  }
  const dias = diasDesde(desde, ahora);
  const limite = etapa === "calle" ? LIMITE_CALLE : etapa === "deposito" ? LIMITE_DEPOSITO : null;
  const marca = g.marca || null;
  return {
    ...d, tipo, etapa, desde, dias, marca, marca_nota: g.marca_nota || "", marca_por: g.marca_por || "", marca_at: g.marca_at || null,
    reclamo_at: g.reclamo_at || null, notas: Array.isArray(g.notas) ? g.notas : [], ubicacion_manual: g.ubicacion || null,
    ingreso_deposito_at: g.ingreso_deposito_at || null, ingreso_por: g.ingreso_por || "",
    ld_reasignado_at: g.ld_reasignado_at || null, ld_reasignado_error: g.ld_reasignado_error || null,
    vencido: limite !== null && dias !== null && dias > limite,
    volvio_a_salir: volvioASalir,
    cerrado: MARCAS_CIERRAN.includes(marca),
  };
}

export function armarCasos(devoluciones, gestion, ahora = Date.now()) {
  const g = new Map((gestion || []).map((x) => [Number(x.did), x]));
  return (devoluciones || []).map((d) => armarCaso(d, g.get(Number(d.did)), ahora)).filter(Boolean);
}

export function resumen(casos) {
  const vivos = casos.filter((c) => !c.cerrado);
  const calle = vivos.filter((c) => c.etapa === "calle");
  const deposito = vivos.filter((c) => c.etapa === "deposito");
  const valor = (arr) => arr.reduce((s, c) => s + (Number(c.valor) || 0), 0);
  return {
    calle: calle.length, calleValor: valor(calle),
    deposito: deposito.length, depositoValor: valor(deposito),
    calleVencidos: calle.filter((c) => c.vencido).length,
    depositoVencidos: deposito.filter((c) => c.vencido).length,
    retiro: vivos.filter((c) => c.etapa === "retiro").length,
    devueltos: casos.filter((c) => c.etapa === "devuelto").length,
    marcados: casos.filter((c) => c.marca).length,
  };
}

// Orden de trabajo: primero lo vencido, después lo más caro, después lo más viejo
export function ordenar(a, b) {
  if (a.vencido !== b.vencido) return a.vencido ? -1 : 1;
  const v = (Number(b.valor) || 0) - (Number(a.valor) || 0);
  if (v) return v;
  return (b.dias || 0) - (a.dias || 0);
}

// ---- Reclamos por WhatsApp al cadete (idea tomada de la página de Santi) ----
// Choferes que no son personas: no se les reclama
export const CHOFER_FICTICIO = /devuelto|dep[oó]sito|repro\s*gramar|desasignado|lightdata|^\s*$/i;
const ddmm = (iso) => { const d = iso ? new Date(iso) : null; return d && !isNaN(d) ? d.toLocaleDateString("es-AR", { timeZone: "America/Argentina/Buenos_Aires", day: "2-digit", month: "2-digit" }) : "?"; };

export function reclamosPorCadete(casos) {
  const m = new Map();
  for (const c of casos) {
    if (c.etapa !== "calle" || c.cerrado) continue;
    if (c.volvio_a_salir && !c.vencido) continue; // ya estuvo en depósito y salió de nuevo: no se reclama (todavía)
    const k = CHOFER_FICTICIO.test(c.cadete || "") ? "" : c.cadete;
    if (!m.has(k)) m.set(k, []);
    m.get(k).push(c);
  }
  return [...m.entries()].map(([cadete, lista]) => ({
    cadete, casos: lista.sort((a, b) => (b.dias || 0) - (a.dias || 0)),
    valor: lista.reduce((s, c) => s + (Number(c.valor) || 0), 0),
    vencidos: lista.filter((c) => c.vencido).length,
  })).sort((a, b) => (a.cadete ? 0 : 1) - (b.cadete ? 0 : 1) || b.casos.length - a.casos.length);
}

// Formato elegido por Alejo (21/10): por urgencia, una línea por paquete, con dirección. Negrita de WhatsApp = *texto*.
export function mensajeReclamo(cadete, casos) {
  const nombre = String(cadete || "").trim().split(/\s+/)[0] || "";
  const n = casos.length;
  const ordenados = [...casos].sort((a, b) => (b.dias || 0) - (a.dias || 0));
  const atrasados = ordenados.filter((c) => c.vencido), recientes = ordenados.filter((c) => !c.vencido);
  const dias = (d) => (d == null ? "?" : d === 0 ? "hoy" : d === 1 ? "1 día" : `${d} días`);
  let k = 0;
  const linea = (c) => {
    k++;
    const dir = [c.direccion, c.localidad].filter(Boolean).join(", ") || `CP ${c.cp || "?"}`;
    const nro = c.ml_venta_id || c.tracking;
    let l = `${k}. ${c.tipo === "CAMBIO" ? "CAMBIO · " : ""}${dir} · ${dias(c.dias)}${nro ? ` · #${nro}` : ""}`;
    if (c.cadete_asignado_at) l += `\n   📅 Te lo asignaron el ${new Intl.DateTimeFormat("es-AR", { timeZone: "America/Argentina/Buenos_Aires", day: "2-digit", month: "2-digit" }).format(new Date(c.cadete_asignado_at))}`;
    if (c.tipo === "CAMBIO" && c.li_texto) l += `\n   ↳ ${c.li_texto}`;
    return l;
  };
  const bloques = [];
  if (atrasados.length) bloques.push(`🔴 *Atrasados (más de ${LIMITE_CALLE} días)*\n${atrasados.map(linea).join("\n")}`);
  if (recientes.length) bloques.push(`${atrasados.length ? "🟡 *Recientes*\n" : ""}${recientes.map(linea).join("\n")}`);
  return `Hola${nombre ? " " + nombre : ""} 👋 Devoluciones Flexit\n\nTenés *${n} paquete${n > 1 ? "s" : ""}* para traer al depósito.\n\n${bloques.join("\n\n")}\n\nTraelo${n > 1 ? "s" : ""} en tu próxima carga 🙏`;
}

// QR del remito: solo el código; la lista de envíos se busca en la base (no se puede falsificar desde el papel)
export const QR_PREFIJO = "FLEXIT-RD:";
export function codigoDeQR(texto) {
  // Viejos: RD-00012. Nuevos (23/10): nombre del cliente + número, ej. Casper-01
  const m = /FLEXIT-RD:([A-Za-z0-9]+-\d+)/.exec(String(texto || ""));
  return m ? m[1] : null;
}

// Un remito por cliente, de hasta 25 envíos (entra en una hoja con lugar para la firma)
export const MAX_POR_REMITO = 25;
export function agruparParaRemitos(casos) {
  const porCliente = new Map();
  for (const c of casos) {
    const k = c.cliente || "(sin cliente)";
    if (!porCliente.has(k)) porCliente.set(k, []);
    porCliente.get(k).push(c);
  }
  const out = [];
  for (const [cliente, lista] of porCliente) {
    for (let i = 0; i < lista.length; i += MAX_POR_REMITO) out.push({ cliente, casos: lista.slice(i, i + MAX_POR_REMITO) });
  }
  return out;
}

// ---------------- Progreso (meta del día, racha, termómetro, quién trajo) ----------------
// Fecha calendario en Argentina (UTC-3, sin horario de verano)
export const diaAR = (iso) => { const t = iso ? Date.parse(iso) : NaN; return Number.isFinite(t) ? new Date(t - 3 * 3600e3).toISOString().slice(0, 10) : null; };
export const hoyAR = (ahora = Date.now()) => new Date(ahora - 3 * 3600e3).toISOString().slice(0, 10);

// Meta diaria de devoluciones al cliente: proporcional a lo que hay vencido en depósito, entre 5 y 20
export const metaDevolver = (depositoVencidos) => Math.max(5, Math.min(20, Math.ceil((depositoVencidos || 0) / 30)));

// Quién devolvió el paquete al depósito: cancelado → el chofer anterior a "devuelto deposito";
// cambio → el cadete que lo retiró (sigue asignado en LightData) si se marcó el ingreso.
export function quienTrajo(c) {
  if (c.etapa !== "deposito" && c.etapa !== "devuelto") return null;
  // marcado a mano en la app: lo trajo el cadete que lo tenía (sigue asignado en LightData)
  const aMano = c.ingreso_deposito_at && !c.en_deposito_ld;
  // si no, el último chofer real antes de "devuelto deposito" (cancelados y cambios)
  const q = aMano ? c.cadete : (c.cadete_previo || (c.ingreso_deposito_at ? c.cadete : null));
  return q && !CHOFER_FICTICIO.test(q) ? q : null;
}
// Qué chofer mostrar en la lista: el asignado si es real; en depósito, el que lo trajo; si no hay, null
export function choferDe(c) {
  if (c.cadete && !CHOFER_FICTICIO.test(c.cadete)) return { nombre: c.cadete, trajo: false };
  const t = quienTrajo(c);
  return t ? { nombre: t, trajo: true } : null;
}
export function trajoPorCadete(casos) {
  const m = new Map();
  for (const c of casos) { const q = quienTrajo(c); if (q) m.set(q, (m.get(q) || 0) + 1); }
  return m;
}

export function progresoDelDia(casos, ahora = Date.now()) {
  const hoy = hoyAR(ahora);
  const aReclamar = new Set(), reclamados = new Set();
  let devueltos = 0, valorDevuelto = 0, ingresos = 0;
  for (const c of casos) {
    const real = c.cadete && !CHOFER_FICTICIO.test(c.cadete);
    if (c.etapa === "calle" && !c.cerrado && c.vencido && real) {
      aReclamar.add(c.cadete);
      if (diaAR(c.reclamo_at) === hoy) reclamados.add(c.cadete);
    }
    if (c.etapa === "devuelto" && diaAR(c.fecha_devuelto_cliente || c.fecha_dev_ld) === hoy) { devueltos++; valorDevuelto += Number(c.valor) || 0; }
    if (c.tipo === "CAMBIO" && diaAR(c.ingreso_deposito_at) === hoy) ingresos++;
  }
  return { hoy, cadetesAReclamar: aReclamar.size, cadetesReclamados: reclamados.size, devueltos, valorDevuelto, ingresos };
}
export const metaCumplida = (p, meta) => p.cadetesReclamados >= p.cadetesAReclamar && p.devueltos >= meta;

// Racha: días seguidos cumpliendo la meta. Los domingos no cuentan (ni suman ni cortan).
// Hoy suma si ya se cumplió; si todavía no, la racha llega hasta ayer.
export function racha(diario, cumplidaHoy, ahora = Date.now()) {
  const porFecha = new Map((diario || []).map((d) => [String(d.fecha).slice(0, 10), d]));
  let n = cumplidaHoy ? 1 : 0;
  let t = Date.parse(hoyAR(ahora) + "T12:00:00Z");
  for (let i = 0; i < 120; i++) {
    t -= 864e5;
    const f = new Date(t).toISOString().slice(0, 10);
    if (new Date(t).getUTCDay() === 0) continue;
    const d = porFecha.get(f);
    if (!d || !d.cumplida) break;
    n++;
  }
  return n;
}

// Semana (lunes a domingo) que contiene la fecha
export function inicioSemana(fecha) {
  const t = Date.parse(fecha + "T12:00:00Z"); const dow = (new Date(t).getUTCDay() + 6) % 7;
  return new Date(t - dow * 864e5).toISOString().slice(0, 10);
}

// ---------------- Calidad de la foto del remito ----------------
// gray: luminancia 0-255 por pixel (imagen chica, ~400 px de ancho). Nitidez = varianza del laplaciano
// (una foto movida o fuera de foco tiene bordes suaves → varianza baja). Umbrales conservadores: solo
// marca lo claramente malo, para no llenar de falsas alarmas.
export const UMBRAL_CALIDAD = { oscura: 55, quemada: 240, borrosa: 25 };
export function calidadDeImagen(gray, w, h) {
  let suma = 0;
  for (let i = 0; i < gray.length; i++) suma += gray[i];
  const brillo = gray.length ? suma / gray.length : 0;
  let n = 0, m = 0, m2 = 0;
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const lap = 4 * gray[i] - gray[i - 1] - gray[i + 1] - gray[i - w] - gray[i + w];
      n++; const d = lap - m; m += d / n; m2 += d * (lap - m);
    }
  }
  const nitidez = n > 1 ? m2 / (n - 1) : 0;
  const problemas = [];
  if (brillo < UMBRAL_CALIDAD.oscura) problemas.push("oscura");
  if (brillo > UMBRAL_CALIDAD.quemada) problemas.push("muy clara");
  if (nitidez < UMBRAL_CALIDAD.borrosa) problemas.push("borrosa");
  return { brillo: Math.round(brillo), nitidez: Math.round(nitidez), problemas };
}
export const textoCalidad = (cal) => (cal && cal.problemas && cal.problemas.length ? `Foto ${cal.problemas.join(" y ")}` : "");

// ---- Búsqueda en la lista: varias palabras, TODAS tienen que coincidir (en cualquier campo) ----
// "yamila arauz 200" → cadete Yamila + calle Arauz + altura 200–299 ("al 200"). Sin tildes ni mayúsculas.
const normal = (s) => String(s || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
export function coincideBusqueda(c, q) {
  const palabras = normal(q).split(/\s+/).filter((p) => p && p !== "al");
  if (!palabras.length) return true;
  const campos = [c.cliente, c.ml_venta_id, c.tracking, c.cadete, c.cadete_previo, c.did, c.li_texto, c.direccion, c.localidad].map(normal);
  const alturas = (normal(c.direccion).match(/\d+/g) || []).map(Number);
  return palabras.every((p) => {
    if (campos.some((f) => f.includes(p))) return true;
    // "200" redondo = "al 200": cualquier altura de 200 a 299
    if (/^\d{3,5}$/.test(p) && Number(p) % 100 === 0) return alturas.some((a) => Math.floor(a / 100) === Number(p) / 100);
    return false;
  });
}

// ---- Etiqueta del paquete → caso de devolución ----
// La etiqueta de ML trae un QR JSON ({"id":"47963506158","sender_id":…,"hash_code":…}) y un código de barras con
// el id del envío (= tracking). LightData usa su propio QR (JSON con "did"). También sirve tipear venta/tracking/#did.
export function codigosDeEtiqueta(texto) {
  const t = String(texto || "").trim();
  if (!t) return [];
  const out = new Set();
  try {
    const j = JSON.parse(t);
    if (j && typeof j === "object") ["id", "did", "tracking", "shipment_id", "envio", "id_envio"].forEach((k) => j[k] != null && out.add(String(j[k]).trim()));
  } catch { /* no es JSON */ }
  out.add(t.replace(/^#/, ""));
  (t.match(/\d{5,}/g) || []).forEach((n) => out.add(n));
  return [...out].filter(Boolean);
}
export function casoDeEtiqueta(casos, texto) {
  const cods = codigosDeEtiqueta(texto).map((x) => x.toLowerCase());
  if (!cods.length) return null;
  for (const c of casos) {
    const mios = [c.tracking, c.ml_venta_id, c.did].filter((v) => v != null && v !== "").map((v) => String(v).toLowerCase());
    if (mios.some((m) => cods.includes(m))) return c;
  }
  return null;
}

// Texto legible de lo que leyó el escáner (en vez del JSON crudo del QR)
export function etiquetaLegible(texto) {
  const t = String(texto || "").trim();
  try {
    const j = JSON.parse(t);
    if (j && typeof j === "object") {
      if (j.did != null) return `envío #${j.did}`;
      if (j.id != null) return `etiqueta ML ${j.id}`;
    }
  } catch { /* no es JSON */ }
  return t.length > 30 ? t.slice(0, 30) + "…" : t;
}
// Calle + altura normalizadas ("Av. Dr. Pedro Goyena 1104 / 5C ..." → "pedro goyena 1104")
export function calleAltura(dir) {
  const base = String(dir || "").split(/\s\/\s|referencia|- cp|,/i)[0];
  const n = base.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
    .replace(/\b(avenida|av|doctor|dr|general|gral|presidente|pres|calle)\b\.?/g, " ").replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ").trim();
  return /\d/.test(n) ? n : "";
}
const sinTilde = (x) => String(x || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
// Paquete con la etiqueta del envío ORIGINAL (ya entregado) → el cambio/RETIRO abierto de esa venta o comprador.
// (19/11/2026, caso retiro Melina Rothschild) La etiqueta Flex trae el Pack ID y el retiro la venta; el seller
// figura distinto en uno y otro ("Independent Age…" / "INDEPENDENT AGENT SA"). Orden de búsqueda:
// 1º misma venta (solo dígitos); 2º misma calle y altura + mismo seller (nombre normalizado);
// 3º misma calle y altura, cualquier seller → candidatos "flojos": se muestran para confirmar, no se asumen.
const soloDigitos = (x) => String(x || "").replace(/\D/g, "");
export function cambiosDeEnvio(casos, envio) {
  const abiertos = casos.filter((c) => c.tipo === "CAMBIO" && c.etapa !== "devuelto" && !c.cerrado && Number(c.did) !== Number(envio.id_interno));
  const venta = soloDigitos(envio.id_venta_ml);
  if (venta.length >= 8) { const x = abiertos.filter((c) => [c.ml_venta_id, c.tracking].some((v) => soloDigitos(v) === venta)); if (x.length) return x; }
  const dir = calleAltura(envio.direccion);
  if (!dir) return [];
  const misma = abiertos.filter((c) => calleAltura(c.direccion) === dir);
  const cli = nombreClave(envio.razon_social);
  const conSeller = misma.filter((c) => {
    const k = nombreClave(c.cliente);
    return !cli || k === cli || (k && cli && (k.startsWith(cli.split(" ")[0]) || cli.startsWith(k.split(" ")[0])));
  });
  if (conSeller.length) return conSeller;
  const flojos = misma.slice();
  flojos.flojo = true;
  return flojos;
}

// ---- "Listos para devolver": lo que está en depósito, sin remito, por seller, el más viejo primero ----
export function listosParaDevolver(casos, enRemito = new Set()) {
  const m = new Map();
  for (const c of casos) {
    if (c.etapa !== "deposito" || c.cerrado || enRemito.has(Number(c.did))) continue;
    const k = c.cliente || "(sin cliente)";
    if (!m.has(k)) m.set(k, []);
    m.get(k).push(c);
  }
  return [...m.entries()].map(([cliente, cs]) => {
    cs.sort((a, b) => (b.dias ?? 0) - (a.dias ?? 0));
    return { cliente, casos: cs, maxDias: cs[0].dias ?? 0, vencidos: cs.filter((c) => c.vencido).length, valor: cs.reduce((s, c) => s + (Number(c.valor) || 0), 0) };
  }).sort((a, b) => b.maxDias - a.maxDias || b.casos.length - a.casos.length);
}

// ---- Ubicación en el cuartito (plano 29/10) ----
// Cada seller con lugar propio tiene su código (A-2). El resto se mezcla en un piso según la primera letra
// del nombre (Alejo: "no hay problema que se mezclen, que sea fácil de localizar").
export const LETRAS_LUGAR = [["A", "F", "A-4"], ["G", "M", "C-4"], ["N", "S", "E-4"], ["T", "Z", "D"]];
export const CAJAS_LETRA = []; // ya no hay cajas por letra
export function cajaPorLetra(cliente) {
  const l = String(cliente || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().toUpperCase()[0] || "";
  const r = LETRAS_LUGAR.find(([de, a]) => l >= de && l <= a);
  return r ? r[2] : "D"; // números y símbolos → D
}
// El nombre del seller no siempre llega igual (buscador de envíos vs devoluciones: "IKORSO" / "Ikorso SRL").
// Se compara normalizado: sin tildes, mayúsculas, puntuación ni sufijos societarios (18/11/2026, caso IKORSO).
export const nombreClave = (s) => String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
  .replace(/[^a-z0-9]+/g, " ").replace(/\b(s ?r ?l|s ?a ?s|s ?a|sa|srl|sas|sociedad anonima)\b/g, " ").replace(/\s+/g, " ").trim();
export function ubicacionDe(cliente, mapa = {}) {
  const k = String(cliente || "");
  if (mapa[k]) return { codigo: mapa[k], propia: true };
  const n = nombreClave(k);
  if (n) {
    const hit = Object.keys(mapa).find((m) => nombreClave(m) === n);
    if (hit) return { codigo: mapa[hit], propia: true };
  }
  return { codigo: cajaPorLetra(k), propia: false };
}

// Historial de ingresos de un día (18/11/2026): todo lo que entró al depósito ese día (hora AR), con dónde
// quedó guardado. Cuenta lo escaneado/marcado en la app (ingreso_deposito_at) y lo que entró por LightData
// (chofer "devuelto deposito", fecha_deposito). El más nuevo arriba.
export function momentoIngreso(c) { return c.ingreso_deposito_at || (c.en_deposito_ld || c.fecha_deposito ? c.fecha_deposito : null) || null; }
export function ingresosDelDia(casos, dia, mapa = {}) {
  return (casos || [])
    .map((c) => ({ c, at: momentoIngreso(c) }))
    .filter((x) => x.at && diaAR(x.at) === dia)
    .map(({ c, at }) => {
      const seller = ubicacionDe(c.cliente, mapa);
      return { ...c, ingreso_at: at, via: c.ingreso_deposito_at ? "app" : "lightdata", lugar: c.ubicacion_manual || seller.codigo, lugar_seller: seller.codigo, lugar_cambiado: !!c.ubicacion_manual && c.ubicacion_manual !== seller.codigo };
    })
    .sort((a, b) => Date.parse(b.ingreso_at) - Date.parse(a.ingreso_at));
}
// Cuántos fueron a cada lugar, el más cargado primero
export function porLugar(ingresos) {
  const m = new Map();
  (ingresos || []).forEach((i) => m.set(i.lugar, (m.get(i.lugar) || 0) + 1));
  return [...m.entries()].map(([lugar, cant]) => ({ lugar, cant })).sort((a, b) => b.cant - a.cant || a.lugar.localeCompare(b.lugar));
}

// Envío que sigue en el circuito de entrega (en planta / en camino) con un cadete real: si su etiqueta aparece en
// el depósito puede ser un paquete DUPLICADO, no una devolución. Los que el cadete no pudo entregar (nadie en
// domicilio, no entregado, reprogramado, rechazado) no frenan: esos sí vuelven al depósito.
export function enReparto(e) {
  const est = String((e && e.estado) || "").toLowerCase();
  if (!/en camino|en planta/.test(est)) return false;
  return !!(e.cadete && !CHOFER_FICTICIO.test(e.cadete));
}

// Estado en LightData de un ingreso hecho en la app: el workflow lo reasigna a "devuelto deposito" (le saca el
// envío al cadete). "ok" = ya lo tiene devuelto deposito; "pendiente" = todavía no corrió; "error" = falló.
export function estadoLD(c) {
  if (!c.ingreso_deposito_at) return c.en_deposito_ld ? "ok" : null;
  if (c.ld_reasignado_at || c.en_deposito_ld) return "ok";
  return c.ld_reasignado_error ? "error" : "pendiente";
}

// Duplicados (18-19/11/2026): se guardan en paquetes_gestionar con la nota "DUPLICADO del envío #N (Seller · dirección)".
// Físicamente están en el cuartito (caja B) hasta devolverlos al seller, así que se muestran en En depósito.
export function datosDuplicado(it) {
  const m = String((it && it.nota) || "").match(/^DUPLICADO del envío #(\d+) \(([^·)]+?)(?: · ([^)]*))?\)\.\s*(.*)$/);
  if (!m) return null;
  // remito al que se sumó (20/11/2026): el último registro de notas con "remito"
  const enRem = (it.notas || []).filter((n) => n && n.remito).pop();
  return { id: it.id, did: Number(m[1]), cliente: m[2].trim(), direccion: (m[3] || "").trim(), detalle: m[4].replace(/Devolver al seller\.?/, "").trim(), cadete: it.cadete || "", desde: it.creado_at, por: it.creado_por || "", estado: it.estado, remito: enRem ? enRem.remito : null, notas: it.notas || [] };
}
export function duplicadosEnDeposito(items) {
  return (items || []).filter((x) => x.estado === "pendiente").map(datosDuplicado).filter(Boolean);
}
// "A resolver" (19/11/2026): envío abierto (ni cancelado ni cambio) que volvió sin entregar y hay que consultar
// con el seller si vuelve a salir o se le devuelve. Nota: "A RESOLVER envío #N (Seller · dirección). <estado>."
export function datosAResolver(it) {
  const m = String((it && it.nota) || "").match(/^A RESOLVER envío #(\d+) \(([^·)]+?)(?: · ([^)]*))?\)\.\s*(.*)$/);
  if (!m) return null;
  const consultas = (it.notas || []).filter((n) => /consultad/i.test(n.texto || ""));
  return { id: it.id, did: Number(m[1]), cliente: m[2].trim(), direccion: (m[3] || "").trim(), motivo: m[4].trim(), cadete: it.cadete || "", desde: it.creado_at, por: it.creado_por || "", estado: it.estado, consultado_at: consultas.length ? consultas[consultas.length - 1].at : null, notas: it.notas || [] };
}
export function aResolverEnDeposito(items) {
  return (items || []).filter((x) => x.estado === "pendiente").map(datosAResolver).filter(Boolean);
}
