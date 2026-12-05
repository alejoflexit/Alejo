// Últimas búsquedas del Buscador de envíos (05/12/2026). Se guardan en este navegador (localStorage):
// cada compu/celular tiene las suyas. Las muestran la caja del menú lateral y la pantalla Buscar envío.
const CLAVE = 'fx_busquedas_recientes';
const MAX = 8;
const EVENTO = 'fx-busquedas-recientes';

export function leerRecientes() {
  try { const v = JSON.parse(localStorage.getItem(CLAVE) || '[]'); return Array.isArray(v) ? v.filter((x) => x && x.q) : []; }
  catch { return []; }
}
// detalle: algo para reconocerla (destinatario · dirección del primer resultado), o null si no encontró nada
export function guardarReciente(q, detalle = null) {
  const t = String(q || '').trim();
  if (!t) return;
  const lista = [{ q: t, detalle, at: Date.now() }, ...leerRecientes().filter((x) => x.q !== t)].slice(0, MAX);
  try { localStorage.setItem(CLAVE, JSON.stringify(lista)); window.dispatchEvent(new Event(EVENTO)); } catch {}
}
export function borrarRecientes() {
  try { localStorage.removeItem(CLAVE); window.dispatchEvent(new Event(EVENTO)); } catch {}
}
export function escucharRecientes(fn) {
  window.addEventListener(EVENTO, fn);
  window.addEventListener('storage', fn);
  return () => { window.removeEventListener(EVENTO, fn); window.removeEventListener('storage', fn); };
}
// Un mensaje pegado de WhatsApp puede ser largo: se muestra en una línea, cortado
export const textoCorto = (q, n = 42) => { const s = String(q).replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
const hace = (at) => {
  const m = Math.round((Date.now() - at) / 60000);
  if (m < 1) return 'recién'; if (m < 60) return `hace ${m} min`;
  const h = Math.round(m / 60); if (h < 24) return `hace ${h} h`;
  const d = Math.round(h / 24); return `hace ${d} día${d === 1 ? '' : 's'}`;
};
export { hace as haceCuanto };
