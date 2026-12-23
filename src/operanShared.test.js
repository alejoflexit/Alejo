import { cartelOpera } from "./operanShared";

const O = { a: { opera: 'si', detalle: 'Hasta 12 h' }, b: { opera: 'no' }, c: { opera: 'sin_confirmar' } };
const t = (id, reg) => cartelOpera(O, id, reg)?.texto ?? null;

test('día común: sin cartel', () => expect(cartelOpera({}, 'a', {})).toBeNull());
test('textos', () => {
  expect(t('a', { estado: 'amarillo' })).toBe('Opera · Hasta 12 h');
  expect(t('b', { estado: 'rojo' })).toBe('No opera');
  expect(t('c', { estado: null })).toBe('Sin confirmar');
  expect(t('no-esta-en-el-sheet', undefined)).toBe('Sin confirmar');
});
test('manda el link y lo marcado a mano', () => {
  expect(t('c', { estado: 'amarillo', link_respuesta: 'si' })).toBeNull();
  expect(t('a', { estado: 'rojo' })).toBeNull();
  expect(t('b', { estado: 'verde' })).toBeNull();
  expect(t('c', { estado: 'verde' })).toBeNull();
});
