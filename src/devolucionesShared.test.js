import { armarCaso, resumen, codigoDeQR, agruparParaRemitos, QR_PREFIJO, reclamosPorCadete, mensajeReclamo } from "./devolucionesShared";

const AHORA = Date.parse("2026-10-20T12:00:00-03:00");
const base = { did: 1, cliente: "Ohpic", valor: 1000, fecha_alta: "2026-10-01T10:00:00-03:00" };

test("cancelado sin chofer depósito está en la calle y cuenta desde la cancelación", () => {
  const c = armarCaso({ ...base, tipo: "CANCELADO", estado_ld: 8, fecha_cancelado: "2026-10-10T10:00:00-03:00" }, {}, AHORA);
  expect(c.etapa).toBe("calle");
  expect(c.dias).toBe(10);
  expect(c.vencido).toBe(true);
});

test("cancelado con chofer devuelto deposito está en depósito y cuenta desde el ingreso", () => {
  const c = armarCaso({ ...base, tipo: "CANCELADO", estado_ld: 8, en_deposito_ld: true, fecha_deposito: "2026-10-15T10:00:00-03:00" }, {}, AHORA);
  expect(c.etapa).toBe("deposito");
  expect(c.dias).toBe(5);
  expect(c.vencido).toBe(false);
});

test("estado 14 es devuelto aunque tenga chofer depósito", () => {
  expect(armarCaso({ ...base, tipo: "CANCELADO", estado_ld: 14, en_deposito_ld: true }, {}, AHORA).etapa).toBe("devuelto");
});

test("cambio: sin retirar → retiro; retirado → calle; ingreso marcado → depósito", () => {
  const d = { ...base, tipo: "CAMBIO", estado_ld: 7 };
  expect(armarCaso(d, {}, AHORA).etapa).toBe("retiro");
  expect(armarCaso({ ...d, estado_ld: 5, fecha_retiro: "2026-10-18T10:00:00-03:00" }, {}, AHORA).etapa).toBe("calle");
  const dep = armarCaso({ ...d, estado_ld: 5 }, { ingreso_deposito_at: "2026-10-19T10:00:00-03:00" }, AHORA);
  expect(dep.etapa).toBe("deposito");
  expect(dep.dias).toBe(1);
});

test("extraviado y descartado no cuentan en los totales; reclamado sí", () => {
  const d = { ...base, tipo: "CANCELADO", estado_ld: 8 };
  const casos = [armarCaso(d, { marca: "extraviado" }, AHORA), armarCaso(d, { marca: "reclamado" }, AHORA), armarCaso(d, {}, AHORA)];
  const r = resumen(casos);
  expect(r.calle).toBe(2);
  expect(r.marcados).toBe(2);
});

test("NO_ES saca el caso", () => {
  expect(armarCaso({ ...base, tipo: "CAMBIO", estado_ld: 5 }, { tipo_override: "NO_ES" }, AHORA)).toBeNull();
});

test("reclamos: agrupa por cadete, saca choferes ficticios y arma el mensaje", () => {
  const d = { ...base, tipo: "CANCELADO", estado_ld: 8, fecha_cancelado: "2026-10-10T10:00:00-03:00", direccion: "Bustamante 1987", localidad: "Hurlingham", ml_venta_id: "2000" };
  const casos = [armarCaso({ ...d, cadete: "Juan Perez" }, {}, AHORA), armarCaso({ ...d, cadete: "Juan Perez" }, {}, AHORA), armarCaso({ ...d, cadete: "Repro gramar" }, {}, AHORA)];
  const g = reclamosPorCadete(casos);
  expect(g.map((x) => [x.cadete, x.casos.length])).toEqual([["Juan Perez", 2], ["", 1]]);
  const m = mensajeReclamo("Juan Perez", g[0].casos);
  expect(m.startsWith("Hola Juan 👋")).toBe(true);
  expect(m.includes("Tenés *2 paquetes*")).toBe(true);
  expect(m.includes("🔴 *Atrasados")).toBe(true);
  expect(m.includes("Bustamante 1987, Hurlingham")).toBe(true);
  const m2 = mensajeReclamo("Juan", [armarCaso({ ...d, cadete: "Juan", cadete_asignado_at: "2026-10-13T15:00:00-03:00" }, {}, AHORA)]);
  expect(m2.includes("📅 Te lo asignaron el 13/10")).toBe(true);
});

test("QR: lee el código y rechaza otra cosa", () => {
  expect(codigoDeQR(QR_PREFIJO + "RD-00012")).toBe("RD-00012");
  expect(codigoDeQR(QR_PREFIJO + "CelularesYEtc-03")).toBe("CelularesYEtc-03");
  expect(codigoDeQR("https://mercadolibre.com/123")).toBeNull();
});

test("remitos: uno por cliente, de a 25", () => {
  const casos = Array.from({ length: 30 }, (_, i) => ({ did: i, cliente: i < 27 ? "A" : "B" }));
  const g = agruparParaRemitos(casos);
  expect(g.map((x) => [x.cliente, x.casos.length])).toEqual([["A", 25], ["A", 2], ["B", 3]]);
});

test("progreso: meta del día, quién trajo y racha", () => {
  const { progresoDelDia, metaCumplida, quienTrajo, racha, metaDevolver } = require("./devolucionesShared");
  const hoy = "2026-10-20T15:00:00-03:00";
  const casos = [
    armarCaso({ ...base, tipo: "CANCELADO", estado_ld: 8, cadete: "Juan", fecha_cancelado: "2026-10-01T10:00:00-03:00" }, { reclamo_at: hoy }, AHORA),
    armarCaso({ ...base, tipo: "CANCELADO", estado_ld: 8, cadete: "Ana", fecha_cancelado: "2026-10-01T10:00:00-03:00" }, {}, AHORA),
    armarCaso({ ...base, tipo: "CANCELADO", estado_ld: 14, fecha_devuelto_cliente: hoy, valor: 500, cadete_previo: "Juan" }, {}, AHORA),
  ];
  const p = progresoDelDia(casos, AHORA);
  expect([p.cadetesAReclamar, p.cadetesReclamados, p.devueltos]).toEqual([2, 1, 1]);
  expect(metaCumplida(p, 1)).toBe(false);
  expect(quienTrajo(casos[2])).toBe("Juan");
  expect(metaDevolver(536)).toBe(18);
  // 20/10/2026 es martes: lunes 19 cumplido, domingo 18 se saltea, sábado 17 cumplido, viernes 16 no
  const diario = [{ fecha: "2026-10-19", cumplida: true }, { fecha: "2026-10-17", cumplida: true }, { fecha: "2026-10-16", cumplida: false }];
  expect(racha(diario, false, AHORA)).toBe(2);
  expect(racha(diario, true, AHORA)).toBe(3);
});

test("cancelado en la calle marcado 'Ingresó a depósito' en la app pasa a depósito", () => {
  const { quienTrajo } = require("./devolucionesShared");
  const c = armarCaso({ ...base, tipo: "CANCELADO", estado_ld: 8, cadete: "Juan", fecha_cancelado: "2026-10-01T10:00:00-03:00" }, { ingreso_deposito_at: "2026-10-19T10:00:00-03:00" }, AHORA);
  expect(c.etapa).toBe("deposito");
  expect(c.dias).toBe(1);
  expect(quienTrajo(c)).toBe("Juan");
});

test("calidad: detecta foto lisa (borrosa) y oscura; una con bordes pasa", () => {
  const { calidadDeImagen } = require("./devolucionesShared");
  const w = 40, h = 40;
  const lisa = new Array(w * h).fill(30);
  expect(calidadDeImagen(lisa, w, h).problemas).toEqual(["oscura", "borrosa"]);
  const tablero = Array.from({ length: w * h }, (_, i) => (((i % w) >> 2) + ((i / w | 0) >> 2)) % 2 ? 230 : 40);
  expect(calidadDeImagen(tablero, w, h).problemas).toEqual([]);
});

test("búsqueda: varias palabras, sin tildes, y 'al 200' = 200–299", () => {
  const { coincideBusqueda } = require("./devolucionesShared");
  const c = { cliente: "Ohpic", cadete: "Yamila Segovia", direccion: "Aráoz 245", localidad: "Palermo", did: 99 };
  expect(coincideBusqueda(c, "yamila araoz 200")).toBe(true);
  expect(coincideBusqueda(c, "Yamila al 200")).toBe(true);
  expect(coincideBusqueda(c, "yamila 300")).toBe(false);
  expect(coincideBusqueda(c, "kevin araoz")).toBe(false);
  expect(coincideBusqueda(c, "palermo ohpic")).toBe(true);
});

test("etiqueta: QR de ML, código de barras, QR de LightData y tipeado", () => {
  const { casoDeEtiqueta } = require("./devolucionesShared");
  const casos = [{ did: 973846, tracking: "47963506158", ml_venta_id: "2000018349428094" }, { did: 1015902, tracking: "B5060" }];
  expect(casoDeEtiqueta(casos, '{"id":"47963506158","sender_id":123,"hash_code":"x"}').did).toBe(973846);
  expect(casoDeEtiqueta(casos, "47963506158").did).toBe(973846);
  expect(casoDeEtiqueta(casos, '{"local":1,"did":"1015902","cliente":5}').did).toBe(1015902);
  expect(casoDeEtiqueta(casos, "b5060").did).toBe(1015902);
  expect(casoDeEtiqueta(casos, "#1015902").did).toBe(1015902);
  expect(casoDeEtiqueta(casos, "999999999")).toBeNull();
});

test("listos para devolver: solo depósito sin remito, por seller, el más viejo primero", () => {
  const { listosParaDevolver } = require("./devolucionesShared");
  const casos = [
    { did: 1, cliente: "A", etapa: "deposito", dias: 3 }, { did: 2, cliente: "B", etapa: "deposito", dias: 20, vencido: true },
    { did: 3, cliente: "A", etapa: "deposito", dias: 9 }, { did: 4, cliente: "B", etapa: "deposito", dias: 1 },
    { did: 5, cliente: "C", etapa: "calle", dias: 30 }, { did: 6, cliente: "C", etapa: "deposito", dias: 50 },
  ];
  const g = listosParaDevolver(casos, new Set([6]));
  expect(g.map((x) => [x.cliente, x.casos.map((c) => c.did)])).toEqual([["B", [2, 4]], ["A", [3, 1]]]);
  expect(g[0].vencidos).toBe(1);
});

test("ubicación: lugar propio o el piso de su letra", () => {
  const { ubicacionDe } = require("./devolucionesShared");
  expect(ubicacionDe("Ohpic", { Ohpic: "E-4" })).toEqual({ codigo: "E-4", propia: true });
  expect(ubicacionDe("iamiqué").codigo).toBe("C-4");
  expect(ubicacionDe("Électro").codigo).toBe("A-4");
  expect(ubicacionDe("3D Store").codigo).toBe("D");
  expect(ubicacionDe("Zeta").codigo).toBe("D");
  expect(ubicacionDe("Paperland").codigo).toBe("E-4");
});

test("chofer visible: asignado real, o quien lo trajo si está en 'devuelto deposito'", () => {
  const { choferDe } = require("./devolucionesShared");
  const cambioDep = armarCaso({ ...base, tipo: "CAMBIO", estado_ld: 5, en_deposito_ld: true, cadete: "devuelto deposito", cadete_previo: "Ana Gomez" }, {}, AHORA);
  expect(cambioDep.etapa).toBe("deposito");
  expect(choferDe(cambioDep)).toEqual({ nombre: "Ana Gomez", trajo: true });
  expect(choferDe(armarCaso({ ...base, tipo: "CAMBIO", estado_ld: 5, cadete: "Juan Perez", fecha_retiro: "2026-10-18T10:00:00-03:00" }, {}, AHORA))).toEqual({ nombre: "Juan Perez", trajo: false });
  expect(choferDe(armarCaso({ ...base, tipo: "CAMBIO", estado_ld: 7 }, {}, AHORA))).toBeNull();
});

test("etiqueta del envío original entregado → encuentra el cambio abierto (venta o dirección)", () => {
  const { cambiosDeEnvio, etiquetaLegible } = require("./devolucionesShared");
  const cambio = armarCaso({ ...base, did: 50, tipo: "CAMBIO", cliente: "La Plata Trade SAS", ml_venta_id: "2000111", estado_ld: 7, direccion: "Avenida Doctor Pedro Goyena 1104 / 5C Referencia: x - CP 1424" }, {}, AHORA);
  const otro = armarCaso({ ...base, did: 51, tipo: "CAMBIO", cliente: "Ohpic", estado_ld: 7, direccion: "Rivadavia 200" }, {}, AHORA);
  const casos = [cambio, otro];
  expect(cambiosDeEnvio(casos, { id_interno: 10, id_venta_ml: "2000111" }).map((c) => c.did)).toEqual([50]);
  expect(cambiosDeEnvio(casos, { id_interno: 10, razon_social: "La Plata Trade SAS", direccion: "Av. Pedro Goyena 1104 / 5C - CP 1424 - Caballito" }).map((c) => c.did)).toEqual([50]);
  expect(cambiosDeEnvio(casos, { id_interno: 10, razon_social: "Nitid", direccion: "Pedro Goyena 1104" })).toEqual([]);
  expect(etiquetaLegible('{"local":1,"did":"1065719","cliente":3}')).toBe("envío #1065719");
});

test("volvió a salir: estuvo en depósito y después se asignó a un cadete → no se reclama hasta pasar el límite", () => {
  const d = { ...base, tipo: "NO_ENTREGADO", estado_ld: 3, en_deposito_ld: false, cadete: "Micaela Lopez",
    fecha_deposito: "2026-10-17T10:00:00-03:00", cadete_asignado_at: "2026-10-19T09:00:00-03:00" };
  const c = armarCaso(d, {}, AHORA);
  expect(c.etapa).toBe("calle");
  expect(c.volvio_a_salir).toBe(true);
  expect(c.dias).toBe(1);
  expect(reclamosPorCadete([c]).length).toBe(0);
  const viejo = armarCaso({ ...d, cadete_asignado_at: "2026-10-10T09:00:00-03:00", fecha_deposito: "2026-10-08T10:00:00-03:00" }, {}, AHORA);
  expect(viejo.vencido).toBe(true);
  expect(reclamosPorCadete([viejo])[0].casos.length).toBe(1);
  // asignado ANTES de pasar por depósito: sigue siendo un reclamo normal
  const normal = armarCaso({ ...d, fecha_deposito: null, cadete_asignado_at: "2026-10-19T09:00:00-03:00" }, {}, AHORA);
  expect(normal.volvio_a_salir).toBe(false);
  expect(reclamosPorCadete([normal])[0].casos.length).toBe(1);
});

test("ingresosDelDia junta lo de la app y lo de LightData, con el lugar de cada uno", () => {
  const { ingresosDelDia, porLugar } = require("./devolucionesShared");
  const cs = [
    { did: 1, cliente: "Ohpic", ingreso_deposito_at: "2026-11-18T10:00:00-03:00", ubicacion_manual: null },
    { did: 2, cliente: "Boxo", en_deposito_ld: true, fecha_deposito: "2026-11-18T15:00:00-03:00", ubicacion_manual: "M" },
    { did: 3, cliente: "Ohpic", ingreso_deposito_at: "2026-11-17T23:30:00-03:00" },
    { did: 4, cliente: "Ohpic" },
  ];
  const r = ingresosDelDia(cs, "2026-11-18", { Ohpic: "A-2" });
  expect(r.map((x) => x.did)).toEqual([2, 1]);
  expect(r[1]).toMatchObject({ lugar: "A-2", via: "app", lugar_cambiado: false });
  expect(r[0]).toMatchObject({ lugar: "M", via: "lightdata", lugar_cambiado: true });
  expect(porLugar(r)).toEqual([{ lugar: "A-2", cant: 1 }, { lugar: "M", cant: 1 }]);
});

test("enReparto frena solo envíos en camino/en planta con cadete real", () => {
  const { enReparto } = require("./devolucionesShared");
  expect(enReparto({ estado: "En camino al destinatario", cadete: "Kevin Ferrer" })).toBe(true);
  expect(enReparto({ estado: "En planta de procesamiento", cadete: "Kevin Ferrer" })).toBe(true);
  expect(enReparto({ estado: "Nadie", cadete: "Kevin Ferrer" })).toBe(false);
  expect(enReparto({ estado: "En camino al destinatario", cadete: "devuelto deposito" })).toBe(false);
  expect(enReparto({ estado: "En camino al destinatario", cadete: null })).toBe(false);
});

test("ubicacionDe tolera nombres distintos del mismo seller (IKORSO / Ikorso SRL)", () => {
  const { ubicacionDe } = require("./devolucionesShared");
  expect(ubicacionDe("Ikorso SRL", { IKORSO: "M" }).codigo).toBe("M");
  expect(ubicacionDe("Búho Color", { "Buho Color": "A-4" }).codigo).toBe("A-4");
  expect(ubicacionDe("Sanitarios", { IKORSO: "M" }).propia).toBe(false);
});

test("datosDuplicado lee la nota de un duplicado", () => {
  const { datosDuplicado } = require("./devolucionesShared");
  const d = datosDuplicado({ id: 7, estado: "pendiente", cadete: "Kevin", creado_at: "2026-11-19T11:00:00-03:00", nota: "DUPLICADO del envío #1109123 (IKORSO S R L · Calle Membrillar 167). El original figura entregado. Devolver al seller." });
  expect(d).toMatchObject({ did: 1109123, cliente: "IKORSO S R L", direccion: "Calle Membrillar 167", detalle: "El original figura entregado." });
  expect(datosDuplicado({ nota: "Paquete sin etiqueta" })).toBe(null);
});

test("datosAResolver lee la nota y la última consulta", () => {
  const { datosAResolver } = require("./devolucionesShared");
  const d = datosAResolver({ id: 3, estado: "pendiente", nota: "A RESOLVER envío #1109728 (IKORSO S R L · Calle Membrillar 167). Nadie en domicilio.", notas: [{ texto: "Consultado al seller por WhatsApp", at: "2026-11-19T12:00:00-03:00" }] });
  expect(d).toMatchObject({ did: 1109728, cliente: "IKORSO S R L", motivo: "Nadie en domicilio.", consultado_at: "2026-11-19T12:00:00-03:00" });
});

test("cambiosDeEnvio encuentra el retiro con venta en otro formato o seller con otro nombre", () => {
  const { cambiosDeEnvio } = require("./devolucionesShared");
  const casos = [{ did: 9, tipo: "CAMBIO", etapa: "calle", cliente: "INDEPENDENT AGENT SA", direccion: "Avenida Cabildo 3734 / 12 A", ml_venta_id: "2000015935827600" }];
  expect(cambiosDeEnvio(casos, { id_interno: 1, id_venta_ml: "ML2000015935827600" }).map((x) => x.did)).toEqual([9]);
  expect(cambiosDeEnvio(casos, { id_interno: 1, id_venta_ml: "2000016115132693", direccion: "Av. Cabildo 3734", razon_social: "Independent Agent S.A." }).map((x) => x.did)).toEqual([9]);
  const f = cambiosDeEnvio(casos, { id_interno: 1, direccion: "Av Cabildo 3734", razon_social: "Zeta" });
  expect(f.flojo).toBe(true);
});

test("cambio entregado con la marca de devuelto de LightData (sin estado 14) queda devuelto", () => {
  const c = armarCaso({ ...base, tipo: "CAMBIO", estado_ld: 5, en_deposito_ld: true, devuelto_ld: true, fecha_dev_ld: "2026-10-19T10:00:00-03:00" }, {}, AHORA);
  expect(c.etapa).toBe("devuelto");
  expect(c.desde).toBe("2026-10-19T10:00:00-03:00");
  expect(armarCaso({ ...base, tipo: "CAMBIO", estado_ld: 5, en_deposito_ld: true, devuelto_ld: false }, {}, AHORA).etapa).toBe("deposito");
});
