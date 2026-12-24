import { congelarFilas, separarPorPago, resumenPagado, sumaTotal, pendientesAnteriores } from './liquidacionCierreShared';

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

test('Liquidado: solo suma lo pagado', () => {
  const out = congelarFilas([viva('A'), viva('B'), viva('Nuevo')], [cierre('A', { pagado: true, pagado_via: 'galicia' }), cierre('B')]);
  const s = separarPorPago(out);
  expect([s.pagadas, s.sinPagar, s.sinConfirmar].map(l => l.map(f => f.nombre))).toEqual([['A'], ['B'], ['Nuevo']]);
  expect(resumenPagado(s.pagadas)).toMatchObject({ total: 310000, transferencia: 310000, galicia: 310000, efectivo: 0 });
  expect(sumaTotal(s.sinPagar)).toBe(310000);
});

test('pago dividido: cada parte en su medio y cuadra con el total', () => {
  const c = cierre('A', { total: 310000.5, pagado: true, pagado_via: 'mixto', pagos: [{ via: 'mercadopago', monto: 200000 }, { via: 'efectivo', monto: 110000 }] });
  expect(resumenPagado(congelarFilas([viva('A')], [c]))).toMatchObject({ total: 310000.5, transferencia: 200000.5, mercadopago: 200000.5, efectivo: 110000 });
});

test('alerta de semanas anteriores: solo lo abierto, sin la semana en curso ni lo anterior al 14/12', () => {
  const c = (cadete, semana_label, x = {}) => ({ cadete, semana_label, estado: 'confirmado', total: 100, pagado: false, ...x });
  const out = pendientesAnteriores([
    c('Sin pagar', '2026-12-21'), c('Reabierto', '2026-12-14', { estado: 'borrador' }), c('Pagado', '2026-12-21', { pagado: true }),
    c('Excluido', '2026-12-21', { estado: 'excluido' }), c('En cero', '2026-12-21', { total: 0 }), c('Ya anotado', '2026-09-28'), c('En curso', '2027-01-04'),
  ], '2027-01-04');
  expect(out.map(x => x.cadete)).toEqual(['Reabierto', 'Sin pagar']);
});
