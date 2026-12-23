import { vacacionEn, cartelVacaciones, validarPeriodo, periodosDe } from "./vacacionesShared";

const V = [{ id: 1, cliente_id: 'a', desde: '2026-12-24', hasta: '2027-01-04' }];
const a = { id: 'a' }, sab = { id: 's', ficha_semana_id: 'a' }, b = { id: 'b' };

test('bordes incluidos y cruce de año', () => {
  expect(vacacionEn(V, a, '2026-12-23')).toBeNull();
  expect(vacacionEn(V, a, '2026-12-24')).toBeTruthy();
  expect(vacacionEn(V, a, '2027-01-04')).toBeTruthy();
  expect(vacacionEn(V, a, '2027-01-05')).toBeNull();
  expect(vacacionEn(V, b, '2026-12-28')).toBeNull();
});
test('la ficha de sábado hereda', () => expect(periodosDe(V, sab)).toHaveLength(1));
test('cartel', () => {
  expect(cartelVacaciones(V, a, '2026-12-28', { estado: 'rojo' }).texto).toBe('Vacaciones hasta 04/01');
  expect(cartelVacaciones(V, a, '2026-12-28', { estado: 'amarillo' })).toBeNull();
});
test('validación', () => {
  const h = '2026-12-23';
  expect(validarPeriodo('', '2026-12-30', [], h)).toMatch(/Completá/);
  expect(validarPeriodo('2026-12-30', '2026-12-29', [], h)).toMatch(/anterior/);
  expect(validarPeriodo('2026-12-01', '2026-12-10', [], h)).toMatch(/pasó/);
  expect(validarPeriodo('2027-01-04', '2027-01-10', V, h)).toMatch(/pisa/);
  expect(validarPeriodo('2027-01-05', '2027-01-10', V, h)).toBeNull();
});
