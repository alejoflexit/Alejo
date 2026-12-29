// sinAsignarShared.js — lógica pura del panel "Sin chofer" de Monitoreo (tests en sinAsignarShared.test.js).
// Toma los envíos que hoy pasaron a planta y no tienen chofer, y sugiere quién hace esa zona HOY
// mirando qué choferes tienen paquetes cerca (coordenadas de LightData; si faltan, mismo CP).
// Medido el 29/12/2026 escondiéndole el chofer a envíos ya asignados: ver ESTADO-SIN-CHOFER.md.
import { normNombre } from "./monitoreoShared";

export const VECINOS = 12;      // cuántos paquetes cercanos se miran
export const KM_CERCA = 3;      // hasta acá es "su zona"
export const DESDE = 17 * 60;   // el panel se habilita a las 17 (Alejo, 29/12)
export const COMPARTE = 0.3;    // el 2.º comparte la zona si pesa al menos esto respecto del 1.º…
export const COMPARTE_MIN = 2;  // …y tiene al menos estos paquetes entre los vecinos
export const AMBOS = "__ambos"; // valor del desplegable: preguntarles a los dos
export const KM_MAX = 12;       // más lejos que esto no se sugiere a nadie

// "Cadetes" que son marcas de la operación, no una persona a quien escribirle
const FICTICIOS = /^(devuelto|repro|desasignado|sin asignar)/;
export const esChoferReal = (n) => { const k = normNombre(n); return !!k && !FICTICIOS.test(k); };
// Estados que no muestran que el chofer esté haciendo la zona
const NO_CUENTA = /^(a retirar|retirado|cancelado|devuelto)/i;

const limpio = (s) => String(s || "").replace(/\s+/g, " ").trim();
const coord = (v) => { const n = Number(v); return v !== null && v !== "" && v !== undefined && Number.isFinite(n) && n !== 0 ? n : null; };
const rad = (g) => (g * Math.PI) / 180;
export function km(a, b) {
  const x = Math.sin(rad(b.la - a.la) / 2) ** 2 + Math.cos(rad(a.la)) * Math.cos(rad(b.la)) * Math.sin(rad(b.lo - a.lo) / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(x));
}
const punto = (r) => { const la = coord(r.latitud), lo = coord(r.longitud); return la === null || lo === null ? null : { la, lo }; };

// Paquetes de hoy con chofer real → referencia para saber quién anda por dónde
export function armarReferencia(filas) {
  return (filas || []).filter((r) => esChoferReal(r.cadete) && !NO_CUENTA.test(limpio(r.estado)))
    .map((r) => ({ cadete: limpio(r.cadete), cp: limpio(r.cp), p: punto(r) }));
}

// Candidatos ordenados: [{ cadete, km (null si es por CP), n, peso }]
export function sugerir(envio, ref) {
  const p = punto(envio);
  if (p) {
    const cerca = ref.filter((r) => r.p).map((r) => ({ c: r.cadete, d: km(p, r.p) }))
      .filter((x) => x.d <= KM_MAX).sort((a, b) => a.d - b.d).slice(0, VECINOS);
    const m = new Map();
    for (const { c, d } of cerca) {
      const g = m.get(c) || { cadete: c, km: d, n: 0, peso: 0 };
      g.n++; g.peso += 1 / (d + 0.15); m.set(c, g);
    }
    return [...m.values()].sort((a, b) => b.peso - a.peso);
  }
  const cp = limpio(envio.cp);
  if (!cp) return [];
  const m = new Map();
  for (const r of ref) if (r.cp === cp) m.set(r.cadete, (m.get(r.cadete) || 0) + 1);
  return [...m].map(([cadete, n]) => ({ cadete, km: null, n, peso: n })).sort((a, b) => b.n - a.n || a.cadete.localeCompare(b.cadete));
}

// A quiénes preguntarles: uno, o los dos que comparten la zona
export function quienesHacenLaZona(sug) {
  const [a, b] = sug;
  if (!a) return [];
  return b && b.n >= COMPARTE_MIN && b.peso >= COMPARTE * a.peso ? [a.cadete, b.cadete] : [a.cadete];
}

// Un envío de zona compartida aparece en el grupo de los dos choferes.
// elegidos: { id_interno: cadete } — lo que la persona cambió a mano ("" = no mandárselo a nadie)
export function agrupar(envios, ref, elegidos = {}) {
  const grupos = new Map(), sueltos = [];
  for (const e of envios || []) {
    const sug = sugerir(e, ref);
    const manual = Object.prototype.hasOwnProperty.call(elegidos, e.id_interno);
    const zona = quienesHacenLaZona(sug);
    const cadetes = manual ? [elegidos[e.id_interno]].filter(Boolean) : zona;
    const base = { ...e, sug, zona, manual, valor: manual ? elegidos[e.id_interno] : zona.length > 1 ? AMBOS : zona[0] || "" };
    if (!cadetes.length) sueltos.push({ ...base, dato: null, otro: "" });
    for (const cadete of cadetes) {
      if (!grupos.has(cadete)) grupos.set(cadete, []);
      grupos.get(cadete).push({ ...base, dato: sug.find((s) => s.cadete === cadete) || null, otro: cadetes.find((c) => c !== cadete) || "" });
    }
  }
  const orden = (a, b) => limpio(a.cp).localeCompare(limpio(b.cp)) || limpio(a.direccion).localeCompare(limpio(b.direccion));
  return {
    grupos: [...grupos].map(([cadete, xs]) => ({ cadete, envios: xs.sort(orden) }))
      .sort((a, b) => b.envios.length - a.envios.length || a.cadete.localeCompare(b.cadete)),
    sueltos: sueltos.sort(orden),
  };
}

export const esFlex = (e) => ["flex", "ml", "mercado libre"].includes(limpio(e.origen).toLowerCase());
export const numeroEnvio = (e) => limpio(e.id_venta_ml) || limpio(e.tracking) || limpio(e.id_interno);
export const destino = (e) => [limpio(e.direccion) || "sin dirección", limpio(e.localidad)].filter(Boolean).join(", ") + (limpio(e.cp) ? ` (CP ${limpio(e.cp)})` : "");

export function mensajeSinAsignar(cadete, envios) {
  const p = limpio(cadete).split(" ")[0] || "";
  const nombre = p ? p[0].toUpperCase() + p.slice(1).toLowerCase() : "";
  const uno = envios.length === 1;
  const linea = (e) => `${destino(e)} — ${esFlex(e) ? "Flex" : "Particular"} ${numeroEnvio(e)}${limpio(e.razon_social) ? ` · ${limpio(e.razon_social)}` : ""}`;
  return [
    `Hola${nombre ? " " + nombre : ""}! ${uno ? "Tengo este envío de tu zona sin asignar:" : `Tengo estos ${envios.length} envíos de tu zona sin asignar:`}`,
    "",
    ...envios.map((e, i) => (uno ? linea(e) : `${i + 1}. ${linea(e)}`)),
    "",
    uno ? "¿Lo tenés vos? Avisame así te lo asigno." : "¿Los tenés vos? Avisame cuáles así te los asigno.",
  ].join("\n");
}

// Link que abre el chat con el texto escrito (lo manda la persona). Con listas muy largas el link
// se corta: se abre el chat vacío y el mensaje queda copiado para pegar.
export function linkWhatsapp(chat, texto) {
  const m = /^(\d{10,15})@c\.us$/.exec(String(chat || ""));
  if (!m) return null;
  const q = encodeURIComponent(texto);
  return q.length <= 3500 ? { url: `https://wa.me/${m[1]}?text=${q}`, conTexto: true } : { url: `https://wa.me/${m[1]}`, conTexto: false };
}
