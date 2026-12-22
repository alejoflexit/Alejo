import { congelarFilas, separarSinConfirmar, totalesDe } from './liquidacionCierreShared';

const viva = (nombre, extra = {}) => ({ key: nombre.toLowerCase(), nombre, cantidad: 100, cantidadOriginal: 100, monto: 350000, colecta: 0, ajusteTotal: 0, total: 350000, factura: false, modo: 'fijo', ...extra });
const cierre = (cadete, extra = {}) => ({ cadete, estado: 'confirmado', total: 310000, metodo: 'transferencia', detalle: { cantidad: 100, monto: 300000, colecta: 10000, ajuste: 0, modo: 'fijo', falta_precio: false, auto: { cantidad: 98, colecta: 10000 } }, ...extra });

test('confirmado: manda lo guardado aunque hoy el precio sea otro', () => {
  const [f] = congelarFilas([viva('José Pérez')], [cierre('Jose  Perez')]);
  expect(f).toMatchObject({ total: 310000, monto: 300000, colecta: 10000, factura: true, congelada: true, montoEnVivo: 350000, cantidadOriginal: 100 });
});

test('borrador, excluido o sin cierre: sigue en vivo', () => {
  const filas = [viva('A'), viva('B'), viva('C')];
  const out = congelarFilas(filas, [cierre('A', { estado: 'borrador' }), cierre('B', { estado: 'excluido' })]);
  expect(out).toEqual(filas);
});

test('confirmado que hoy ya no se calcula (baja/renombre): no se pierde del total', () => {
  const out = congelarFilas([], [cierre('Dado De Baja'), cierre('X', { estado: 'excluido' })]);
  expect(out).toHaveLength(1);
  expect(out[0]).toMatchObject({ nombre: 'Dado De Baja', total: 310000, cantidad: 100, cantidadOriginal: 98, soloCierre: true });
});

test('fletero al cerrar sigue siendo fletero aunque hoy no lo sea', () => {
  const c = cierre('F', { total: 50000, detalle: { cantidad: 0, monto: 0, colecta: 50000, ajuste: 0, modo: 'fletero' } });
  expect(congelarFilas([viva('F')], [c])[0]).toMatchObject({ esFletero: true, cantidad: 0, total: 50000 });
});

test('Excel: los no confirmados no suman; sin nadie confirmado van todos juntos', () => {
  const out = congelarFilas([viva('A'), viva('Nuevo')], [cierre('A')]);
  const s = separarSinConfirmar(out);
  expect(s.sinConfirmar.map(f => f.nombre)).toEqual(['Nuevo']);
  expect(totalesDe(s.filas)).toEqual({ total: 310000, transferencia: 310000, efectivo: 0 });
  expect(separarSinConfirmar([viva('A')]).filas).toHaveLength(1);
});
