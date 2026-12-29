import { sugerir, armarReferencia, agrupar, mensajeSinAsignar, linkWhatsapp, esChoferReal, AMBOS } from "./sinAsignarShared";

const ref = armarReferencia([
  { cadete: "Ana  Sur", cp: "1900", latitud: -34.92, longitud: -57.95, estado: "En camino al destinatario" },
  { cadete: "Ana Sur", cp: "1900", latitud: -34.921, longitud: -57.951, estado: "Entregado" },
  { cadete: "Beto Norte", cp: "1640", latitud: -34.49, longitud: -58.5, estado: "Entregado" },
  { cadete: "devuelto  deposito", cp: "1900", latitud: -34.92, longitud: -57.95, estado: "Nadie" },
  { cadete: "Carla", cp: "1900", latitud: -34.92, longitud: -57.95, estado: "Cancelado" },
]);
const env = (o) => ({ id_interno: "1", direccion: "Calle 1  20", localidad: "La Plata", cp: "1900", latitud: -34.92, longitud: -57.952, origen: "Flex", id_venta_ml: "99", razon_social: "Tienda", ...o });

test("los cadetes ficticios no son choferes", () => {
  expect(esChoferReal("devuelto  deposito")).toBe(false);
  expect(esChoferReal("Repro gramar")).toBe(false);
  expect(esChoferReal("Desasignado")).toBe(false);
  expect(esChoferReal("Ana Sur")).toBe(true);
});
test("sugiere al que anda cerca y junta el nombre con espacios dobles", () => {
  const s = sugerir(env(), ref);
  expect(s.map((x) => x.cadete)).toEqual(["Ana Sur"]);
  expect(s[0].n).toBe(2);
});
test("sin ubicación usa el CP; lejos de todos no inventa", () => {
  expect(sugerir(env({ latitud: null, longitud: null, cp: "1640" }), ref)[0]).toMatchObject({ cadete: "Beto Norte", km: null });
  expect(sugerir(env({ latitud: -36.7, longitud: -62.9 }), ref)).toEqual([]);
});
test("el cambio a mano manda, y vacío lo saca de los mensajes", () => {
  const xs = [env(), env({ id_interno: "2" }), env({ id_interno: "3" })];
  const { grupos, sueltos } = agrupar(xs, ref, { 2: "Beto Norte", 3: "" });
  expect(grupos.map((g) => [g.cadete, g.envios.length])).toEqual([["Ana Sur", 1], ["Beto Norte", 1]]);
  expect(sueltos.map((e) => e.id_interno)).toEqual(["3"]);
});
test("mensaje", () => {
  expect(mensajeSinAsignar("ANA SUR", [env()])).toBe("Hola Ana! Tengo este envío de tu zona sin asignar:\n\nCalle 1 20, La Plata (CP 1900) — Flex 99 · Tienda\n\n¿Lo tenés vos? Avisame así te lo asigno.");
  expect(mensajeSinAsignar("Ana", [env(), env()])).toContain("Tengo estos 2 envíos de tu zona sin asignar:\n\n1. ");
});
test("link de WhatsApp: con texto si entra, sin texto si es largo, nada sin número", () => {
  expect(linkWhatsapp("5491100000000@c.us", "hola").url).toBe("https://wa.me/5491100000000?text=hola");
  expect(linkWhatsapp("5491100000000@c.us", "x".repeat(4000)).conTexto).toBe(false);
  expect(linkWhatsapp(null, "hola")).toBe(null);
});
test("zona compartida: el envío les aparece a los dos, y elegir uno lo deja solo en ese", () => {
  const r2 = armarReferencia(["Ana", "Ana", "Beto", "Beto", "Carla"].map((cadete, i) => ({ cadete, cp: "1900", latitud: -34.92 - i * 0.002, longitud: -57.95, estado: "Entregado" })));
  const a = agrupar([env()], r2);
  expect(a.grupos.map((g) => [g.cadete, g.envios[0].otro, g.envios[0].valor])).toEqual([["Ana", "Beto", AMBOS], ["Beto", "Ana", AMBOS]]);
  const b = agrupar([env()], r2, { 1: "Beto" });
  expect(b.grupos.map((g) => [g.cadete, g.envios[0].otro])).toEqual([["Beto", ""]]);
});
