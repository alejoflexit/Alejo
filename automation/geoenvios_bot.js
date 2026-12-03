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
  // Excel convierte "25 de Mayo" en fecha: "46167 359 16" → "25 de Mayo 359"
  s = s.replace(/^\s*(4\d{4})\b/, (m, n) => {
    const f = new Date(Date.UTC(1899, 11, 30) + (+n) * 864e5);
    const MES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
    return `${f.getUTCDate()} de ${MES[f.getUTCMonth()]}`;
  });
  s = s.replace(/^\s*calle\s+/i, '');                               // "Calle Chacabuco 2271"
  s = s.replace(/\b(nro\.?|n[°º]\.?)\s*/gi, ' ');                     // "Calle 6 nro 1344", "66 Nº2554"
  s = s.replace(/\b(e\/|entre|e)\s*\d+\w*\s*(y|e)\s*\d+\w*/gi, ' ').replace(/\s+/g, ' ').trim(); // "48 e/1 y 2 319"
  // calles numeradas (La Plata, conurbano): "50 838", "Diagonal 74 1150", "15 Bis 4144"
  const num = s.match(/^(?:(diagonal|diag\.?|dg\.?|av\.?|avenida)\s+)?(\d{1,3}(?:\s*bis)?)\s+(\d{1,5})\b/i);
  if (num) return { calle: `${num[1] ? (/^d/i.test(num[1]) ? 'diagonal ' : 'avenida ') : 'calle '}${num[2]}`, altura: +num[3] };
  s = s.replace(/\s*,\s*(?=\d)/g, ' ').trim();                       // "Mansilla, 2935"
  const adelante = s.match(/^(\d+)\s+(?!de\s)(.+)$/i);                // no tocar "25 de Mayo 359", "9 de Julio 1841"                     // "2751 Scalabrini Ortiz"
  if (adelante) s = `${adelante[2]} ${adelante[1]}`;
  const m = s.match(/^(.*?)[\s,]+(\d{1,5})\b/);
  return m ? { calle: m[1], altura: +m[2] } : null;
}

// Distancia de edición chica: "griesson" ≈ "grierson", "cossettini" ≈ "cossenttini"
function lev(a, b) {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++)
    d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[a.length][b.length];
}
const palabraOk = (w, nombre) => norm(nombre).split(' ').some((z) =>
  z === w || (w.length >= 5 && z.startsWith(w.slice(0, 5))) || (w.length >= 6 && z.length >= 6 && lev(w, z) <= 2)
  || (z.length === 1 && z === w[0]));   // "Carlos Maria" = "CARLOS M." (inicial)
// todas las palabras tienen que estar, y al menos 2 completas (la inicial sola no alcanza)
const calleOk = (palabras, nombre) => palabras.length > 0 && palabras.every((w) => palabraOk(w, nombre)) &&
  palabras.filter((w) => palabraOk(w, nombre.replace(/\b\w\b\.?/g, ' '))).length >= Math.min(2, palabras.length);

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
  if (!k || !cands.length || k[2] > 8 || k[3] < 5) return null;           // CP sin datos confiables
  const radio = Math.max(k[2] * 1.5, 1.5);
  const d = cands.map((x) => ({ x, d: km(k[0], k[1], +x.coordenadas.y, +x.coordenadas.x) })).sort((a, b) => a.d - b.d);
  if (d[0].d > radio) return null;
  // la segunda tiene que quedar claramente más lejos (CPs grandes como el 1900 de La Plata: 3 veces y +3 km)
  if (d[1] && d[1].d < Math.max(d[0].d * 3, d[0].d + 3)) return null;
  return d[0].x;
}

const dormir = (ms) => new Promise((r) => setTimeout(r, ms));

// Georreferenciador nacional (datos.gob.ar): cubre La Plata y las calles numeradas del conurbano.
async function georef(calle, altura, provincia = 'buenos aires') {
  const u = new URL('https://apis.datos.gob.ar/georef/api/direcciones');
  u.searchParams.set('direccion', `${calle} ${altura}`);
  u.searchParams.set('provincia', provincia);
  u.searchParams.set('max', '100');
  try {
    const r = await fetch(u, { signal: AbortSignal.timeout(15000) });
    const j = await r.json();
    return (j.direcciones || []).filter((x) => x.ubicacion && x.ubicacion.lat != null && +x.altura?.valor === +altura)
      .map((x) => ({
        direccion: x.nomenclatura,
        nombre_calle: x.calle?.nombre || '',
        nombre_localidad: x.localidad_censal?.nombre || '',
        nombre_partido: x.departamento?.nombre || '',
        cod_partido: 'gba',
        coordenadas: { x: x.ubicacion.lon, y: x.ubicacion.lat },
      }));
  } catch { return []; }
}

// Countries / barrios cerrados: nombre del barrio → punto del barrio en OpenStreetMap (1 consulta por segundo).
const BARRIO = /\b(?:barrio(?: privado| cerrado)?|country(?: club)?|club de campo|b[°º]|cc)\s+([a-záéíóúñ' ]{3,40}?)(?=\s*(?:,|\.|-|\blote\b|\blt\b|\bmanz|\buf\b|\bav\b|\bavenida\b|\bcalle\b|\bruta\b|\bcamino\b|\bkm\b|\bentrada\b|\d|$))/i;
async function nominatim(q) {
  await dormir(1100);
  const u = `https://nominatim.openstreetmap.org/search?format=json&limit=3&countrycodes=ar&q=${encodeURIComponent(q)}`;
  try {
    const r = await fetch(u, { headers: { 'User-Agent': 'flexit-geoenvios-bot/1.0 (logistica Flexit)' }, signal: AbortSignal.timeout(15000) });
    return (await r.json()).filter((x) => /residential|neighbourhood|golf_course/.test(x.type));
  } catch { return []; }
}
const PISTA_COUNTRY = /\b(barrio|country|club de campo|club|fincas|golf|chacras|estancias|haras|lote|lt\d|manz|nordelta|santa clara|tipas|el portal|troncos)\b/i;
const limpiarNombre = (t) => (t || '').replace(/\b(barrio( privado| cerrado)?|country club|country|club de campo|cc)\b/gi, ' ')
  .replace(/\b(lote|lt|manz(ana)?|mz|uf|casa|parcela|golf)\b\.?\s*\w*\d+\w*/gi, ' ').replace(/\b[lL]\d+\b/g, ' ')
  .split(/[,.\-\/]/)[0].replace(/\s+/g, ' ').trim();
async function country(e, cp) {
  const texto = `${e.direccion} ${e.localidad} ${e.ciudad}`;
  if (!PISTA_COUNTRY.test(texto)) return null;
  const m = texto.match(BARRIO);
  const esClub = /club de campo|country/i.test(texto);
  const nombres = [...new Set([m && m[1], limpiarNombre(e.localidad)]
    .map((x) => (x || '').trim()).filter((x) => x.length >= 4 && !/^(calle|av|avenida|ruta|camino)\b/i.test(x)))];
  const k = CP[String(cp)];
  for (const nombre of nombres) {
    const ciudad = [e.ciudad, e.localidad].map(limpiarNombre).find((z) => z && !norm(z).includes(norm(nombre)) && !norm(nombre).includes(norm(z))) || '';
    for (const q of [`barrio ${nombre}${ciudad ? `, ${ciudad}` : ''}`, `${nombre}${ciudad ? `, ${ciudad}` : ''}`]) {
      const r = await nominatim(q);
      // el nombre tiene que estar en el resultado y el punto dentro del CP
      const ok = r.filter((x) => norm(x.display_name).includes(norm(nombre)) &&
        (!esClub || /club|country/i.test(x.display_name)) &&                 // "Club de campo San Diego" ≠ cualquier "San Diego"
        (!k || km(k[0], k[1], +x.lat, +x.lon) <= Math.max(k[2] * 2, 5)));
      const unicos = [...new Map(ok.map((x) => [`${(+x.lat).toFixed(2)},${(+x.lon).toFixed(2)}`, x])).values()];
      if (unicos.length === 1) {
        const x = unicos[0];
        return { lat: +x.lat, lng: +x.lon, match: `${x.display_name.split(',').slice(0, 3).join(',')} (barrio)` };
      }
      if (unicos.length > 1) break;   // varios barrios con ese nombre en la zona: no arriesgar
    }
  }
  return null;
}

// Google Geocoding: solo si hay clave (secreto GOOGLE_MAPS_KEY). Cada envío se consulta UNA vez
// (memoria en .geo_cache/google_intentados.json, que el workflow guarda entre corridas), para no gastar consultas.
const GKEY = process.env.GOOGLE_MAPS_KEY || '';
const GMEM = require('path').join(process.cwd(), '.geo_cache', 'google_intentados.json');
const gIntentados = (() => { try { return new Set(JSON.parse(require('fs').readFileSync(GMEM, 'utf8'))); } catch { return new Set(); } })();
let gConsultas = 0;
function guardarMemoriaGoogle() {
  try {
    require('fs').mkdirSync(require('path').dirname(GMEM), { recursive: true });
    require('fs').writeFileSync(GMEM, JSON.stringify([...gIntentados].slice(-20000)));
  } catch {}
}
async function googleCasa(p, e, cp, palabras) {
  const k = CP[String(cp)];
  if (!GKEY || !k || !palabras.length || gIntentados.has(String(e.did))) return null;
  gIntentados.add(String(e.did)); gConsultas++;
  const zona = [e.localidad, e.ciudad].map(limpiarLocalidad).filter(Boolean)[0] || '';
  const u = new URL('https://maps.googleapis.com/maps/api/geocode/json');
  u.searchParams.set('address', `${p.calle} ${p.altura}${zona ? `, ${zona}` : ''}, Buenos Aires, Argentina`);
  u.searchParams.set('components', 'country:AR');
  u.searchParams.set('language', 'es');
  u.searchParams.set('key', GKEY);
  let j;
  try { j = await (await fetch(u, { signal: AbortSignal.timeout(15000) })).json(); } catch { return null; }
  if (j.status !== 'OK') { if (j.status !== 'ZERO_RESULTS') console.log(`google: ${j.status} ${j.error_message || ''}`); return null; }
  const comp = (r, t) => (r.address_components.find((c) => c.types.includes(t)) || {}).long_name || '';
  const ok = j.results.filter((r) => !r.partial_match &&
    r.types.some((t) => ['street_address', 'premise', 'subpremise'].includes(t)) &&
    comp(r, 'street_number') === String(p.altura) && calleOk(palabras, comp(r, 'route')) &&
    km(k[0], k[1], r.geometry.location.lat, r.geometry.location.lng) <= Math.max(k[2] * 2, 4));
  if (ok.length !== 1) return null;
  const r = ok[0];
  return { lat: r.geometry.location.lat, lng: r.geometry.location.lng, match: `${r.formatted_address} (google)` };
}

async function osmCasa(p, e, cp, palabras) {
  const k = CP[String(cp)];
  if (!k || !palabras.length) return null;                      // sin CP conocido no hay cómo controlar
  const zona = [e.localidad, e.ciudad].map(limpiarLocalidad).filter(Boolean)[0] || '';
  await dormir(1100);
  const u = `https://nominatim.openstreetmap.org/search?format=json&addressdetails=1&limit=5&countrycodes=ar&q=${encodeURIComponent(`${p.calle} ${p.altura}${zona ? `, ${zona}` : ''}, Buenos Aires`)}`;
  let r = [];
  try {
    r = await (await fetch(u, { headers: { 'User-Agent': 'flexit-geoenvios-bot/1.0 (logistica Flexit)' }, signal: AbortSignal.timeout(15000) })).json();
  } catch { return null; }
  const ok = r.filter((x) => x.address && String(x.address.house_number || '').trim() === String(p.altura) &&
    calleOk(palabras, x.address.road || '') && km(k[0], k[1], +x.lat, +x.lon) <= Math.max(k[2] * 2, 4));
  const unicos = [...new Map(ok.map((x) => [`${(+x.lat).toFixed(4)},${(+x.lon).toFixed(4)}`, x])).values()];
  if (unicos.length !== 1) return null;
  const x = unicos[0];
  return { lat: +x.lat, lng: +x.lon, match: `${x.display_name.split(',').slice(0, 4).join(',')} (osm)` };
}

// "Barrio Valle Claro Av Alvear 801 lote 145" → "Av Alvear 801" (la dirección de la entrada)
function sinLote(dir) {
  return (dir || '').replace(BARRIO, ' ').replace(/\b(lote|lt|manz(ana)?|mz|uf|casa|parcela)\.?\s*\d+\w*/gi, ' ').replace(/\s+/g, ' ').trim();
}

async function ubicar(e0) {
  const e = { ...e0, localidad: limpiarLocalidad(e0.localidad), ciudad: limpiarLocalidad(e0.ciudad) };
  const cp0 = parseInt(e0.cp, 10) || 0;
  let p = partes(e.direccion);
  if (BARRIO.test(e.direccion) || /\b(lote|lt|manz|uf)\b/i.test(e.direccion)) p = partes(sinLote(e.direccion)) || p;
  if (!p) return (await country(e, cp0)) || { motivo: 'sin altura' };
  const cp = parseInt(e.cp, 10) || 0;
  const esCaba = /capital|caba/i.test(`${e.ciudad} ${e.provincia}`) || (cp >= 1000 && cp < 1500);
  const zona = esCaba ? ', caba' : (e.localidad ? `, ${e.localidad}` : '');

  // intentos: como viene → sin títulos ni iniciales sueltas ("Martin j Haedo") → con el partido (ciudad)
  const limpia = p.calle.replace(TITULOS, '').replace(/\b[a-zA-Z]\.?(?=\s)/g, ' ').replace(/\s+/g, ' ').trim();
  const intentos = [`${p.calle} ${p.altura}${zona}`, `${limpia} ${p.altura}${zona}`];
  if (!esCaba && e.ciudad && norm(e.ciudad) !== norm(e.localidad)) intentos.push(`${limpia} ${p.altura}, ${e.ciudad}`);
  if (esCaba) intentos.push(`${limpia} ${p.altura}, caba`);
  // nombres largos ("Pasaje Carlos María Della Paolera"): probar con las 2 últimas palabras ("Della Paolera")
  const ult = norm(limpia).replace(RELLENO, ' ').split(' ').filter((w) => w.length > 2);
  if (ult.length >= 3) intentos.push(`${ult.slice(-2).join(' ')} ${p.altura}${zona}`);
  let c = [];
  for (const q of [...new Set(intentos)]) { c = await usig(q); if (c.length) break; }

  // misma altura exacta
  c = c.filter((x) => x.tipo === 'calle_altura' && +x.altura === p.altura && x.coordenadas);
  // todas las palabras importantes de la calle tienen que estar en el resultado
  const palabras = norm(p.calle).replace(RELLENO, ' ').split(' ').filter((w) => w.length > 2);
  c = c.filter((x) => calleOk(palabras, x.nombre_calle));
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
  // Respaldo fuera de CABA: georreferenciador nacional (La Plata, calles numeradas), mismo filtro de calle + CP
  if (!u) {
    let g = await georef(p.calle.replace(/^\s*(calle|av\.?|avenida|diagonal|dg\.?)\s+/i, (m) => (/diag|dg/i.test(m) ? 'diagonal ' : '')), p.altura, esCaba ? 'caba' : 'buenos aires');
    const nums = (norm(p.calle).match(/\b\d+\b/g) || []);
    g = g.filter((x) => nums.every((n) => norm(x.nombre_calle).split(' ').includes(n)));   // "Diagonal 74" ≠ "Diagonal 73"
    g = g.filter((x) => palabras.length ? calleOk(palabras, x.nombre_calle)
      : norm(x.nombre_calle).replace(/^(calle|diagonal) /, '') === norm(p.calle).replace(/^(calle|diagonal) /, ''));
    const gu = [...new Map(g.map((x) => [`${(+x.coordenadas.x).toFixed(4)},${(+x.coordenadas.y).toFixed(4)}`, x])).values()];
    u = (esCaba && gu.length === 1) ? gu[0] : porCP(cp, gu);   // en CABA una sola coincidencia alcanza; afuera, que caiga en el CP
    if (u) u = { ...u, direccion: `${u.direccion} (georef)` };
  }
  if (!u) { const c2 = await country(e, cp0); if (c2) return c2; }
  // Último intento, solo AMBA: OpenStreetMap con el NÚMERO EXACTO y dentro del CP ("Blas Parera 51" → Florida)
  if (!u && (cp0 < 2000 || (cp0 >= 2800 && cp0 <= 2816) || (cp0 >= 6700 && cp0 <= 6708))) {
    const g = await googleCasa(p, e, cp0, palabras);
    if (g) return g;
    const o = await osmCasa(p, e, cp0, palabras);
    if (o) return o;
  }
  if (!u) return { motivo: unicos.length > 1 ? 'ambigua' : 'no encontrada' };
  return { lat: +u.coordenadas.y, lng: +u.coordenadas.x, match: u.direccion };
}

// ---------- lista "para hacer a mano" ----------
const CLIENTES = (() => { try { return JSON.parse(require('fs').readFileSync(require('path').join(__dirname, 'geoenvios_clientes.json'), 'utf8')); } catch { return {}; } })();
function fichaDudoso(e, motivo) {
  const dir = (e.direccion || '').trim();
  const cpTxt = String(e.cp || '').trim();
  const cpN = parseInt(cpTxt.replace(/^[A-Z]/i, ''), 10) || 0;
  const texto = `${dir} ${e.localidad || ''} ${e.ciudad || ''}`;
  let cat, accion;
  if (!dir || /^-?987@$/.test(dir) || motivo === 'sin altura' || !/\d/.test(dir.replace(/[^\d\s]/g, ''))) {
    cat = 'Sin dirección o sin altura'; accion = 'Pedirle al cliente la dirección completa (calle y número)';
  } else if ((cpN >= 2000 && !(cpN >= 2800 && cpN <= 2816) && !(cpN >= 6700 && cpN <= 6708)) ||
             (e.provincia && !/buenos|capital|caba|^b$|^c$/i.test(e.provincia))) {
    cat = 'Interior'; accion = 'Confirmar si se reparte; si sí, cargar a mano';
  } else if (PISTA_COUNTRY.test(texto)) {
    cat = 'Country / barrio cerrado'; accion = 'Cargar a mano la entrada del barrio';
  } else if (cpN >= 1894 && cpN <= 1931) {
    cat = 'La Plata'; accion = 'Cargar a mano (calle numerada con varias opciones o sin CP)';
  } else {
    cat = 'AMBA - dirección que ningún mapa encuentra'; accion = 'Revisar con el cliente (calle/altura/localidad)';
  }
  return { tracking: e.tracking || '', cliente: CLIENTES[String(e.didCliente)] || `Cliente ${e.didCliente}`, direccion: dir,
    localidad: e.localidad || '', ciudad: e.ciudad || '', cp: cpTxt, motivo, categoria: cat, accion };
}
const csv = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;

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
        if (!u.lat) { dudosos.push(fichaDudoso(e, u.motivo)); continue; }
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

  dudosos.sort((x, y) => x.categoria.localeCompare(y.categoria) || x.cliente.localeCompare(y.cliente));
  console.log('\n--- Para hacer a mano en GeoEnvíos ---');
  dudosos.forEach((d) => console.log([d.tracking, d.direccion, d.localidad, d.motivo].join('\t')));
  const cols = ['categoria', 'cliente', 'tracking', 'direccion', 'localidad', 'ciudad', 'cp', 'motivo', 'accion'];
  console.log('::group::CSV a mano');
  dudosos.forEach((d) => console.log('CSV|' + cols.map((c) => csv(d[c])).join(',')));
  console.log('::endgroup::');
  require('fs').writeFileSync('geoenvios_a_mano.csv', '\ufeff' + [cols.join(','), ...dudosos.map((d) => cols.map((c) => csv(d[c])).join(','))].join('\n'));
  if (!DRY) guardarMemoriaGoogle();
  const resumen = `GeoEnvíos: ${DRY ? 'se guardarían' : 'guardados'} ${guardados}, a mano ${dudosos.length}, fallas ${fallas} (pendientes al arrancar: ${totalInicial})${GKEY ? `, consultas a Google ${gConsultas}` : ''}`;
  console.log(`\n${resumen}`);
  if (process.env.GITHUB_STEP_SUMMARY) {
    const porCat = {};
    dudosos.forEach((d) => { porCat[d.categoria] = (porCat[d.categoria] || 0) + 1; });
    require('fs').appendFileSync(process.env.GITHUB_STEP_SUMMARY,
      `### ${resumen}\n\n${Object.entries(porCat).map(([k, v]) => `- **${k}:** ${v}`).join('\n')}\n\nLista completa: artifact **geoenvios-a-mano** (CSV).\n`);
  }
  if (fallas > 0 && guardados === 0) process.exit(1);
})().catch((e) => { console.error(e); process.exit(1); });
