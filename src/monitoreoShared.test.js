import { estadoCadete, proyeccion, huecosDelDia, saludDatos, armarCadetes, resumen, hhmm, hace } from "./monitoreoShared";

const cad = (o) => ({ t: 30, e: 0, pend: 30, camino: 0, planta: 0, cancel: 0, otros: 0, salida: null, primeraEnt: null, ultimaEnt: null, ultimoMov: null, entH: {}, ...o });
const H = (h, m = 0) => h * 60 + m;

test("formatos", () => {
  expect(hhmm(H(9, 5))).toBe("09:05");
  expect(hhmm(null)).toBe("—");
  expect(hace(7)).toBe("hace 7'");
  expect(hace(75)).toBe("hace 1 h 15'");
});

test("todo en planta = no salió", () => {
  expect(estadoCadete(cad({ planta: 30 }), H(17)).clave).toBe("no_salio");
});

test("salió hace poco sin entregas = arrancando; hace más de una hora = sin entregas", () => {
  expect(estadoCadete(cad({ camino: 30, salida: H(16, 30) }), H(17)).clave).toBe("sin_entregas");
  expect(estadoCadete(cad({ camino: 30, salida: H(16, 30) }), H(17)).atencion).toBe(false);
  expect(estadoCadete(cad({ camino: 30, salida: H(15, 30) }), H(17)).atencion).toBe(true);
});

test("frenado: pendientes y última entrega hace 60' o más", () => {
  const c = cad({ e: 10, pend: 20, camino: 20, salida: H(14), primeraEnt: H(14, 30), ultimaEnt: H(16) });
  expect(estadoCadete(c, H(17, 5)).clave).toBe("frenado");
  expect(estadoCadete(c, H(16, 30)).clave).not.toBe("frenado");
});

test("terminó cuando no le quedan pendientes", () => {
  expect(estadoCadete(cad({ e: 28, pend: 0, cancel: 2, salida: H(14) }), H(19)).clave).toBe("termino");
});

test("Félix 08/10: 2 Nadie Flex + 3 particulares que nunca salieron de planta = terminó, no frenado", () => {
  const c = cad({ t: 25, e: 20, pend: 5, planta: 3, otros: 2, mlPend: 2, flexRiesgo: 0, flexRiesgoPlanta: 0, repro21: 0, partSinVisita: 3, partSinVisitaPlanta: 3, nadie: 2, repro: 0, otroRes: {}, salida: H(16, 23), primeraEnt: H(16, 23), ultimaEnt: H(20, 16) });
  expect(estadoCadete(c, H(22, 7)).clave).toBe("termino");
});

test("Terradas 08/10: Rechazado no es demora; le queda 1 particular en la calle = frenado sin alarma", () => {
  const c = cad({ t: 29, e: 25, pend: 4, camino: 1, otros: 3, mlPend: 2, flexRiesgo: 0, flexRiesgoPlanta: 0, repro21: 0, partSinVisita: 1, partSinVisitaPlanta: 0, nadie: 2, repro: 0, otroRes: { "rechazado por el comprador": 1 }, salida: H(15, 11), primeraEnt: H(16, 24), ultimaEnt: H(20, 35) });
  expect(estadoCadete(c, H(22, 20))).toMatchObject({ clave: "frenado_part", atencion: false });
  // con un Flex en riesgo sí es peligro
  expect(estadoCadete({ ...c, flexRiesgo: 1 }, H(22, 20))).toMatchObject({ clave: "frenado", atencion: true });
  expect(resumen([{ ...c, estado: estadoCadete(c, H(22, 20)) }], {})).toMatchObject({ nadie: 2, otros: 1, flexRiesgo: 0, partSinVisita: 1 });
});

test("proyección: ritmo y fin estimado; termina tarde si pasa las 21", () => {
  // 10 entregas en 2 h = 5/h; quedan 25 → 5 h más desde las 16 = 21:00 justo
  const c = cad({ e: 10, pend: 25, camino: 25, salida: H(13, 50), primeraEnt: H(14), ultimaEnt: H(16) });
  expect(proyeccion(c, H(16))).toEqual({ ritmo: 5, fin: H(21) });
  const c2 = { ...c, pend: 30, camino: 30 };
  expect(estadoCadete(c2, H(16)).clave).toBe("tarde");
  expect(proyeccion(cad({ e: 2, primeraEnt: H(14), ultimaEnt: H(15) }), H(15))).toBeNull();
});

test("ordena lo urgente arriba", () => {
  const lista = armarCadetes({
    Ok: cad({ e: 30, pend: 0, salida: H(14) }),
    Planta: cad({ planta: 30 }),
    Ruta: cad({ e: 10, pend: 5, camino: 5, salida: H(14), primeraEnt: H(14, 10), ultimaEnt: H(16, 50) }),
  }, H(17));
  expect(lista.map((c) => c.nombre)).toEqual(["Planta", "Ruta", "Ok"]);
  const r = resumen(lista, { sinAsignar: { t: 3 }, internos: { "Repro gramar": 4 } });
  expect(r).toMatchObject({ noSalio: 1, termino: 1, enRuta: 1, sinAsignar: 3, internos: 4, atencion: 1 });
  const r2 = resumen(armarCadetes({ A: cad({ e: 5, pend: 4, ml: 8, mlE: 5, mlPend: 3, flexRiesgo: 1, repro21: 1, partSinVisita: 1, nadie: 1, repro: 0, salida: H(14), primeraEnt: H(14), ultimaEnt: H(16, 50) }) }, H(17)), {});
  expect(r2).toMatchObject({ ml: 8, flexPend: 3, flexRiesgo: 1, repro21: 1, partSinVisita: 1, nadie: 1 });
});

test("huecos: detecta una hora sin movimientos en pleno reparto, ignora la mañana", () => {
  const act = {}, ent = {};
  for (let b = H(14); b < H(20); b += 15) { act[b] = 30; ent[b] = 25; }
  for (let b = H(15, 15); b < H(16, 15); b += 15) { delete act[b]; delete ent[b]; } // 15:15–16:15 vacío
  act[H(9)] = 1; ent[H(9)] = 1; // una entrega suelta a la mañana, después nada hasta las 14
  expect(huecosDelDia(act, ent, 2000, H(20))).toEqual([{ desde: H(15, 15), hasta: H(16, 15) }]);
  // 30' sin datos no alcanza para marcar hueco
  const act2 = { ...act }; for (let b = H(15, 15); b < H(16, 15); b += 15) act2[b] = 5; delete act2[H(17)]; delete act2[H(17, 15)];
  expect(huecosDelDia(act2, ent, 2000, H(20))).toEqual([]);
});

test("salud: caída si hay gente en la calle y 45' sin movimientos en horario", () => {
  const d = { conHora: true, total: 1500, ultimoEvento: H(18), actividad: {}, entregas: {}, porCadete: { A: cad({ camino: 12 }) } };
  expect(saludDatos(d, H(18, 50)).nivel).toBe("crit");
  expect(saludDatos(d, H(18, 30)).nivel).toBe("warn");
  expect(saludDatos(d, H(18, 10)).nivel).toBe("ok");
  // de noche o sin nadie en la calle no alarma
  expect(saludDatos({ ...d, ultimoEvento: H(22, 50) }, H(23, 40)).nivel).toBe("ok");
  expect(saludDatos({ ...d, porCadete: { A: cad({ camino: 0, pend: 0 }) } }, H(18, 50)).nivel).toBe("ok");
});

import { gestionados } from "./monitoreoShared";

test("avance: los Nadie y reprogramados suman al progreso", () => {
  expect(gestionados(cad({ e: 20, nadie: 2, repro: 1, otroRes: { "rechazado por el comprador": 1 } }))).toBe(24);
});

import { antiguedadDe, indexarHistorial, nuevosRecientes, normNombre, textoAntiguedad } from "./monitoreoShared";

test("nuevos: normaliza nombres (tildes, mayúsculas, espacios dobles)", () => {
  expect(normNombre("  Martín  Acuña ")).toBe(normNombre("martin acuña"));
});

test("nuevos: primer día, jornadas, vuelve y de la casa", () => {
  const idx = indexarHistorial([
    { cadete: "Joel Ariza", primer_dia: "2026-10-17", ultimo_dia: "2026-10-17", jornadas: 1 },
    { cadete: "Yamila Segovia", primer_dia: "2026-05-21", ultimo_dia: "2026-10-17", jornadas: 120 },
    { cadete: "Edgar Bastidas", primer_dia: "2026-06-01", ultimo_dia: "2026-08-20", jornadas: 30 },
    { cadete: "Hoy Ya Cargado", primer_dia: "2026-10-14", ultimo_dia: "2026-10-19", jornadas: 5 },
  ]);
  const hoy = "2026-10-19";
  expect(antiguedadDe(idx, "Alguien Nuevo", hoy)).toEqual({ tipo: "primer", jornada: 1 });
  expect(antiguedadDe(idx, "joel  ariza", hoy)).toMatchObject({ tipo: "nuevo", jornada: 2 });
  expect(antiguedadDe(idx, "Yamila Segovia", hoy)).toBeNull();
  expect(antiguedadDe(idx, "Edgar Bastidas", hoy)).toMatchObject({ tipo: "vuelve", dias: 60 });
  // si Métricas ya tiene la fila de hoy, no la cuenta dos veces: 4 previas + hoy = 5.ª
  expect(antiguedadDe(idx, "Hoy Ya Cargado", hoy)).toMatchObject({ tipo: "nuevo", jornada: 5 });
  expect(antiguedadDe(null, "x", hoy)).toBeNull();
  expect(textoAntiguedad({ tipo: "nuevo", jornada: 3 })).toBe("Nuevo · 3.ª jornada");
});

test("nuevos recientes: últimos 30 días, el más nuevo primero", () => {
  const r = nuevosRecientes([
    { cadete: "B", primer_dia: "2026-10-13" }, { cadete: "A", primer_dia: "2026-10-17" }, { cadete: "Viejo", primer_dia: "2026-08-01" },
  ], "2026-10-19");
  expect(r.map((x) => x.cadete)).toEqual(["A", "B"]);
});

import { enAlerta, estadoCadete as est2 } from "./monitoreoShared";
test("alerta: frenado o sin entregas con Flex en riesgo; no con solo particulares", () => {
  const H2 = (h, m = 0) => h * 60 + m;
  const base = { t: 41, e: 34, pend: 7, camino: 4, planta: 0, otros: 0, cancel: 0, salida: H2(14, 54), primeraEnt: H2(15, 20), ultimaEnt: H2(20, 4), entH: {}, flexRiesgo: 4, flexRiesgoPlanta: 0, partSinVisita: 2, partSinVisitaPlanta: 0, repro21: 0, nadie: 0, repro: 1, otroRes: {} };
  const c = { ...base, estado: est2(base, H2(21, 23)) };
  expect(enAlerta(c)).toBe(true);
  const p = { ...base, flexRiesgo: 0 };
  expect(enAlerta({ ...p, estado: est2(p, H2(21, 23)) })).toBe(false);
  const s = { ...base, e: 0, primeraEnt: null, ultimaEnt: null, salida: H2(15) };
  expect(enAlerta({ ...s, estado: est2(s, H2(16, 30)) })).toBe(true);
});

test("alerta: antes de las 18 no alerta aunque esté frenado", () => {
  const H3 = (h, m = 0) => h * 60 + m;
  const base = { t: 30, e: 0, pend: 30, camino: 30, salida: H3(13, 16), primeraEnt: null, ultimaEnt: null, entH: {}, flexRiesgo: 21, flexRiesgoPlanta: 0, partSinVisita: 0, partSinVisitaPlanta: 0, repro21: 0, nadie: 0, repro: 0, otroRes: {} };
  const c = { ...base, estado: est2(base, H3(16, 15)) };
  expect(enAlerta(c, H3(16, 15))).toBe(false);
  expect(enAlerta({ ...base, estado: est2(base, H3(18, 5)) }, H3(18, 5))).toBe(true);
});

import { mensajeReclamo } from "./monitoreoShared";
test("reclamo: Flex primero, después particulares; sin Nadie ni repro; cambia después de las 21", () => {
  const c = { nombre: "Juan Fiasche", detalle: [
    { id: 1, tipo: "particular", dir: "Calle Chile 2373, Balvanera" },
    { id: 2, tipo: "riesgo", dir: "Calle Libertad 581, San Nicolás" },
    { id: 3, tipo: "repro21", dir: "Otra 1, X" },
  ] };
  const m = mensajeReclamo(c, 20 * 60);
  expect(m).toBe([
    "Hola Juan! Te quedan 2 paquetes pendientes.", "",
    "FLEX (Mercado Libre) — 1, tienen que estar entregados antes de las 21:", "1. Calle Libertad 581 — San Nicolás", "",
    "PARTICULARES — 1:", "2. Calle Chile 2373 — Balvanera", "",
    "¿Cómo venís? Avisame si tenés algún problema con alguno.",
  ].join("\n"));
  expect(mensajeReclamo(c, 21 * 60 + 30)).toContain("ya pasaron las 21");
  expect(mensajeReclamo({ nombre: "A", detalle: [{ id: 9, tipo: "repro21" }] }, 0)).toBeNull();
});

import { esLogistica } from "./monitoreoShared";
test("logísticas: matchea sin tildes ni espacios dobles; no confunde nombres parecidos", () => {
  expect(esLogistica("Marcelo Cáceres")).toBe(true);
  expect(esLogistica("marcos  acuna")).toBe(true);
  expect(esLogistica("Gabriela Diaz")).toBe(false);
  expect(esLogistica("Ariel Ferrero")).toBe(false);
});
