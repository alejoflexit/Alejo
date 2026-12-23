// Cartelito "Opera / No opera / Sin confirmar" de Colectas en días especiales (fiestas).
// operan: { [cliente_id]: { opera: 'si'|'no'|'sin_confirmar', detalle } } del día que se mira.
// No se muestra si el cliente ya respondió el link (esa marca manda) ni si el equipo marcó otra cosa a mano.
const ESTILO = {
  si: { color: '#2EE6B6', bg: 'rgba(46,230,182,0.12)', title: 'Confirmó que opera este día' },
  no: { color: '#E8615F', bg: 'rgba(232,97,95,0.12)', title: 'Avisó que no opera este día' },
  sin_confirmar: { color: '#F5C044', bg: 'rgba(245,192,68,0.15)', title: 'Todavía no confirmó si opera este día: preguntarle antes de pasar' },
};

export function cartelOpera(operan, clienteId, reg) {
  if (!operan || Object.keys(operan).length === 0) return null; // día común
  if (reg?.link_respuesta) return null;
  const { opera, detalle } = operan[clienteId] || { opera: 'sin_confirmar' };
  const estado = reg?.estado || 'blanco';
  if (opera === 'si' && estado === 'rojo') return null;
  if (opera !== 'si' && (estado === 'amarillo' || estado === 'verde')) return null;
  if (opera === 'sin_confirmar' && estado === 'rojo') return null;
  const texto = opera === 'si' ? `Opera${detalle ? ' · ' + detalle : ''}` : opera === 'no' ? 'No opera' : 'Sin confirmar';
  return { texto, ...ESTILO[opera] };
}
