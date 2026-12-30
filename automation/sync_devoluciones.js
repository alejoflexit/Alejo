// sync_devoluciones.js — seguimiento de devoluciones (cancelados y cambios).
//
// Dos trabajos, en la misma sesión de LightData:
//  1) PROCESAR: remitos firmados que el equipo subió en la app (remitos_devolucion.estado='procesando').
//     Hace en LightData lo mismo que el botón "Procesar" de Devoluciones: marca devuelto (operador 1)
//     y pasa cada envío a estado 14 "Devuelto al cliente" (setEstadoMasivo). Después verifica en la ficha.
//  2) SYNC: baja el listado de Devoluciones desde DEV_DESDE, marca los que tienen chofer
//     "devuelto deposito" y completa fechas con la ficha (cancelado, retiro, ingreso a depósito).
//
// Escribe SOLO en devoluciones, remitos_devolucion y devoluciones_sync. No toca otras tablas.

const { randomBytes } = require('crypto');
const puppeteer = require('puppeteer-core');
const chromium = require('@sparticuz/chromium');
const { tipoDe, datosFicha, fechaLD, CHOFER_DEPOSITO, ESTADO } = require('./devolucionesShared');

const SUPABASE_URL = (process.env.SUPABASE_URL || '').replace(/\/$/, '');
const SUPABASE_KEY = process.env.SUPABASE_KEY;
const LD_USER = process.env.LIGHTDATA_USER;
const LD_PASS = process.env.LIGHTDATA_PASSWORD;
const DESDE = process.env.DEV_DESDE || '01/09/2026';
const ACCION = process.env.ACCION || 'todo'; // todo | procesar | sync

const sbHeaders = (extra = {}) => ({ apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}`, 'Content-Type': 'application/json', ...extra });
async function sb(path, opts = {}) {
  const r = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, { ...opts, headers: sbHeaders(opts.headers) });
  if (!r.ok) throw new Error(`Supabase ${path.split('?')[0]} → ${r.status} ${(await r.text()).slice(0, 200)}`);
  return r.status === 204 || opts.method === 'PATCH' || (opts.headers && /return=minimal/.test(opts.headers.Prefer || '')) ? null : r.json();
}
async function sbTodo(path) {
  const out = [];
  for (let o = 0; ; o += 1000) {
    const rows = await sb(`${path}${path.includes('?') ? '&' : '?'}limit=1000&offset=${o}`);
    out.push(...rows);
    if (rows.length < 1000) return out;
  }
}
const hoyLD = () => new Intl.DateTimeFormat('es-AR', { timeZone: 'America/Argentina/Buenos_Aires', day: '2-digit', month: '2-digit', year: 'numeric' }).format(new Date());

async function login() {
  const browser = await puppeteer.launch({
    args: chromium.args, defaultViewport: chromium.defaultViewport,
    executablePath: process.env.CHROMIUM_PATH || await chromium.executablePath(), headless: chromium.headless,
  });
  const page = await browser.newPage();
  page.setDefaultTimeout(60000);
  await page.goto('https://flexit.lightdata.app', { waitUntil: 'networkidle2', timeout: 30000 });
  await page.waitForSelector('input', { timeout: 15000 });
  const inputs = await page.$$('input');
  await inputs[0].type(LD_USER);
  await inputs[1].type(LD_PASS);
  await page.keyboard.press('Enter');
  await page.waitForNavigation({ waitUntil: 'networkidle2', timeout: 30000 });
  console.log('Login LightData OK');
  return { browser, page };
}

// POST form-urlencoded dentro de la sesión. `campos` = [[k,v],...] para permitir dids[] repetidos.
const postLD = (page, url, campos) => page.evaluate(async (url, campos) => {
  const body = new URLSearchParams();
  for (const [k, v] of campos) body.append(k, String(v));
  // Tope de 2 min por consulta: una respuesta colgada de LightData no puede trabar toda la corrida
  const r = await fetch(url, { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8' }, body: body.toString(), signal: AbortSignal.timeout(120000) });
  const t = await r.text();
  return { status: r.status, texto: t };
}, url, campos);

async function fichas(page, dids) {
  const out = {};
  for (let i = 0; i < dids.length; i += 300) {
    const parte = dids.slice(i, i + 300);
    const res = await page.evaluate(async (ids) => {
      const res = {}; let next = 0;
      const worker = async () => {
        while (next < ids.length) {
          const id = ids[next++];
          try {
            const r = await fetch('/modules/envios/alta/controlador.php', { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8' }, body: `operador=get&did=${id}`, signal: AbortSignal.timeout(25000) });
            if (!r.ok) continue;
            const p = await r.json();
            res[id] = { historial: p.historial || [], asignaciones: p.asignaciones || [], header: { valor_declarado: p.header && p.header.valor_declarado, estado_envio: p.header && p.header.estado_envio, destination_shipping_address_line: p.header && p.header.destination_shipping_address_line, destination_city_name: p.header && p.header.destination_city_name } };
          } catch { /* una ficha suelta no corta la corrida */ }
        }
      };
      await Promise.all(Array.from({ length: Math.min(8, ids.length) }, worker));
      return res;
    }, parte);
    for (const f of Object.values(res)) f.asignaciones = enOrden(f.asignaciones);
    Object.assign(out, res);
    console.log(`  fichas ${Math.min(i + 300, dids.length)}/${dids.length}`);
  }
  return out;
}

// Cambia el estado igual que la pantalla "Estados masivos" (operador setEstadoMasivo). Reemplaza al operador 3 de
// Devoluciones, que desde el 22/12/2026 contesta 409 "El servicio no confirmo el estado" y no cambia nada.
// Devuelve { did: motivo } de los que LightData no cambió (ej. un "Entregado" no admite pasar a "Devuelto al cliente").
async function estadoMasivo(page, dids, estado) {
  const motivos = {};
  const fecha = new Date().toLocaleString('sv-SE', { timeZone: 'America/Argentina/Buenos_Aires' }); // AAAA-MM-DD HH:MM:SS
  for (let i = 0; i < dids.length; i += 20) {
    const parte = dids.slice(i, i + 20);
    const campos = [['operador', 'setEstadoMasivo'], ['estado', estado]];
    for (const d of parte) campos.push(['envios[]', d], [`eventos[${d}][fecha]`, fecha], [`eventos[${d}][eventId]`, `web-${randomBytes(16).toString('hex')}`]);
    const r = await postLD(page, 'modules/envios/alta/controlador.php', campos);
    let j = null; try { j = JSON.parse(r.texto); } catch { /* */ }
    console.log(`  Estado ${estado} a ${parte.length} envíos → HTTP ${r.status} ${String((j && j.mensaje) || r.texto).replace(/\s+/g, ' ').slice(0, 300)}`);
    if (!j) { for (const d of parte) motivos[d] = `HTTP ${r.status}`; continue; }
    for (const x of j.resultados || []) if (x && x.resultado === 'error') motivos[Number(x.id)] = String(x.mensaje || 'rechazado').slice(0, 120);
  }
  return motivos;
}

// ---------- 1) PROCESAR REMITOS FIRMADOS ----------
let remitosConError = false;
async function procesarRemitos(page) {
  const remitos = await sb('remitos_devolucion?estado=eq.procesando&select=id,codigo,dids&order=id');
  if (!remitos.length) { console.log('Sin remitos para procesar'); return 0; }
  // Id del usuario logueado: el mismo que usa la reasignación. Antes se leía el primer "quien": N del HTML,
  // que en la página actual es 0.
  const quien = await usuarioLD(page);
  if (!quien) throw new Error('LightData devolvió usuario 0: no se procesan remitos');

  for (const rem of remitos) {
    const dids = (rem.dids || []).map(Number).filter(Boolean);
    const resultado = { ya_estaban: [], ok: [], fallo: [] };
    const motivos = {}; // did -> lo que contestó LightData si no lo cambió
    try {
      const antes = await fichas(page, dids);
      const pendientes = dids.filter((d) => Number(antes[d]?.header?.estado_envio) !== ESTADO.DEVUELTO_CLIENTE);
      resultado.ya_estaban = dids.filter((d) => !pendientes.includes(d));
      if (pendientes.length) {
        const obs = `Remito ${rem.codigo} firmado (app Flexit)`;
        const r1 = await postLD(page, 'modules/envios/devoluciones/procesar_listado.php',
          [['operador', 1], ...pendientes.map((d) => ['dids[]', d]), ['observacion', obs], ['quien', quien]]);
        if (r1.status !== 200) throw new Error(`marcar devuelto → HTTP ${r1.status}`);
        Object.assign(motivos, await estadoMasivo(page, pendientes, ESTADO.DEVUELTO_CLIENTE));
        let despues = await fichas(page, pendientes);
        // Si LightData rechaza UNO, a veces deja "sin confirmar" a todos los demás de la tanda (29/12/2026: 1 rechazado
        // trabó un remito de 14). Los que no rechazó se reintentan una vez, sin los rechazados.
        const esDevuelto = (d) => Number(despues[d]?.header?.estado_envio) === ESTADO.DEVUELTO_CLIENTE;
        const trabados = pendientes.filter((d) => !esDevuelto(d) && !motivos[d]);
        if (trabados.length && trabados.length < pendientes.length) {
          Object.assign(motivos, await estadoMasivo(page, trabados, ESTADO.DEVUELTO_CLIENTE));
          despues = { ...despues, ...await fichas(page, trabados) };
        }
        for (const d of pendientes) (Number(despues[d]?.header?.estado_envio) === ESTADO.DEVUELTO_CLIENTE ? resultado.ok : resultado.fallo).push(d);
      }
      const bien = resultado.fallo.length === 0;
      if (!bien) remitosConError = true;
      await sb(`remitos_devolucion?id=eq.${rem.id}`, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({
        estado: bien ? 'devuelto' : 'error', procesado_at: new Date().toISOString(), resultado,
        error: bien ? null : `${resultado.fallo.length} envío(s) no quedaron en "Devuelto al cliente": ${resultado.fallo.map((d) => (motivos[d] ? `${d} (${motivos[d]})` : d)).join(', ')}`,
      }) });
      // Reflejo inmediato en la tabla de seguimiento (el sync lo confirma después)
      const okIds = [...resultado.ok, ...resultado.ya_estaban];
      if (okIds.length) await sb(`devoluciones?did=in.(${okIds.join(',')})`, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ estado_ld: ESTADO.DEVUELTO_CLIENTE, devuelto_ld: true, fecha_devuelto_cliente: new Date().toISOString(), actualizado_at: new Date().toISOString() }) });
      console.log(`Remito ${rem.codigo}: ok ${resultado.ok.length}, ya estaban ${resultado.ya_estaban.length}, fallo ${resultado.fallo.length}`);
    } catch (e) {
      console.error(`Remito ${rem.codigo}: ${e.message}`);
      await sb(`remitos_devolucion?id=eq.${rem.id}`, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ estado: 'error', error: String(e.message).slice(0, 300), resultado }) });
    }
  }
  return remitos.length;
}

// Remitos con error cuyos envíos ya figuran TODOS devueltos: se cierran. Vale el estado "Devuelto al cliente" o la marca
// de la sección Devoluciones de LightData (los "Entregado" no admiten el cambio de estado, pero sí quedan con la marca).
async function cerrarRemitosResueltos() {
  const rems = await sbTodo('remitos_devolucion?estado=eq.error&select=id,codigo,dids,resultado&order=id');
  let n = 0;
  for (const r of rems) {
    const dids = (r.dids || []).map(Number).filter(Boolean);
    if (!dids.length) continue;
    const dev = await sb(`devoluciones?did=in.(${dids.join(',')})&or=(estado_ld.eq.${ESTADO.DEVUELTO_CLIENTE},devuelto_ld.is.true)&select=did`);
    if (new Set(dev.map((d) => Number(d.did))).size !== new Set(dids).size) continue;
    await sb(`remitos_devolucion?id=eq.${r.id}&estado=eq.error`, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ estado: 'devuelto', error: null, resultado: { ...(r.resultado || {}), cerrado_por_sync: true } }) });
    console.log(`Remito ${r.codigo}: figura devuelto en LightData, se cierra`);
    n++;
  }
  return n;
}

// Dirección de respaldo: la del Excel de LightData (tabla envios_busqueda del buscador)
async function completarDirecciones() {
  const faltan = (await sbTodo('devoluciones?direccion=is.null&select=did,localidad')).map((r) => r);
  let n = 0;
  for (let i = 0; i < faltan.length; i += 200) {
    const parte = faltan.slice(i, i + 200);
    const rows = await sb(`envios_busqueda?id_interno=in.(${parte.map((r) => r.did).join(',')})&select=id_interno,direccion,localidad`);
    const porId = new Map(rows.filter((r) => String(r.direccion || '').trim()).map((r) => [Number(r.id_interno), r]));
    const cambios = parte.filter((r) => porId.has(Number(r.did)));
    for (let k = 0; k < cambios.length; k += 10) {
      await Promise.all(cambios.slice(k, k + 10).map((r) => {
        const e = porId.get(Number(r.did));
        return sb(`devoluciones?did=eq.${r.did}`, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ direccion: String(e.direccion).trim(), localidad: r.localidad || String(e.localidad || '').trim() || null }) });
      }));
      n += Math.min(10, cambios.length - k);
    }
  }
  if (n) console.log(`Direcciones completadas desde el buscador: ${n}`);
}

// ---------- 3) FOTO DIARIA (meta del día, racha, termómetro) ----------
// Usa las MISMAS reglas que la pantalla (src/devolucionesShared.js). La meta de devoluciones se fija
// con la primera foto del día y no cambia durante el día.
async function fotoDiaria() {
  const S = await import('../src/devolucionesShared.js');
  const [dev, gest] = await Promise.all([sbTodo('devoluciones?select=*'), sbTodo('devoluciones_gestion?select=*')]);
  const casos = S.armarCasos(dev, gest);
  const r = S.resumen(casos);
  const p = S.progresoDelDia(casos);
  const previa = (await sb(`devoluciones_diario?fecha=eq.${p.hoy}&select=meta_devolver`))[0];
  const meta = previa && previa.meta_devolver != null ? previa.meta_devolver : S.metaDevolver(r.depositoVencidos);
  const fila = {
    fecha: p.hoy, n_calle: r.calle, valor_calle: r.calleValor, n_deposito: r.deposito, valor_deposito: r.depositoValor,
    calle_vencidos: r.calleVencidos, deposito_vencidos: r.depositoVencidos, meta_devolver: meta,
    devueltos: p.devueltos, valor_devuelto: p.valorDevuelto, cadetes_a_reclamar: p.cadetesAReclamar,
    cadetes_reclamados: p.cadetesReclamados, ingresos_cambios: p.ingresos, cumplida: S.metaCumplida(p, meta),
    actualizado_at: new Date().toISOString(),
  };
  await sb('devoluciones_diario?on_conflict=fecha', { method: 'POST', headers: { Prefer: 'resolution=merge-duplicates,return=minimal' }, body: JSON.stringify([fila]) });
  console.log(`Foto del día ${p.hoy}: meta ${meta}, devueltos ${p.devueltos}, reclamados ${p.cadetesReclamados}/${p.cadetesAReclamar}`);
}

// ---------- 2) SYNC ----------
async function listado(page, extra = {}) {
  const campos = Object.entries({ operador: 0, fecha_desde: DESDE, fecha_hasta: hoyLD(), mlid: '', cliente: '', estado: '', zona: '', devuelto: '', chofer: '', direccion: '', logisticaInversa: '', tracking: '', ...extra });
  const r = await postLD(page, 'modules/envios/devoluciones/procesar_listado.php', campos);
  if (r.status !== 200) throw new Error(`listado devoluciones → HTTP ${r.status}`);
  const j = JSON.parse(r.texto);
  return Array.isArray(j) ? {} : j; // sin resultados devuelve []
}

async function choferDeposito(page) {
  const r = await postLD(page, 'modules/system_users/alta/controlador.php', [['operador', 'getuserPerfil'], ['perfil', 3]]);
  const lista = JSON.parse(r.texto);
  const c = lista.find((x) => CHOFER_DEPOSITO.test(`${x.nombre} ${x.apellido}`));
  if (!c) throw new Error('No encontré el chofer "devuelto deposito" en LightData');
  return String(c.did);
}

async function sync(page) {
  const chofer = await choferDeposito(page);
  const todos = await listado(page);
  const enDeposito = new Set(Object.keys(await listado(page, { chofer })));
  console.log(`Listado: ${Object.keys(todos).length} envíos desde ${DESDE}; ${enDeposito.size} con chofer devuelto deposito`);

  const filas = [];
  for (const [did, l] of Object.entries(todos)) {
    if (l.canceladoYnoEntro) continue; // nunca entró a Flexit
    const tipo = tipoDe(l);
    if (!tipo) continue;
    filas.push({
      did: Number(did), tipo, cliente: String(l.nombre_cliente || '').trim(), ml_venta_id: l.ml_venta_id || null,
      tracking: l.mlid || null, cp: l.cp || null, zona: l.zona || null, estado_ld: Number(l.estado),
      devuelto_ld: String(l.devuelto) === '1', fecha_dev_ld: fechaLD(l.fechaDev), li_texto: l.logInversa || null,
      fecha_alta: fechaLD(l.fecha), en_deposito_ld: enDeposito.has(did),
    });
  }

  const previas = new Map((await sbTodo('devoluciones?select=did,estado_ld,en_deposito_ld,detalle_at,direccion,localidad,cadete_asignado_at')).map((r) => [Number(r.did), r]));
  const dia = 24 * 3600e3;
  const necesitan = filas.filter((f) => {
    const p = previas.get(f.did);
    if (!p || !p.detalle_at) return true;
    if (Date.parse(p.detalle_at) < Date.parse('2026-10-21T01:30:00Z')) return true; // backfill único: dirección + quién lo trajo
    if (p.estado_ld !== f.estado_ld || p.en_deposito_ld !== f.en_deposito_ld) return true;
    // backfill único: fecha de la última asignación (mensaje de reclamo), solo lo que sigue abierto
    if (!p.cadete_asignado_at && f.estado_ld !== ESTADO.DEVUELTO_CLIENTE && Date.parse(p.detalle_at) < Date.parse('2026-10-23T13:30:00Z')) return true;
    return f.estado_ld !== ESTADO.DEVUELTO_CLIENTE && Date.now() - Date.parse(p.detalle_at) > dia;
  }).map((f) => f.did);
  console.log(`Fichas a consultar: ${necesitan.length} de ${filas.length}`);
  const fx = await fichas(page, necesitan);
  const ahora = new Date().toISOString();
  const completas = filas.map((f) => {
    const base = { ...f, actualizado_at: ahora };
    if (fx[f.did]) {
      const dfx = datosFicha(fx[f.did]);
      const prev = previas.get(f.did) || {};
      // Los envíos que no son de ML no traen dirección en la ficha: no pisar la que ya había
      if (!dfx.direccion) { dfx.direccion = prev.direccion || null; dfx.localidad = dfx.localidad || prev.localidad || null; }
      Object.assign(base, dfx, { detalle_at: ahora });
    }
    return base;
  });
  // Las que no se consultaron hoy: no pisar sus fechas (upsert solo con las columnas del listado)
  const conFicha = completas.filter((f) => f.detalle_at);
  const sinFicha = completas.filter((f) => !f.detalle_at);
  for (const grupo of [conFicha, sinFicha]) {
    for (let i = 0; i < grupo.length; i += 500) {
      await sb('devoluciones?on_conflict=did', { method: 'POST', headers: { Prefer: 'resolution=merge-duplicates,return=minimal' }, body: JSON.stringify(grupo.slice(i, i + 500)) });
    }
  }
  await completarDirecciones();
  await fotoDiaria();
  return { total: filas.length, fichas: Object.keys(fx).length };
}

// ---------- 0) IMPORTACIÓN ÚNICA desde la página de Santi (devoluciones-flexit) ----------
// Hasta oct-2026 el ingreso de CAMBIOS al depósito y los reclamos/extraviados se marcaban ahí.
// Corre solo si devoluciones_gestion está vacía. La URL y la clave pública se leen de su página
// (no se copian al repo).
function fechaSanti(s, respaldo) {
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:,?\s*(\d{1,2}):(\d{2})(?::(\d{2}))?\s*([ap])?)?/i.exec(String(s || '').trim());
  if (!m) return respaldo || null;
  let h = Number(m[4] || 12);
  if (m[7]) { const pm = /p/i.test(m[7]); if (pm && h < 12) h += 12; if (!pm && h === 12) h = 0; }
  return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}T${String(h).padStart(2, '0')}:${m[5] || '00'}:${m[6] || '00'}-03:00`;
}
async function importarSanti() {
  const ya = await sb('devoluciones_gestion?select=did&limit=1');
  if (ya.length) return 0;
  const html = await (await fetch('https://devoluciones-flexit.vercel.app/')).text();
  const m = /url:'(https:\/\/[a-z0-9]+\.supabase\.co)',\s*key:'([^']+)'/.exec(html);
  if (!m) { console.log('Importación Santi: no encontré la configuración en su página'); return 0; }
  const [, url, key] = m;
  const filas = [];
  for (let o = 0; ; o += 1000) {
    const r = await fetch(`${url}/rest/v1/gestion?select=id,tipo,estado,fecha_devuelto,fecha_reclamo,fecha_descartado,motivo_descarte,usuario,actualizado&offset=${o}&limit=1000`, { headers: { apikey: key, Authorization: `Bearer ${key}` } });
    const j = await r.json();
    if (!Array.isArray(j)) throw new Error('Importación Santi: ' + JSON.stringify(j).slice(0, 150));
    filas.push(...j);
    if (j.length < 1000) break;
  }
  const quien = (g) => `${g.usuario || 'santi'} (pág. Santi)`;
  const ingresos = filas.filter((g) => g.tipo === 'CAMBIO' && g.estado === 'devuelto')
    .map((g) => ({ did: g.id, ingreso_deposito_at: fechaSanti(g.fecha_devuelto, g.actualizado), ingreso_por: quien(g) }));
  const marcas = filas.filter((g) => ['reclamado', 'extraviado', 'descartado'].includes(g.estado))
    .map((g) => ({ did: g.id, marca: g.estado, marca_por: quien(g), marca_at: fechaSanti(g.fecha_reclamo || g.fecha_descartado, g.actualizado), marca_nota: g.motivo_descarte || null }));
  for (const grupo of [ingresos, marcas]) {
    for (let i = 0; i < grupo.length; i += 500) {
      await sb('devoluciones_gestion?on_conflict=did', { method: 'POST', headers: { Prefer: 'resolution=merge-duplicates,return=minimal' }, body: JSON.stringify(grupo.slice(i, i + 500)) });
    }
  }
  console.log(`Importación Santi: ${ingresos.length} ingresos de cambios, ${marcas.length} marcas`);
  return ingresos.length + marcas.length;
}

// ---------- 3) REASIGNAR EN LIGHTDATA lo que entró al depósito desde la app ----------
// Lo que Tiago escanea (o pasa a mano) a depósito en la app se reasigna en LightData al chofer
// "devuelto deposito", igual que si lo hicieran desde Asignaciones (mismo endpoint que el Excel de asignaciones:
// envios/alta/controlador.php operador=setOperadorExcel). Desde REASIGNAR_DESDE (lo anterior queda como estaba).
const REASIGNAR_DESDE = process.env.REASIGNAR_DESDE || '2026-10-24T00:00:00-03:00';
// id de empresa de la sesión de LightData (lo pide setOperadorExcel). Está en una variable global del index
// o escrito en el HTML; se busca en los dos lados y queda registrado si no aparece.
// Id del usuario logueado en LightData (10/11/2026: antes iba fijo userId=5 = beto; con Alejozubi LightData
// contestaba "Sesión inválida" y no reasignaba nada). Se lee de la página igual que la empresa; LIGHTDATA_USER_ID lo pisa.
async function usuarioLD(page) {
  if (process.env.LIGHTDATA_USER_ID) return Number(process.env.LIGHTDATA_USER_ID);
  // LightData guarda el id del usuario logueado en la global $quien (11/11/2026: es 1085 con Alejozubi).
  // window.usuario NO sirve: queda pisada por el último usuario que recorrió algún listado.
  const r = await page.evaluate(() => {
    let q = null;
    try { /* eslint-disable-next-line no-undef */ q = typeof $quien !== 'undefined' ? $quien : null; } catch { /* */ }
    if (q == null) for (const k of Object.getOwnPropertyNames(window)) { try { const v = window[k]; if (v && typeof v === 'object' && '$quien' in v) { q = v.$quien; break; } } catch { /* */ } }
    let op = null;
    try { /* eslint-disable-next-line no-undef */ const ops = typeof g_operadores !== 'undefined' ? g_operadores : []; const o = (ops || []).find((x) => x && String(x.did || x.id) === String(q)); if (o) { op = {}; for (const [k, v] of Object.entries(o)) if (['string', 'number'].includes(typeof v)) op[k] = String(v).slice(0, 40); } } catch { /* */ }
    return { quien: q, operador: op };
  });
  console.log(`::notice title=Usuario LightData::${JSON.stringify(r).slice(0, 800)}`);
  if (!r.quien || !/^\d+$/.test(String(r.quien))) throw new Error('No encontré el id de usuario de LightData ($quien); cargá LIGHTDATA_USER_ID');
  return Number(r.quien);
}

async function empresaLD(page) {
  const info = await page.evaluate(() => {
    const out = { global: null, claves: {}, html: [] };
    try { /* eslint-disable-next-line no-undef */ out.global = typeof idempresa !== 'undefined' ? idempresa : null; } catch { /* */ }
    for (const k of Object.getOwnPropertyNames(window)) if (/empresa/i.test(k)) { try { const v = window[k]; if (['string', 'number'].includes(typeof v)) out.claves[k] = v; } catch { /* */ } }
    const h = document.documentElement.innerHTML;
    out.html = (h.match(/.{0,60}empresa.{0,60}/gi) || []).slice(0, 40);
    for (const st of [localStorage, sessionStorage]) for (let i = 0; i < st.length; i++) { const k = st.key(i); if (/empresa/i.test(k)) out.claves['storage:' + k] = String(st.getItem(k)).slice(0, 80); }
    return out;
  });
  let e = info.global || info.claves.empresa || info.claves.idempresa || info.claves.idEmpresa || info.claves.g_idempresa;
  if (!e) { const m = info.html.join('\n').match(/idempresa\s*[=:]\s*["']?(\d+)/i); if (m) e = m[1]; }
  if (!e) await sb('ld_exploracion', { method: 'POST', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ clave: 'empresa', contenido: JSON.stringify(info).slice(0, 20000) }) }).catch(() => {});
  if (!e) throw new Error('No encontré el id de empresa de LightData');
  return e;
}
// ---------- No entregados: envíos que no son cancelado ni cambio pero se ingresaron al depósito en la app ----------
// (ej. "nadie en domicilio" varias veces). LightData no los lista en Devoluciones, así que se arman con la ficha
// y el buscador de envíos, y se guardan con tipo NO_ENTREGADO. Los que ya están se refrescan en cada corrida.
async function sumarNoEntregados(page) {
  const gest = await sbTodo(`devoluciones_gestion?select=did&ingreso_deposito_at=gte.${encodeURIComponent(REASIGNAR_DESDE)}`);
  const existentes = new Set((await sbTodo('devoluciones?select=did')).map((d) => Number(d.did)));
  // También los que en LightData ya pasaron a "devuelto deposito" a mano (ej. "Nadie 2da visita"), según el buscador de envíos
  const enDep = (await sbTodo('envios_busqueda?select=id_interno,estado,fecha_flexit&cadete=ilike.*devuelto*deposito*'))
    .filter((b) => !/entregado|devuelto al cliente|cancelado/i.test(b.estado || '') && (fechaLD(b.fecha_flexit) || '') >= '2026-10-01');
  const nuevos = [...new Set([...gest.map((g) => Number(g.did)), ...enDep.map((b) => Number(b.id_interno))])].filter((d) => d && !existentes.has(d));
  const abiertos = (await sbTodo('devoluciones?select=did&tipo=eq.NO_ENTREGADO&estado_ld=neq.14')).map((d) => Number(d.did));
  const dids = [...new Set([...nuevos, ...abiertos])];
  if (!dids.length) return 0;
  const bus = new Map((await sbTodo(`envios_busqueda?select=id_interno,razon_social,tracking,id_venta_ml,cp,direccion,localidad,fecha_flexit&id_interno=in.(${dids.join(',')})`)).map((b) => [Number(b.id_interno), b]));
  const fx = await fichas(page, dids);
  const ahora = new Date().toISOString();
  const filas = [];
  for (const did of dids) {
    const f = fx[did]; const b = bus.get(did) || {};
    if (!f) continue;
    const dfx = datosFicha(f);
    const asig = f.asignaciones || [];
    const ult = asig.length ? String(asig[asig.length - 1].operador || '') : '';
    filas.push({
      did, tipo: 'NO_ENTREGADO', cliente: String(b.razon_social || '').trim() || null, tracking: b.tracking || null, ml_venta_id: b.id_venta_ml || null, cp: b.cp || null,
      estado_ld: Number(f.header && f.header.estado_envio) || null, en_deposito_ld: CHOFER_DEPOSITO.test(ult), fecha_alta: fechaLD(b.fecha_flexit),
      ...dfx, direccion: dfx.direccion || b.direccion || null, localidad: dfx.localidad || b.localidad || null, detalle_at: ahora, actualizado_at: ahora,
    });
  }
  if (filas.length) await sb('devoluciones?on_conflict=did', { method: 'POST', headers: { Prefer: 'resolution=merge-duplicates,return=minimal' }, body: JSON.stringify(filas) });
  console.log(`::notice title=No entregados::nuevos ${nuevos.length}, refrescados ${abiertos.length}, guardados ${filas.length}`);
  return nuevos.length;
}

// LightData devuelve las asignaciones desordenadas (a veces la más nueva primero): ordenarlas por fecha
function enOrden(asig) {
  return (Array.isArray(asig) ? asig : []).map((a, i) => ({ a, i, t: Date.parse(fechaLD(a.fecha) || '') || 0 }))
    .sort((x, y) => x.t - y.t || x.i - y.i).map((x) => x.a);
}

async function reasignarDeposito(page) {
  // Reintenta los que fallaron (LightData a veces corta con "Asignacion interrumpida"): hasta 4 intentos en total.
  const intentos = (e) => { const m = /^\[(\d+)\]/.exec(String(e || '')); return e ? (m ? Number(m[1]) : 1) : 0; };
  const sinReasig = await sbTodo(`devoluciones_gestion?select=did,ingreso_deposito_at,ld_reasignado_error&ingreso_deposito_at=gte.${encodeURIComponent(REASIGNAR_DESDE)}&ld_reasignado_at=is.null&order=ingreso_deposito_at`);
  // Los que fallaron por "Sesión inválida" (usuario equivocado, no culpa del envío) se reintentan siempre
  const pend = sinReasig.filter((p) => intentos(p.ld_reasignado_error) < 6 || /sesi.{1,4}n inv/i.test(String(p.ld_reasignado_error || '')));
  const errPrev = new Map(pend.map((p) => [Number(p.did), p.ld_reasignado_error]));
  { // diagnóstico: qué pasó con los ingresos de los últimos 7 días
    const hace7 = new Date(Date.now() - 7 * 864e5).toISOString();
    const ult = await sbTodo(`devoluciones_gestion?select=did,ingreso_deposito_at,ingreso_por,ld_reasignado_at,ld_reasignado_error&ingreso_deposito_at=gte.${encodeURIComponent(hace7)}&order=ingreso_deposito_at.desc`);
    const dv = ult.length ? new Map((await sbTodo(`devoluciones?select=did,estado_ld,en_deposito_ld,cadete&did=in.(${ult.slice(0, 150).map((p) => p.did).join(',')})`)).map((d) => [Number(d.did), d])) : new Map();
    const sin = ult.filter((g) => !g.ld_reasignado_at);
    const porMotivo = {};
    sin.forEach((g) => { const d = dv.get(Number(g.did)) || {}; const k = g.ld_reasignado_error ? 'error' : Number(d.estado_ld) === 14 ? 'ya devuelto al cliente' : d.en_deposito_ld ? 'ya estaba en devuelto deposito' : 'pendiente'; porMotivo[k] = (porMotivo[k] || 0) + 1; });
    console.log(`::notice title=Ingresos 7d sin reasignar::${sin.length} de ${ult.length} · ${JSON.stringify(porMotivo)} · ${sin.filter((g) => !(dv.get(Number(g.did)) || {}).en_deposito_ld).slice(0, 12).map((g) => `${g.did}:${String(g.ingreso_deposito_at).slice(5, 16)} ${g.ingreso_por || ''}${g.ld_reasignado_error ? ' err=' + g.ld_reasignado_error : ''}`).join(' | ')}`);
    const resumen = ult.slice(0, 15).map((g) => { const d = dv.get(Number(g.did)) || {}; return `${g.did}:${String(g.ingreso_deposito_at).slice(5, 16)} ${g.ingreso_por || ''} reasig=${g.ld_reasignado_at ? 'si' : 'no'}${g.ld_reasignado_error ? ' err=' + g.ld_reasignado_error : ''} dep=${d.en_deposito_ld} est=${d.estado_ld} ch=${d.cadete}`; });
    console.log(`::notice title=Ingresos 7d (${ult.length}, pendientes ${pend.length})::${resumen.join(' | ').slice(0, 3500)}`);
  }
  if (!sinReasig.length) return 0;
  const devs = new Map((await sbTodo(`devoluciones?select=did,estado_ld,en_deposito_ld&did=in.(${sinReasig.map((p) => p.did).join(',')})`)).map((d) => [Number(d.did), d]));
  // Los que LightData ya tiene con "devuelto deposito" (ej. falso error por asignaciones desordenadas): darlos por hechos
  const yaEstan = sinReasig.map((p) => Number(p.did)).filter((d) => (devs.get(d) || {}).en_deposito_ld);
  if (yaEstan.length) {
    await sb(`devoluciones_gestion?did=in.(${yaEstan.join(',')})`, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ ld_reasignado_at: new Date().toISOString(), ld_reasignado_error: null }) });
    await sb(`devoluciones?did=in.(${yaEstan.join(',')})`, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ detalle_at: null }) });
    console.log(`::notice title=Ya en devuelto deposito::${yaEstan.length} marcados como reasignados`);
  }
  const dids = pend.map((p) => Number(p.did)).filter((d) => { const x = devs.get(d); return x && !x.en_deposito_ld && Number(x.estado_ld) !== ESTADO.DEVUELTO_CLIENTE; });
  const fuera = pend.map((p) => Number(p.did)).filter((d) => !dids.includes(d) && !yaEstan.includes(d));
  if (fuera.length) console.log(`Pendientes que no se reasignan: ${fuera.slice(0, 20).map((d) => { const x = devs.get(d); return x ? `${d} est=${x.estado_ld} dep=${x.en_deposito_ld}` : `${d} sin fila en devoluciones`; }).join(' | ')}`);
  if (!dids.length) return 0;
  const chofer = Number(await choferDeposito(page));
  const empresa = await empresaLD(page);
  const usuario = await usuarioLD(page);
  console.log(`::notice title=Usuario LightData::reasigna con userId ${usuario}`);
  const ahora = new Date().toISOString();
  for (let i = 0; i < dids.length; i += 20) {
    const parte = dids.slice(i, i + 20);
    const r = await postLD(page, 'modules/envios/alta/controlador.php', [['operador', 'setOperadorExcel'], ['empresaID', empresa], ['userId', usuario], ['perfil', 1], ['data', JSON.stringify([{ chofer, idpaquetes: parte.join(',') }])]]);
    let j = null; try { j = JSON.parse(r.texto); } catch { /* */ }
    const fallidos = new Set([...(j && j.enviosNoAsignados) || [], ...(j && j.enviosNoProcesados) || []].map((x) => Number(typeof x === 'object' ? (x.idPaquete || x.did || x.id) : x)));
    console.log(`Reasignar ${parte.length} a devuelto deposito → HTTP ${r.status} ${String(r.texto).slice(0, 200)}`);
    console.log(`::notice title=Reasignar::${parte.length} envíos → HTTP ${r.status} ${String(r.texto).replace(/\s+/g, ' ').slice(0, 300)}`);
    // Verificar con la ficha: la última asignación tiene que ser "devuelto deposito"
    const fx = await fichas(page, parte);
    const ok = [], mal = [];
    for (const did of parte) {
      const asig = (fx[did] && fx[did].asignaciones) || [];
      const ult = asig.length ? String(asig[asig.length - 1].operador || '') : '';
      (CHOFER_DEPOSITO.test(ult) && !fallidos.has(did) ? ok : mal).push(did);
    }
    if (ok.length) await sb(`devoluciones_gestion?did=in.(${ok.join(',')})`, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ ld_reasignado_at: ahora }) });
    for (const did of mal) await sb(`devoluciones_gestion?did=eq.${did}`, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ ld_reasignado_error: `[${intentos(errPrev.get(did)) + 1}] ${(j && j.mensaje ? String(j.mensaje) : `HTTP ${r.status}`).replace(/^\[\d+\]\s*/, '')}`.slice(0, 200) }) });
    if (ok.length) await sb(`devoluciones?did=in.(${ok.join(',')})`, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ en_deposito_ld: true, detalle_at: null }) }); // detalle_at null = releer la ficha (chofer, quién lo trajo)
  }
  return dids.length;
}

// ---------- Carga única del plano del cuartito (ACCION=ubicaciones): reemplaza los lugares por seller ----------
async function aplicarUbicaciones() {
  const cfg = JSON.parse(JSON.stringify(require('./ubicaciones_cuarto.json')));
  // "~texto": todos los sellers cuyo nombre contiene ese texto (cuando no se sabe cómo está escrito exacto)
  const encontrados = [];
  for (const k of Object.keys(cfg.sellers).filter((x) => x.startsWith('~'))) {
    const rows = await sbTodo(`devoluciones?select=cliente&cliente=ilike.*${encodeURIComponent(k.slice(1))}*`);
    for (const n of new Set(rows.map((r) => r.cliente).filter(Boolean))) { cfg.sellers[n] = cfg.sellers[k]; encontrados.push(n); }
    delete cfg.sellers[k];
  }
  const actuales = await sbTodo('devoluciones_ubicaciones?select=cliente,codigo');
  const sobran = actuales.filter((u) => !cfg.sellers[u.cliente]).map((u) => u.cliente);
  for (const c of sobran) await sb(`devoluciones_ubicaciones?cliente=eq.${encodeURIComponent(c)}`, { method: 'DELETE', headers: { Prefer: 'return=minimal' } });
  const filas = Object.entries(cfg.sellers).map(([cliente, codigo]) => ({ cliente, codigo, actualizado_por: `plano ${cfg.fecha}`, actualizado_at: new Date().toISOString() }));
  await sb('devoluciones_ubicaciones?on_conflict=cliente', { method: 'POST', headers: { Prefer: 'resolution=merge-duplicates,return=minimal' }, body: JSON.stringify(filas) });
  // lugares puestos a mano con los códigos viejos
  const man = await sbTodo('devoluciones_gestion?select=did,ubicacion&ubicacion=not.is.null');
  for (const g of man) {
    const nuevo = cfg.renombrar_manuales[g.ubicacion] ?? (/^[A-Z]-\d$/.test(g.ubicacion) || /^Caja /.test(g.ubicacion) ? g.ubicacion : null);
    if (nuevo !== g.ubicacion) await sb(`devoluciones_gestion?did=eq.${g.did}`, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ ubicacion: nuevo }) });
  }
  await sb('devoluciones_sync?id=eq.1', { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ detalle: `ubicaciones cargadas (${filas.length}), borradas ${sobran.length}, manuales revisados ${man.length}; por nombre parecido: ${encontrados.join(', ') || 'ninguno'}` }) });
  console.log('Ubicaciones aplicadas', filas.length, sobran.length, man.length);
}

async function main() {
  if (ACCION === 'ubicaciones') { await aplicarUbicaciones(); return; }
  if (ACCION.startsWith('buscar:')) { // diagnóstico de un envío puntual (resultado en las anotaciones del run)
    const q = ACCION.slice(7).trim();
    const n = (t, m) => console.log(`::notice title=${t}::${String(m).replace(/\s+/g, ' ').slice(0, 3500)}`);
    const dev = await sbTodo(`devoluciones?select=*&or=(tracking.eq.${q},ml_venta_id.eq.${q},did.eq.${/^\d{1,9}$/.test(q) ? q : 0})`);
    n('devoluciones (app)', JSON.stringify(dev));
    const bus = await sbTodo(`envios_busqueda?select=id_interno,razon_social,estado,fecha_estado,cadete,id_venta_ml,tracking,direccion,origen,fecha_flexit&or=(tracking.eq.${q},id_venta_ml.eq.${q},id_interno.eq.${q})`);
    n('envios_busqueda', JSON.stringify(bus));
    const { browser, page } = await login();
    try {
      const ids = [...new Set([...dev.map((d) => d.did), ...bus.map((b) => b.id_interno)].map(Number).filter(Boolean))];
      const fx = ids.length ? await fichas(page, ids) : {};
      for (const id of ids) n(`ficha ${id}`, JSON.stringify({ estado: fx[id] && fx[id].header && fx[id].header.estado_envio, hist: fx[id] && fx[id].historial.slice(-6), asig: fx[id] && fx[id].asignaciones.slice(-4) }));
      const l = await listado(page, { tracking: q });
      n('listado devoluciones LD (tracking)', JSON.stringify(l).slice(0, 2000));
      const l2 = await listado(page, { mlid: q });
      n('listado devoluciones LD (mlid)', JSON.stringify(l2).slice(0, 2000));
    } finally { await browser.close(); }
    return;
  }
  // Si algo se cuelga igual, cortar a los 15 min dejando el error registrado (la app lo muestra) en vez de
  // que GitHub mate la corrida a los 20 sin avisar y las siguientes queden en cola.
  const guardia = setTimeout(async () => {
    console.error('Corrida colgada: corto a los 15 minutos');
    await sb('devoluciones_sync?id=eq.1', { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ ultima_at: new Date().toISOString(), ok: false, detalle: 'La lectura de LightData se colgó (15 min). Reintenta en la próxima corrida.' }) }).catch(() => {});
    process.exit(1);
  }, 15 * 60e3);
  guardia.unref();
  if (!SUPABASE_URL || !SUPABASE_KEY || !LD_USER || !LD_PASS) throw new Error('Faltan SUPABASE_URL, SUPABASE_KEY, LIGHTDATA_USER o LIGHTDATA_PASSWORD');
  const { browser, page } = await login();
  let detalle = '';
  try {
    try { const n = await importarSanti(); if (n) detalle += `importados de Santi ${n}; `; } catch (e) { console.error(e.message); detalle += `importación Santi falló: ${String(e.message).slice(0, 120)}; `; }
    if (ACCION !== 'sync') { const n = await procesarRemitos(page); detalle += `remitos ${n}; `; }
    if (ACCION !== 'procesar') { try { const n = await sumarNoEntregados(page); if (n) detalle += `no entregados sumados ${n}; `; } catch (e) { console.log(`::error title=No entregados::${String(e.message).slice(0, 300)}`); detalle += `no entregados falló: ${String(e.message).slice(0, 100)}; `; } }
    if (ACCION !== 'procesar') { try { const n = await reasignarDeposito(page); if (n) detalle += `reasignados a depósito ${n}; `; } catch (e) { console.error(e.message); detalle += `reasignar falló: ${String(e.message).slice(0, 100)}; `; } }
    // Si un remito quedó con error, releer ya: puede figurar devuelto por la marca de Devoluciones (cambios entregados)
    if (ACCION !== 'procesar' || remitosConError) { const s = await sync(page); detalle += `devoluciones ${s.total}, fichas ${s.fichas}`; try { const n = await cerrarRemitosResueltos(); if (n) detalle += `; remitos cerrados ${n}`; } catch (e) { console.error('cerrar remitos:', e.message); } }
    await sb('devoluciones_sync?id=eq.1', { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ ultima_at: new Date().toISOString(), ok: true, detalle }) });
    console.log('Listo:', detalle);
    console.log(`::notice title=Devoluciones::${detalle.replace(/\n/g, ' ')}`); // visible en las anotaciones del run
  } catch (e) {
    await sb('devoluciones_sync?id=eq.1', { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ ultima_at: new Date().toISOString(), ok: false, detalle: String(e.message).slice(0, 300) }) }).catch(() => {});
    console.log(`::error title=Devoluciones::${String(e.message).slice(0, 300)}`);
    throw e;
  } finally { await browser.close(); }
}

main().catch((e) => { console.error(e.message); process.exitCode = 1; });
