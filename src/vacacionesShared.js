// Modo vacaciones de Colectas (tabla colectas_vacaciones: cliente_id, desde, hasta).
// La base marca esos días en rojo sola (trigger); acá solo se busca el período y se arma el cartel.
const ddmm = (f) => `${f.slice(8, 10)}/${f.slice(5, 7)}`;

// Períodos de un cliente. La ficha de sábado hereda los de su ficha de semana.
export function periodosDe(vacaciones, cliente) {
  return (vacaciones || [])
    .filter(v => v.cliente_id === cliente.id || (cliente.ficha_semana_id && v.cliente_id === cliente.ficha_semana_id))
    .sort((a, b) => (a.desde < b.desde ? -1 : 1));
}

export function vacacionEn(vacaciones, cliente, fecha) {
  return periodosDe(vacaciones, cliente).find(v => v.desde <= fecha && fecha <= v.hasta) || null;
}

export const textoPeriodo = (v) => (v.desde === v.hasta ? `el ${ddmm(v.desde)}` : `del ${ddmm(v.desde)} al ${ddmm(v.hasta)}`);

// Si el equipo reactivó ese día a mano (amarillo/verde), no hay cartel.
export function cartelVacaciones(vacaciones, cliente, fecha, reg) {
  const v = vacacionEn(vacaciones, cliente, fecha);
  if (!v || reg?.estado === 'amarillo' || reg?.estado === 'verde') return null;
  return {
    texto: v.desde === v.hasta ? 'Vacaciones' : `Vacaciones hasta ${ddmm(v.hasta)}`,
    title: `No opera ${textoPeriodo(v)}`,
    color: '#4A9EFF', bg: 'rgba(74,158,255,0.15)',
  };
}

// Devuelve el error a mostrar, o null si se puede guardar.
export function validarPeriodo(desde, hasta, existentes, hoy) {
  if (!desde || !hasta) return 'Completá las dos fechas.';
  if (hasta < desde) return 'La fecha "hasta" es anterior a "desde".';
  if (hasta < hoy) return 'Ese período ya pasó.';
  if ((new Date(hasta + 'T12:00:00') - new Date(desde + 'T12:00:00')) / 864e5 > 366) return 'El período no puede superar un año.';
  const choca = (existentes || []).find(v => v.desde <= hasta && desde <= v.hasta);
  return choca ? `Se pisa con el período ${textoPeriodo(choca)}.` : null;
}
