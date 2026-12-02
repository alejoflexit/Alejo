// Bot GeoEnvíos — ubica en LightData los envíos que quedaron sin coordenadas.
// Solo guarda cuando el mapa de la Ciudad (USIG, cubre CABA y AMBA) devuelve UNA
// única coincidencia con la misma calle, la misma altura y la misma localidad/partido.
// Todo lo dudoso queda para hacer a mano en LightData → Envíos → GeoEnvíos.
//
// Uso:  LIGHTDATA_USER=... LIGHTDATA_PASS=... node automation/geoenvios_bot.js
//       DRY_RUN=1  → no guarda nada, solo muestra qué haría.
//       MAX_GUARDAR=50 → tope de guardados por corrida (default 200).

const BASE = 'https://flexit.lightdata.app';
const EMPRESA = 125;
const DRY = process.env.DRY_RUN === '1';
const MAX = parseInt(process.env.MAX_GUARDAR || '200', 10);
const USER = process.env.LIGHTDATA_USER || process.env.LD_USER;
const PASS = process.env.LIGHTDATA_PASSWORD || process.env.LIGHTDATA_PASS;

let cookie = '';

async function login() {
  const r = await fetch(`${BASE}/system_user/process_login.php`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ user: USER, pass: PASS, mantener: '1', pos: '' }),
    redirect: 'manual',
  });
  cookie = r.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
  if (!cookie) throw new Error('Login LightData sin cookies');
}

async function ld(path, params) {
  for (let intento = 0; intento < 2; intento++) {
    const r = await fetch(`${BASE}/${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Cookie: cookie },
      body: new URLSearchParams(params),
    });
    const t = await r.text();
    try { return JSON.parse(t); } catch { await login(); } // sesión vencida → re-login
  }
  throw new Error(`Respuesta inválida de ${path}`);
}

// LightData devuelve como máximo 75 por consulta: si arriba quedan 75 dudosos, no se ven los de abajo.
// Por eso se recorre por origen y por cliente+origen, que son filtros de la misma pantalla.
const listar = (f = {}) => ld('modules/envios/geoenvios/listado/controlador.php', {
  operador: 'getEnviosNoGPS', didcliente: '', tracking: '', origen: '', servicio: '', estado: '', ...f,
});
const ORIGENES = ['0', '1', '12', '2', '3', '4', '5', '6', '7', '8', '9', '11', '21'];

const guardar = (e, lat, lng) => ld('modules/envios/alta/controlador.php', {
  ilat: lat, ilong: lng, operador: 'setcoordenadasGPS', envio: e.did,
  didEmpresa: EMPRESA, Direccion: (e.direccion || '').trim(), geoCoder: 1,
});

// ---------- normalización de direcciones ----------
const norm = (s) => (s || '').toString().normalize('NFD').replace(/[̀-ͯ]/g, '')
  .toLowerCase().replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
const RELLENO = /\b(av|avda|avenida|calle|pje|pasaje|presidente|pres|pte|general|gral|gnral|teniente|tte|coronel|cnel|doctor|dr|ingeniero|ing|capitan|cap|almirante|alte|comodoro|santa|san|del|de|la|los|las|el)\b/g;
const TITULOS = /\b(presidente|pres|pte|general|gral|teniente|tte|coronel|cnel|doctor|dr)\b\.?/gi;

// "CP 1608 - Troncos del Talar, Troncos del Talar, Buenos Aires" → "Troncos del Talar"
function limpiarLocalidad(l) {
  let s = (l || '').toString().replace(/^null$/i, '');
  s = s.replace(/^\s*-?\s*CP\s*\d*\s*-\s*/i, '').replace(/,?\s*(buenos aires|bs\.? ?as\.?|provincia de buenos aires)\s*$/i, '');
  return s.replace(/\s*-\s*(bs\.?\s*as.*)?$/i, '').split(',')[0].trim();
}

function partes(dir) {
  let s = (dir || '').split(/\s\/\s|referencia:|entre:|\(/i)[0];   // saca notas pegadas
  s = s.replace(/^\s*calle\s+/i, '');                               // "Calle Chacabuco 2271"
  s = s.replace(/\s*,\s*(?=\d)/g, ' ').trim();                       // "Mansilla, 2935"
  const adelante = s.match(/^(\d+)\s+(.+)$/);                     // "2751 Scalabrini Ortiz"
  if (adelante) s = `${adelante[2]} ${adelante[1]}`;
  const m = s.match(/^(.*?)[\s,]+(\d{1,5})\b/);
  return m ? { calle: m[1], altura: +m[2] } : null;
}

async function usig(q) {
  const u = `https://servicios.usig.buenosaires.gob.ar/normalizar/?direccion=${encodeURIComponent(q)}&geocodificar=true&srid=4326&maxOptions=10`;
  try {
    const r = await fetch(u, { signal: AbortSignal.timeout(15000) });
    return (await r.json()).direccionesNormalizadas || [];
  } catch { return []; }
}

const CP = JSON.parse(require('fs').readFileSync(require('path').join(__dirname, 'cp_centros.json'), 'utf8'));
const km = (a, b, c, d) => 111.32 * Math.hypot(a - c, (b - d) * Math.cos((a * Math.PI) / 180));
function porCP(cp, cands) {
  const k = CP[String(cp)];
  if (!k || !cands.length || k[2] > 5 || k[3] < 5) return null;           // CP sin datos confiables
  const radio = Math.max(k[2] * 1.5, 1.5);
  const d = cands.map((x) => ({ x, d: km(k[0], k[1], +x.coordenadas.y, +x.coordenadas.x) })).sort((a, b) => a.d - b.d);
  if (d[0].d > radio) return null;
  if (d[1] && d[1].d < Math.max(radio * 2, 3)) return null;                // la segunda también queda cerca: no arriesgar
  return d[0].x;
}

async function ubicar(e0) {
  const e = { ...e0, localidad: limpiarLocalidad(e0.localidad), ciudad: limpiarLocalidad(e0.ciudad) };
  const p = partes(e.direccion);
  if (!p) return { motivo: 'sin altura' };
  const cp = parseInt(e.cp, 10) || 0;
  const esCaba = /capital|caba/i.test(`${e.ciudad} ${e.provincia}`) || (cp >= 1000 && cp < 1500);
  const zona = esCaba ? ', caba' : (e.localidad ? `, ${e.localidad}` : '');

  // intentos: como viene → sin títulos ni iniciales sueltas ("Martin j Haedo") → con el partido (ciudad)
  const limpia = p.calle.replace(TITULOS, '').replace(/\b[a-zA-Z]\.?(?=\s)/g, ' ').replace(/\s+/g, ' ').trim();
  const intentos = [`${p.calle} ${p.altura}${zona}`, `${limpia} ${p.altura}${zona}`];
  if (!esCaba && e.ciudad && norm(e.ciudad) !== norm(e.localidad)) intentos.push(`${limpia} ${p.altura}, ${e.ciudad}`);
  if (esCaba) intentos.push(`${limpia} ${p.altura}, caba`);
  let c = [];
  for (const q of [...new Set(intentos)]) { c = await usig(q); if (c.length) break; }

  // misma altura exacta
  c = c.filter((x) => x.tipo === 'calle_altura' && +x.altura === p.altura && x.coordenadas);
  // todas las palabras importantes de la calle tienen que estar en el resultado
  const palabras = norm(p.calle).replace(RELLENO, ' ').split(' ').filter((w) => w.length > 2);
  c = c.filter((x) => palabras.length && palabras.every((w) =>
    norm(x.nombre_calle).split(' ').some((z) => z === w || (w.length >= 5 && z.startsWith(w.slice(0, 5))))));
  const porCalle = esCaba ? c.filter((x) => x.cod_partido === 'caba') : c.filter((x) => x.cod_partido !== 'caba');
  // misma localidad / partido
  if (esCaba) c = c.filter((x) => x.cod_partido === 'caba');
  else {
    const L = norm(`${e.localidad || ''} ${e.ciudad || ''}`);
    c = c.filter((x) => x.cod_partido !== 'caba' &&
      (L.includes(norm(x.nombre_localidad)) || L.includes(norm(x.nombre_partido))));
  }
  const unicos = [...new Map(c.map((x) => [`${x.coordenadas.x},${x.coordenadas.y}`, x])).values()];
  let u = unicos.length === 1 ? unicos[0] : null;
  // Desempate por CP: ambigua ("San Martín 665" vs "Escalada de San Martín 665") o la localidad no sirvió.
  // Solo si UNA candidata cae cerca del centro del CP y las demás quedan lejos.
  if (!u) u = porCP(cp, [...new Map(porCalle.map((x) => [`${x.coordenadas.x},${x.coordenadas.y}`, x])).values()]);
  if (!u) return { motivo: unicos.length > 1 ? 'ambigua' : 'no encontrada' };
  return { lat: +u.coordenadas.y, lng: +u.coordenadas.x, match: u.direccion };
}

// ---------- corrida ----------
(async () => {
  if (!USER || !PASS) throw new Error('Faltan LIGHTDATA_USER / LIGHTDATA_PASS');
  await login();

  const vistos = new Set();
  const dudosos = [];
  const clientes = new Set();
  let guardados = 0, fallas = 0, totalInicial = null;

  async function recorrer(filtro) {
    while (guardados < MAX) {
      const r = await listar(filtro);
      if (totalInicial == null) totalInicial = r.cantidadTotalPaquetes;
      const datos = r.datos || [];
      datos.forEach((e) => clientes.add(String(e.didCliente)));
      const nuevos = datos.filter((e) => !vistos.has(e.did));
      if (!nuevos.length) return r.cantidadTotalPaquetes || 0;
      for (const e of nuevos) {
        vistos.add(e.did);
        const u = await ubicar(e);
        if (!u.lat) { dudosos.push(`${e.tracking}\t${e.direccion}\t${e.localidad || ''}\t${u.motivo}`); continue; }
        if (DRY) { console.log(`[seco] ${e.direccion} (${e.localidad}) → ${u.match}`); guardados++; continue; }
        const g = await guardar(e, u.lat, u.lng);
        if (g && g.estado) { guardados++; console.log(`✓ ${e.direccion} (${e.localidad}) → ${u.match}`); }
        else { fallas++; console.log(`✗ ${e.direccion}: ${JSON.stringify(g)}`); }
        if (guardados >= MAX) return 0;
      }
      if (DRY) return r.cantidadTotalPaquetes || 0; // en seco la lista no avanza
    }
    return 0;
  }

  await recorrer({});
  const conPendientes = [];
  for (const origen of ORIGENES) {
    const quedan = await recorrer({ origen });
    if (quedan > 0) conPendientes.push(origen);
  }
  for (const origen of conPendientes) {
    for (const didcliente of clientes) await recorrer({ origen, didcliente });
  }

  console.log('\n--- Para hacer a mano en GeoEnvíos ---');
  dudosos.forEach((d) => console.log(d));
  const resumen = `GeoEnvíos: ${DRY ? 'se guardarían' : 'guardados'} ${guardados}, a mano ${dudosos.length}, fallas ${fallas} (pendientes al arrancar: ${totalInicial})`;
  console.log(`\n${resumen}`);
  if (process.env.GITHUB_STEP_SUMMARY) {
    require('fs').appendFileSync(process.env.GITHUB_STEP_SUMMARY,
      `### ${resumen}\n\n| Tracking | Dirección | Localidad | Motivo |\n|---|---|---|---|\n${dudosos.map((d) => `| ${d.split('\t').join(' | ')} |`).join('\n')}\n`);
  }
  if (fallas > 0 && guardados === 0) process.exit(1);
})().catch((e) => { console.error(e); process.exit(1); });
