import { leer, lugares, aFila, deFila } from "./agendaShared";

beforeAll(() => { jest.useFakeTimers(); jest.setSystemTime(new Date(2026, 11, 26, 10, 0)); }); // sábado
afterAll(() => jest.useRealTimers());

test.each([
  ["llamar al taller mañana 15hs", "Llamar al taller", "2026-12-27", 900, 30],
  ["reunión lunes 10:30 por 45 min", "Reunión", "2026-12-28", 630, 45],
  ["pagar seguro 5/1", "Pagar seguro", "2027-01-05", null, 30],
  ["ver a Juan el jueves a las 3 y media", "Ver a Juan", "2026-12-31", 930, 30],
  ["cena 8 de la noche", "Cena", "2026-12-26", 1200, 30],
  ["colecta de 10 a 12 hs viernes", "Colecta", "2027-01-01", 600, 120],
  ["llamar 9hs", "Llamar", "2026-12-27", 540, 30], // ya pasó hoy: mañana
  ["comprar 20 bolsas", "Comprar 20 bolsas", null, null, 30],
])("lee %s", (txt, t, d, h, m) => expect(leer(txt)).toEqual({ t, d, h, m }));

test("dos notas a la misma hora van lado a lado", () => {
  const o = lugares([{ id: "a", h: 600, m: 60 }, { id: "b", h: 630, m: 30 }, { id: "c", h: 700, m: 30 }]);
  expect(o).toEqual({ a: [0, 2], b: [1, 2], c: [0, 1] });
});

test("ida y vuelta con la base", () => {
  const n = { id: "x", t: "Hola", d: "2026-12-26", h: 600, m: 30, ok: false, o: 5.5, con: ["p"] };
  expect(deFila({ ...aFila(n), usuario: "yo" })).toEqual({ ...n, de: "yo" });
});
