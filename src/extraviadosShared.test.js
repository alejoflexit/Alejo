import { parseValor, montoDe, cuotasDe, planDescuento, cadeteDePago, estadoCuotas, mondayOf, filtroEnvio, sinDecidirPorCadete, mensajeDescuento } from './extraviadosShared';

test('parseValor entiende los formatos de LightData y del Excel', () => {
  expect(parseValor('92199.00')).toBe(92199);
  expect(parseValor('92.199,00')).toBe(92199);
  expect(parseValor('$ 39,500.00')).toBe(39500);
  expect(parseValor('$39.500')).toBe(39500);
  expect(parseValor('24573,38')).toBe(24573.38);
  expect(parseValor('S/N')).toBe(null);
  expect(parseValor('')).toBe(null);
});

test('el valor manual manda sobre el declarado', () => {
  expect(montoDe({ valor_declarado: 92199, valor_manual: null })).toBe(92199);
  expect(montoDe({ valor_declarado: 92199, valor_manual: 50000 })).toBe(50000);
  expect(montoDe({ valor_declarado: null, valor_manual: null })).toBe(null);
});

test('las cuotas suman exacto y la última absorbe el redondeo', () => {
  expect(cuotasDe(100000, 3)).toEqual([33333, 33333, 33334]);
  expect(cuotasDe(24573.38, 1)).toEqual([24573]);
  expect(cuotasDe(0, 3)).toEqual([]);
  const c = cuotasDe(157181.25, 4);
  expect(c.reduce((a, b) => a + b, 0)).toBe(157181);
});

test('planDescuento: una fila de pagos_ajustes por semana consecutiva', () => {
  const p = planDescuento({ id: 7, tipo: 'roto', fecha: '2026-11-12', cliente: 'Dips online', codigo: '2000019384679834',
    cadete: 'Natalia', valor_declarado: 90000, cuotas: 3, semana_inicio: '2026-11-09' });
  expect(p.map((x) => x.semana_label)).toEqual(['2026-11-09', '2026-11-16', '2026-11-23']);
  expect(p.map((x) => x.monto)).toEqual([30000, 30000, 30000]);
  expect(p[1].concepto).toBe('Roto 12/11 · Dips online · 2000019384679834 (cuota 2/3)');
  expect(p[0]).toMatchObject({ cadete: 'Natalia', extraviado_id: 7, cuota: 1 });
  expect(planDescuento({ id: 1, cadete: '', valor_declarado: 1, semana_inicio: '2026-11-09' })).toEqual([]);
});

test('cadeteDePago resuelve alias y tarifas', () => {
  const tarifas = [{ nombre_lightdata: 'Yamila Gomez' }, { nombre_lightdata: 'Nahuel Saez' }];
  const alias = [{ nombre_lightdata: 'yamila g', regla: 'merge', paga_como: 'Yamila Gomez' }];
  expect(cadeteDePago('Yamila G', tarifas, alias)).toBe('Yamila Gomez');
  expect(cadeteDePago('nahuel  saez', tarifas, alias)).toBe('Nahuel Saez');
  expect(cadeteDePago('Desconocido', tarifas, alias)).toBe('');
  const t2 = [{ nombre_lightdata: 'JOEL ARIZA (MORENO)' }, { nombre_lightdata: 'ANA PEREZ (SUR)' }, { nombre_lightdata: 'ANA PEREZ (NORTE)' }];
  expect(cadeteDePago('Joel Ariza', t2, [])).toBe('JOEL ARIZA (MORENO)');
  expect(cadeteDePago('Ana Perez', t2, [])).toBe(''); // dos posibles: que lo elija a mano
});

test('estadoCuotas cuenta lo ya pagado', () => {
  const aj = [{ semana_label: '2026-11-16', monto: 500, pagado: false }, { semana_label: '2026-11-09', monto: 500, pagado: true }];
  expect(estadoCuotas(aj)).toMatchObject({ n: 2, pagadas: 1, descontado: 500, resta: 500, proxima: '2026-11-16' });
});

test('mondayOf y filtroEnvio', () => {
  expect(mondayOf('2026-11-13')).toBe('2026-11-09');
  expect(mondayOf('2026-11-15')).toBe('2026-11-09');
  expect(mondayOf('2026-11-09')).toBe('2026-11-09');
  expect(filtroEnvio(' 2000019384679834 ')).toBe('or=(id_venta_ml.eq.2000019384679834,tracking.eq.2000019384679834,id_interno.eq.2000019384679834)');
  expect(filtroEnvio('a b,c')).toBe(null);
});

test('alerta de Liquidaciones: agrupa lo que nadie decidió, solo de quien está por cobrar', () => {
  const r = (cadete, valor_declarado, x = {}) => ({ cadete, valor_declarado, descontar: false, ...x });
  const out = sinDecidirPorCadete([
    r('Sharon Nievas', 180868), r('sharon  nievas', 21479), r('Borda', null), r('Yan', 100, { descontar: true }),
    r('Tejada', 100, { no_descontar: true }), r('Ya cobró', 100), r(null, 100),
  ], new Set(['sharon nievas', 'borda', 'yan', 'tejada']));
  expect(out.map(({ items, ...g }) => g)).toEqual([
    { key: 'sharon nievas', cadete: 'Sharon Nievas', n: 2, monto: 202347, sinValor: 0 },
    { key: 'borda', cadete: 'Borda', n: 1, monto: 0, sinValor: 1 },
  ]);
});

test('mensaje al chofer: fecha en que se le asignó a él, no a otro', () => {
  const items = [
    { cadete: 'Yamila Segovia', tipo: 'extraviado', cliente: 'Wabro SA', codigo: '488', id_interno: '1', valor_declarado: 98073.9 },
    { cadete: 'Yamila Segovia', tipo: 'roto', cliente: 'Impercuber', codigo: '484', id_interno: '2', valor_declarado: 34744 },
  ];
  const [g] = sinDecidirPorCadete(items, new Set(['yamila segovia']));
  const envios = new Map([
    ['1', { direccion: 'Avenida Gaona 40900', localidad: 'Moreno', fecha_flexit: '30/11/2026 13:58', asignaciones: [
      { fecha: '02/12/2026 15:48:23', asignado_a: 'Yamila Segovia' }, { fecha: '30/11/2026 15:00:00', asignado_a: 'Yamila Segovia' }, { fecha: '05/12/2026 10:00:00', asignado_a: 'Otro' }] }],
    ['2', { direccion: 'Misiones 30', localidad: 'Marcos Paz', fecha_flexit: '12/11/2026 13:59', asignaciones: [] }],
  ]);
  const msg = mensajeDescuento(g, envios);
  expect(msg).toContain('1) Extraviado · Wabro SA\nAsignado el 02/12 15:48\nAvenida Gaona 40900, Moreno\nEnvío 488\nValor: $98.074');
  expect(msg).toContain('2) Roto · Impercuber\nIngresó el 12/11');
  expect(msg).toContain('Total: $132.818');
  expect(mensajeDescuento({ ...g, n: 1, items: [items[0]] }, new Map())).toContain('este paquete figura a tu nombre para descontar:\n\nExtraviado · Wabro SA\nEnvío 488');
});
