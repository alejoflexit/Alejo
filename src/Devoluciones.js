import React, { useState, useEffect, useCallback, useMemo, useRef } from "react";
import { createPortal } from "react-dom";
import QRCode from "qrcode";
import jsQR from "jsqr";
import { authedFetch, getSession } from "./auth";
import { sbFetch } from "./colectasShared";
import { FX_FONT } from "./theme";
import { ESC_CSS, EscArriba, EscPastilla, EscMarco, EscAyuda, EscBarra, EscHoja, EscEtiqueta, EscGrupo, IcoAviso, IcoOk, IcoEstante as IcoEstanteEsc } from "./escanerUI";
import {
  armarCasos, resumen, ordenar, MARCAS, LIMITE_CALLE, LIMITE_DEPOSITO,
  QR_PREFIJO, codigoDeQR, agruparParaRemitos, reclamosPorCadete, mensajeReclamo, CHOFER_FICTICIO,
  progresoDelDia, metaCumplida, metaDevolver, racha, inicioSemana, trajoPorCadete, diaAR, calidadDeImagen, textoCalidad, coincideBusqueda, choferDe, tipoTxt, CAJAS_LETRA, casoDeEtiqueta, codigosDeEtiqueta, listosParaDevolver, MAX_POR_REMITO, ubicacionDe, cajaPorLetra,
  etiquetaLegible, cambiosDeEnvio, ingresosDelDia, porLugar, enReparto, estadoLD, duplicadosEnDeposito, aResolverEnDeposito, datosDuplicado, nombreClave,
} from "./devolucionesShared";

// Devoluciones — seguimiento de cancelados y cambios (logística inversa) + remitos con QR.
// Datos: tabla devoluciones (sync de LightData cada hora, workflow devoluciones.yml) + marcas del equipo
// (devoluciones_gestion) + remitos_devolucion. Al subir la foto del remito firmado, el workflow lee la
// lista de envíos del remito y los pasa a "Devuelto al cliente" en LightData.
// Reglas de etapa y días: devolucionesShared.js. Estética: la de Monitoreo (vidrio, grises, un acento).

const SUPABASE_URL = "https://svlagoosmxxcsbevkrhy.supabase.co";
const REFRESH_MS = 2 * 60 * 1000;
const BRIDGE_URL = "https://srv1801226.hstgr.cloud/bridge"; // bridge de LightData del servidor (solo /reasignar-deposito se llama directo, con sesión)

const C = {
  ink: "#f4f5fa", ink2: "#a7adc2", ink3: "#71768e",
  glass: "rgba(27,28,46,0.72)", line: "rgba(255,255,255,0.06)", soft: "rgba(255,255,255,0.05)",
  teal: "#2ee6b6", ambar: "#F5C044",
  grotesk: FX_FONT.display,
};
const card = { background: C.glass, border: `1px solid ${C.line}`, borderRadius: 14, WebkitBackdropFilter: "blur(18px)", backdropFilter: "blur(18px)" };
const num = (n) => new Intl.NumberFormat("es-AR").format(Math.round(n || 0));
const plata = (n) => (n ? "$" + num(n) : "—");
const fecha = (iso) => (iso ? new Intl.DateTimeFormat("es-AR", { timeZone: "America/Argentina/Buenos_Aires", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }).format(new Date(iso)) : "—");
const hace = (iso) => {
  if (!iso) return "nunca";
  const m = Math.round((Date.now() - Date.parse(iso)) / 60000);
  return m < 1 ? "recién" : m < 60 ? `hace ${m} min` : m < 1440 ? `hace ${Math.round(m / 60)} h` : `hace ${Math.round(m / 1440)} d`;
};
const fechaCorta = (iso) => { const d = diaAR(iso); return d ? `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(2, 4)}` : "—"; };
const yo = () => { const s = getSession(); return (s && (s.nombre || s.email)) || "equipo"; };

async function traerTodo(path) {
  const out = [];
  for (let o = 0; ; o += 1000) {
    const rows = await sbFetch(`${path}${path.includes("?") ? "&" : "?"}limit=1000&offset=${o}`);
    out.push(...rows);
    if (rows.length < 1000) return out;
  }
}
const guardarGestion = (filas) => sbFetch("devoluciones_gestion?on_conflict=did", {
  method: "POST", headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
  body: JSON.stringify(filas.map((f) => ({ ...f, actualizado_at: new Date().toISOString() }))),
});
// Registro de acciones (quién hizo qué): alimenta el progreso y la semana. Si falla, no frena el trabajo.
const registrar = (tipo, cantidad = 1, cadete = null, detalle = null) => sbFetch("devoluciones_eventos", {
  method: "POST", headers: { Prefer: "return=minimal" }, body: JSON.stringify({ tipo, cantidad, cadete, por: yo(), detalle }),
}).catch(() => {});
const pedirAccion = (accion) => authedFetch(`${SUPABASE_URL}/functions/v1/devoluciones-accion`, { method: "POST", body: JSON.stringify({ accion }) })
  .then((r) => r.json()).catch(() => ({ ok: false, motivo: "red" }));

const AYUDA = {
  calle: "Todavía no volvieron al depósito. Cancelados: el cadete no los devolvió (no están asignados a “devuelto deposito” en LightData). Cambios: el cadete ya retiró el producto al comprador y no se marcó el ingreso. Los días cuentan desde la cancelación (cambios: desde el retiro).",
  deposito: "Ya están en el depósito y falta devolvérselos al cliente. Cancelados: chofer “devuelto deposito” en LightData, o pasados a depósito acá. Cambios: pasados a depósito acá. Los días cuentan desde que ingresaron. Se cierran con un remito firmado.",
  calleVenc: `En la calle hace más de ${LIMITE_CALLE} días. Son los primeros a reclamar.`,
  depositoVenc: `En el depósito hace más de ${LIMITE_DEPOSITO} días sin devolverse al cliente.`,
  retiro: "Cambios que el cadete todavía no retiró al comprador. No suman en “En la calle” hasta que se retiran.",
  devuelto: "Ya figuran devueltos en LightData (por remito firmado o cargado a mano). Los cambios entregados siguen en estado “Entregado”, con la marca de devueltos. Caso cerrado.",
  marcados: "Tienen etiqueta: reclamado al cadete, extraviado o descartado. Extraviados y descartados no suman en los totales.",
  gestionar: "Paquetes que llegaron y no se sabe de quién son (ej. un retiro que el cadete no pudo ubicar). Se cargan con foto, quién lo trajo y una nota, y quedan acá hasta vincularlos a un envío o cerrarlos.",
  extraviados: "Envíos marcados como extraviados. No suman en los totales. Abrí cada uno para ver y agregar notas del seguimiento (reclamo a ML, al cadete, al seller…).",
};
const COL_FECHA = { calle: "Cancelados: cuándo se cancelaron. Cambios: cuándo se retiró el producto al comprador.", deposito: "Cuándo ingresó al depósito.", retiro: "Cuándo se cargó el cambio en LightData.", devuelto: "Cuándo se devolvió al cliente.", marcados: "La fecha de la etapa en la que está cada envío.", extraviados: "La fecha de la etapa en la que estaba cuando se perdió." };
const NOMBRE_ETAPA = { calle: "En la calle", deposito: "En depósito", retiro: "Cambios por retirar", devuelto: "Devueltos al cliente", marcados: "Etiquetados", extraviados: "Extraviados", gestionar: "A gestionar" };
const ESTADO_TXT = { 1: "En planta", 2: "En camino", 5: "Entregado", 6: "Nadie en domicilio", 7: "A retirar", 8: "Cancelado", 9: "Entregado 2da visita", 10: "Nadie 2da visita", 13: "No entregado", 14: "Devuelto al cliente", 15: "Rechazado", 30: "Reprogramado", 31: "Reprogramado" };
const TIPOS = [["todos", "Todo"], ["CANCELADO", "Cancelados"], ["CAMBIO", "Cambios"], ["NO_ENTREGADO", "No entregados"]];

export default function Devoluciones({ abrirEnvio = null }) {
  const [datos, setDatos] = useState(null);
  const [error, setError] = useState(null);
  const [tab, setTab] = useState("seguimiento");
  const [etapa, setEtapa] = useState("calle");
  const [tipo, setTipo] = useState("todos");
  const [soloVencidos, setSoloVencidos] = useState(false);
  const [busca, setBusca] = useState("");
  const [fCadete, setFCadete] = useState(null); // filtro por cadete (tocando su nombre en la lista); la búsqueda corre dentro
  const [fDesde, setFDesde] = useState("");
  const [fHasta, setFHasta] = useState("");
  const [orden, setOrden] = useState({ col: "auto", dir: -1 });
  const [soloSel, setSoloSel] = useState(false);
  const [abierto, setAbierto] = useState(null);
  const [sel, setSel] = useState(() => new Set());
  const [selDup, setSelDup] = useState(() => new Set()); // duplicados elegidos para el remito (id de paquetes_gestionar)
  const [aviso, setAviso] = useState(null);
  const [ocupado, setOcupado] = useState(false);
  const [armando, setArmando] = useState(null); // { libres, previa, yaEnRemito }
  const [escIngreso, setEscIngreso] = useState(false);
  const [verListos, setVerListos] = useState(false);
  const [verUbic, setVerUbic] = useState(false);
  const [verIngresos, setVerIngresos] = useState(false);
  const [cargarG, setCargarG] = useState(null); // { inicial } = abierto el alta de "A gestionar"
  const esCelu = useEsCelu();
  const [pedidoEscaner, setPedidoEscaner] = useState(0); // celu: abrir el escáner de remitos desde arriba
  const [verReclamos, setVerReclamos] = useState(false);
  const enCurso = useRef(false);

  const cargar = useCallback(async () => {
    if (enCurso.current) return;
    enCurso.current = true;
    try {
      const hace21 = new Date(Date.now() - 21 * 864e5).toISOString();
      const hace60 = new Date(Date.now() - 60 * 864e5).toISOString();
      const [dev, gest, rem, sync, diario, eventos, fallidos, ubic, gestionar] = await Promise.all([
        traerTodo("devoluciones?select=*&order=did"),
        traerTodo("devoluciones_gestion?select=*"),
        traerTodo("remitos_devolucion?select=*&order=id.desc"),
        sbFetch("devoluciones_sync?select=*&id=eq.1"),
        sbFetch("devoluciones_diario?select=*&order=fecha.desc&limit=60").catch(() => []),
        sbFetch(`devoluciones_eventos?select=*&at=gte.${hace21}&order=at.desc&limit=2000`).catch(() => []),
        sbFetch("remitos_fallidos?estado=eq.pendiente&select=*&order=at.desc&limit=100").catch(() => []),
        sbFetch("devoluciones_ubicaciones?select=cliente,codigo").catch(() => []),
        sbFetch(`paquetes_gestionar?select=*&or=(estado.eq.pendiente,creado_at.gte.${hace60})&order=creado_at.desc&limit=300`).catch(() => []),
      ]);
      setDatos({ dev, gest, rem, sync: sync[0] || null, diario, eventos, fallidos, ubic: Object.fromEntries((ubic || []).map((u) => [u.cliente, u.codigo])), gestionar: gestionar || [] });
      setError(null);
    } catch (e) { setError(String(e.message || e).slice(0, 200)); }
    finally { enCurso.current = false; }
  }, []);

  useEffect(() => {
    cargar();
    const t = setInterval(cargar, REFRESH_MS);
    const vis = () => { if (document.visibilityState === "visible") cargar(); };
    document.addEventListener("visibilitychange", vis);
    return () => { clearInterval(t); document.removeEventListener("visibilitychange", vis); };
  }, [cargar]);

  // Mientras haya un remito procesándose, mirar más seguido
  const hayProcesando = !!datos && datos.rem.some((r) => r.estado === "procesando");
  useEffect(() => {
    if (!hayProcesando) return;
    const t = setInterval(cargar, 20000);
    return () => clearInterval(t);
  }, [hayProcesando, cargar]);

  const casos = useMemo(() => (datos ? armarCasos(datos.dev, datos.gest) : []), [datos]);
  const r = useMemo(() => resumen(casos), [casos]);
  const remitoDe = useMemo(() => {
    const m = new Map();
    (datos ? datos.rem : []).filter((x) => ["emitido", "por_confirmar", "procesando", "error"].includes(x.estado))
      .forEach((x) => (x.dids || []).forEach((d) => m.set(Number(d), x)));
    return m;
  }, [datos]);

  const arDids = useMemo(() => new Set(aResolverEnDeposito(datos ? datos.gestionar : []).map((d) => Number(d.did))), [datos]);
  const lista = useMemo(() => {
    const q = busca.trim();
    return casos.filter((c) => {
      if (soloSel) return sel.has(c.did); // "Ver seleccionados" muestra todo lo elegido, de cualquier etapa
      if (c.etapa === "deposito" && arDids.has(Number(c.did))) return false; // está "A resolver": se ve en ese bloque
      if (fCadete && (c.cadete || "") !== fCadete && (choferDe(c) || {}).nombre !== fCadete) return false;
      if (etapa === "extraviados" ? c.marca !== "extraviado" : etapa === "marcados" ? !c.marca : c.etapa !== etapa || (c.cerrado && etapa !== "devuelto")) return false;
      if (tipo !== "todos" && c.tipo !== tipo) return false;
      if (soloSel) return sel.has(c.did);
      if (soloVencidos && !c.vencido) return false;
      if (fDesde || fHasta) {
        const d = diaAR(c.desde);
        if (!d || (fDesde && d < fDesde) || (fHasta && d > fHasta)) return false;
      }
      return !q || coincideBusqueda(c, q);
    }).sort(orden.col === "auto" ? ordenar : (a, b) => {
      const k = { fecha: (x) => x.desde || "", valor: (x) => Number(x.valor) || 0, dias: (x) => x.dias ?? -1, cliente: (x) => (x.cliente || "").toLowerCase(), cadete: (x) => (x.cadete || "").toLowerCase() }[orden.col];
      const va = k(a), vb = k(b);
      return (va < vb ? -1 : va > vb ? 1 : 0) * orden.dir;
    });
  }, [casos, etapa, tipo, soloVencidos, busca, fCadete, fDesde, fHasta, orden, soloSel, sel, arDids]);

  // Duplicados: están físicamente en el cuartito (caja B) hasta devolverlos al seller → se ven en En depósito
  const dupsDeposito = useMemo(() => {
    if (etapa !== "deposito" || !datos || (tipo !== "todos" && tipo !== "DUPLICADO") || soloSel || soloVencidos) return [];
    const q = busca.trim().toLowerCase();
    return duplicadosEnDeposito(datos.gestionar).filter((d) => !q || [d.cliente, d.direccion, d.did, d.cadete].some((x) => String(x || "").toLowerCase().includes(q)));
  }, [datos, etapa, tipo, busca, soloSel, soloVencidos]);
  const resolverDeposito = useMemo(() => {
    if (etapa !== "deposito" || !datos || (tipo !== "todos" && tipo !== "RESOLVER") || soloSel || soloVencidos) return [];
    const q = busca.trim().toLowerCase();
    return aResolverEnDeposito(datos.gestionar).filter((d) => !q || [d.cliente, d.direccion, d.did, d.cadete].some((x) => String(x || "").toLowerCase().includes(q)));
  }, [datos, etapa, tipo, busca, soloSel, soloVencidos]);
  async function dupDevuelto(d) {
    try {
      await sbFetch(`paquetes_gestionar?id=eq.${d.id}`, { method: "PATCH", body: JSON.stringify({ estado: "resuelto", resolucion: "Duplicado devuelto al seller", resuelto_por: yo(), resuelto_at: new Date().toISOString() }) });
      toast(`${d.cliente}: duplicado devuelto`); cargar();
    } catch (e) { toast("No se pudo guardar: " + String(e.message || e).slice(0, 60)); }
  }

  // La búsqueda es por etapa: si lo que se busca está en otra, avisarlo (ej. un cambio que pasó de "por retirar" a "en la calle")
  const enOtras = useMemo(() => {
    const q = busca.trim();
    if (q.length < 3) return [];
    const m = new Map();
    for (const c of casos) {
      if (!coincideBusqueda(c, q)) continue;
      const e = c.marca === "extraviado" ? "extraviados" : c.cerrado && c.etapa !== "devuelto" ? "marcados" : c.etapa;
      if (e === etapa) continue;
      m.set(e, (m.get(e) || 0) + 1);
    }
    return [...m.entries()];
  }, [casos, busca, etapa]);

  const abrirAlLlegar = useRef(null);
  // La selección se mantiene al cambiar de etapa (ej. elegir en depósito y en la calle, y actuar sobre todo junto)
  useEffect(() => { setSoloSel(false); setAbierto(abrirAlLlegar.current); abrirAlLlegar.current = null; }, [etapa, tab]);

  // Llegada desde Buscar envío: abrir ese envío en su etapa (o, si ya se devolvió, la carpeta con su remito firmado)
  const [abrirRemito, setAbrirRemito] = useState(null);
  useEffect(() => {
    if (!casos.length) return;
    let did = null, rem = null;
    try { did = sessionStorage.getItem("fx_dev_buscar"); sessionStorage.removeItem("fx_dev_buscar"); rem = sessionStorage.getItem("fx_dev_remito"); sessionStorage.removeItem("fx_dev_remito"); } catch {}
    if (rem) { setTab("remitos"); setAbrirRemito(rem); return; }
    const c = did && casos.find((x) => String(x.did) === String(did));
    if (!c) return;
    setTab("seguimiento"); setTipo("todos"); setSoloVencidos(false); setFDesde(""); setFHasta("");
    const nueva = c.cerrado && c.etapa !== "devuelto" ? "marcados" : c.etapa;
    setBusca(String(c.did));
    if (nueva === etapa) setAbierto(c.did); else { abrirAlLlegar.current = c.did; setEtapa(nueva); }
  }, [casos]); // eslint-disable-line react-hooks/exhaustive-deps
  const toast = (t) => { setAviso(t); setTimeout(() => setAviso((a) => (a === t ? null : a)), 4500); };

  const irA = (e, vencidos = false) => { setTab("seguimiento"); setEtapa(e); setSoloVencidos(vencidos); };
  // La selección sobrevive a la búsqueda: se arma el remito buscando envío por envío
  const seleccionados = casos.filter((c) => sel.has(c.did));

  async function marcarIngreso(cs, deshacer = false) {
    setOcupado(true);
    try {
      await guardarGestion(cs.map((c) => ({ did: c.did, ingreso_deposito_at: deshacer ? null : new Date().toISOString(), ingreso_por: deshacer ? null : yo() })));
      if (!deshacer) { registrar("ingreso", cs.length, null, { dids: cs.map((c) => c.did) }); cs.forEach((c) => { reasignarYa(c.did); if (esPropio(c.cliente)) cerrarPropio(c.did, c.cliente); }); } // LightData: se reasigna a "devuelto deposito"
      toast(deshacer ? "Volvió a “en la calle”" : `${cs.length} envío${cs.length > 1 ? "s" : ""} pasado${cs.length > 1 ? "s" : ""} a depósito`);
      setSel(new Set()); await cargar();
    } catch (e) { toast("No se pudo guardar: " + String(e.message).slice(0, 80)); }
    setOcupado(false);
  }
  // Pedir a LightData que le saque el envío al cadete apenas se ingresa (18/11/2026, audios de Sol: el cadete
  // seguía viéndolo asignado porque el sync recién salía al cerrar el escáner o en la corrida de cada hora).
  // Se agrupan los escaneos seguidos: sale 20 s después del último. La función limita a 1 cada 3 min; si
  // contesta "reciente", se reintenta cuando se habilita. Después se recarga para mostrar el ✓ de LightData.
  const syncTimer = useRef(null);
  const pedirSyncPronto = useCallback((espera = 20000) => {
    clearTimeout(syncTimer.current);
    syncTimer.current = setTimeout(async () => {
      const r = await pedirAccion("sync");
      if (r && r.motivo === "reciente") { pedirSyncPronto(Math.max(20, (3 - (r.minutos || 0)) * 60 + 15) * 1000); return; }
      [100000, 170000, 260000].forEach((ms) => setTimeout(() => cargar(), ms));
    }, espera);
  }, [cargar]);
  useEffect(() => () => clearTimeout(syncTimer.current), []);
  // Lo que se cambia a mano en LightData solo entra con una lectura nueva, y la de cada hora de GitHub se saltea seguido:
  // con la pantalla abierta, si la última lectura tiene más de 15 min, se pide otra.
  const ultimaLectura = datos && datos.sync && datos.sync.ultima_at;
  useEffect(() => {
    if (!ultimaLectura) return undefined;
    const t = setTimeout(() => { if (!document.hidden) pedirSyncPronto(0); }, Math.max(2000, Date.parse(ultimaLectura) + 15 * 60e3 - Date.now()));
    return () => clearTimeout(t);
  }, [ultimaLectura, pedirSyncPronto]);
  // Camino rápido (18/11/2026): el bridge del servidor ya está logueado en LightData y reasigna en 1-2 s.
  // Se juntan los escaneos de 1,5 s. Lo que el bridge no pueda pasar cae al workflow de GitHub (pedirSyncPronto).
  const colaReasig = useRef(new Set());
  const reasigTimer = useRef(null);
  const reasignarYa = useCallback((did) => {
    colaReasig.current.add(Number(did));
    clearTimeout(reasigTimer.current);
    reasigTimer.current = setTimeout(async () => {
      const dids = [...colaReasig.current].slice(0, 20);
      dids.forEach((d) => colaReasig.current.delete(d));
      if (colaReasig.current.size) reasignarYa([...colaReasig.current][0]); // si quedaron más de 20
      let r = null;
      // Directo al bridge con la sesión del usuario: el bridge valida el token con Supabase y que el envío esté ingresado
      try { r = await authedFetch(`${BRIDGE_URL}/reasignar-deposito?dids=${dids.join(",")}`, { headers: { "Content-Type": "text/plain" } }).then((x) => (x.ok ? x.json() : null)); } catch { r = null; }
      const ok = new Set(((r && r.ok) || []).map(Number));
      if (ok.size) {
        const at = new Date().toISOString();
        setDatos((d) => d && ({ ...d, gest: d.gest.map((g) => (ok.has(Number(g.did)) ? { ...g, ld_reasignado_at: at, ld_reasignado_error: null } : g)) }));
        setTimeout(() => cargar(), 1500);
      }
      if (!r || (!r.nada && dids.some((d) => !ok.has(d)))) pedirSyncPronto(); // respaldo: el workflow de GitHub
    }, 1500);
  }, [pedirSyncPronto, cargar]);
  useEffect(() => () => clearTimeout(reasigTimer.current), []);
  // Sellers que operan desde el depósito (lugar DEP): al ingresar, remito interno ya confirmado → el workflow
  // lo pasa a "Devuelto al cliente" en LightData. Se juntan 4 s por seller para no hacer un remito por paquete.
  const esPropio = (cliente) => { const u = ubicacionDe(cliente, (datos && datos.ubic) || {}); return u.propia && u.codigo === LUGAR_PROPIO; };
  const colaPropios = useRef(new Map());
  const propiosTimer = useRef(null);
  const cerrarPropio = useCallback((did, cliente) => {
    const m = colaPropios.current;
    if (!m.has(cliente)) m.set(cliente, new Set());
    m.get(cliente).add(Number(did));
    clearTimeout(propiosTimer.current);
    propiosTimer.current = setTimeout(async () => {
      const grupos = [...colaPropios.current.entries()];
      colaPropios.current = new Map();
      const ahora = new Date().toISOString();
      for (const [cli, set] of grupos) {
        const dids = [...set];
        const base = { cliente: cli, dids, creado_por: yo(), chofer: "Stock propio (depósito)" };
        try {
          try { await sbFetch("remitos_devolucion", { method: "POST", headers: { Prefer: "return=minimal" }, body: JSON.stringify({ ...base, estado: "procesando", confirmado_por: yo(), confirmado_at: ahora }) }); }
          catch {
            const [row] = await sbFetch("remitos_devolucion", { method: "POST", body: JSON.stringify(base) });
            await sbFetch(`remitos_devolucion?id=eq.${row.id}`, { method: "PATCH", body: JSON.stringify({ estado: "procesando", confirmado_por: yo(), confirmado_at: ahora }) });
          }
          registrar("cierre_propio", dids.length, null, { cliente: cli, dids });
        } catch (e) { toast(`${cli}: no se pudo cerrar solo (${String(e.message || e).slice(0, 50)}). Armá el remito a mano.`); }
      }
      pedirAccion("procesar").catch(() => {});
      setTimeout(() => cargar(), 2000);
    }, 4000);
  }, [cargar]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => clearTimeout(propiosTimer.current), []);
  const ubic = (datos && datos.ubic) || {};
  async function guardarUbicacion(cliente, codigo) {
    try {
      if (codigo) await sbFetch("devoluciones_ubicaciones?on_conflict=cliente", { method: "POST", headers: { Prefer: "resolution=merge-duplicates,return=minimal" }, body: JSON.stringify({ cliente, codigo, actualizado_por: yo(), actualizado_at: new Date().toISOString() }) });
      else await sbFetch(`devoluciones_ubicaciones?cliente=eq.${encodeURIComponent(cliente)}`, { method: "DELETE", headers: { Prefer: "return=minimal" } });
      // Verificación (19/11/2026, "a Tiago no se le guarda"): releer lo que quedó en la base
      const [fila] = await sbFetch(`devoluciones_ubicaciones?cliente=eq.${encodeURIComponent(cliente)}&select=codigo`);
      if ((fila ? fila.codigo : "") !== (codigo || "")) throw new Error(`la base quedó con "${fila ? fila.codigo : "Automático"}"`);
      setDatos((d) => { const u = { ...(d.ubic || {}) }; if (codigo) u[cliente] = codigo; else delete u[cliente]; return { ...d, ubic: u }; });
      return { ok: true };
    } catch (e) {
      const msg = String(e.message || e).replace(/\s+/g, " ").slice(0, 140);
      toast("No se pudo guardar la ubicación: " + msg.slice(0, 60));
      return { ok: false, error: msg };
    }
  }
  async function agregarNota(c, texto) {
    const t = String(texto || "").trim();
    if (!t) return false;
    try {
      const fresco = (await sbFetch(`devoluciones_gestion?did=eq.${c.did}&select=notas`))[0];
      const previas = (fresco && Array.isArray(fresco.notas)) ? fresco.notas : (c.notas || []);
      await guardarGestion([{ did: c.did, notas: [...previas, { texto: t, por: yo(), at: new Date().toISOString() }] }]);
      registrar("nota", 1, null, { did: c.did });
      await cargar();
      return true;
    } catch (e) { toast("No se pudo guardar la nota: " + String(e.message || e).slice(0, 60)); return false; }
  }
  // El seller se lo llevó sin remito firmado: remito interno ya confirmado (mismo camino que "Stock propio") → el
  // workflow lo marca devuelto en LightData. El motivo queda en las notas del envío, con quién y cuándo.
  async function devolverSinRemito(c, motivo) {
    const m = String(motivo || "").trim();
    if (!m) return false;
    try {
      const abiertos = await sbFetch(`remitos_devolucion?dids=cs.{${Number(c.did)}}&estado=in.(emitido,por_confirmar,procesando,error)&select=codigo`);
      if (abiertos.length) { toast(`Ya está en el remito ${abiertos[0].codigo}: cerralo desde ahí`); await cargar(); return false; }
      const [row] = await sbFetch("remitos_devolucion", { method: "POST", body: JSON.stringify({ cliente: c.cliente, dids: [Number(c.did)], creado_por: yo(), chofer: "Sin remito firmado" }) });
      await sbFetch(`remitos_devolucion?id=eq.${row.id}`, { method: "PATCH", body: JSON.stringify({ estado: "procesando", confirmado_por: yo(), confirmado_at: new Date().toISOString() }) });
    } catch (e) { toast("No se pudo marcar devuelto: " + String(e.message || e).slice(0, 60)); return false; }
    await agregarNota(c, `Devuelto sin remito firmado: ${m}`);
    const p = await pedirAccion("procesar").catch(() => null);
    toast(p && p.ok ? "Se marca devuelto en LightData en 1–3 minutos" : "Quedó guardado: se marca en LightData en la próxima corrida");
    [2000, 100000, 180000].forEach((ms) => setTimeout(() => cargar(), ms));
    return true;
  }
  // Lugar de un paquete: el que se le puso a mano (ej. P2 por grande) o el de su seller
  const ingresosHoy = useMemo(() => ingresosDelDia(casos, hoyAR(), ubic).length, [casos, ubic]);
  const lugarDe = (c) => c.ubicacion_manual || ubicacionDe(c.cliente, ubic).codigo;
  // Plano del cuartito (29/10): estanterías A, C y E de 4 pisos; B y D una caja cada uno (B = problemas); M voluminosos
  const codigosLugar = useMemo(() => [...new Set([...LUGARES, LUGAR_AR, ...Object.values(ubic)])].sort(), [ubic]);
  async function cambiarLugar(did, codigo) {
    if (codigo === LUGAR_AR) return pasarAResolver(did);
    try {
      await guardarGestion([{ did, ubicacion: codigo || null }]);
      setDatos((d) => ({ ...d, gest: d.gest.some((g) => Number(g.did) === Number(did)) ? d.gest.map((g) => (Number(g.did) === Number(did) ? { ...g, ubicacion: codigo || null } : g)) : [...d.gest, { did, ubicacion: codigo || null }] }));
    } catch (e) { toast("No se pudo cambiar el lugar: " + String(e.message || e).slice(0, 60)); }
  }
  // Escaneo de un envío que no es cancelado ni cambio (ej. "nadie en domicilio" varias veces): se busca en el
  // buscador de envíos y se ingresa igual; la sincronización lo agrega como "No entregado" y lo pasa a
  // "devuelto deposito" en LightData.
  async function ingresoOtro(texto, { forzar = false } = {}) {
    try {
      const cods = codigosDeEtiqueta(texto).filter((x) => /^[\w-]{4,}$/.test(x)).slice(0, 6);
      if (!cods.length) return null;
      const lista = cods.map((x) => encodeURIComponent(x)).join(",");
      const rows = await sbFetch(`envios_busqueda?or=(tracking.in.(${lista}),id_venta_ml.in.(${lista}),id_interno.in.(${lista}))&select=id_interno,razon_social,direccion,estado,cadete,id_venta_ml&limit=1`);
      const e = rows && rows[0];
      if (!e) return null;
      const did = Number(e.id_interno);
      // Etiqueta de un envío que ya se entregó: es el paquete de un cambio → buscar el cambio abierto de esa venta / comprador
      if (/entregad/i.test(e.estado || "")) {
        const cand = cambiosDeEnvio(casos, e);
        return { entregado: true, did, cliente: e.razon_social, direccion: e.direccion, candidatos: cand.slice(0, 3), flojo: !!cand.flojo };
      }
      const g = (datos.gest || []).find((x) => Number(x.did) === did);
      if (g && g.ingreso_deposito_at) return { ya: true, did, cliente: e.razon_social, direccion: e.direccion };
      // Freno (18/11/2026): si el envío sigue en reparto con un cadete, puede ser un DUPLICADO (el seller despachó
      // dos paquetes con la misma etiqueta). Ingresarlo lo pasaría a "devuelto deposito" en LightData y le sacaría
      // al cadete el envío que todavía tiene que entregar. Se pregunta antes.
      if (!forzar && enReparto(e)) return { enReparto: true, did, cliente: e.razon_social, direccion: e.direccion, estado: e.estado, cadete: e.cadete };
      // Envío abierto (ni cancelado ni cambio) que volvió sin entregar (19/11/2026): no es una devolución todavía,
      // se pregunta si va "A resolver" (consultar al seller) o se devuelve directo.
      if (!forzar) return { abierto: true, did, cliente: e.razon_social, direccion: e.direccion, estado: e.estado, cadete: e.cadete };
      await guardarGestion([{ did, ingreso_deposito_at: new Date().toISOString(), ingreso_por: yo() }]);
      setDatos((d) => ({ ...d, gest: [...d.gest.filter((x) => Number(x.did) !== did), { ...(g || {}), did, ingreso_deposito_at: new Date().toISOString(), ingreso_por: yo() }] }));
      registrar("ingreso", 1, null, { dids: [did], via: "escaner", no_entregado: true });
      reasignarYa(did);
      if (esPropio(e.razon_social)) cerrarPropio(did, e.razon_social);
      return { ok: true, did, cliente: e.razon_social, direccion: e.direccion, estado: e.estado };
    } catch { return null; }
  }
  // A resolver: queda en el depósito esperando la respuesta del seller. En LightData pasa al chofer de
  // reprogramar "Quedo en el Deposito" (se lo saca al cadete) vía el bridge.
  async function cargarAResolver(o) {
    try {
      const dir = o.direccion ? ` · ${String(o.direccion).split(/\s\/\s|Referencia/)[0].trim()}` : "";
      const nota = `A RESOLVER envío #${o.did} (${o.cliente || "seller"}${dir}). ${o.estado || "No entregado"}.`;
      await sbFetch("paquetes_gestionar", { method: "POST", headers: { Prefer: "return=minimal" }, body: JSON.stringify({ creado_por: yo(), cadete: o.cadete || null, nota, fotos: [], did: o.did }) });
      registrar("a_resolver", 1, o.cadete || null, { did: o.did });
      let r = null;
      try { r = await authedFetch(`${BRIDGE_URL}/reasignar-deposito?dids=${o.did}&a=quedo`, { headers: { "Content-Type": "text/plain" } }).then((x) => (x.ok ? x.json() : null)); } catch { r = null; }
      const okLD = !!(r && (r.ok || []).map(Number).includes(Number(o.did)));
      setTimeout(() => cargar(), 1500);
      return { ok: true, okLD };
    } catch { return { ok: false }; }
  }
  // Paquete que ya está en el depósito (cancelado, cambio, no entregado) → "A resolver"
  async function pasarAResolver(did) {
    if (arDids.has(Number(did))) { toast(`#${did} ya está a resolver`); return; }
    const c = casos.find((x) => Number(x.did) === Number(did)) || {};
    try {
      // ld_reasignado_at null: si después se devuelve, el bridge lo vuelve a pasar a "devuelto deposito"
      await guardarGestion([{ did: Number(did), ubicacion: LUGAR_AR, ld_reasignado_at: null }]);
      const r = await cargarAResolver({ did: Number(did), cliente: c.cliente, direccion: c.direccion, estado: c.tipo ? tipoTxt(c.tipo) : "No entregado", cadete: c.cadete });
      toast(r && r.ok ? (r.okLD ? `#${did}: a resolver (AR). En LightData quedó en “Quedo en el Deposito”.` : `#${did}: a resolver (AR). ⚠ LightData no se actualizó: pasalo a mano a “Quedo en el Deposito”.`) : "No se pudo pasar a resolver");
    } catch (e) { toast("No se pudo pasar a resolver: " + String(e.message || e).slice(0, 60)); }
  }
  async function aResolverDecidir(d, accion) {
    try {
      if (accion === "consultar") {
        const msg = `Hola! Te escribimos de Flexit por el envío #${d.did}${d.direccion ? ` a ${d.direccion}` : ""}: no se pudo entregar (${d.motivo.replace(/\.$/, "")}). ¿Lo volvemos a mandar o te lo devolvemos?`;
        window.open(`https://wa.me/?text=${encodeURIComponent(msg)}`, "_blank");
        await sbFetch(`paquetes_gestionar?id=eq.${d.id}`, { method: "PATCH", body: JSON.stringify({ notas: [...(d.notas || []), { texto: "Consultado al seller por WhatsApp", por: yo(), at: new Date().toISOString() }] }) });
      } else if (accion === "sale") {
        if (casos.some((x) => Number(x.did) === Number(d.did))) await guardarGestion([{ did: Number(d.did), ubicacion: null }]);
        await sbFetch(`paquetes_gestionar?id=eq.${d.id}`, { method: "PATCH", body: JSON.stringify({ estado: "resuelto", resolucion: "Vuelve a salir (queda en 'Quedo en el Deposito' para asignar)", resuelto_por: yo(), resuelto_at: new Date().toISOString() }) });
        toast(`#${d.did}: vuelve a salir. En LightData está en “Quedo en el Deposito” para asignarlo.`);
      } else if (accion === "devolver") {
        const r = await ingresoOtro(String(d.did), { forzar: true });
        if (!r || !(r.ok || r.ya)) { toast("No se pudo pasar a devolución. Probá de nuevo."); return; }
        if (r.ya) { await guardarGestion([{ did: Number(d.did), ubicacion: null }]); reasignarYa(d.did); } // ya estaba ingresado: vuelve a "devuelto deposito"
        await sbFetch(`paquetes_gestionar?id=eq.${d.id}`, { method: "PATCH", body: JSON.stringify({ estado: "resuelto", resolucion: "Se devuelve al seller", resuelto_por: yo(), resuelto_at: new Date().toISOString() }) });
        toast(`#${d.did}: pasa a devolución (${ubicacionDe(d.cliente, ubic).codigo}).`);
      }
      cargar();
    } catch (e) { toast("No se pudo guardar: " + String(e.message || e).slice(0, 60)); }
  }
  // Paquete duplicado: va a "A gestionar" (caja B) sin tocar LightData; el envío sigue con su cadete.
  async function cargarDuplicado(o) {
    try {
      const nota = `DUPLICADO del envío #${o.did} (${o.cliente || "seller"}${o.direccion ? ` · ${String(o.direccion).split(/\s\/\s|Referencia/)[0]}` : ""}). ${o.entregado ? "El original figura entregado" : `El original sigue en reparto${o.cadete ? ` con ${o.cadete}` : ""}`}. Devolver al seller.`;
      await sbFetch("paquetes_gestionar", { method: "POST", headers: { Prefer: "return=minimal" }, body: JSON.stringify({ creado_por: yo(), cadete: o.cadete || null, nota, fotos: [], did: o.did }) });
      registrar("duplicado", 1, o.cadete || null, { did: o.did });
      return true;
    } catch { return false; }
  }
  async function ingresoEscaneado(c, como = "") {
    try {
      const at = new Date().toISOString();
      await guardarGestion([{ did: c.did, ingreso_deposito_at: at, ingreso_por: yo(), ...(como ? { notas: [...(c.notas || []), { texto: `Ingresó escaneando ${como}`, por: yo(), at }] } : {}) }]);
      registrar("ingreso", 1, null, { dids: [c.did], via: "escaner", ...(como ? { localizado: como } : {}) });
      reasignarYa(c.did);
      if (esPropio(c.cliente)) cerrarPropio(c.did, c.cliente);
      return true;
    } catch { return false; }
  }
  async function etiquetar(cs, marca, nota) {
    setOcupado(true);
    try {
      const at = new Date().toISOString();
      await guardarGestion(cs.map((c) => ({ did: c.did, marca: marca || null, marca_nota: marca ? nota || null : null, marca_por: marca ? yo() : null, marca_at: marca ? at : null,
        notas: [...(c.notas || []), { texto: marca ? `Marcado “${MARCAS[marca]}”${nota ? `: ${nota}` : ""}` : `Se quitó la etiqueta “${MARCAS[c.marca] || ""}”`, por: yo(), at }] })));
      if (marca) registrar("etiqueta", cs.length, null, { marca, dids: cs.map((c) => c.did) });
      toast(marca ? `Etiquetado: ${MARCAS[marca]}` : "Etiqueta quitada");
      setSel(new Set()); await cargar();
    } catch (e) { toast("No se pudo guardar: " + String(e.message).slice(0, 80)); }
    setOcupado(false);
  }
  // Copia el mensaje para WhatsApp y deja registro: último reclamo + etiqueta "Reclamado" (si no tenía otra)
  async function reclamar(cadete, cs, via = "copiar") {
    const texto = mensajeReclamo(cadete, cs);
    if (via === "wa") window.open(`https://wa.me/?text=${encodeURIComponent(texto)}`, "_blank", "noopener"); // en el clic, si no el navegador la bloquea
    else {
      try { await navigator.clipboard.writeText(texto); }
      catch { const t = document.createElement("textarea"); t.value = texto; document.body.appendChild(t); t.select(); document.execCommand("copy"); t.remove(); }
    }
    const ahora = new Date().toISOString();
    try {
      await guardarGestion(cs.map((c) => ({
        did: c.did, reclamo_at: ahora, reclamo_por: yo(),
        marca: c.marca || "reclamado", marca_por: c.marca ? c.marca_por || null : yo(), marca_at: c.marca ? c.marca_at : ahora, marca_nota: c.marca_nota || null,
      })));
      registrar("reclamo", cs.length, cadete, { dids: cs.map((c) => c.did) });
      await cargar();
    } catch { /* el mensaje ya se copió; el registro se reintenta la próxima vez */ }
    toast(via === "wa" ? `Reclamo a ${cadete.split(" ")[0]} registrado` : `Mensaje copiado. Pegalo en el WhatsApp de ${cadete.split(" ")[0]}.`);
  }
  // Duplicados en el remito (20/11/2026): van como filas "Duplicado" del remito de su seller, pero NO entran en
  // dids (al firmarse, el workflow pasaría el envío ORIGINAL —ya entregado— a "Devuelto al cliente").
  // Quedan atados al remito en sus notas y se cierran solos cuando el remito vuelve firmado.
  const dupsElegidos = () => duplicadosEnDeposito(datos ? datos.gestionar : []).filter((d) => selDup.has(d.id) && !remitoAbiertoDe(d.remito));
  function remitoAbiertoDe(codigo) { if (!codigo) return null; const r = (datos ? datos.rem : []).find((x) => x.codigo === codigo); return r && r.estado !== "anulado" ? r : null; }
  function armarRemitos(cs, dups = dupsElegidos()) {
    const libres = cs.filter((c) => !remitoDe.has(c.did));
    const nombres = new Map(libres.map((c) => [nombreClave(c.cliente), c.cliente]));
    const virtuales = dups.map((d) => ({ did: d.did, cliente: nombres.get(nombreClave(d.cliente)) || d.cliente, tipo: "DUPLICADO", direccion: d.direccion, ml_venta_id: null, tracking: `#${d.did} (duplicado)`, dup: d }));
    if (!libres.length && !virtuales.length) { toast("Esos envíos ya están en un remito abierto"); return; }
    const todos = [...libres, ...virtuales];
    setArmando({ libres: todos, previa: agruparParaRemitos(todos), yaEnRemito: cs.length - libres.length });
  }
  async function confirmarArmado(chofer) {
    const { libres } = armando;
    setArmando(null);
    // La ventana se abre YA, en el clic: si se abre después de guardar, el navegador la bloquea
    const w = window.open("", "_blank");
    if (w) w.document.write("<p style='font-family:sans-serif;padding:24px'>Armando remito…</p>");
    setOcupado(true);
    try {
      const grupos = agruparParaRemitos(libres);
      const creados = [];
      for (const g of grupos) {
        const reales = g.casos.filter((c) => !c.dup);
        const [row] = await sbFetch("remitos_devolucion", { method: "POST", body: JSON.stringify({ cliente: g.cliente, dids: reales.map((c) => c.did), creado_por: yo(), chofer: chofer || null }) });
        for (const c of g.casos.filter((x) => x.dup)) {
          await sbFetch(`paquetes_gestionar?id=eq.${c.dup.id}`, { method: "PATCH", body: JSON.stringify({ notas: [...(c.dup.notas || []), { texto: `En remito ${row.codigo}`, remito: row.codigo, por: yo(), at: new Date().toISOString() }] }) });
        }
        creados.push({ ...row, casos: g.casos, ubicacion: ubicacionDe(g.cliente, ubic).codigo });
      }
      registrar("remito_armado", creados.length, null, { codigos: creados.map((x) => x.codigo), envios: libres.length, chofer: chofer || null });
      await imprimirRemitos(creados, w);
      toast(`${creados.length} remito${creados.length > 1 ? "s" : ""} generado${creados.length > 1 ? "s" : ""} (uno por cliente). También quedan en la pestaña Remitos.`);
      setSel(new Set()); setSelDup(new Set()); await cargar();
    } catch (e) { if (w) w.close(); toast("No se pudo armar el remito: " + String(e.message).slice(0, 100)); }
    setOcupado(false);
  }
  const choferes = useMemo(() => [...new Set(casos.map((c) => c.cadete).filter((n) => n && !CHOFER_FICTICIO.test(n)))].sort((a, b) => a.localeCompare(b)), [casos]);
  const casosDeRemito = (rem) => {
    const m = new Map(casos.map((c) => [Number(c.did), c]));
    const dups = (datos ? datos.gestionar : []).map(datosDuplicado).filter((d) => d && d.remito === rem.codigo)
      .map((d) => ({ did: d.did, cliente: d.cliente, tipo: "DUPLICADO", direccion: d.direccion, tracking: `#${d.did} (duplicado)`, dup: d }));
    return [...(rem.dids || []).map((d) => m.get(Number(d)) || { did: d }), ...dups];
  };
  // Cuando el remito vuelve firmado (devuelto), sus duplicados se cierran solos
  useEffect(() => {
    if (!datos) return;
    const listos = duplicadosEnDeposito(datos.gestionar).filter((d) => d.remito && (datos.rem || []).some((r) => r.codigo === d.remito && r.estado === "devuelto"));
    if (!listos.length) return;
    Promise.all(listos.map((d) => sbFetch(`paquetes_gestionar?id=eq.${d.id}`, { method: "PATCH", body: JSON.stringify({ estado: "resuelto", resolucion: `Duplicado devuelto al seller (remito ${d.remito})`, resuelto_por: "remito firmado", resuelto_at: new Date().toISOString() }) }).catch(() => null)))
      .then(() => cargar());
  }, [datos]); // eslint-disable-line react-hooks/exhaustive-deps

  async function actualizar() {
    const j = await pedirAccion("sync");
    toast(j.ok ? "Pedido enviado: LightData se relee en 1–2 minutos" : j.motivo === "reciente" ? "Ya se pidió hace un momento, esperá un par de minutos" : "No se pudo pedir la actualización");
  }

  if (!datos && !error) return <div style={{ padding: 24, color: C.ink3 }}>Cargando devoluciones…</div>;
  if (!datos && error) return <div style={{ padding: 24, color: C.ink2 }}>No se pudieron leer las devoluciones. {error}</div>;

  const sync = datos.sync || {};
  return (
    <div className="dv-raiz" style={{ display: "flex", flexDirection: "column", gap: 16, color: C.ink, paddingBottom: 24 }}>
      <style>{CSS}</style>

      <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
        <div className="dv-seg">
          <button className={tab === "seguimiento" ? "on" : ""} onClick={() => setTab("seguimiento")}>Seguimiento</button>
          <button className={tab === "remitos" ? "on" : ""} onClick={() => setTab("remitos")}>Remitos{hayProcesando ? " ·" : ""}</button>
        </div>
        <div style={{ flex: 1 }} />
        <span style={{ fontSize: 12, color: C.ink3 }}>
          <span className="dv-dot" style={{ background: sync.ok === false ? C.ambar : C.teal }} />
          LightData {hace(sync.ultima_at)}{sync.ok === false ? " · falló la última lectura" : ""}
        </span>
        {!esCelu && <button className="dv-btn" onClick={actualizar}>Pedir actualización</button>}
      </div>

      {esCelu && (() => {
        const pc = datos.rem.filter((x) => x.estado === "por_confirmar").length;
        return (
          <div className="dv-celu">
            <button className="dv-celu-btn" onClick={() => setEscIngreso(true)}>
              <IcoScan size={26} /><span><b>Escanear ingreso</b><small>Paquetes que entran al depósito</small></span>
            </button>
            <button className="dv-celu-btn" onClick={() => { setTab("remitos"); setPedidoEscaner((n) => n + 1); }}>
              <IcoCamara size={26} /><span><b>Remitos firmados</b><small>Sacarles foto</small></span>
            </button>
            <button className="dv-celu-btn" onClick={() => setCargarG({ inicial: "" })}>
              <IcoCamara size={26} /><span><b>Cargar a gestionar</b><small>Paquete que no se sabe de quién es</small></span>
            </button>
            {/* 19/11/2026: también en la vista angosta (celu, o pantalla dividida Devoluciones | Arribos de Tiago) */}
            <button className="dv-celu-btn" onClick={() => setVerIngresos(true)}>
              <IcoReloj size={26} /><span><b>Ingresos de hoy · {num(ingresosHoy)}</b><small>Qué entró y dónde quedó cada paquete</small></span>
            </button>
            <button className="dv-celu-btn" onClick={() => setVerUbic(true)}>
              <IcoEstante size={26} /><span><b>Ubicaciones</b><small>Qué estante tiene cada seller</small></span>
            </button>
            {pc > 0 && <button className="dv-celu-pc" onClick={() => setTab("remitos")}>{pc} remito{pc > 1 ? "s" : ""} por confirmar →</button>}
          </div>
        );
      })()}

      {!esCelu && <Progreso casos={casos} r={r} diario={datos.diario || []} eventos={datos.eventos || []} remitos={datos.rem}
        onReclamar={() => setVerReclamos(true)} onDevolver={() => irA("deposito", true)} />}

      {/* Celu: resumen compacto (la vista completa es para la compu) */}
      {esCelu ? (tab === "remitos" ? null :
        <div className="dv-celu-stats">
          {[["calle", "En la calle", r.calle, r.calleVencidos, `con +${LIMITE_CALLE} días`], ["deposito", "En depósito", r.deposito, r.depositoVencidos, `con +${LIMITE_DEPOSITO} días`], ["retiro", "Por retirar", r.retiro], ["devuelto", "Devueltos", r.devueltos], ["extraviados", "Extraviados", casos.filter((c) => c.marca === "extraviado").length], ["gestionar", "A gestionar", (datos.gestionar || []).filter((x) => x.estado === "pendiente").length]].map(([id, n, v, venc, lv]) => (
            <button key={id} className={"dv-celu-stat" + (tab === "seguimiento" && etapa === id ? " on" : "")} onClick={() => irA(id)}>
              <span>{n}</span><b>{num(v)}</b>{venc ? <small>{num(venc)} {lv}</small> : null}
            </button>
          ))}
        </div>
      ) : (
      <div className="dv-etapas">
        <EtapaCard id="calle" titulo="En la calle" ayuda={AYUDA.calle} valor={r.calle} plataDecl={r.calleValor}
          activo={tab === "seguimiento" && etapa === "calle"} venc={soloVencidos}
          vencidos={r.calleVencidos} limite={LIMITE_CALLE} ayudaVenc={AYUDA.calleVenc}
          onElegir={(v) => irA("calle", v)} />
        <EtapaCard id="deposito" titulo="En depósito" ayuda={AYUDA.deposito} valor={r.deposito} plataDecl={r.depositoValor}
          extra={{ valor: ingresosHoy, label: "entraron hoy", title: "Ver qué entró hoy y dónde quedó cada paquete", onClick: () => setVerIngresos(true) }}
          activo={tab === "seguimiento" && etapa === "deposito"} venc={soloVencidos}
          vencidos={r.depositoVencidos} limite={LIMITE_DEPOSITO} ayudaVenc={AYUDA.depositoVenc}
          onElegir={(v) => irA("deposito", v)}
          acciones={<div className="dv-grupo" role="group" aria-label="Herramientas del depósito">
            <button className="dv-btn dv-btn-ico" onClick={() => setEscIngreso(true)} title="Escaneá la etiqueta de cada paquete que entra: pasa a depósito solo"><IcoScan size={15} />Escanear ingreso</button>
            <button className="dv-btn dv-btn-ico" onClick={() => setVerIngresos(true)} title="Qué entró hoy al depósito y dónde quedó guardado cada paquete"><IcoReloj size={15} />Ingresos de hoy</button>
            <button className="dv-btn dv-btn-ico" onClick={() => setVerUbic(true)} title="Qué estante o caja tiene cada seller en el cuartito"><IcoEstante size={15} />Ubicaciones</button>
          </div>} />
        <div className="dv-otros" style={card}>
          {[["gestionar", (datos.gestionar || []).filter((x) => x.estado === "pendiente").length], ["retiro", r.retiro], ["devuelto", r.devueltos], ["extraviados", casos.filter((c) => c.marca === "extraviado").length], ["marcados", r.marcados]].map(([id, n]) => (
            <button key={id} className={"dv-otro" + (tab === "seguimiento" && etapa === id ? " on" : "")} onClick={() => irA(id)}>
              <span>{NOMBRE_ETAPA[id]}</span><Info texto={AYUDA[id]} /><span style={{ flex: 1 }} /><b>{num(n)}</b>
            </button>
          ))}
        </div>
      </div>)}

      {tab === "seguimiento" && etapa === "gestionar" ? (
        <Gestionar items={datos.gestionar || []} casos={casos} toast={toast} onCambio={cargar} onAgregar={() => setCargarG({ inicial: "" })} onIngreso={(c) => marcarIngreso([c])} />
      ) : tab === "seguimiento" ? (
        <>
          <div className="dv-barra-filtros">
            <div style={{ minWidth: 0, display: "flex", alignItems: "center", gap: 10 }}>
              {ICONO_ETAPA[etapa] && <span className={"dv-etapa-ico " + etapa} aria-hidden="true">{ICONO_ETAPA[etapa]}</span>}
              <div style={{ fontSize: 15, fontWeight: 600 }}>
                {NOMBRE_ETAPA[etapa]}{soloVencidos && (etapa === "calle" || etapa === "deposito") ? ` · más de ${etapa === "calle" ? LIMITE_CALLE : LIMITE_DEPOSITO} días` : ""}
                {tipo !== "todos" ? ` · ${tipo === "CAMBIO" ? "solo cambios" : "solo cancelados"}` : ""}
                <span style={{ color: C.ink3, fontWeight: 400 }}> — {num(lista.length)} envío{lista.length !== 1 ? "s" : ""}{resolverDeposito.length ? ` · ${resolverDeposito.length} a resolver` : ""}{dupsDeposito.length ? ` · ${dupsDeposito.length} duplicado${dupsDeposito.length > 1 ? "s" : ""}` : ""}</span>
              </div>
            </div>
            <div style={{ flex: 1 }} />
            <div className="dv-seg sm" title="Tipo de devolución">
              {TIPOS.map(([id, lbl]) => <button key={id} className={tipo === id ? "on" : ""} onClick={() => setTipo(id)}>{lbl}</button>)}
              {etapa === "deposito" && aResolverEnDeposito(datos.gestionar).length > 0 && <button className={tipo === "RESOLVER" ? "on" : ""} onClick={() => setTipo("RESOLVER")}>A resolver</button>}
              {etapa === "deposito" && duplicadosEnDeposito(datos.gestionar).length > 0 && <button className={tipo === "DUPLICADO" ? "on" : ""} onClick={() => setTipo("DUPLICADO")}>Duplicados</button>}
            </div>
            {fCadete && <button className="dv-chip-f" onClick={() => setFCadete(null)} title="Sacar el filtro de cadete">{fCadete} <span aria-hidden="true">✕</span></button>}
            <input className="dv-input" style={{ flex: "0 1 300px" }} placeholder={fCadete ? `Buscar entre los de ${fCadete.split(" ")[0]}: calle, cliente, venta…` : "Buscar dirección, cliente, venta o cadete"} value={busca} onChange={(e) => setBusca(e.target.value)} />
            {!esCelu && <FiltroFecha desde={fDesde} hasta={fHasta} onCambiar={(d, h) => { setFDesde(d); setFHasta(h); }} ayuda={COL_FECHA[etapa]} />}
            {etapa === "deposito" && <button className="dv-btn pri dv-btn-ico" onClick={() => setVerListos(true)} title="La app arma los remitos de lo que está en depósito, por seller"><IcoDevolver size={15} />Listos para devolver</button>}
            {etapa === "calle" && <button className="dv-btn pri" onClick={() => setVerReclamos(true)}>Reclamar a cadetes</button>}
          </div>

          <div style={{ ...card, overflow: "hidden" }}>
            <div className="dv-head">
              <label className="dv-cb"><input type="checkbox" title="Seleccionar los que se ven" checked={lista.length > 0 && lista.every((c) => sel.has(c.did))} onChange={(e) => setSel((s0) => { const n = new Set(s0); lista.forEach((c) => (e.target.checked ? n.add(c.did) : n.delete(c.did))); return n; })} /></label>
              <Orden col="cliente" orden={orden} set={setOrden}>Envío</Orden>
              <Orden col="cadete" orden={orden} set={setOrden} className="dv-hide-m">Cadete</Orden>
              <span className="dv-hide-m" style={{ display: "inline-flex", alignItems: "center", gap: 5 }}><Orden col="fecha" orden={orden} set={setOrden}>Fecha</Orden><Info texto={COL_FECHA[etapa]} abajo /></span>
              <Orden col="valor" orden={orden} set={setOrden} className="dv-r">Valor</Orden>
              <Orden col="dias" orden={orden} set={setOrden} className="dv-r">Días</Orden>
            </div>
            {enOtras.length > 0 && (
              <div className="dv-otras">
                <span>{lista.length ? "También aparece en:" : "No está en esta vista, pero sí en:"}</span>
                {enOtras.map(([e, n]) => <button key={e} className="dv-btn" onClick={() => { setTipo("todos"); setFCadete(null); irA(e); }}>{NOMBRE_ETAPA[e] || e} ({n}) →</button>)}
              </div>
            )}
            {resolverDeposito.map((d) => {
              const dd = Math.floor((Date.now() - Date.parse(d.desde)) / 864e5);
              const espera = d.consultado_at ? Math.floor((Date.now() - Date.parse(d.consultado_at)) / 36e5) : null;
              return (
                <div key={"ar" + d.id} style={{ display: "flex", alignItems: "center", gap: 12, padding: "12px 16px", borderBottom: "1px solid rgba(255,255,255,.05)", flexWrap: "wrap" }}>
                  <span className="dv-loc" title="Estante de los envíos a resolver">AR</span>
                  <span style={{ flex: "1 1 260px", minWidth: 0 }}>
                    <b>{d.cliente}</b> <span className="dv-tag" style={{ borderColor: "rgba(46,230,182,.4)", color: C.teal }}>A resolver</span>
                    <span style={{ display: "block", fontSize: 12.5, color: C.ink2, marginTop: 2 }}>{d.direccion || "—"}</span>
                    <span style={{ display: "block", fontSize: 12, color: C.ink3, marginTop: 2 }}>#{d.did} · {d.motivo}{d.cadete ? ` · ${d.cadete}` : ""} · {fecha(d.desde)}</span>
                    <span style={{ display: "block", fontSize: 12, marginTop: 2, color: !d.consultado_at ? (dd >= 1 ? C.ambar : C.ink3) : espera >= 48 ? C.ambar : C.ink3 }}>
                      {!d.consultado_at ? (dd >= 1 ? `Hace ${dd} día${dd > 1 ? "s" : ""} sin consultar al seller` : "Falta consultar al seller") : espera >= 48 ? `Consultado hace ${Math.floor(espera / 24)} días sin respuesta: si no contesta, devolvelo` : `Consultado ${fecha(d.consultado_at)} · esperando respuesta`}
                    </span>
                  </span>
                  {/* Un paso por vez: primero se consulta; con la respuesta del seller aparecen las dos salidas */}
                  <span style={{ display: "flex", gap: 6, flexShrink: 0, alignItems: "center" }}>
                    {!d.consultado_at ? (
                      <button className="dv-btn pri" onClick={() => aResolverDecidir(d, "consultar")} title="Abre WhatsApp con el mensaje armado para el seller y lo marca como consultado">Consultar al seller</button>
                    ) : (<>
                      <button className="dv-btn" onClick={() => aResolverDecidir(d, "sale")} title="El seller dijo que vuelva a salir: queda en “Quedo en el Deposito” para asignarlo">Vuelve a salir</button>
                      <button className="dv-btn" onClick={() => aResolverDecidir(d, "devolver")} title="El seller lo quiere de vuelta: pasa a devolución con su estante">Devolver</button>
                      <button className="dv-btn" style={{ padding: "0 8px" }} onClick={() => aResolverDecidir(d, "consultar")} title="Volver a escribirle al seller" aria-label="Volver a consultar">↻</button>
                    </>)}
                  </span>
                </div>
              );
            })}
            {dupsDeposito.map((d) => (
              <div key={"dup" + d.id} className="dv-fila" style={{ display: "flex", alignItems: "center", gap: 12, padding: "12px 16px", borderBottom: "1px solid rgba(255,255,255,.05)" }}>
                {!remitoAbiertoDe(d.remito)
                  ? <input type="checkbox" checked={selDup.has(d.id)} onChange={() => setSelDup((x) => { const n = new Set(x); n.has(d.id) ? n.delete(d.id) : n.add(d.id); return n; })} aria-label={`Elegir duplicado ${d.cliente} para el remito`} style={{ width: 16, height: 16, accentColor: C.teal, flexShrink: 0 }} />
                  : <span style={{ width: 16, flexShrink: 0 }} />}
                <span className="dv-loc" title="Los duplicados van a la caja B">B</span>
                <span style={{ flex: 1, minWidth: 0 }}>
                  <b>{d.cliente}</b> <span className="dv-tag" style={{ borderColor: "rgba(245,192,68,.4)", color: C.ambar }}>Duplicado</span>
                  <span style={{ display: "block", fontSize: 12.5, color: C.ink2, marginTop: 2 }}>{d.direccion || "—"}</span>
                  <span style={{ display: "block", fontSize: 12, color: C.ink3, marginTop: 2 }}>#{d.did} · {d.detalle}{d.cadete ? ` · lo trajo ${d.cadete}` : ""} · {fecha(d.desde)}</span>
                </span>
                {remitoAbiertoDe(d.remito)
                  ? <span className="dv-tag" style={{ flexShrink: 0 }} title="Se cierra solo cuando el remito vuelva firmado">En remito {d.remito}</span>
                  : <button className="dv-btn" style={{ flexShrink: 0 }} onClick={() => dupDevuelto(d)} title="Marcarlo como devuelto al seller sin remito (no toca LightData: el envío original ya está bien)">Devuelto al seller</button>}
              </div>
            ))}
            {lista.length === 0 && !dupsDeposito.length && !resolverDeposito.length && !enOtras.length && <div style={{ padding: 28, textAlign: "center", color: C.ink3, fontSize: 14 }}>Nada en esta vista.</div>}
            {lista.slice(0, 400).map((c) => (
              <Fila key={c.did} c={c} remito={remitoDe.get(c.did)} ubicacion={lugarDe(c).replace("Caja ", "")} codigosLugar={codigosLugar} onLugar={(cod) => cambiarLugar(c.did, cod)} lugarSeller={ubicacionDe(c.cliente, ubic).codigo} abierto={abierto === c.did} marcado={sel.has(c.did)}
                onToggle={() => setAbierto(abierto === c.did ? null : c.did)}
                onSel={(v) => setSel((s) => { const n = new Set(s); v ? n.add(c.did) : n.delete(c.did); return n; })}
                onCadete={(n) => { setFCadete(n); setBusca(""); }} onIngreso={(deshacer) => marcarIngreso([c], deshacer)} onEtiqueta={(m, nota) => etiquetar([c], m, nota)} onNota={(t) => agregarNota(c, t)} onSinRemito={(m) => devolverSinRemito(c, m)} ocupado={ocupado}
                onReclamar={() => reclamar(c.cadete, [c])} onVerEnvio={abrirEnvio ? () => abrirEnvio(c.did) : null} />
            ))}
            {lista.length > 400 && <div style={{ padding: 12, textAlign: "center", color: C.ink3, fontSize: 12 }}>Mostrando 400 de {num(lista.length)}. Usá el buscador para acotar.</div>}
          </div>

          {(seleccionados.length > 0 || selDup.size > 0) && (
            <div className="dv-barra">
              <span><b>{seleccionados.length + selDup.size}</b> seleccionado{seleccionados.length + selDup.size > 1 ? "s" : ""}{selDup.size ? <span style={{ color: C.ink3, fontWeight: 400 }}> ({selDup.size} duplicado{selDup.size > 1 ? "s" : ""})</span> : null}{(() => {
                const porEtapa = {};
                seleccionados.forEach((c) => { porEtapa[c.etapa] = (porEtapa[c.etapa] || 0) + 1; });
                const partes = Object.entries(porEtapa);
                return partes.length > 1 ? <span style={{ color: C.ink3, fontWeight: 400 }}> ({partes.map(([e, n]) => `${n} ${(NOMBRE_ETAPA[e] || e).toLowerCase()}`).join(", ")})</span> : null;
              })()}</span>
              <button className={"dv-btn" + (soloSel ? " on" : "")} onClick={() => setSoloSel(!soloSel)} title="Mostrar solo lo seleccionado">{soloSel ? "Ver todos" : "Ver seleccionados"}</button>
              <div style={{ flex: 1 }} />
              {(seleccionados.some((c) => c.etapa === "deposito") || selDup.size > 0) && <button className="dv-btn pri" disabled={ocupado} onClick={() => armarRemitos(seleccionados.filter((c) => c.etapa === "deposito"))}>Armar remito</button>}
              {seleccionados.some((c) => (c.etapa === "calle" || c.etapa === "retiro") && !c.ingreso_deposito_at) && (
                <button className="dv-btn pri" disabled={ocupado} onClick={() => marcarIngreso(seleccionados.filter((c) => (c.etapa === "calle" || c.etapa === "retiro") && !c.ingreso_deposito_at))}>Pasar a depósito</button>
              )}
              <EtiquetaMenu onElegir={(m) => etiquetar(seleccionados, m)} disabled={ocupado} />
              <button className="dv-btn" onClick={() => { setSel(new Set()); setSelDup(new Set()); setSoloSel(false); }}>Cancelar</button>
            </div>
          )}
        </>
      ) : (
        <Remitos remitos={datos.rem} fallidos={datos.fallidos || []} casosDe={casosDeRemito} recargar={cargar} toast={toast} pedidoEscaner={pedidoEscaner} esCelu={esCelu} abrirRemito={abrirRemito} />
      )}

      {cargarG && <CargarGestionar choferes={choferes} inicial={cargarG.inicial} toast={toast} onCerrar={() => setCargarG(null)} onGuardado={() => { setCargarG(null); cargar(); }} />}
      {verIngresos && <IngresosDiaModal casos={casos} ubic={ubic} codigosLugar={codigosLugar} onLugar={cambiarLugar} onFijarSeller={async (cliente, codigo, did) => { await guardarUbicacion(cliente, codigo); await cambiarLugar(did, ""); toast(`${cliente}: de ahora en más va a ${codigo}`); }} onVerUbic={() => setVerUbic(true)} onCerrar={() => setVerIngresos(false)} />}
      {verUbic && <UbicacionesModal casos={casos} mapa={ubic} onGuardar={guardarUbicacion} onCerrar={() => setVerUbic(false)} />}
      {escIngreso && <IngresoEscaner casos={casos} ubic={ubic} arDids={arDids} onIngresarOtro={ingresoOtro} onDuplicado={cargarDuplicado} onAResolver={cargarAResolver} codigosLugar={codigosLugar} onLugar={cambiarLugar} onGestionar={(leido) => { setEscIngreso(false); setCargarG({ inicial: leido ? `Etiqueta leída: ${leido}` : "" }); }} onIngresar={ingresoEscaneado} onCerrar={() => { setEscIngreso(false); cargar(); pedirSyncPronto(1000); }} />}
      {verListos && <ListosModal ubic={ubic} grupos={listosParaDevolver(casos, new Set(remitoDe.keys()))} onCerrar={() => setVerListos(false)} onArmar={(cs) => { setVerListos(false); armarRemitos(cs); }} />}
      {armando && <ArmarRemitoModal previa={armando.previa} yaEnRemito={armando.yaEnRemito} choferes={choferes} onConfirmar={confirmarArmado} onCerrar={() => setArmando(null)} />}
      {verReclamos && <ReclamosModal grupos={reclamosPorCadete(casos)} trajo={trajoPorCadete(casos)} onEnviar={reclamar} onCerrar={() => setVerReclamos(false)} />}
      {aviso && <div className="dv-toast">{aviso}</div>}
    </div>
  );
}

const hoyAR = () => new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10);
const sumarDias = (d, n) => new Date(Date.parse(d + "T12:00:00Z") + n * 864e5).toISOString().slice(0, 10);
const ddmmDe = (d) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;
function rangosRapidos() {
  const h = hoyAR(), mes = h.slice(0, 8) + "01";
  const finMesPasado = sumarDias(mes, -1), iniMesPasado = finMesPasado.slice(0, 8) + "01";
  return [
    ["Hoy", h, h], ["Últimos 7 días", sumarDias(h, -6), h], ["Últimos 15 días", sumarDias(h, -14), h],
    ["Este mes", mes, h], ["Mes pasado", iniMesPasado, finMesPasado],
  ];
}

// Un solo botón; las opciones se abren al tocarlo (nada de campos de fecha sueltos en la barra)
function FiltroFecha({ desde, hasta, onCambiar, ayuda }) {
  const [abierto, setAbierto] = useState(false);
  const [d, setD] = useState(desde), [h, setH] = useState(hasta);
  const ref = useRef();
  useEffect(() => {
    if (!abierto) return;
    setD(desde); setH(hasta);
    const fuera = (e) => { if (ref.current && !ref.current.contains(e.target)) setAbierto(false); };
    document.addEventListener("mousedown", fuera);
    return () => document.removeEventListener("mousedown", fuera);
  }, [abierto, desde, hasta]);
  const rapidos = rangosRapidos();
  const elegido = rapidos.find(([, a, b]) => a === desde && b === hasta);
  const etiqueta = !desde && !hasta ? "Todas" : elegido ? elegido[0] : `${desde ? ddmmDe(desde) : "…"} – ${hasta ? ddmmDe(hasta) : "hoy"}`;
  const activo = !!(desde || hasta);
  return (
    <div ref={ref} style={{ position: "relative" }}>
      <button className={"dv-btn" + (activo ? " on" : "")} onClick={() => setAbierto(!abierto)} style={activo ? { borderColor: "rgba(46,230,182,.35)", color: C.teal } : null}>
        Fecha: {etiqueta} <span style={{ opacity: .6, marginLeft: 2 }}>▾</span>
      </button>
      {abierto && (
        <div className="dv-pop">
          <div style={{ fontSize: 12, color: C.ink3, padding: "4px 8px 8px", lineHeight: 1.4 }}>{ayuda}</div>
          <button className={!activo ? "on" : ""} onClick={() => { onCambiar("", ""); setAbierto(false); }}>Todas las fechas</button>
          {rapidos.map(([lbl, a, b]) => (
            <button key={lbl} className={elegido && elegido[0] === lbl ? "on" : ""} onClick={() => { onCambiar(a, b); setAbierto(false); }}>{lbl}</button>
          ))}
          <div className="dv-pop-rango">
            <div style={{ fontSize: 12, color: C.ink3, marginBottom: 6 }}>Personalizado</div>
            <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
              <input type="date" value={d} max={h || undefined} onChange={(e) => setD(e.target.value)} aria-label="Desde" />
              <span style={{ color: C.ink3, fontSize: 12 }}>a</span>
              <input type="date" value={h} min={d || undefined} onChange={(e) => setH(e.target.value)} aria-label="Hasta" />
            </div>
            <button className="dv-btn pri" style={{ marginTop: 8, width: "100%" }} disabled={!d && !h} onClick={() => { onCambiar(d, h); setAbierto(false); }}>Aplicar</button>
          </div>
        </div>
      )}
    </div>
  );
}

function Orden({ col, orden, set, className = "", children }) {
  const on = orden.col === col;
  return (
    <button className={"dv-ord " + className + (on ? " on" : "")} title="Ordenar"
      onClick={() => set(on ? (orden.dir === -1 ? { col, dir: 1 } : { col: "auto", dir: -1 }) : { col, dir: col === "cliente" || col === "cadete" ? 1 : -1 })}>
      {children}{on ? (orden.dir === 1 ? " ↑" : " ↓") : ""}
    </button>
  );
}

function Info({ texto, abajo = false }) {
  // Ayuda al pasar el mouse o al tocar: flota encima, no mueve nada de lugar
  return (
    <span className={"dv-info" + (abajo ? " abajo" : "")} tabIndex={0} role="note" aria-label={texto} onClick={(e) => e.stopPropagation()}>
      i<span className="dv-tip">{texto}</span>
    </span>
  );
}

// Tarjeta de etapa (variante B, 18/11/2026): números grandes lado a lado — total, atrasados y un tercero opcional.
// Cada número es un botón: el total muestra todos, el amarillo filtra los atrasados. La plata va abreviada arriba.
const plataCorta = (n) => (!n ? "" : n >= 1e6 ? `$${(n / 1e6).toLocaleString("es-AR", { maximumFractionDigits: 1 })} M` : n >= 1e3 ? `$${Math.round(n / 1e3)} mil` : `$${num(n)}`);
function EtapaCard({ id, titulo, ayuda, valor, plataDecl, activo, venc, vencidos, limite, ayudaVenc, onElegir, extra = null, acciones = null }) {
  return (
    <div className={"dv-etapa" + (activo ? " on" : "")} style={card} role="button" tabIndex={0}
      onClick={() => onElegir(false)} onKeyDown={(e) => { if (e.key === "Enter") onElegir(false); }}>
      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
        {ICONO_ETAPA[id] && <span className={"dv-etapa-ico " + id} aria-hidden="true">{ICONO_ETAPA[id]}</span>}
        <span style={{ fontSize: 15, color: C.ink, fontWeight: 600 }}>{titulo}</span>
        <Info texto={ayuda} />
        <span style={{ flex: 1 }} />
        {plataDecl ? <span style={{ fontSize: 13, color: C.ink3 }} title={`${plata(plataDecl)} declarado`}>{plataCorta(plataDecl)} declarado</span> : null}
      </div>
      <div className="dv-nums" onClick={(e) => { if (e.target.closest("button")) e.stopPropagation(); }}>
        <button className={"dv-num" + (activo && !venc ? " on" : "")} onClick={() => onElegir(false)}>
          <b>{num(valor)}</b><span>paquetes</span>
        </button>
        <button className={"dv-num v" + (activo && venc ? " on" : "")} onClick={() => onElegir(true)} title={ayudaVenc}>
          <b style={{ color: vencidos > 0 ? C.ambar : undefined }}>{num(vencidos)}</b><span>hace más de {limite} días</span>
        </button>
        {extra && (
          <button className="dv-num" onClick={extra.onClick} title={extra.title}>
            <b>{num(extra.valor)}</b><span>{extra.label}</span>
          </button>
        )}
      </div>
      {acciones && <div className="dv-etapa-acc" onClick={(e) => { if (e.target.closest("button")) e.stopPropagation(); }} onKeyDown={(e) => e.stopPropagation()}>{acciones}</div>}
    </div>
  );
}

function Fila({ c, remito, ubicacion, codigosLugar = [], onLugar, lugarSeller, abierto, marcado, onToggle, onSel, onCadete, onIngreso, onEtiqueta, onNota, onSinRemito, onReclamar, onVerEnvio, ocupado }) {
  const [nota, setNota] = useState(c.marca_nota || "");
  useEffect(() => { setNota(c.marca_nota || ""); }, [c.marca_nota]);
  const [nueva, setNueva] = useState("");
  const [guardando, setGuardando] = useState(false);
  const notas = c.notas || [];
  const ch = choferDe(c);
  const ultNota = notas[notas.length - 1];
  return (
    <div className={"dv-fila" + (abierto ? " ab" : "")}>
      <div className="dv-linea" onClick={onToggle}>
        <label className="dv-cb" onClick={(e) => e.stopPropagation()}><input type="checkbox" checked={marcado} onChange={(e) => onSel(e.target.checked)} /></label>
        <div style={{ minWidth: 0 }}>
          <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
            <span style={{ fontWeight: 600, fontSize: 14 }}>{c.cliente || "Sin cliente"}</span>
            <span className="dv-tag">{tipoTxt(c.tipo)}</span>
            {c.marca && <span className="dv-tag mk">{MARCAS[c.marca]}</span>}
            {remito && <span className="dv-tag">{remito.codigo}</span>}
            {ubicacion && c.etapa === "deposito" && <span className="dv-tag ub" title="Dónde está guardado en el cuartito">📍 {ubicacion}</span>}
            {c.volvio_a_salir && <span className="dv-tag" title={c.vencido ? "Ya había vuelto a depósito, salió de nuevo y lleva más días de los normales: se reclama" : "Ya había vuelto a depósito y salió de nuevo con un cadete: no se reclama salvo que pase el límite de días"}>↩ Volvió a salir{c.vencido ? " · se reclama" : ""}</span>}
          </div>
          <div style={{ fontSize: 13, color: C.ink2, marginTop: 2, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
            {c.direccion ? <>{c.direccion}{c.localidad ? <span style={{ color: C.ink3 }}>, {c.localidad}</span> : null}</> : <span style={{ color: C.ink3 }}>Sin dirección</span>}
          </div>
          <div style={{ fontSize: 12, color: C.ink3, marginTop: 1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
            {c.ml_venta_id ? `Venta ${c.ml_venta_id}` : `Tracking ${c.tracking || "—"}`} · #{c.did}<span className="dv-show-m"> · <b style={{ color: C.ink2, fontWeight: 600 }}>{ch ? `${ch.trajo ? "lo trajo " : ""}${ch.nombre}` : c.etapa === "retiro" ? "sin asignar" : "sin chofer"}</b></span>
          </div>
          {c.marca && ultNota && <div style={{ fontSize: 12, color: C.ink2, marginTop: 3, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>📝 {ultNota.texto} <span style={{ color: C.ink3 }}>· {ultNota.por} · {fechaCorta(ultNota.at)}</span>{notas.length > 1 ? <span style={{ color: C.ink3 }}> · {notas.length} notas</span> : null}</div>}
        </div>
        <span className="dv-hide-m" style={{ minWidth: 0, overflow: "hidden" }}>
          {ch ? (
            <>
              <button className="dv-cadete-link" onClick={(e) => { e.stopPropagation(); onCadete(ch.nombre); }} title={`Ver solo los de ${ch.nombre}`}>{ch.nombre}</button>
              {ch.trajo && <span style={{ display: "block", fontSize: 11, color: C.ink3 }}>lo trajo</span>}
            </>
          ) : <span style={{ fontSize: 13, color: C.ink3 }}>{c.etapa === "retiro" ? "Sin asignar" : c.cadete || "—"}</span>}
        </span>
        <span className="dv-hide-m" style={{ fontSize: 13, color: C.ink2, fontVariantNumeric: "tabular-nums" }}>{fechaCorta(c.desde)}</span>
        <span className="dv-r" style={{ fontSize: 13, color: C.ink2 }}>{plata(c.valor)}</span>
        <span className="dv-r" style={{ fontFamily: C.grotesk, fontWeight: 700, fontSize: 15, color: c.vencido ? C.ambar : C.ink }}>{c.dias ?? "—"}</span>
      </div>
      {abierto && (
        <div className="dv-det">
          <div className="dv-grid">
            <Dato k={ch && ch.trajo ? "Lo trajo" : "Chofer"} v={ch ? <b>{ch.nombre}{!ch.trajo && c.cadete_asignado_at ? <span style={{ fontWeight: 400, color: C.ink3 }}> · asignado {fechaCorta(c.cadete_asignado_at)}</span> : null}</b> : (c.etapa === "retiro" ? "Sin asignar en LightData" : "—")} />
            {c.etapa === "deposito" && onLugar && <Dato k="Lugar en el cuartito" v={
              <span style={{ display: "inline-flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
                <select className="dv-input" style={{ height: 30, padding: "0 8px" }} value={c.ubicacion_manual || ""} onChange={(e) => onLugar(e.target.value)} onClick={(e) => e.stopPropagation()}>
                  <option value="">{lugarSeller} (el del seller)</option>
                  {codigosLugar.filter((x) => x !== lugarSeller).map((x) => <option key={x} value={x}>{x}</option>)}
                </select>
              </span>} />}
            <Dato k="Cargado en LightData" v={fecha(c.fecha_alta)} />
            {c.tipo === "NO_ENTREGADO" ? <Dato k="Último estado" v={`${ESTADO_TXT[c.estado_ld] || c.estado_ld || "—"}`} /> : c.tipo === "CANCELADO" ? <Dato k="Cancelado" v={fecha(c.fecha_cancelado)} /> : <Dato k="Retirado al comprador" v={fecha(c.fecha_retiro)} />}
            <Dato k="Ingresó a depósito" v={c.ingreso_deposito_at ? `${fecha(c.ingreso_deposito_at)} · ${c.ingreso_por}` : fecha(c.fecha_deposito)} />
            <Dato k="Devuelto al cliente" v={fecha(c.fecha_devuelto_cliente || c.fecha_dev_ld)} />
            <Dato k="Tracking" v={c.tracking || "—"} />
            <Dato k="Dirección" v={[c.direccion, c.localidad].filter(Boolean).join(", ") || `CP ${c.cp || "—"}`} />
            <Dato k="Último reclamo" v={c.reclamo_at ? fecha(c.reclamo_at) : "—"} />
          </div>
          {c.tipo === "CAMBIO" && c.li_texto && <div style={{ fontSize: 13, color: C.ink2, marginTop: 10 }}>Logística inversa: “{c.li_texto}”</div>}
          {c.marca && <div style={{ fontSize: 13, color: C.ink2, marginTop: 8 }}>Etiqueta: <b>{MARCAS[c.marca]}</b>{c.marca_por ? ` · ${c.marca_por}` : ""}{c.marca_at ? ` · ${fecha(c.marca_at)}` : ""}</div>}
          <div className="dv-notas">
            <div style={{ fontSize: 11, color: C.ink3, textTransform: "uppercase", letterSpacing: ".06em" }}>Notas{notas.length ? ` · ${notas.length}` : ""}</div>
            {c.marca_nota && !notas.some((n) => String(n.texto).includes(c.marca_nota)) && <div className="dv-nota"><span>{c.marca_nota}</span><small>{c.marca_por || "—"}{c.marca_at ? ` · ${fecha(c.marca_at)}` : ""}</small></div>}
            {notas.map((n, i) => <div key={i} className="dv-nota"><span>{n.texto}</span><small>{n.por || "—"} · {fecha(n.at)}</small></div>)}
            <form style={{ display: "flex", gap: 8, marginTop: 4 }} onSubmit={async (e) => { e.preventDefault(); setGuardando(true); if (await onNota(nueva)) setNueva(""); setGuardando(false); }}>
              <input className="dv-input" style={{ flex: 1 }} placeholder="Agregar nota: “Se reclamó a ML”, “El cadete dice que lo dejó en…”" value={nueva} onChange={(e) => setNueva(e.target.value)} />
              <button className="dv-btn pri" type="submit" disabled={!nueva.trim() || guardando}>{guardando ? "Guardando…" : "Agregar"}</button>
            </form>
          </div>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 12, alignItems: "center" }}>
            {onVerEnvio && <button className="dv-btn" onClick={onVerEnvio}>Ver envío e historial</button>}
            {c.etapa === "calle" && !(c.volvio_a_salir && !c.vencido) && c.cadete && !CHOFER_FICTICIO.test(c.cadete) && <button className="dv-btn" disabled={ocupado} onClick={onReclamar}>Copiar reclamo</button>}
            {c.etapa === "deposito" && c.ingreso_deposito_at && !c.en_deposito_ld && <button className="dv-btn" disabled={ocupado} onClick={() => onIngreso(true)}>Volver a “en la calle”</button>}
            {(c.etapa === "calle" || c.etapa === "retiro") && <button className="dv-btn pri" disabled={ocupado} onClick={() => onIngreso(false)}>Pasar a depósito</button>}
            {c.etapa === "deposito" && !c.cerrado && !remito && <DevueltoSinRemito onConfirmar={onSinRemito} disabled={ocupado} />}
            <input className="dv-input" style={{ flex: "1 1 180px" }} placeholder="Motivo de la etiqueta (opcional)" value={nota} onChange={(e) => setNota(e.target.value)} />
            {Object.entries(MARCAS).map(([k, lbl]) => (
              <button key={k} className={"dv-btn" + (c.marca === k ? " on" : "")} disabled={ocupado} onClick={() => onEtiqueta(c.marca === k ? null : k, nota)}>{c.marca === k ? `Quitar “${lbl}”` : lbl}</button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
// Cierre puntual sin firma: pide el motivo antes de confirmar
function DevueltoSinRemito({ onConfirmar, disabled }) {
  const [abierto, setAbierto] = useState(false);
  const [motivo, setMotivo] = useState("");
  const [enviando, setEnviando] = useState(false);
  if (!abierto) return <button className="dv-btn" disabled={disabled} onClick={() => setAbierto(true)}>Devuelto sin remito</button>;
  return (
    <form style={{ display: "flex", gap: 8, flexWrap: "wrap", flex: "1 1 100%" }} onSubmit={async (e) => { e.preventDefault(); if (enviando || !motivo.trim()) return; setEnviando(true); const ok = await onConfirmar(motivo); setEnviando(false); if (ok) setAbierto(false); }}>
      <input className="dv-input" autoFocus style={{ flex: "1 1 220px" }} placeholder="¿Quién se lo llevó y por qué no firmó?" value={motivo} onChange={(e) => setMotivo(e.target.value)} />
      <button className="dv-btn pri" type="submit" disabled={!motivo.trim() || enviando}>{enviando ? "Guardando…" : "Marcar devuelto"}</button>
      <button className="dv-btn" type="button" disabled={enviando} onClick={() => setAbierto(false)}>Cancelar</button>
    </form>
  );
}
const Dato = ({ k, v }) => <div><div style={{ fontSize: 11, color: C.ink3 }}>{k}</div><div style={{ fontSize: 13, marginTop: 2 }}>{v}</div></div>;

function EtiquetaMenu({ onElegir, disabled }) {
  const [abierto, setAbierto] = useState(false);
  return (
    <div style={{ position: "relative" }}>
      <button className="dv-btn" disabled={disabled} onClick={() => setAbierto(!abierto)}>Etiquetar</button>
      {abierto && (
        <div className="dv-menu">
          {Object.entries(MARCAS).map(([k, lbl]) => <button key={k} onClick={() => { setAbierto(false); onElegir(k); }}>{lbl}</button>)}
          <button onClick={() => { setAbierto(false); onElegir(null); }}>Quitar etiqueta</button>
        </div>
      )}
    </div>
  );
}

// ---------------- Progreso: meta de hoy + racha · plata parada · semana ----------------
const millones = (n) => (n >= 1e6 ? `$${(n / 1e6).toFixed(1).replace(".", ",")} M` : plata(n));
function Barra({ n, de, ok }) {
  const pct = de > 0 ? Math.min(100, Math.round((n / de) * 100)) : 100;
  return <div className="dv-bar"><div style={{ width: `${pct}%`, background: ok ? C.teal : "rgba(46,230,182,.55)" }} /></div>;
}
function Llama({ on }) {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke={on ? C.ambar : C.ink3} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.07-2.14-.22-4.05 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.15.43-2.29 1-3a2.5 2.5 0 0 0 2.5 2.5z" />
    </svg>
  );
}
const flecha = (a, b) => (a > b ? <span style={{ color: C.teal }}>↑ {num(a - b)}</span> : a < b ? <span style={{ color: C.ink3 }}>↓ {num(b - a)}</span> : <span style={{ color: C.ink3 }}>=</span>);

function Progreso({ casos, r, diario, eventos, remitos, onReclamar, onDevolver }) {
  const [abierto, setAbierto] = useState(() => { try { return localStorage.getItem("fx_dev_prog_abierto") === "1"; } catch { return false; } });
  const alternar = () => setAbierto((v) => { try { localStorage.setItem("fx_dev_prog_abierto", v ? "0" : "1"); } catch {} return !v; });
  const p = progresoDelDia(casos);
  const filaHoy = diario.find((d) => String(d.fecha).slice(0, 10) === p.hoy);
  const meta = filaHoy && filaHoy.meta_devolver != null ? filaHoy.meta_devolver : metaDevolver(r.depositoVencidos);
  const cumplida = metaCumplida(p, meta);
  const dias = racha(diario, cumplida);
  const okReclamo = p.cadetesReclamados >= p.cadetesAReclamar;
  const okDevolver = p.devueltos >= meta;

  // Semana actual vs anterior
  const ini = inicioSemana(p.hoy);
  const iniAnt = new Date(Date.parse(ini + "T12:00:00Z") - 7 * 864e5).toISOString().slice(0, 10);
  const enSem = (f, a, b) => { const d = diaAR(f); return !!d && d >= a && (!b || d < b); };
  const sem = (a, b) => ({
    devueltos: casos.filter((c) => c.etapa === "devuelto" && enSem(c.fecha_devuelto_cliente || c.fecha_dev_ld, a, b)),
    ingresos: casos.filter((c) => c.tipo === "CAMBIO" && enSem(c.ingreso_deposito_at, a, b)).length,
    reclamos: eventos.filter((e) => e.tipo === "reclamo" && enSem(e.at, a, b)).length,
    remitos: remitos.filter((x) => x.firmado_at && enSem(x.firmado_at, a, b)).length,
  });
  const esta = sem(ini, null), ant = sem(iniAnt, ini);
  const recuperado = esta.devueltos.reduce((s, c) => s + (Number(c.valor) || 0), 0);
  const faltan = [!okReclamo && `faltan ${p.cadetesAReclamar - p.cadetesReclamados} cadete${p.cadetesAReclamar - p.cadetesReclamados > 1 ? "s" : ""} por reclamar`,
    !okDevolver && `faltan ${meta - p.devueltos} envío${meta - p.devueltos > 1 ? "s" : ""} por devolver`].filter(Boolean).join(" · ");

  return (
    <div className={"dv-franja" + (cumplida ? " ok" : "")}>
      <button className="dv-franja-linea" onClick={alternar} aria-expanded={abierto}>
        <b style={{ color: C.ink }}>Meta de hoy</b>
        <span className="dv-fr-item">Reclamos <b className={okReclamo ? "ok" : ""}>{p.cadetesAReclamar ? `${p.cadetesReclamados}/${p.cadetesAReclamar}` : "—"}{okReclamo ? " ✓" : ""}</b>
          <span className="dv-mini"><span style={{ width: `${p.cadetesAReclamar ? Math.min(100, (p.cadetesReclamados / p.cadetesAReclamar) * 100) : 100}%` }} /></span></span>
        <span className="dv-fr-item">Devolver al cliente <b className={okDevolver ? "ok" : ""}>{okDevolver ? `${p.devueltos} ✓` : `${p.devueltos}/${meta}`}</b>{okDevolver && <span style={{ color: C.ink3 }}>(meta {meta})</span>}</span>
        <span className="dv-fr-sep">·</span>
        <span className="dv-fr-item"><Llama on={dias > 0} /> Racha <b>{dias} día{dias !== 1 ? "s" : ""}</b></span>
        <span className="dv-fr-sep dv-fr-semana">·</span>
        <span className="dv-fr-item dv-fr-semana">Semana: <b>{num(esta.devueltos.length)} devueltos</b> {flecha(esta.devueltos.length, ant.devueltos.length)}</span>
        <span style={{ flex: 1 }} />
        <span style={{ color: C.teal, whiteSpace: "nowrap" }}>{abierto ? "Ocultar ▴" : "Ver detalle ▾"}</span>
      </button>

      {abierto && (
        <div className="dv-franja-det">
          <div>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <span style={{ fontWeight: 700, fontSize: 14 }}>Meta de hoy</span>
              <Info texto={`Dos cosas por día: reclamarle a cada cadete que tiene paquetes con más de ${LIMITE_CALLE} días en la calle, y devolver al cliente ${meta} envíos (la meta sale de lo vencido en depósito y queda fija en el día). Cumplir las dos suma un día a la racha. Los domingos no cuentan.`} />
            </div>
            <button className="dv-meta" onClick={onReclamar}>
              <div className="dv-meta-t"><span>Reclamar a cadetes con +{LIMITE_CALLE} días</span><b>{p.cadetesAReclamar ? `${p.cadetesReclamados}/${p.cadetesAReclamar}` : "—"}</b></div>
              <Barra n={p.cadetesReclamados} de={p.cadetesAReclamar} ok={okReclamo} />
            </button>
            <button className="dv-meta" onClick={onDevolver}>
              <div className="dv-meta-t"><span>Devolver al cliente</span><b>{okDevolver ? `${p.devueltos} ✓ (meta ${meta})` : `${p.devueltos}/${meta}`}</b></div>
              <Barra n={p.devueltos} de={meta} ok={okDevolver} />
            </button>
            <div style={{ fontSize: 12, marginTop: 8, color: cumplida ? C.teal : C.ink3 }}>
              {cumplida ? "¡Meta cumplida! Mañana sigue la racha." : faltan.replace(/^./, (x) => x.toUpperCase())}
            </div>
          </div>
          <div>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <span style={{ fontWeight: 700, fontSize: 14 }}>Esta semana</span>
              <Info texto="Lo que se hizo de lunes a hoy, comparado con la semana pasada completa." />
            </div>
            <div className="dv-sem">
              <div><span>Devueltos al cliente</span><b>{num(esta.devueltos.length)}</b>{flecha(esta.devueltos.length, ant.devueltos.length)}</div>
              <div><span>Plata recuperada</span><b>{millones(recuperado)}</b><span /></div>
              <div><span>Remitos firmados</span><b>{num(esta.remitos)}</b>{flecha(esta.remitos, ant.remitos)}</div>
              <div><span>Cambios ingresados</span><b>{num(esta.ingresos)}</b>{flecha(esta.ingresos, ant.ingresos)}</div>
              <div><span>Reclamos enviados</span><b>{num(esta.reclamos)}</b>{flecha(esta.reclamos, ant.reclamos)}</div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function ReclamosModal({ grupos, trajo, onEnviar, onCerrar }) {
  const [busca, setBusca] = useState("");
  const [filtro, setFiltro] = useState("todos");
  const [abierto, setAbierto] = useState(null);
  const [enviados, setEnviados] = useState(() => new Map());
  const hoy = new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10);
  const reales = grupos.filter((g) => g.cadete).map((g) => {
    const ult = g.casos.map((c) => c.reclamo_at).filter(Boolean).sort().pop() || null;
    return {
      ...g, ultimo: ult, hoy: diaAR(ult) === hoy,
      canc: g.casos.filter((c) => c.tipo === "CANCELADO").length,
      camb: g.casos.filter((c) => c.tipo === "CAMBIO").length,
      recl: g.casos.filter((c) => c.reclamo_at || c.marca === "reclamado").length,
      trajo: trajo.get(g.cadete) || 0,
    };
  }).sort((a, b) => b.casos.length - a.casos.length || b.vencidos - a.vencidos || b.valor - a.valor);
  const sinCadete = grupos.find((g) => !g.cadete);
  const q = busca.trim().toLowerCase();
  const lista = reales.filter((g) => (!q || g.cadete.toLowerCase().includes(q))
    && (filtro === "vencidos" ? g.vencidos > 0 : filtro === "pendientes" ? !g.hoy && !enviados.has(g.cadete) : true));
  const tot = reales.reduce((a, g) => ({ p: a.p + g.casos.length, v: a.v + g.valor }), { p: 0, v: 0 });
  const enviar = async (g) => { await onEnviar(g.cadete, g.casos, "copiar"); setEnviados((m) => new Map(m).set(g.cadete, new Date().toISOString())); };

  useEffect(() => {
    const esc = (e) => { if (e.key === "Escape") onCerrar(); };
    document.addEventListener("keydown", esc);
    const prev = document.body.style.overflow; document.body.style.overflow = "hidden";
    return () => { document.removeEventListener("keydown", esc); document.body.style.overflow = prev; };
  }, [onCerrar]);

  const Lista = ({ titulo, items }) => items.length ? (
    <div style={{ marginTop: 10 }}>
      <div style={{ fontSize: 11, color: C.ink3, textTransform: "uppercase", letterSpacing: ".06em", marginBottom: 4 }}>{titulo} · {items.length}</div>
      {items.map((c) => (
        <div key={c.did} className="dv-rec-item">
          <span style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{c.cliente} · {[c.direccion, c.localidad].filter(Boolean).join(", ") || `CP ${c.cp || "—"}`}</span>
          <span style={{ color: c.vencido ? C.ambar : C.ink2, fontWeight: 600, whiteSpace: "nowrap" }}>{c.dias ?? "—"} d</span>
        </div>
      ))}
    </div>
  ) : null;

  return (
    <div className="dv-modal-fondo" onClick={onCerrar}>
      <div className="dv-modal ancho" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Reclamar a cadetes">
        <div className="dv-modal-cab">
          <div style={{ display: "flex", alignItems: "flex-start", gap: 10 }}>
            <div style={{ flex: 1 }}>
              <div style={{ fontWeight: 700, fontSize: 17, letterSpacing: "-0.01em" }}>Reclamar a cadetes</div>
              <div style={{ fontSize: 13, color: C.ink3, marginTop: 3 }}>{reales.length} cadetes · {num(tot.p)} paquetes en la calle · {plata(tot.v)}</div>
            </div>
            <button className="dv-x" onClick={onCerrar} aria-label="Cerrar">✕</button>
          </div>
          <div style={{ display: "flex", gap: 8, marginTop: 14, flexWrap: "wrap" }}>
            <input className="dv-input" placeholder="Buscar cadete" value={busca} onChange={(e) => setBusca(e.target.value)} />
            <div className="dv-seg sm">
              {[["todos", "Todos"], ["vencidos", `+${LIMITE_CALLE} días`], ["pendientes", "Sin reclamar hoy"]].map(([id, l]) => (
                <button key={id} className={filtro === id ? "on" : ""} onClick={() => setFiltro(id)}>{l}</button>
              ))}
            </div>
          </div>
        </div>

        <div className="dv-rt dv-rt-head">
          <span>Cadete</span>
          <span className="n">Debe</span><span className="n">Canc.</span><span className="n">Camb.</span>
          <span className="n dv-rt-x" title="Paquetes que ya se le reclamaron">Recl.</span>
          <span className="n dv-rt-x" title="Paquetes que devolvió al depósito desde septiembre">Trajo</span>
          <span className="n">$</span><span />
        </div>
        <div className="dv-modal-cuerpo" style={{ padding: 0 }}>
          {lista.length === 0 && <div style={{ color: C.ink3, fontSize: 14, padding: "24px 18px", textAlign: "center" }}>{reales.length ? "Nadie en este filtro." : "No hay nada en la calle para reclamar."}</div>}
          {lista.map((g) => {
            const env = enviados.get(g.cadete);
            const ab = abierto === g.cadete;
            return (
              <div key={g.cadete} className={"dv-rt-fila" + (env ? " hecho" : "") + (ab ? " ab" : "")}>
                <div className="dv-rt" onClick={() => setAbierto(ab ? null : g.cadete)}>
                  <span style={{ minWidth: 0 }}>
                    <span style={{ display: "flex", alignItems: "center", gap: 6 }}>
                      {g.vencidos > 0 && <span className="dv-dot" style={{ background: C.ambar, margin: 0 }} title={`${g.vencidos} con +${LIMITE_CALLE} días`} />}
                      <span style={{ fontWeight: 600, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{g.cadete}</span>
                    </span>
                    <span style={{ display: "block", fontSize: 12, color: C.ink3, marginTop: 2 }}>
                      {env ? "copiado recién" : g.ultimo ? `reclamado ${hace(g.ultimo)}` : "nunca reclamado"}{g.vencidos ? ` · ${g.vencidos} con +${LIMITE_CALLE} d` : ""}
                    </span>
                  </span>
                  <b className="n" style={{ color: C.ambar }}>{g.casos.length}</b>
                  <span className="n">{g.canc}</span>
                  <span className="n">{g.camb}</span>
                  <span className="n dv-rt-x">{g.recl}</span>
                  <span className="n dv-rt-x" style={{ color: g.trajo ? C.teal : C.ink3 }}>{g.trajo}</span>
                  <span className="n" style={{ color: C.ink2, fontSize: 13 }}>{millones(g.valor)}</span>
                  <span className="n" onClick={(e) => e.stopPropagation()}>
                    <button className={"dv-btn" + (env ? "" : " pri")} onClick={() => enviar(g)}>{env ? "Copiado ✓" : "Copiar"}</button>
                  </span>
                </div>
                {ab && (
                  <div style={{ padding: "0 18px 12px" }}>
                    <Lista titulo="Cancelados" items={g.casos.filter((c) => c.tipo === "CANCELADO")} />
                    <Lista titulo="Cambios" items={g.casos.filter((c) => c.tipo === "CAMBIO")} />
                    <pre className="dv-prev">{mensajeReclamo(g.cadete, g.casos)}</pre>
                  </div>
                )}
              </div>
            );
          })}
        </div>

        <div className="dv-modal-pie">
          “Copiar” deja el mensaje listo para pegar en el WhatsApp del cadete y marca esos paquetes como reclamados. Tocá un cadete para ver el detalle.
          {sinCadete ? ` ${sinCadete.casos.length} paquete(s) sin cadete real (sin asignar, “Repro gramar”, “Desasignado”) no se pueden reclamar: revisalos en LightData.` : ""}
        </div>
      </div>
    </div>
  );
}

// ---------------- Remitos ----------------
const ESTADO_REMITO = { emitido: "Esperando firma", por_confirmar: "Por confirmar", procesando: "Procesando en LightData", devuelto: "Devuelto al cliente", error: "Con error", anulado: "Anulado" };

// ---------------- Archivo de remitos devueltos: cliente → mes → remitos ----------------
// Las carpetas se arman con los datos de cada remito (cliente + mes de la firma): las fotos no se
// mueven ni se duplican en el storage, y un remito nuevo aparece solo en su carpeta.
const MESES = ["Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio", "Julio", "Agosto", "Septiembre", "Octubre", "Noviembre", "Diciembre"];
const mesDe = (iso) => { const d = diaAR(iso); return d ? d.slice(0, 7) : "sin-fecha"; };
const nombreMes = (k) => (k === "sin-fecha" ? "Sin fecha" : `${MESES[Number(k.slice(5, 7)) - 1]} ${k.slice(0, 4)}`);
function IconoCarpeta({ abierta }) {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke={abierta ? C.teal : C.ink2} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z" />
    </svg>
  );
}
async function firmarFotos(paths) {
  if (!paths.length) return {};
  const r = await authedFetch(`${SUPABASE_URL}/storage/v1/object/sign/remitos-firmados`, { method: "POST", body: JSON.stringify({ expiresIn: 3600, paths }) });
  const j = await r.json().catch(() => []);
  const out = {};
  (Array.isArray(j) ? j : []).forEach((x) => { if (x.signedURL && x.path) out[x.path] = `${SUPABASE_URL}/storage/v1${x.signedURL}`; });
  return out;
}

// Acciones poco frecuentes de un remito devuelto, escondidas en "⋯". Reemplazar la foto pide confirmación primero.
function MasAcciones({ rem, onReemplazar, subiendo, onImprimir }) {
  const [menu, setMenu] = useState(null); // posición en pantalla del menú abierto (fixed: no lo recorta ninguna tarjeta)
  const [confirma, setConfirma] = useState(false);
  const input = useRef();
  const caja = useRef();
  const pop = useRef();
  useEffect(() => {
    if (!menu) return;
    const fuera = (e) => { if (caja.current && !caja.current.contains(e.target) && !(pop.current && pop.current.contains(e.target))) setMenu(null); };
    const cerrar = () => setMenu(null);
    document.addEventListener("mousedown", fuera);
    window.addEventListener("scroll", cerrar, true);
    return () => { document.removeEventListener("mousedown", fuera); window.removeEventListener("scroll", cerrar, true); };
  }, [menu]);
  return (
    <div ref={caja} style={{ position: "relative" }}>
      <button className="dv-btn" aria-label="Más acciones" title="Más acciones" disabled={subiendo} style={{ padding: "7px 11px", letterSpacing: ".1em" }}
        onClick={(e) => { if (menu) { setMenu(null); return; } const b = e.currentTarget.getBoundingClientRect(); const abajo = window.innerHeight - b.bottom > 80; setMenu({ left: Math.max(8, b.right - 200), top: abajo ? b.bottom + 6 : b.top - (onImprimir ? 96 : 52) }); }}>{subiendo ? "…" : "⋯"}</button>
      {menu && createPortal(
        // Va al body: el vidrio (backdrop-filter) de las tarjetas encierra a los position:fixed y los recorta
        <div className="dv-menu" ref={pop} style={{ position: "fixed", left: menu.left, top: menu.top, bottom: "auto", right: "auto", zIndex: 75, minWidth: 200 }}>
          {onImprimir && <button onClick={() => { setMenu(null); onImprimir(); }}>Reimprimir</button>}
          <button onClick={() => { setMenu(null); setConfirma(true); }}>Reemplazar foto…</button>
        </div>, document.body)}
      <input ref={input} type="file" accept="image/*" capture="environment" style={{ display: "none" }} onChange={(e) => { onReemplazar(e.target.files[0]); e.target.value = ""; }} />
      {confirma && createPortal(
        <div className="dv-modal-fondo" onClick={() => setConfirma(false)}>
          <div className="dv-modal" style={{ width: "min(440px,100%)" }} onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Reemplazar foto">
            <div className="dv-modal-cab">
              <div style={{ fontWeight: 700, fontSize: 16 }}>¿Reemplazar la foto de {rem.codigo}?</div>
              <div style={{ fontSize: 13, color: C.ink2, marginTop: 6, lineHeight: 1.5 }}>Se cambia solo la imagen del remito firmado de <b>{rem.cliente}</b>. La foto actual queda guardada como registro y en LightData no cambia nada.</div>
            </div>
            <div className="dv-modal-pie" style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
              <button className="dv-btn" onClick={() => setConfirma(false)}>Cancelar</button>
              <button className="dv-btn pri" onClick={() => { setConfirma(false); input.current && input.current.click(); }}>Sí, elegir foto nueva</button>
            </div>
          </div>
        </div>, document.body)}
    </div>
  );
}

// ---------------- A gestionar: paquetes que llegan y no se sabe de quién son ----------------
// Ej.: un retiro que el cadete no pudo ubicar. Se carga con foto + quién lo trajo + nota, y queda en la
// bandeja "A gestionar" hasta vincularlo a un envío o cerrarlo con lo que se hizo.
async function comprimirFoto(file) {
  const img = await new Promise((ok, mal) => { const i = new Image(); i.onload = () => ok(i); i.onerror = mal; i.src = URL.createObjectURL(file); });
  const e = Math.min(1, 1600 / Math.max(img.naturalWidth, img.naturalHeight));
  const cv = document.createElement("canvas"); cv.width = Math.round(img.naturalWidth * e); cv.height = Math.round(img.naturalHeight * e);
  cv.getContext("2d").drawImage(img, 0, 0, cv.width, cv.height);
  URL.revokeObjectURL(img.src);
  return new Promise((ok) => cv.toBlob(ok, "image/jpeg", 0.72));
}

function CargarGestionar({ choferes, inicial = "", onGuardado, onCerrar, toast }) {
  const [fotos, setFotos] = useState([]); // { blob, url }
  const [cadete, setCadete] = useState("");
  const [nota, setNota] = useState(inicial);
  const [guardando, setGuardando] = useState(false);
  const input = useRef();
  useEffect(() => () => fotos.forEach((f) => URL.revokeObjectURL(f.url)), []); // eslint-disable-line react-hooks/exhaustive-deps
  async function agregar(files) {
    for (const f of [...(files || [])]) { try { const blob = await comprimirFoto(f); setFotos((x) => [...x, { blob, url: URL.createObjectURL(blob) }]); } catch { /* foto rota: se ignora */ } }
  }
  async function guardar() {
    setGuardando(true);
    try {
      const paths = [];
      for (const f of fotos) {
        const path = `gestionar/${Date.now()}-${Math.random().toString(36).slice(2, 7)}.jpg`;
        const up = await authedFetch(`${SUPABASE_URL}/storage/v1/object/remitos-firmados/${path}`, { method: "POST", headers: { "Content-Type": "image/jpeg" }, body: f.blob });
        if (!up.ok) throw new Error("No se pudo subir una foto");
        paths.push(path);
      }
      await sbFetch("paquetes_gestionar", { method: "POST", headers: { Prefer: "return=minimal" }, body: JSON.stringify({ creado_por: yo(), cadete: cadete.trim() || null, nota: nota.trim() || null, fotos: paths }) });
      registrar("a_gestionar", 1, cadete.trim() || null);
      toast("Paquete cargado en “A gestionar”");
      onGuardado();
    } catch (e) { toast("No se pudo guardar: " + String(e.message || e).slice(0, 80)); }
    setGuardando(false);
  }
  return createPortal(
    <div className="dv-modal-fondo" style={{ zIndex: 95 }} onClick={onCerrar}>
      <div className="dv-modal" style={{ width: "min(460px,100%)" }} onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Cargar paquete a gestionar">
        <div className="dv-modal-cab">
          <div style={{ fontWeight: 700, fontSize: 16 }}>Cargar paquete a gestionar</div>
          <div style={{ fontSize: 13, color: C.ink2, marginTop: 4 }}>Para un paquete que llegó y no se sabe de quién es. Queda pendiente hasta que alguien lo resuelva.</div>
        </div>
        <div className="dv-modal-cuerpo" style={{ padding: "12px 20px", display: "flex", flexDirection: "column", gap: 12 }}>
          <input ref={input} type="file" accept="image/*" capture="environment" multiple style={{ display: "none" }} onChange={(e) => { agregar(e.target.files); e.target.value = ""; }} />
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            {fotos.map((f, i) => <img key={i} src={f.url} alt={`Foto ${i + 1}`} style={{ width: 72, height: 72, objectFit: "cover", borderRadius: 10 }} />)}
            <button className="dv-btn" style={{ width: fotos.length ? 72 : "100%", height: 72, display: "inline-flex", alignItems: "center", justifyContent: "center", gap: 8 }} onClick={() => input.current.click()}>
              <IcoCamara size={20} />{fotos.length ? "" : "Sacar foto del paquete y la etiqueta"}
            </button>
          </div>
          <label style={{ display: "flex", flexDirection: "column", gap: 6, fontSize: 13 }}>
            <span>Lo trajo</span>
            <input className="dv-input" list="dv-choferes-g" placeholder="Elegí o escribí el cadete" value={cadete} onChange={(e) => setCadete(e.target.value)} />
            <datalist id="dv-choferes-g">{choferes.map((n) => <option key={n} value={n} />)}</datalist>
          </label>
          <label style={{ display: "flex", flexDirection: "column", gap: 6, fontSize: 13 }}>
            <span>Qué se sabe</span>
            <textarea className="dv-input" rows={3} style={{ resize: "vertical", padding: 10 }} placeholder="Ej.: retiro, no lo pudo ubicar. La etiqueta dice “Belgrano”." value={nota} onChange={(e) => setNota(e.target.value)} />
          </label>
        </div>
        <div className="dv-modal-pie" style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
          <button className="dv-btn" onClick={onCerrar}>Cancelar</button>
          <button className="dv-btn pri" disabled={guardando || (!fotos.length && !nota.trim())} onClick={guardar}>{guardando ? "Guardando…" : "Guardar a gestionar"}</button>
        </div>
      </div>
    </div>, document.body);
}

function Gestionar({ items, casos, onCambio, onAgregar, onIngreso, toast }) {
  const [ver, setVer] = useState("pendiente");
  const [fotos, setFotos] = useState({});
  const [visor, setVisor] = useState(null);
  const [vincular, setVincular] = useState(null); // item
  const [cerrar, setCerrar] = useState(null);     // item
  const [texto, setTexto] = useState("");
  const [notaNueva, setNotaNueva] = useState({});
  const lista = items.filter((x) => (ver === "pendiente" ? x.estado === "pendiente" : x.estado !== "pendiente"));
  useEffect(() => {
    const p = lista.flatMap((x) => x.fotos || []).filter((x) => !fotos[x]);
    if (p.length) firmarFotos(p).then((m) => setFotos((f) => ({ ...f, ...m }))).catch(() => {});
  }, [items, ver]); // eslint-disable-line react-hooks/exhaustive-deps
  const dias = (iso) => Math.floor((Date.now() - Date.parse(iso)) / 864e5);
  async function patch(it, cambios, msg) {
    try { await sbFetch(`paquetes_gestionar?id=eq.${it.id}`, { method: "PATCH", body: JSON.stringify(cambios) }); if (msg) toast(msg); onCambio(); }
    catch (e) { toast("No se pudo guardar: " + String(e.message || e).slice(0, 60)); }
  }
  const notaLog = (it, t) => [...(it.notas || []), { texto: t, por: yo(), at: new Date().toISOString() }];
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
        <div className="dv-seg sm">
          <button className={ver === "pendiente" ? "on" : ""} onClick={() => setVer("pendiente")}>Pendientes · {items.filter((x) => x.estado === "pendiente").length}</button>
          <button className={ver !== "pendiente" ? "on" : ""} onClick={() => setVer("cerrados")}>Resueltos</button>
        </div>
        <span style={{ flex: 1 }} />
        <button className="dv-btn pri" onClick={onAgregar}>+ Cargar paquete</button>
      </div>
      {!lista.length && <div style={{ ...card, padding: 28, textAlign: "center", color: C.ink3 }}>{ver === "pendiente" ? "No hay paquetes pendientes de gestionar." : "Todavía no hay paquetes resueltos."}</div>}
      {lista.map((it) => {
        const d = dias(it.creado_at);
        const caso = it.did ? casos.find((c) => Number(c.did) === Number(it.did)) : null;
        return (
          <div key={it.id} style={{ ...card, padding: 14, display: "flex", gap: 14, flexWrap: "wrap", borderColor: it.estado === "pendiente" && d >= 3 ? "rgba(245,192,68,.4)" : undefined }}>
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
              {(it.fotos || []).map((p, i) => (
                <button key={p} className="dv-foto-img" style={{ width: 88, height: 88, border: 0, borderRadius: 10, cursor: "zoom-in", padding: 0 }} onClick={() => setVisor({ it, i })} aria-label="Ver foto">
                  {fotos[p] ? <img src={fotos[p]} alt="Paquete" style={{ width: "100%", height: "100%", objectFit: "cover", borderRadius: 10 }} /> : <span style={{ fontSize: 11, color: C.ink3 }}>…</span>}
                </button>
              ))}
              {!(it.fotos || []).length && <div style={{ width: 88, height: 88, borderRadius: 10, background: "rgba(255,255,255,.04)", display: "flex", alignItems: "center", justifyContent: "center", color: C.ink3, fontSize: 11 }}>Sin foto</div>}
            </div>
            <div style={{ flex: "1 1 260px", minWidth: 0 }}>
              <div style={{ fontWeight: 600 }}>{it.estado === "pendiente" ? "Sin identificar" : it.estado === "vinculado" ? `Vinculado a #${it.did}${caso ? ` · ${caso.cliente}` : ""}` : "Resuelto"}</div>
              <div style={{ fontSize: 13, color: C.ink3, marginTop: 2 }}>Lo trajo {it.cadete || "—"} · {fecha(it.creado_at)} · cargó {it.creado_por || "—"}</div>
              {it.estado === "pendiente" && <div style={{ fontSize: 13, color: d >= 3 ? C.ambar : C.ink3, marginTop: 2 }}>{d === 0 ? "Cargado hoy" : `Hace ${d} día${d > 1 ? "s" : ""} sin resolver`}</div>}
              <div className="dv-notas" style={{ marginTop: 8 }}>
                {it.nota && <div className="dv-nota"><span>{it.nota}</span><small>{it.creado_por || "—"} · {fecha(it.creado_at)}</small></div>}
                {(it.notas || []).map((n, i) => <div key={i} className="dv-nota"><span>{n.texto}</span><small>{n.por || "—"} · {fecha(n.at)}</small></div>)}
                {it.resolucion && <div className="dv-nota"><span><b>Resolución:</b> {it.resolucion}</span><small>{it.resuelto_por || "—"} · {fecha(it.resuelto_at)}</small></div>}
                {it.estado === "pendiente" && (
                  <form style={{ display: "flex", gap: 8 }} onSubmit={(e) => { e.preventDefault(); const t = (notaNueva[it.id] || "").trim(); if (!t) return; patch(it, { notas: notaLog(it, t) }); setNotaNueva((x) => ({ ...x, [it.id]: "" })); }}>
                    <input className="dv-input" style={{ flex: 1 }} placeholder="Agregar nota: “Le escribí al cadete”…" value={notaNueva[it.id] || ""} onChange={(e) => setNotaNueva((x) => ({ ...x, [it.id]: e.target.value }))} />
                    <button className="dv-btn" type="submit" disabled={!(notaNueva[it.id] || "").trim()}>Agregar</button>
                  </form>
                )}
              </div>
              {it.estado === "pendiente" && (
                <div style={{ display: "flex", gap: 8, marginTop: 10, flexWrap: "wrap" }}>
                  <button className="dv-btn pri" onClick={() => { setVincular(it); setTexto(""); }}>Es este envío…</button>
                  <button className="dv-btn" onClick={() => { setCerrar(it); setTexto(""); }}>Resuelto</button>
                </div>
              )}
              {it.estado !== "pendiente" && <button className="dv-btn" style={{ marginTop: 10 }} onClick={() => patch(it, { estado: "pendiente", notas: notaLog(it, "Se reabrió") }, "Reabierto")}>Reabrir</button>}
            </div>
          </div>
        );
      })}
      {visor && <Visor items={(visor.it.fotos || []).map((p, i) => ({ path: p, titulo: `Paquete a gestionar · foto ${i + 1}`, sub: `Lo trajo ${visor.it.cadete || "—"} · ${fecha(visor.it.creado_at)}` }))} inicio={visor.i} onCerrar={() => setVisor(null)} />}
      {vincular && <VincularEnvio item={vincular} casos={casos} onCerrar={() => setVincular(null)} onElegir={async (env) => {
        const caso = casos.find((c) => Number(c.did) === Number(env.did));
        await patch(vincular, { estado: "vinculado", did: Number(env.did), resuelto_por: yo(), resuelto_at: new Date().toISOString(), notas: notaLog(vincular, `Vinculado a #${env.did}${env.cliente ? ` (${env.cliente})` : ""}`) },
          caso && (caso.etapa === "calle" || caso.etapa === "retiro") ? `Vinculado. ${caso.cliente}: pasa a depósito.` : "Vinculado al envío");
        if (caso && (caso.etapa === "calle" || caso.etapa === "retiro")) await onIngreso(caso);
        setVincular(null);
      }} />}
      {cerrar && createPortal(
        <div className="dv-modal-fondo" onClick={() => setCerrar(null)}>
          <div className="dv-modal" style={{ width: "min(440px,100%)" }} onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Marcar resuelto">
            <div className="dv-modal-cab"><div style={{ fontWeight: 700, fontSize: 16 }}>¿Qué se hizo con el paquete?</div></div>
            <div className="dv-modal-cuerpo" style={{ padding: "12px 20px" }}>
              <textarea className="dv-input" rows={3} autoFocus style={{ width: "100%", resize: "vertical", padding: 10 }} placeholder="Ej.: era de Ohpic, se le devolvió con el remito Ohpic-03" value={texto} onChange={(e) => setTexto(e.target.value)} />
            </div>
            <div className="dv-modal-pie" style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
              <button className="dv-btn" onClick={() => setCerrar(null)}>Cancelar</button>
              <button className="dv-btn pri" disabled={!texto.trim()} onClick={async () => { await patch(cerrar, { estado: "resuelto", resolucion: texto.trim(), resuelto_por: yo(), resuelto_at: new Date().toISOString() }, "Marcado como resuelto"); setCerrar(null); }}>Marcar resuelto</button>
            </div>
          </div>
        </div>, document.body)}
    </div>
  );
}

// Buscar el envío al que corresponde un paquete: primero en devoluciones, después en todos los envíos
function VincularEnvio({ item, casos, onElegir, onCerrar }) {
  const [q, setQ] = useState("");
  const [otros, setOtros] = useState([]);
  const [buscando, setBuscando] = useState(false);
  const enDev = q.trim().length >= 3 ? casos.filter((c) => coincideBusqueda(c, q)).slice(0, 12) : [];
  useEffect(() => {
    const t = q.trim();
    if (t.length < 4) { setOtros([]); return; }
    const h = setTimeout(async () => {
      setBuscando(true);
      try {
        const e = encodeURIComponent(t.replace(/[,()*]/g, " ").trim());
        const rows = await sbFetch(`envios_busqueda?or=(id_venta_ml.eq.${e},tracking.eq.${e},id_interno.eq.${e},direccion.ilike.*${e}*,nombre.ilike.*${e}*)&select=id_interno,razon_social,direccion,localidad,nombre,estado,cadete,id_venta_ml&limit=12`);
        setOtros((rows || []).filter((r) => !casos.some((c) => String(c.did) === String(r.id_interno))));
      } catch { setOtros([]); }
      setBuscando(false);
    }, 400);
    return () => clearTimeout(h);
  }, [q]); // eslint-disable-line react-hooks/exhaustive-deps
  const Fila = ({ did, titulo, sub, extra }) => (
    <button className="dv-listo" style={{ width: "100%", background: "none", border: 0, color: "inherit", font: "inherit", textAlign: "left" }} onClick={() => onElegir({ did, cliente: titulo })}>
      <span style={{ minWidth: 0, flex: 1 }}><b>{titulo}</b><span style={{ display: "block", fontSize: 12, color: C.ink3 }}>{sub}</span></span>
      <span style={{ fontSize: 12, color: C.ink3 }}>{extra}</span>
    </button>
  );
  return createPortal(
    <div className="dv-modal-fondo" onClick={onCerrar}>
      <div className="dv-modal" style={{ width: "min(560px,100%)" }} onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Vincular a un envío">
        <div className="dv-modal-cab">
          <div style={{ fontWeight: 700, fontSize: 16 }}>¿De qué envío es?</div>
          {item.nota && <div style={{ fontSize: 13, color: C.ink3, marginTop: 4 }}>Nota: {item.nota}</div>}
          <input className="dv-input" autoFocus style={{ width: "100%", marginTop: 10 }} placeholder="Venta, tracking, #envío, dirección o destinatario" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <div className="dv-modal-cuerpo" style={{ padding: "4px 12px" }}>
          {enDev.length > 0 && <div style={{ fontSize: 11, color: C.ink3, textTransform: "uppercase", letterSpacing: ".06em", padding: "8px 8px 2px" }}>En devoluciones</div>}
          {enDev.map((c) => <Fila key={c.did} did={c.did} titulo={c.cliente} sub={[c.direccion, c.localidad, c.ml_venta_id || c.tracking].filter(Boolean).join(" · ")} extra={`${tipoTxt(c.tipo)} · ${NOMBRE_ETAPA[c.etapa] || c.etapa}`} />)}
          {otros.length > 0 && <div style={{ fontSize: 11, color: C.ink3, textTransform: "uppercase", letterSpacing: ".06em", padding: "8px 8px 2px" }}>Otros envíos</div>}
          {otros.map((r) => <Fila key={r.id_interno} did={r.id_interno} titulo={r.razon_social || "—"} sub={[r.direccion, r.localidad, r.nombre].filter(Boolean).join(" · ")} extra={r.estado || ""} />)}
          {q.trim().length >= 3 && !enDev.length && !otros.length && <div style={{ padding: 20, textAlign: "center", color: C.ink3, fontSize: 13 }}>{buscando ? "Buscando…" : "No encontré nada con eso."}</div>}
        </div>
        <div className="dv-modal-pie" style={{ display: "flex", justifyContent: "flex-end" }}><button className="dv-btn" onClick={onCerrar}>Cancelar</button></div>
      </div>
    </div>, document.body);
}

// ---------------- Ubicaciones del cuartito: qué lugar tiene cada seller ----------------
function UbicacionesModal({ casos, mapa, onGuardar, onCerrar }) {
  const [busca, setBusca] = useState("");
  const [estado, setEstado] = useState({}); // cliente → "guardando" | "ok" | mensaje de error
  async function guardar(cliente, codigo) {
    setEstado((x) => ({ ...x, [cliente]: "guardando" }));
    const r = await onGuardar(cliente, codigo);
    setEstado((x) => ({ ...x, [cliente]: r && r.ok ? "ok" : (r && r.error) || "error" }));
  }
  const filas = useMemo(() => {
    const n = new Map();
    casos.forEach((c) => { if (c.etapa === "deposito" && !c.cerrado) n.set(c.cliente || "(sin cliente)", (n.get(c.cliente || "(sin cliente)") || 0) + 1); });
    Object.keys(mapa).forEach((k) => { if (!n.has(k)) n.set(k, 0); });
    // 27/11/2026 (caso Dinámica): también los sellers sin nada en el cuartito ahora (calle, devueltos, retiros),
    // así se les puede dar lugar antes de que llegue el paquete
    casos.forEach((c) => { if (c.cliente && !n.has(c.cliente)) n.set(c.cliente, 0); });
    return [...n.entries()].map(([cliente, cant]) => ({ cliente, cant })).sort((a, b) => b.cant - a.cant || a.cliente.localeCompare(b.cliente));
  }, [casos, mapa]);
  const q = busca.trim().toLowerCase();
  const qn = q.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  const vis = filas.filter((f) => !q || f.cliente.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").includes(qn) || String(mapa[f.cliente] || "").toLowerCase().includes(q));
  // Seller que todavía no aparece en ninguna devolución: se agrega con el nombre tal cual figura en LightData
  const nuevo = busca.trim().length >= 3 && !filas.some((f) => f.cliente.toLowerCase() === q) ? busca.trim() : null;
  return createPortal(
    <div className="dv-modal-fondo" onClick={onCerrar}>
      <div className="dv-modal" style={{ width: "min(560px,100%)" }} onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Ubicaciones del cuartito">
        <div className="dv-modal-cab">
          <div style={{ fontWeight: 700, fontSize: 16 }}>Ubicaciones en el cuartito</div>
          <div style={{ fontSize: 13, color: C.ink2, marginTop: 4 }}>Elegí el estante o caja de cada seller. Los que quedan en “Automático” van al piso de su letra (A–F → A-4, G–M → C-4, N–S → E-4, T–Z → D). Al escanear un ingreso, la app dice dónde guardarlo.<br /><b style={{ color: C.ink }}>DEP · stock propio</b>: para los sellers que operan desde nuestro depósito. Lo que se les devuelve se cierra solo al ingresar (pasa a “Devuelto al cliente” en LightData), sin remito con chofer.</div>
          <input className="dv-input" style={{ width: "100%", marginTop: 10 }} placeholder="Buscar seller o código" value={busca} onChange={(e) => setBusca(e.target.value)} />
        </div>
        <div className="dv-modal-cuerpo" style={{ padding: "4px 12px" }}>
          {nuevo && (
            <div className="dv-listo" style={{ cursor: "default" }}>
              <span style={{ minWidth: 0, flex: 1 }}>
                <b>{nuevo}</b>
                <span style={{ display: "block", fontSize: 12, color: C.ink3 }}>{vis.length ? "¿No es ninguno de abajo? Agregalo con el nombre como figura en LightData" : "No tiene devoluciones todavía: agregalo con el nombre como figura en LightData"}</span>
                {estado[nuevo] === "ok" && <span style={{ display: "block", fontSize: 12, color: C.teal }}>✓ Guardado</span>}
                {estado[nuevo] && !["ok", "guardando"].includes(estado[nuevo]) && <span style={{ display: "block", fontSize: 12, color: "#f87171" }}>No se guardó: {estado[nuevo]}</span>}
              </span>
              <select className="dv-input" style={{ width: 170, fontFamily: C.grotesk, fontWeight: 700 }} value="" onChange={(e) => e.target.value && guardar(nuevo, e.target.value)} aria-label={`Ubicación de ${nuevo}`}>
                <option value="">Elegir lugar…</option>
                {LUGARES.map((x) => <option key={x} value={x}>{NOTA_LUGAR[x] || x}</option>)}
              </select>
            </div>
          )}
          {vis.map((f) => {
            const sugerir = !mapa[f.cliente] && f.cant >= 5;
            return (
              <div key={f.cliente} className="dv-listo" style={{ cursor: "default" }}>
                <span style={{ minWidth: 0, flex: 1 }}>
                  <b>{f.cliente}</b>
                  <span style={{ display: "block", fontSize: 12, color: sugerir ? C.ambar : C.ink3 }}>{f.cant} en depósito{sugerir ? " · conviene darle lugar propio" : ""}</span>
                  {estado[f.cliente] === "guardando" && <span style={{ display: "block", fontSize: 12, color: C.ink3 }}>Guardando…</span>}
                  {estado[f.cliente] === "ok" && <span style={{ display: "block", fontSize: 12, color: C.teal }}>✓ Guardado</span>}
                  {estado[f.cliente] && !["ok", "guardando"].includes(estado[f.cliente]) && <span style={{ display: "block", fontSize: 12, color: "#f87171" }}>No se guardó: {estado[f.cliente]}</span>}
                </span>
{(() => {
                  const actual = mapa[f.cliente] || "";
                  return (
                    <select className="dv-input" style={{ width: 170, fontFamily: C.grotesk, fontWeight: 700, color: actual ? C.ink : C.ink3 }}
                      value={actual} onChange={(e) => guardar(f.cliente, e.target.value)} aria-label={`Ubicación de ${f.cliente}`}>
                      <option value="">Automático ({cajaPorLetra(f.cliente)})</option>
                      {actual && !LUGARES.includes(actual) && <option value={actual}>{actual} (viejo)</option>}
                      {LUGARES.map((x) => <option key={x} value={x}>{NOTA_LUGAR[x] || x}</option>)}
                    </select>
                  );
                })()}
              </div>
            );
          })}
        </div>
        <div className="dv-modal-pie" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
          <span style={{ fontSize: 12, color: C.ink3 }}>{Object.keys(mapa).length} sellers con lugar propio · se guarda solo</span>
          <button className="dv-btn pri" onClick={onCerrar}>Listo</button>
        </div>
      </div>
    </div>, document.body);
}

// ---------------- Ingresos del día: qué entró al depósito y dónde quedó (18/11/2026) ----------------
// Historial por día de lo que entró (escaneado/marcado en la app o por LightData), con el lugar de cada paquete.
// Se puede corregir el lugar de un paquete o, si el seller siempre va ahí, fijarlo como lugar del seller.
const horaAR = (iso) => (iso ? new Intl.DateTimeFormat("es-AR", { timeZone: "America/Argentina/Buenos_Aires", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(iso)) : "—");
const moverDia = (dia, n) => new Date(Date.parse(dia + "T12:00:00Z") + n * 864e5).toISOString().slice(0, 10);
// Notas del depósito (14/12/2026): una nota del día (post-it amarillo) y notas por paquete.
// Tabla deposito_notas: clave 'dia:YYYY-MM-DD' o 'did:<did>'. Texto vacío = se borra la nota.
async function guardarNota(clave, texto) {
  const t = String(texto || "").trim();
  if (!t) return sbFetch(`deposito_notas?clave=eq.${encodeURIComponent(clave)}`, { method: "DELETE", headers: { Prefer: "return=minimal" } });
  return sbFetch("deposito_notas?on_conflict=clave", {
    method: "POST", headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
    body: JSON.stringify([{ clave, texto: t, autor: yo(), actualizado_at: new Date().toISOString() }]),
  });
}
function NotaEditable({ clave, valor, onGuardado, placeholder, filas = 2, autoFocus, onListo }) {
  const [txt, setTxt] = useState(valor || "");
  const [estado, setEstado] = useState(null); // null | guardando | ok | error
  useEffect(() => { setTxt(valor || ""); }, [valor, clave]);
  const guardar = async () => {
    if ((txt || "").trim() === (valor || "").trim()) { if (onListo) onListo(); return; }
    setEstado("guardando");
    try { await guardarNota(clave, txt); onGuardado(clave, txt.trim()); setEstado("ok"); setTimeout(() => setEstado(null), 1500); if (onListo) onListo(); }
    catch (e) { setEstado("error"); }
  };
  return (
    <div style={{ position: "relative" }}>
      <textarea className="dv-nota" rows={filas} value={txt} placeholder={placeholder} autoFocus={autoFocus}
        onChange={(e) => setTxt(e.target.value)} onBlur={guardar}
        onKeyDown={(e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) e.currentTarget.blur(); if (e.key === "Escape" && onListo) { setTxt(valor || ""); onListo(); } }} />
      {estado && <span style={{ position: "absolute", right: 10, bottom: 8, fontSize: 11, color: estado === "error" ? "#b91c1c" : "#7a5c00" }}>{{ guardando: "Guardando…", ok: "✓ Guardada", error: "⚠ No se guardó, tocá afuera de nuevo" }[estado]}</span>}
    </div>
  );
}

function IngresosDiaModal({ casos, ubic = {}, codigosLugar = [], onLugar, onFijarSeller, onVerUbic, onCerrar }) {
  const hoy = hoyAR();
  const [dia, setDia] = useState(hoy);
  const [fLugar, setFLugar] = useState(null);
  const [busca, setBusca] = useState("");
  const todos = useMemo(() => ingresosDelDia(casos, dia, ubic), [casos, dia, ubic]);
  const lugares = useMemo(() => porLugar(todos), [todos]);
  const q = busca.trim().toLowerCase();
  const vis = todos.filter((i) => (!fLugar || i.lugar === fLugar) && (!q || coincideBusqueda(i, q)));
  const porTipo = todos.reduce((m, i) => ({ ...m, [i.tipo]: (m[i.tipo] || 0) + 1 }), {});
  const etiquetaDia = dia === hoy ? "Hoy" : dia === moverDia(hoy, -1) ? "Ayer" : `${dia.slice(8, 10)}/${dia.slice(5, 7)}`;
  const [notas, setNotas] = useState({}); // clave → texto
  const [editando, setEditando] = useState(null); // did con la nota abierta
  const claveDids = todos.map((i) => i.did).join(",");
  useEffect(() => {
    let vivo = true;
    const claves = [`dia:${dia}`, ...todos.map((i) => `did:${i.did}`)];
    const lotes = [];
    for (let k = 0; k < claves.length; k += 150) lotes.push(claves.slice(k, k + 150));
    Promise.all(lotes.map((l) => sbFetch(`deposito_notas?select=clave,texto&clave=in.(${l.map((c) => `"${c}"`).join(",")})`).catch(() => [])))
      .then((rs) => { if (vivo) setNotas(Object.fromEntries(rs.flat().map((r) => [r.clave, r.texto]))); });
    return () => { vivo = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dia, claveDids]);
  const alGuardar = (clave, texto) => setNotas((n) => { const x = { ...n }; if (texto) x[clave] = texto; else delete x[clave]; return x; });
  const conNota = todos.filter((i) => notas[`did:${i.did}`]).length;
  return createPortal(
    <div className="dv-modal-fondo" onClick={onCerrar}>
      <div className="dv-modal" style={{ width: "min(860px,100%)" }} onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Ingresos del día">
        <div className="dv-modal-cab">
          <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            <div style={{ fontWeight: 700, fontSize: 16 }}>Ingresos al depósito</div>
            <div style={{ flex: 1 }} />
            <button className="dv-btn" onClick={() => { setDia(moverDia(dia, -1)); setFLugar(null); }} aria-label="Día anterior">‹</button>
            <span style={{ minWidth: 56, textAlign: "center", fontWeight: 700, fontFamily: C.grotesk }}>{etiquetaDia}</span>
            <button className="dv-btn" disabled={dia >= hoy} onClick={() => { setDia(moverDia(dia, 1)); setFLugar(null); }} aria-label="Día siguiente">›</button>
            {dia !== hoy && <button className="dv-btn" onClick={() => { setDia(hoy); setFLugar(null); }}>Hoy</button>}
          </div>
          <div style={{ fontSize: 13, color: C.ink2, marginTop: 6 }}>
            <b style={{ color: C.ink, fontFamily: C.grotesk, fontSize: 15 }}>{num(todos.length)}</b> paquete{todos.length !== 1 ? "s" : ""} entraron
            {todos.length > 0 && <span style={{ color: C.ink3 }}> · {Object.entries(porTipo).map(([t, n]) => `${n} ${tipoTxt(t).toLowerCase()}${n > 1 && t !== "NO_ENTREGADO" ? "s" : ""}`).join(" · ")}</span>}
          </div>
          {lugares.length > 0 && (
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 10 }}>
              <button className={"dv-btn" + (!fLugar ? " on" : "")} onClick={() => setFLugar(null)}>Todos {todos.length}</button>
              {lugares.map((l) => <button key={l.lugar} className={"dv-btn" + (fLugar === l.lugar ? " on" : "")} onClick={() => setFLugar(fLugar === l.lugar ? null : l.lugar)} title={`Ver lo que fue a ${l.lugar}`}>📍 {l.lugar} <b style={{ marginLeft: 4 }}>{l.cant}</b></button>)}
            </div>
          )}
          <div style={{ marginTop: 10 }}>
            <NotaEditable clave={`dia:${dia}`} valor={notas[`dia:${dia}`]} onGuardado={alGuardar} filas={notas[`dia:${dia}`] ? 3 : 1}
              placeholder={`📝 Notas del día${dia === hoy ? "" : ` (${etiquetaDia})`}… se guarda al tocar afuera`} />
          </div>
          <div style={{ display: "flex", gap: 6, alignItems: "center", marginTop: 8 }}>
            <input className="dv-input" style={{ width: "100%" }} placeholder="Buscar seller, venta, cadete…" value={busca} onChange={(e) => setBusca(e.target.value)} />
            {conNota > 0 && <span className="dv-tag nota" style={{ flexShrink: 0 }}>📝 {conNota} con nota</span>}
          </div>
        </div>
        <div className="dv-modal-cuerpo" style={{ padding: "4px 12px" }}>
          {!vis.length && <div style={{ padding: 24, textAlign: "center", color: C.ink3 }}>{todos.length ? "Nada con ese filtro." : `No entró nada ${dia === hoy ? "hoy" : "ese día"}.`}</div>}
          {vis.map((i) => {
            const ch = choferDe(i);
            const editable = i.etapa === "deposito" && !i.cerrado;
            return (
              <div key={i.did} className={"dv-listo" + (notas[`did:${i.did}`] ? " con-nota" : "")} style={{ cursor: "default", alignItems: "center", gap: 12 }}>
                {/* El lugar es la etiqueta grande de la izquierda; tocándola se cambia (select invisible encima) */}
                <label className={"dv-loc" + (i.ubicacion_manual ? " manual" : "") + (editable ? " edit" : "")}
                  title={editable ? (i.ubicacion_manual ? `Movido a mano (el de ${i.cliente} es ${i.lugar_seller}). Tocá para cambiar` : "Tocá para cambiar el lugar") : "Ya no está en el cuartito"}>
                  {i.lugar}
                  {editable && (
                    <select value={i.ubicacion_manual || ""} onChange={(e) => onLugar(i.did, e.target.value)} aria-label={`Lugar de #${i.did}`}>
                      <option value="">{i.lugar_seller} (el del seller)</option>
                      {codigosLugar.filter((x) => x !== i.lugar_seller).map((x) => <option key={x} value={x}>{x}</option>)}
                    </select>
                  )}
                </label>
                <span style={{ minWidth: 0, flex: 1 }}>
                  <b>{i.cliente || "(sin cliente)"}</b> <span className={"dv-tag" + (i.tipo === "CAMBIO" ? " cb" : "")}>{tipoTxt(i.tipo)}</span>
                  {i.etapa !== "deposito" && <span className="dv-tag" style={{ marginLeft: 4 }}>{i.etapa === "devuelto" ? "ya devuelto" : "volvió a salir"}</span>}
                  <span style={{ display: "block", fontSize: 12, color: C.ink3, marginTop: 2 }}>
                    #{i.did}{ch ? ` · ${ch.nombre}` : ""} · {i.via === "app" ? `ingresó ${i.ingreso_por || "equipo"}` : "por LightData"}
                    {i.lugar_cambiado && <span style={{ color: C.ink2 }}> · movido a mano (era {i.lugar_seller})</span>}
                  </span>
                  {(() => {
                    const e = estadoLD(i);
                    if (!e || i.via !== "app") return null;
                    const t = { ok: ["✓ Ya no lo tiene el cadete en LightData", C.ink3], pendiente: ["⏳ LightData: sacándoselo al cadete…", C.ambar], error: [`⚠ LightData no lo pudo pasar: ${String(i.ld_reasignado_error || "").slice(0, 60)}`, "#f87171"] }[e];
                    return <span style={{ display: "block", fontSize: 11.5, color: t[1], marginTop: 2 }}>{t[0]}</span>;
                  })()}
                  {editando === i.did ? (
                    <span style={{ display: "block", marginTop: 6 }}>
                      <NotaEditable clave={`did:${i.did}`} valor={notas[`did:${i.did}`]} onGuardado={alGuardar} autoFocus placeholder="Nota para este paquete… (vacía = se borra)" onListo={() => setEditando(null)} />
                    </span>
                  ) : notas[`did:${i.did}`] ? (
                    <span className="dv-nota-linea" onClick={() => setEditando(i.did)} title="Tocá para editar la nota">📝 {notas[`did:${i.did}`]}</span>
                  ) : null}
                </span>
                {editando !== i.did && !notas[`did:${i.did}`] && <button className="dv-btn" style={{ height: 30, fontSize: 12, flexShrink: 0 }} onClick={() => setEditando(i.did)} title="Agregar una nota a este paquete">📝 Nota</button>}
                {editable && i.lugar_cambiado && <button className="dv-btn" style={{ height: 30, fontSize: 12, flexShrink: 0 }} onClick={() => onFijarSeller(i.cliente, i.lugar, i.did)} title={`Guardar ${i.lugar} como lugar fijo de ${i.cliente}: los próximos ingresos ya te van a decir ${i.lugar}`}>Fijar para {String(i.cliente || "").split(" ")[0]}</button>}
                <span style={{ fontSize: 13, color: C.ink3, fontFamily: C.grotesk, flexShrink: 0, minWidth: 40, textAlign: "right" }}>{horaAR(i.ingreso_at)}</span>
              </div>
            );
          })}
        </div>
        <div className="dv-modal-pie" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
          <button className="dv-btn" onClick={onVerUbic} title="Qué estante o caja tiene cada seller">Lugar por seller…</button>
          <span style={{ flex: 1 }} />
          {(() => {
            const aImprimir = vis.filter((i) => i.tipo === "CAMBIO"); // los cancelados/no entregados ya traen la etiqueta de ML o LightData
            return (<>
              <button className="dv-btn" disabled={!aImprimir.length} onClick={() => imprimirEtiquetas(aImprimir, dia, window.open("", "_blank"))}
                title="Etiquetas para los cambios que llegan sin etiqueta: planilla A4 de 10 para cortar y pegar. Imprime los cambios que se ven en la lista (respeta el filtro de lugar y la búsqueda)">
                Imprimir etiquetas de cambios ({aImprimir.length})
              </button>
            </>);
          })()}
          <button className="dv-btn pri" onClick={onCerrar}>Listo</button>
        </div>
      </div>
    </div>, document.body);
}

// ---------------- Ingreso a depósito escaneando la etiqueta del paquete ----------------
// Continuo (acá no hace falta foto de prueba): lee el QR/código de barras de la etiqueta de ML o de LightData,
// busca la devolución y la pasa a depósito al toque. Se puede tipear la venta/tracking si la etiqueta está rota.
function IngresoEscaner({ casos, ubic = {}, arDids = new Set(), onIngresar, onIngresarOtro, onDuplicado, onAResolver, onCerrar, onGestionar, codigosLugar = [], onLugar }) {
  const video = useRef();
  const casosRef = useRef(casos); casosRef.current = casos;
  const ultimo = useRef({ t: "", at: 0 });
  const hechos = useRef(new Set());
  const [lecturas, setLecturas] = useState([]); // { id, tipo: ok|ya|no, titulo, sub }
  const [error, setError] = useState(null);
  const [manual, setManual] = useState("");
  const [flash, setFlash] = useState(null);
  const [actualId, setActualId] = useState(null); // la lectura que se muestra en la hoja de abajo
  const [panel, setPanel] = useState(null); // null | "tipear" | "todos" | "revisar"

  async function procesar(texto) {
    const ahora = Date.now();
    if (texto === ultimo.current.t && ahora - ultimo.current.at < 4000) return; // la misma etiqueta sigue en cuadro
    ultimo.current = { t: texto, at: ahora };
    const c = casoDeEtiqueta(casosRef.current, texto);
    let l;
    let otro = null;
    if (c && arDids.has(Number(c.did))) return avisar({ tipo: "ya", donde: LUGAR_AR, titulo: `${c.cliente} · está a resolver`, sub: `#${c.did}: esperando respuesta del seller. Guardalo en AR.` }, ahora);
    if (!c && onIngresarOtro) otro = await onIngresarOtro(texto); // cualquier envío que vuelve (ej. nadie en domicilio varias veces)
    const leido = etiquetaLegible(texto);
    if (!c && otro && otro.did && arDids.has(Number(otro.did))) return avisar({ tipo: "ya", donde: LUGAR_AR, titulo: `${otro.cliente || "Envío"} · está a resolver`, sub: `#${otro.did}: esperando respuesta del seller. Guardalo en AR.` }, ahora);
    if (!c && otro && otro.entregado && otro.candidatos.length === 1 && !otro.flojo) return procesarCaso(otro.candidatos[0], ahora, `por la etiqueta del envío original #${otro.did}`);
    if (!c && otro && otro.entregado && (otro.candidatos.length > 1 || (otro.flojo && otro.candidatos.length))) l = { tipo: "elegir", titulo: `${otro.cliente || "Envío"} · ${otro.flojo && otro.candidatos.length === 1 ? "¿es este retiro?" : "¿cuál de estos retiros o cambios es?"}`, sub: `La etiqueta es del envío original #${otro.did} (entregado)${otro.flojo ? ". Coincide la dirección, revisá el seller" : ""}`, candidatos: otro.candidatos };
    else if (!c && otro && otro.entregado) l = { tipo: "no", dup: true, envio: { ...otro, entregado: true }, leido: String(texto).slice(0, 80), donde: "B", titulo: `${otro.cliente || "Envío"} · figura entregado`, sub: `#${otro.did} figura entregado y no hay un cambio abierto de esa venta. Si es un paquete duplicado, tocá “Es duplicado”.` };
    else if (!c && otro && otro.abierto) l = { tipo: "reparto", abierto: true, envio: otro, titulo: `${otro.cliente || "Envío"} · volvió sin entregar`, sub: `#${otro.did} · ${otro.estado || ""}${otro.cadete ? ` · ${otro.cadete}` : ""}. ¿Se consulta con el seller o se devuelve?` };
    else if (!c && otro && otro.enReparto) l = { tipo: "reparto", envio: otro, titulo: `${otro.cliente || "Envío"} · está en reparto${otro.cadete ? ` con ${otro.cadete}` : ""}`, sub: `#${otro.did} · ${otro.estado || ""}. No lo ingresé: ¿es un duplicado?` };
    else if (!c && otro && otro.ok) l = { tipo: "ok", did: otro.did, titulo: `${otro.cliente || "Envío"} · no entregado`, sub: [otro.direccion, otro.estado, "pasa a depósito"].filter(Boolean).join(" · "), donde: ubicacionDe(otro.cliente, ubic).codigo };
    else if (!c && otro && otro.ya) l = { tipo: "ya", donde: ubicacionDe(otro.cliente, ubic).codigo, titulo: `${otro.cliente || "Envío"} · ya estaba ingresado`, sub: "Ya está en depósito, no hace falta hacer nada más" };
    else if (!c) l = { tipo: "no", leido: String(texto).slice(0, 80), titulo: "No lo encontré en el sistema", sub: `Leí ${leido}. Si se cargó hoy puede que todavía no esté; cargalo en “A gestionar”.` };
    else return procesarCaso(c, ahora);
    avisar(l, ahora);
  }
  async function procesarCaso(c, ahora = Date.now(), como = "") {
    let l;
    if (hechos.current.has(c.did) || c.etapa === "deposito") l = { tipo: "ya", donde: c.ubicacion_manual || ubicacionDe(c.cliente, ubic).codigo, titulo: `${c.cliente} · ya estaba en depósito`, sub: "Ya está ingresado, no hace falta hacer nada más" };
    else if (c.etapa === "devuelto" || c.cerrado) l = { tipo: "no", donde: "B", titulo: `${c.cliente} · ${c.etapa === "devuelto" ? "figura devuelto al seller" : "está cerrado"}`, sub: `#${c.did}: el sistema dice que ya no debería estar acá. Separalo en B y avisá para revisarlo.` };
    else {
      hechos.current.add(c.did);
      const ok = await onIngresar(c, como);
      l = ok ? { tipo: "ok", did: c.did, titulo: `${c.cliente} · ${tipoTxt(c.tipo).toLowerCase()}`, sub: [como ? `Cambio #${c.did} encontrado ${como}` : null, c.direccion, c.cadete ? `lo trajo ${c.cadete}` : null].filter(Boolean).join(" · "), donde: ubicacionDe(c.cliente, ubic).codigo }
        : { tipo: "no", titulo: "No se pudo guardar", sub: "Probá de nuevo" };
      if (!ok) hechos.current.delete(c.did);
    }
    avisar(l, ahora);
  }
  async function resolverReparto(l, accion) {
    setLecturas((x) => x.filter((y) => y.id !== l.id));
    if (accion === "nada") return;
    const ahora = Date.now();
    if (accion === "resolver") {
      const r = await onAResolver(l.envio);
      return avisar(r && r.ok ? { tipo: "ok", titulo: `${l.envio.cliente || "Envío"} · a resolver`, sub: r.okLD ? "Ya no lo tiene el cadete (quedó en “Quedo en el Deposito”). Consultalo con el seller." : "Quedó a resolver. ⚠ LightData no se actualizó: pasalo a mano a “Quedo en el Deposito”.", donde: "AR" } : { tipo: "no", titulo: "No se pudo guardar", sub: "Probá de nuevo" }, ahora);
    }
    if (accion === "duplicado") {
      const ok = await onDuplicado(l.envio);
      return avisar(ok ? { tipo: "ok", titulo: `${l.envio.cliente || "Envío"} · duplicado`, sub: l.envio.entregado ? `Quedó en “A gestionar” para devolver al seller. LightData no se tocó.` : `Quedó en “A gestionar”. LightData no se tocó: #${l.envio.did} sigue con su cadete.`, donde: "B" } : { tipo: "no", titulo: "No se pudo guardar", sub: "Probá de nuevo" }, ahora);
    }
    const otro = await onIngresarOtro(String(l.envio.did), { forzar: true });
    avisar(otro && otro.ok ? { tipo: "ok", did: otro.did, titulo: `${otro.cliente || "Envío"} · no entregado`, sub: [otro.direccion, "pasa a depósito"].filter(Boolean).join(" · "), donde: ubicacionDe(otro.cliente, ubic).codigo } : { tipo: "no", titulo: "No se pudo ingresar", sub: "Probá de nuevo" }, ahora);
  }
  function avisar(l, ahora) {
    try { navigator.vibrate && navigator.vibrate(l.tipo === "ok" ? 60 : [40, 60, 40]); } catch {}
    setFlash(l); setTimeout(() => setFlash((f) => (f === l ? null : f)), 2200);
    // La misma etiqueta que sigue en cuadro vuelve a leerse a los 4 s: un aviso repetido reemplaza al anterior (no suma)
    setLecturas((x) => [{ ...l, id: ahora, dondeSeller: l.donde }, ...x.filter((y) => l.tipo === "ok" || !(y.titulo === l.titulo && y.sub === l.sub))].slice(0, 60));
    setActualId(ahora);
    // Lo que no pide decisión (entró / ya estaba) se va solo; lo que pide decisión queda hasta que se toque
    if (l.tipo === "ok" || l.tipo === "ya") setTimeout(() => setActualId((a) => (a === ahora ? null : a)), 4000);
  }

  useEffect(() => {
    let stream, timer, vivo = true;
    const cv = document.createElement("canvas");
    const det = "BarcodeDetector" in window ? new window.BarcodeDetector({ formats: ["qr_code", "code_128", "ean_13", "data_matrix"] }) : null;
    (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" }, width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false });
        if (!vivo) { stream.getTracks().forEach((t) => t.stop()); return; }
        video.current.srcObject = stream; await video.current.play();
      } catch { setError("No se pudo abrir la cámara. Podés tipear la venta o el tracking abajo."); return; }
      let ocupado = false;
      timer = setInterval(async () => {
        const v = video.current;
        if (ocupado || !v || !v.videoWidth) return;
        ocupado = true;
        try {
          let texto = null;
          if (det) { const r = await det.detect(v).catch(() => []); if (r && r[0]) texto = r[0].rawValue; }
          if (!texto) {
            const e = 800 / v.videoWidth; cv.width = 800; cv.height = Math.round(v.videoHeight * e);
            const cx = cv.getContext("2d"); cx.drawImage(v, 0, 0, cv.width, cv.height);
            const r = jsQR(cx.getImageData(0, 0, cv.width, cv.height).data, cv.width, cv.height, { inversionAttempts: "dontInvert" });
            if (r) texto = r.data;
          }
          if (texto && !codigoDeQR(texto)) await procesar(texto); // un QR de remito no es una etiqueta
        } finally { ocupado = false; }
      }, 280);
    })();
    return () => { vivo = false; clearInterval(timer); if (stream) stream.getTracks().forEach((t) => t.stop()); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // 20/11: diseño nuevo (escanerUI), misma lógica. El último resultado se muestra en una hoja abajo;
  // la lista completa se abre desde la barra (Ingresados / A revisar) y "tipear" desde el botón del medio.
  const nOk = lecturas.filter((l) => l.tipo === "ok").length;
  const pendientes = lecturas.filter((l) => l.tipo !== "ok" && l.tipo !== "ya");
  const actual = actualId != null ? lecturas.find((l) => l.id === actualId) : null;
  const TITULO = { ok: "Entró a depósito", ya: "Ya estaba en depósito", no: "Revisar", reparto: "A revisar", elegir: "¿Cuál es?" };
  const quitarDeLista = (l) => setLecturas((x) => x.filter((y) => y.id !== l.id));
  function cambiarLugarLectura(l, v) {
    onLugar(l.did, v);
    setLecturas((x) => x.map((y) => (y.id === l.id ? { ...y, manual: v, donde: v || y.dondeSeller || y.donde } : y)));
  }
  function acciones(l) {
    return (
      <>
        {l.candidatos && l.candidatos.map((k) => (
          <button key={k.did} className="esc-btn suave" style={{ textAlign: "left", fontSize: 14 }}
            onClick={() => { quitarDeLista(l); setActualId(null); procesarCaso(k, Date.now(), "por la etiqueta del envío original"); }}>
            Es este: #{k.did} · {String(k.direccion || "").split(/\s\/\s|Referencia/)[0]}
          </button>))}
        {l.tipo === "reparto" && l.abierto && <>
          <div className="esc-botones"><button className="esc-btn glow-amb" onClick={() => { setActualId(null); resolverReparto(l, "resolver"); }}>A resolver con el seller</button></div>
          <div className="esc-botones">
            <button className="esc-btn suave" onClick={() => { setActualId(null); resolverReparto(l, "ingresar"); }}>Devolver al seller</button>
            <button className="esc-btn suave" onClick={() => { setActualId(null); resolverReparto(l, "nada"); }}>Dejar</button>
          </div>
        </>}
        {l.tipo === "reparto" && !l.abierto && <>
          <div className="esc-botones"><button className="esc-btn glow-amb" onClick={() => { setActualId(null); resolverReparto(l, "duplicado"); }}>Es duplicado</button></div>
          <div className="esc-botones">
            <button className="esc-btn suave" onClick={() => { setActualId(null); resolverReparto(l, "ingresar"); }}>No se entrega, ingresar</button>
            <button className="esc-btn suave" onClick={() => { setActualId(null); resolverReparto(l, "nada"); }}>Dejar</button>
          </div>
        </>}
        {l.dup && <div className="esc-botones"><button className="esc-btn glow-amb" onClick={() => { setActualId(null); resolverReparto(l, "duplicado"); }}>Es duplicado</button></div>}
        {l.tipo === "no" && onGestionar && <div className="esc-botones"><button className="esc-btn suave" onClick={() => onGestionar(l.leido)}>Cargar en “A gestionar”</button></div>}
      </>
    );
  }
  function lugar(l) {
    if (!l.donde) return null;
    return (
      <>
        <div className="esc-lugar"><span className="esc-etq" style={{ padding: 0 }}><IcoEstanteEsc />Guardalo en</span><b>{l.donde}</b></div>
        {l.tipo === "ok" && l.did && onLugar && (
          <label className="esc-grupo esc-fila" style={{ cursor: "pointer" }}>
            <span className="k">Cambiar lugar</span>
            <select className="dv-lugar-sel" aria-label="Cambiar el lugar" value={l.manual || ""} onChange={(e) => cambiarLugarLectura(l, e.target.value)}>
              <option value="">{l.dondeSeller || l.donde}</option>
              {codigosLugar.filter((x) => x !== (l.dondeSeller || l.donde)).map((x) => <option key={x} value={x}>{x}</option>)}
            </select>
          </label>
        )}
      </>
    );
  }
  return createPortal(
    <div className="esc">
      <style>{ESC_CSS}{`.dv-lugar-sel{background:transparent;border:0;color:rgba(255,255,255,.75);font:inherit;font-size:15px;text-align:right;max-width:55%;-webkit-appearance:none;appearance:none;cursor:pointer}.dv-lugar-sel option{background:#151626;color:#fff}`}</style>
      <video ref={video} playsInline muted className="esc-video" />
      <div className="esc-vineta" />
      <EscMarco estado={actual ? (actual.tipo === "ok" ? "ok" : actual.tipo === "ya" ? null : "aviso") : null} />
      <EscArriba titulo="Ingreso a depósito" onVolver={onCerrar} volverLabel="Terminar" derecha={<EscPastilla>{nOk} {nOk === 1 ? "ingresado" : "ingresados"}</EscPastilla>} />
      {!actual && !panel && <EscAyuda tono={error ? "aviso" : null}>{error || "QR o código de barras · entra solo"}</EscAyuda>}

      {actual && !panel && (
        <EscHoja titulo={TITULO[actual.tipo] || "Resultado"} onCerrar={() => setActualId(null)} cerrarLabel="Cerrar">
          <EscEtiqueta icono={actual.tipo === "ok" ? <IcoOk /> : <IcoAviso />} tono={actual.tipo === "ok" ? "ok" : actual.tipo === "ya" ? null : "aviso"}>{actual.titulo}</EscEtiqueta>
          {actual.sub ? <div className="esc-sub">{actual.sub}</div> : null}
          {lugar(actual)}
          {acciones(actual)}
        </EscHoja>
      )}

      {panel === "tipear" && (
        <EscHoja titulo="Tipear código" onCerrar={() => setPanel(null)} cerrarLabel="Cancelar">
          <form onSubmit={(e) => { e.preventDefault(); if (manual.trim()) { ultimo.current = { t: "", at: 0 }; procesar(manual.trim()); setManual(""); setPanel(null); } }} style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            <input className="esc-input" autoFocus inputMode="text" placeholder="Etiqueta rota: venta, tracking o #envío" value={manual} onChange={(e) => setManual(e.target.value)} />
            <div className="esc-botones"><button className="esc-btn glow-teal" type="submit" disabled={!manual.trim()}>Ingresar</button></div>
          </form>
        </EscHoja>
      )}

      {(panel === "todos" || panel === "revisar") && (
        <EscHoja titulo={panel === "revisar" ? "A revisar" : "Escaneados ahora"} onCerrar={() => setPanel(null)} cerrarLabel="Volver a la cámara">
          {(panel === "revisar" ? pendientes : lecturas).length === 0 && <div className="esc-nota">{panel === "revisar" ? "No hay nada para revisar." : "Todavía no escaneaste nada."}</div>}
          {(panel === "revisar" ? pendientes : lecturas).slice(0, 40).map((l) => (
            <div key={l.id} className="esc-grupo" style={{ padding: "12px 14px", display: "flex", flexDirection: "column", gap: 8 }}>
              <EscEtiqueta icono={l.tipo === "ok" ? <IcoOk /> : <IcoAviso />} tono={l.tipo === "ok" ? "ok" : l.tipo === "ya" ? null : "aviso"}>{l.titulo}{l.donde ? ` → ${l.donde}` : ""}</EscEtiqueta>
              {l.sub ? <div className="esc-sub" style={{ fontSize: 13 }}>{l.sub}</div> : null}
              {l.tipo === "ok" && l.did && onLugar ? lugar({ ...l, donde: null }) : null}
              {acciones(l)}
            </div>
          ))}
        </EscHoja>
      )}

      <EscBarra
        izq={{ n: nOk, label: "Ingresados", onClick: () => setPanel((x) => (x === "todos" ? null : "todos")) }}
        der={{ n: pendientes.length, label: "A revisar", punto: pendientes.length ? "#ffcc4d" : null, onClick: () => setPanel((x) => (x === "revisar" ? null : "revisar")) }}
        onCentro={() => setPanel((x) => (x === "tipear" ? null : "tipear"))}
      />
    </div>, document.body);
}

// ---------------- Listos para devolver: la app propone los remitos ----------------
function ListosModal({ grupos, ubic = {}, onArmar, onCerrar }) {
  const [tildes, setTildes] = useState(() => Object.fromEntries(grupos.map((g) => [g.cliente, g.vencidos > 0])));
  const elegidos = grupos.filter((g) => tildes[g.cliente]);
  const envios = elegidos.reduce((s, g) => s + g.casos.length, 0);
  const remitos = elegidos.reduce((s, g) => s + Math.ceil(g.casos.length / MAX_POR_REMITO), 0);
  return createPortal(
    <div className="dv-modal-fondo" onClick={onCerrar}>
      <div className="dv-modal" style={{ width: "min(620px,100%)" }} onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Listos para devolver">
        <div className="dv-modal-cab">
          <div style={{ fontWeight: 700, fontSize: 16 }}>Listos para devolver</div>
          <div style={{ fontSize: 13, color: C.ink2, marginTop: 4 }}>Todo lo que está en depósito y todavía no tiene remito, por seller, el más viejo arriba. Vienen tildados los que tienen paquetes de más de {LIMITE_DEPOSITO} días.</div>
        </div>
        <div className="dv-modal-cuerpo" style={{ padding: "6px 12px" }}>
          {!grupos.length && <div style={{ padding: 24, textAlign: "center", color: C.ink3 }}>No hay nada en depósito sin remito.</div>}
          {grupos.map((g) => (
            <label key={g.cliente} className="dv-listo">
              <input type="checkbox" checked={!!tildes[g.cliente]} onChange={(e) => setTildes((t) => ({ ...t, [g.cliente]: e.target.checked }))} style={{ width: 18, height: 18, accentColor: C.teal }} />
              <span style={{ minWidth: 0, flex: 1 }}>
                <b>{g.cliente}</b> <span className="dv-tag ub">📍 {ubicacionDe(g.cliente, ubic).codigo}</span>
                {[...new Set(g.casos.map((c) => c.ubicacion_manual).filter(Boolean))].map((u) => <span key={u} className="dv-tag ub" style={{ marginLeft: 4 }}>+ {g.casos.filter((c) => c.ubicacion_manual === u).length} en {u}</span>)}
                <span style={{ display: "block", fontSize: 12, color: C.ink3 }}>{g.casos.length} paquete{g.casos.length !== 1 ? "s" : ""} · {plata(g.valor)}{g.casos.length > MAX_POR_REMITO ? ` · ${Math.ceil(g.casos.length / MAX_POR_REMITO)} remitos (de a ${MAX_POR_REMITO})` : ""}</span>
              </span>
              <span style={{ textAlign: "right", fontSize: 13 }}>
                <b style={{ fontFamily: C.grotesk, fontSize: 15, color: g.vencidos ? C.ambar : C.ink }}>{g.maxDias} d</b>
                <span style={{ display: "block", fontSize: 12, color: g.vencidos ? C.ambar : C.ink3 }}>{g.vencidos ? `${g.vencidos} vencido${g.vencidos > 1 ? "s" : ""}` : "el más viejo"}</span>
              </span>
            </label>
          ))}
        </div>
        <div className="dv-modal-pie" style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
          <button className="dv-btn" onClick={() => setTildes(Object.fromEntries(grupos.map((g) => [g.cliente, elegidos.length !== grupos.length])))}>{elegidos.length === grupos.length ? "Destildar todos" : "Tildar todos"}</button>
          <span style={{ flex: 1 }} />
          <button className="dv-btn" onClick={onCerrar}>Cancelar</button>
          <button className="dv-btn pri" disabled={!elegidos.length} onClick={() => onArmar(elegidos.flatMap((g) => g.casos))}>{elegidos.length ? `Armar ${remitos} remito${remitos !== 1 ? "s" : ""} · ${envios} paquetes` : "Elegí al menos un seller"}</button>
        </div>
      </div>
    </div>, document.body);
}

// Celular: la sección se usa sobre todo en la compu; en el celu lo importante es la cámara (ingreso y remitos)
function useEsCelu() {
  const q = "(max-width: 700px)";
  const [es, setEs] = useState(() => typeof window !== "undefined" && window.matchMedia && window.matchMedia(q).matches);
  useEffect(() => {
    if (!window.matchMedia) return;
    const m = window.matchMedia(q); const f = () => setEs(m.matches);
    m.addEventListener ? m.addEventListener("change", f) : m.addListener(f);
    return () => (m.removeEventListener ? m.removeEventListener("change", f) : m.removeListener(f));
  }, []);
  return es;
}
const IcoCamara = ({ size = 22 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 7h1a2 2 0 0 0 2-2a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1a2 2 0 0 0 2 2h1a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2" /><circle cx="12" cy="13" r="3" /></svg>
);
const IcoScan = ({ size = 22 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 7V6a2 2 0 0 1 2-2h2M4 17v1a2 2 0 0 0 2 2h2M16 4h2a2 2 0 0 1 2 2v1M16 20h2a2 2 0 0 0 2-2v-1M5 12h14" /></svg>
);

// Lugares del cuartito (plano 29/10): estanterías A, C y E de 4 pisos; B (problemas) y D una caja; M voluminosos
// DEP (19/11/2026): lugar de los sellers que operan desde nuestro depósito (stock propio: Bomba Project,
// Florian…). Un seller con lugar DEP queda marcado así: lo que se le devuelve se cierra solo al ingresar
// (remito interno → "Devuelto al cliente" en LightData), sin remito con chofer ni alarma de +15 días.
const LUGAR_PROPIO = "DEP";
// AR = estante de los "A resolver" (envíos que pueden volver a salir; no mezclarlos con devoluciones).
// Elegir AR en el lugar de un paquete (21/11/2026) lo pasa a "A resolver" (bandeja + Quedo en el Deposito).
const LUGAR_AR = "AR";
const LUGARES = [...["A", "C", "E"].flatMap((e) => [1, 2, 3, 4].map((n) => `${e}-${n}`)), "B", "D", "M", LUGAR_PROPIO];
const NOTA_LUGAR = { B: "B · problemas", D: "D · caja", M: "M · voluminosos", [LUGAR_PROPIO]: "DEP · stock propio (se cierra solo)" };

// Íconos propios de Devoluciones (18/11/2026): trazo fino, mismo estilo que IcoScan
const svgP = (size, d) => <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{d}</svg>;
const IcoReloj = ({ size = 18 }) => svgP(size, <><circle cx="12" cy="12" r="8.5" /><path d="M12 7.5V12l3 2" /></>);
const IcoEstante = ({ size = 18 }) => svgP(size, <><path d="M4 3v18M20 3v18M4 9h16M4 15h16" /><path d="M7 9V6h4v3M13 15v-3h4v3" /></>);
const IcoDevolver = ({ size = 18 }) => svgP(size, <><path d="M3 7h11v9H3zM14 10h4l3 3v3h-7" /><circle cx="7" cy="18" r="1.6" /><circle cx="17" cy="18" r="1.6" /></>);
const IcoCaja = ({ size = 18 }) => svgP(size, <><path d="M3.5 7.5 12 3l8.5 4.5v9L12 21l-8.5-4.5z" /><path d="M3.5 7.5 12 12l8.5-4.5M12 12v9" /></>);
const IcoMoto = ({ size = 18 }) => svgP(size, <><circle cx="5.5" cy="16.5" r="3" /><circle cx="18.5" cy="16.5" r="3" /><path d="M8.5 16.5h5l3-6h-4M16.5 10.5 15 6h-2.5M5.5 16.5 9 10h4" /></>);
const IcoCheck = ({ size = 18 }) => svgP(size, <><circle cx="12" cy="12" r="8.5" /><path d="m8.5 12 2.5 2.5 4.5-5" /></>);
const IcoVuelta = ({ size = 18 }) => svgP(size, <><path d="M9 14 4 9l5-5" /><path d="M4 9h10a6 6 0 0 1 0 12h-3" /></>);
const IcoEtiqueta = ({ size = 18 }) => svgP(size, <><path d="M3 12V4h8l9 9-8 8z" /><circle cx="7.5" cy="8.5" r="1.3" /></>);
const IcoPregunta = ({ size = 18 }) => svgP(size, <><circle cx="12" cy="12" r="8.5" /><path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.7.3-1 .8-1 1.5M12 16.5v.01" /></>);
const ICONO_ETAPA = { calle: <IcoMoto />, deposito: <IcoCaja />, devuelto: <IcoCheck />, retiro: <IcoVuelta />, marcados: <IcoEtiqueta />, extraviados: <IcoPregunta /> };

// ---------------- Armar remito: confirmación + chofer que lo lleva ----------------
function ArmarRemitoModal({ previa, yaEnRemito, choferes, onConfirmar, onCerrar }) {
  const [chofer, setChofer] = useState("");
  return createPortal(
    <div className="dv-modal-fondo" onClick={onCerrar}>
      <div className="dv-modal" style={{ width: "min(480px,100%)" }} onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Armar remito">
        <div className="dv-modal-cab">
          <div style={{ fontWeight: 700, fontSize: 16 }}>{previa.length === 1 ? "Armar 1 remito" : `Armar ${previa.length} remitos (uno por cliente)`}</div>
          <div style={{ fontSize: 13, color: C.ink2, marginTop: 4 }}>Se imprimen dos hojas por remito: el <b>remito chofer</b> (lo firma el chofer al retirar) y el <b>remito seller</b> (lo firman el chofer y quien recibe; vuelve y se fotografía).</div>
        </div>
        <div className="dv-modal-cuerpo" style={{ padding: "12px 20px", display: "flex", flexDirection: "column", gap: 12 }}>
          <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
            {previa.map((g, i) => <div key={i} style={{ display: "flex", justifyContent: "space-between", fontSize: 14 }}><span>{g.cliente}</span><b>{g.casos.length} envío{g.casos.length !== 1 ? "s" : ""}</b></div>)}
            {yaEnRemito > 0 && <div style={{ fontSize: 12, color: C.ambar }}>{yaEnRemito} envío(s) ya estaban en otro remito y no se incluyen.</div>}
          </div>
          <label style={{ display: "flex", flexDirection: "column", gap: 6, fontSize: 13 }}>
            <span>Chofer que lo lleva <span style={{ color: C.ink3 }}>(opcional)</span></span>
            <input className="dv-input" list="dv-choferes" placeholder="Elegí o escribí el nombre" value={chofer} onChange={(e) => setChofer(e.target.value)} autoFocus />
            <datalist id="dv-choferes">{choferes.map((n) => <option key={n} value={n} />)}</datalist>
            <span style={{ fontSize: 12, color: C.ink3 }}>Sale impreso en las dos hojas. Si después lo lleva otro, se tacha y se escribe a mano. Vacío = línea en blanco.</span>
          </label>
        </div>
        <div className="dv-modal-pie" style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
          <button className="dv-btn" onClick={onCerrar}>Cancelar</button>
          <button className="dv-btn pri" onClick={() => onConfirmar(chofer.trim())}>Armar e imprimir</button>
        </div>
      </div>
    </div>, document.body);
}

// ---------------- Visor de fotos dentro de la página (en vez de abrir otra pestaña) ----------------
// items: [{ path, titulo, sub }]. Flechas / teclado para pasar entre las fotos de la vista; tocar la foto = zoom.
function Visor({ items, inicio = 0, onCerrar, acciones, digital, vistaInicial = "foto" }) {
  const [i, setI] = useState(inicio);
  const [vista, setVista] = useState(vistaInicial);
  const [urls, setUrls] = useState({});
  const [zoom, setZoom] = useState(false);
  const it = items[i] || {};
  useEffect(() => {
    const faltan = [items[i - 1], items[i], items[i + 1]].filter((x) => x && x.path && !urls[x.path]).map((x) => x.path);
    if (faltan.length) firmarFotos(faltan).then((m) => setUrls((u) => ({ ...u, ...m }))).catch(() => {});
  }, [i]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const tecla = (e) => {
      if (e.key === "Escape") onCerrar();
      else if (e.key === "ArrowRight") { setI((x) => Math.min(items.length - 1, x + 1)); setZoom(false); }
      else if (e.key === "ArrowLeft") { setI((x) => Math.max(0, x - 1)); setZoom(false); }
    };
    window.addEventListener("keydown", tecla);
    const prev = document.body.style.overflow; document.body.style.overflow = "hidden";
    return () => { window.removeEventListener("keydown", tecla); document.body.style.overflow = prev; };
  }, [items.length, onCerrar]);
  const url = urls[it.path];
  const ir = (d) => { setI((x) => Math.min(items.length - 1, Math.max(0, x + d))); setZoom(false); };
  return createPortal(
    <div className="dv-visor" onClick={onCerrar} role="dialog" aria-label={it.titulo || "Foto del remito"}>
      <div className="dv-visor-cab" onClick={(e) => e.stopPropagation()}>
        <div style={{ minWidth: 0 }}>
          <div style={{ fontWeight: 700, fontSize: 15, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{it.titulo}</div>
          {it.sub && <div style={{ fontSize: 13, color: "rgba(255,255,255,.65)", marginTop: 2 }}>{it.sub}</div>}
        </div>
        <div style={{ display: "flex", gap: 6, alignItems: "center", flexShrink: 0 }}>
          {digital && (
            <div className="dv-seg sm" style={{ marginRight: 4 }}>
              <button className={vista === "foto" ? "on" : ""} onClick={() => setVista("foto")}>Foto firmada</button>
              <button className={vista === "digital" ? "on" : ""} onClick={() => setVista("digital")}>Remito digital</button>
            </div>
          )}
          {items.length > 1 && <span style={{ fontSize: 13, color: "rgba(255,255,255,.6)", marginRight: 4 }}>{i + 1} de {items.length}</span>}
          {acciones && acciones(it)}
          {url && vista === "foto" && <a className="dv-btn" href={url} download={`${(it.titulo || "remito").split(" ")[0]}.jpg`}>Descargar</a>}
          <button className="dv-btn" onClick={onCerrar} aria-label="Cerrar">✕</button>
        </div>
      </div>
      {digital && vista === "digital" ? <div className="dv-visor-img" style={{ alignItems: "flex-start" }} onClick={(e) => e.stopPropagation()}>{digital(it)}</div> :
      <div className={"dv-visor-img" + (zoom ? " zoom" : "")} onClick={(e) => e.stopPropagation()}>
        {url ? <img src={url} alt={it.titulo || "Foto"} onClick={() => setZoom((z) => !z)} /> : <span style={{ color: "rgba(255,255,255,.6)" }}>{it.path ? "Cargando…" : "Sin foto"}</span>}
      </div>}
      {items.length > 1 && (
        <>
          <button className="dv-visor-flecha izq" disabled={i === 0} onClick={(e) => { e.stopPropagation(); ir(-1); }} aria-label="Anterior">‹</button>
          <button className="dv-visor-flecha der" disabled={i === items.length - 1} onClick={(e) => { e.stopPropagation(); ir(1); }} aria-label="Siguiente">›</button>
        </>
      )}
      <div className="dv-visor-pie">{vista === "foto" ? "Tocá la foto para acercar · Esc para cerrar" : "Esc para cerrar"}</div>
    </div>, document.body);
}

// ---------------- Remito digital: el remito original con sus envíos, buscable ----------------
function RemitoDigital({ rem, casos, resaltar = "" }) {
  const [q, setQ] = useState(resaltar);
  const filas = casos.map((c, n) => ({ c, n: n + 1 })).filter(({ c }) => !q.trim() || coincideBusqueda(c, q));
  const total = casos.reduce((s, c) => s + (Number(c.valor) || 0), 0);
  return (
    <div className="dv-rd" onClick={(e) => e.stopPropagation()}>
      <div className="dv-rd-cab">
        <div>
          <div style={{ fontSize: 12, color: C.ink3, letterSpacing: ".06em" }}>REMITO DE DEVOLUCIÓN</div>
          <div style={{ fontFamily: C.grotesk, fontWeight: 700, fontSize: 22 }}>{rem.codigo}</div>
        </div>
        <span className="dv-tag" style={rem.estado === "devuelto" ? { color: C.teal, borderColor: "rgba(46,230,182,.3)" } : null}>{ESTADO_REMITO[rem.estado]}</span>
      </div>
      <div className="dv-rd-meta">
        <div><span>Cliente</span><b>{rem.cliente}</b></div>
        <div><span>Emitido</span><b>{fecha(rem.creado_at)}</b><small>{rem.creado_por || "—"}</small></div>
        <div><span>Chofer</span><b>{rem.chofer || "—"}</b></div>
        <div><span>Firma subida</span><b>{rem.firmado_at ? fecha(rem.firmado_at) : "—"}</b><small>{rem.firmado_por || ""}</small></div>
        <div><span>Confirmado</span><b>{rem.confirmado_at ? fecha(rem.confirmado_at) : rem.procesado_at ? fecha(rem.procesado_at) : "—"}</b><small>{rem.confirmado_por || ""}</small></div>
        <div><span>Envíos</span><b>{casos.length}</b></div>
        <div><span>Valor declarado</span><b>{plata(total)}</b></div>
      </div>
      <input className="dv-input" style={{ width: "100%", margin: "4px 0 10px" }} placeholder="Buscar en este remito: venta, dirección, tracking…" value={q} onChange={(e) => setQ(e.target.value)} />
      <div className="dv-rd-tabla">
        <div className="dv-rd-f dv-rd-th"><span>#</span><span>Venta / tracking</span><span>Dirección</span><span>Tipo</span><span className="dv-r">Valor</span></div>
        {filas.map(({ c, n }) => (
          <div key={c.did} className="dv-rd-f">
            <span style={{ color: C.ink3 }}>{n}</span>
            <span style={{ minWidth: 0 }}><b style={{ fontWeight: 600 }}>{c.ml_venta_id || c.tracking || "—"}</b><small>#{c.did}{c.ml_venta_id && c.tracking ? ` · ${c.tracking}` : ""}</small></span>
            <span style={{ minWidth: 0 }}>{c.direccion || "—"}<small>{c.localidad || ""}</small></span>
            <span>{tipoTxt(c.tipo)}</span>
            <span className="dv-r">{c.valor ? plata(c.valor) : "—"}</span>
          </div>
        ))}
        {!filas.length && <div style={{ padding: 16, color: C.ink3, fontSize: 13, textAlign: "center" }}>Ningún envío de este remito coincide.</div>}
      </div>
    </div>
  );
}

function Carpetas({ remitos, casosDe, onImprimir, toast, subiendo, onReemplazar, abrir = null }) {
  const [cliente, setCliente] = useState(null);
  const [mes, setMes] = useState(null);
  const [busca, setBusca] = useState("");
  const [fotos, setFotos] = useState({});
  const [bajando, setBajando] = useState(false);
  const [visor, setVisor] = useState(null); // índice en enVista
  const [visorVista, setVisorVista] = useState("foto");
  const devueltos = remitos.filter((r) => r.estado === "devuelto");
  const fechaRem = (r) => r.firmado_at || r.procesado_at || r.creado_at;

  const porCliente = useMemo(() => {
    const m = new Map();
    for (const r of devueltos) {
      const k = r.cliente || "(sin cliente)";
      if (!m.has(k)) m.set(k, []);
      m.get(k).push(r);
    }
    return [...m.entries()].map(([nombre, rs]) => ({
      nombre, remitos: rs, envios: rs.reduce((s, r) => s + (r.dids || []).length, 0),
      ultimo: rs.map(fechaRem).filter(Boolean).sort().pop(),
    })).sort((a, b) => String(b.ultimo).localeCompare(String(a.ultimo)));
  }, [remitos]); // eslint-disable-line react-hooks/exhaustive-deps

  const carpeta = cliente ? porCliente.find((c) => c.nombre === cliente) : null;
  const meses = useMemo(() => {
    if (!carpeta) return [];
    const m = new Map();
    for (const r of carpeta.remitos) { const k = mesDe(fechaRem(r)); if (!m.has(k)) m.set(k, []); m.get(k).push(r); }
    return [...m.entries()].sort((a, b) => b[0].localeCompare(a[0])).map(([k, rs]) => ({ k, remitos: rs.sort((a, b) => String(fechaRem(b)).localeCompare(String(fechaRem(a)))) }));
  }, [carpeta]); // eslint-disable-line react-hooks/exhaustive-deps
  const delMes = mes ? (meses.find((m) => m.k === mes) || { remitos: [] }).remitos : [];
  const q = busca.trim().toLowerCase();
  // Búsqueda directa de remitos: por número (RD-00012 o 12), cliente, número de venta, tracking o envío
  const encontrados = useMemo(() => {
    if (cliente || q.length < 2) return [];
    const qn = q.replace(/^rd-?0*/, "");
    return devueltos.filter((r) => {
      if (String(r.codigo || "").toLowerCase().includes(q) || (qn && /^\d+$/.test(qn) && String(r.codigo || "").replace(/^.*-0*/, "") === qn)) return true;
      if (String(r.cliente || "").toLowerCase().includes(q)) return true;
      return casosDe(r).some((c) => coincideBusqueda(c, busca));
    }).sort((a, b) => String(fechaRem(b)).localeCompare(String(fechaRem(a)))).slice(0, 60);
  }, [q, cliente, remitos]); // eslint-disable-line react-hooks/exhaustive-deps
  const enVista = mes ? delMes : encontrados;
  // Llegada desde Buscar envío con un remito devuelto: buscarlo y abrir su foto firmada
  const pendienteAbrir = useRef(abrir);
  useEffect(() => { if (abrir) { pendienteAbrir.current = abrir; setCliente(null); setMes(null); setBusca(abrir); } }, [abrir]);
  useEffect(() => {
    if (!pendienteAbrir.current) return;
    const i = encontrados.findIndex((r) => r.codigo === pendienteAbrir.current);
    if (i >= 0) { const r = encontrados[i]; setVisorVista(r.foto_path ? "foto" : "digital"); setVisor(i); pendienteAbrir.current = null; }
  }, [encontrados]);

  // Miniaturas de las fotos firmadas del mes abierto
  useEffect(() => {
    const paths = enVista.map((r) => r.foto_path).filter((p) => p && !fotos[p]);
    if (!paths.length) return;
    firmarFotos(paths).then((m) => setFotos((f) => ({ ...f, ...m }))).catch(() => {});
  }, [mes, cliente, encontrados]); // eslint-disable-line react-hooks/exhaustive-deps

  async function bajarZip() {
    setBajando(true);
    try {
      const { default: JSZip } = await import("jszip");
      const zip = new JSZip();
      const urls = await firmarFotos(delMes.map((r) => r.foto_path).filter(Boolean));
      for (const r of delMes) {
        const u = urls[r.foto_path];
        if (!u) continue;
        const b = await (await fetch(u)).blob();
        zip.file(`${r.codigo} - ${diaAR(fechaRem(r))}.jpg`, b);
      }
      const blob = await zip.generateAsync({ type: "blob" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = `Remitos ${cliente} - ${nombreMes(mes)}.zip`;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    } catch (e) { toast("No se pudo armar el .zip: " + String(e.message || e).slice(0, 80)); }
    setBajando(false);
  }

  const miga = (
    <div className="dv-miga">
      <button onClick={() => { setCliente(null); setMes(null); }} className={!cliente ? "on" : ""}>Remitos devueltos</button>
      {cliente && <><span>›</span><button onClick={() => setMes(null)} className={!mes ? "on" : ""}>{cliente}</button></>}
      {mes && <><span>›</span><button className="on">{nombreMes(mes)}</button></>}
    </div>
  );

  const visorItems = enVista.map((r) => ({ path: r.foto_path, rem: r, titulo: `${r.codigo} · ${r.cliente}`, sub: `${(r.dids || []).length} envíos · ${fecha(fechaRem(r))} · subido por ${r.firmado_por || "—"}${r.confirmado_por ? ` · confirmado por ${r.confirmado_por}` : ""}` }));
  if (!devueltos.length) return <div style={{ ...card, padding: 28, textAlign: "center", color: C.ink3, fontSize: 14 }}>Todavía no hay remitos devueltos. Cuando se sube la foto de un remito firmado y se procesa, queda guardado acá en la carpeta de su cliente.</div>;

  return (
    <div style={{ ...card, padding: 16 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", marginBottom: 14 }}>
        {miga}
        <span style={{ flex: 1 }} />
        {!cliente && <input className="dv-input" style={{ flex: "0 1 260px" }} placeholder="Buscar remito, cliente, venta o dirección" value={busca} onChange={(e) => setBusca(e.target.value)} />}
        {mes && <button className="dv-btn pri" disabled={bajando || !delMes.some((r) => r.foto_path)} onClick={bajarZip}>{bajando ? "Armando .zip…" : `Descargar carpeta (${delMes.length})`}</button>}
      </div>

      {!cliente && (
        <div className="dv-carpetas">
          {porCliente.filter((c) => !q || c.nombre.toLowerCase().includes(q) || encontrados.some((r) => (r.cliente || "(sin cliente)") === c.nombre)).map((c) => (
            <button key={c.nombre} className="dv-carpeta" onClick={() => { setCliente(c.nombre); setMes(null); }}>
              <IconoCarpeta />
              <span style={{ minWidth: 0 }}>
                <span className="dv-carpeta-n">{c.nombre}</span>
                <span className="dv-carpeta-s">{c.remitos.length} remito{c.remitos.length > 1 ? "s" : ""} · {num(c.envios)} envíos · último {fecha(c.ultimo).split(",")[0]}</span>
              </span>
            </button>
          ))}
        </div>
      )}

      {cliente && !mes && (
        <div className="dv-carpetas">
          {meses.map((m) => (
            <button key={m.k} className="dv-carpeta" onClick={() => setMes(m.k)}>
              <IconoCarpeta />
              <span style={{ minWidth: 0 }}>
                <span className="dv-carpeta-n">{nombreMes(m.k)}</span>
                <span className="dv-carpeta-s">{m.remitos.length} remito{m.remitos.length > 1 ? "s" : ""} · {num(m.remitos.reduce((s, r) => s + (r.dids || []).length, 0))} envíos</span>
              </span>
            </button>
          ))}
        </div>
      )}

      {!cliente && q.length >= 2 && (
        <div style={{ fontSize: 13, color: C.ink3, margin: "18px 0 10px" }}>
          {encontrados.length ? `${encontrados.length} remito${encontrados.length > 1 ? "s" : ""} encontrado${encontrados.length > 1 ? "s" : ""}` : "Ningún remito devuelto coincide con la búsqueda."}
        </div>
      )}
      {visor != null && <Visor items={visorItems} inicio={visor} onCerrar={() => setVisor(null)} acciones={(it) => <button className="dv-btn" onClick={() => onImprimir(it.rem)}>Reimprimir</button>}
        digital={(it) => <RemitoDigital key={it.rem.id} rem={it.rem} casos={casosDe(it.rem)} resaltar={!cliente && q.length >= 2 && !String(it.rem.codigo).toLowerCase().includes(q) && !String(it.rem.cliente || "").toLowerCase().includes(q) ? busca.trim() : ""} />}
        vistaInicial={visorVista} />}
      {(mes || (!cliente && encontrados.length > 0)) && (
        <div className="dv-fotos">
          {enVista.map((r) => (
            <div key={r.id} className="dv-foto">
              <button className="dv-foto-img" style={{ border: 0, width: "100%", cursor: r.foto_path ? "zoom-in" : "default" }} onClick={() => { setVisorVista(r.foto_path ? "foto" : "digital"); setVisor(enVista.indexOf(r)); }} aria-label={`Ver la foto del remito ${r.codigo}`}>
                {fotos[r.foto_path] ? <img src={fotos[r.foto_path]} alt={`Remito ${r.codigo} firmado`} loading="lazy" /> : <span style={{ color: C.ink3, fontSize: 12 }}>{r.foto_path ? "Cargando…" : "Sin foto"}</span>}
              </button>
              <div style={{ padding: "10px 12px" }}>
                <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
                  <b style={{ fontFamily: C.grotesk }}>{r.codigo}{!mes && <span style={{ fontWeight: 400, color: C.ink3, fontFamily: "inherit" }}> · {r.cliente}</span>}</b>
                  <span style={{ fontSize: 12, color: C.ink3 }}>{fecha(fechaRem(r))}</span>
                </div>
                <div style={{ fontSize: 12, color: C.ink3, marginTop: 3 }}>{(r.dids || []).length} envíos · firmado subido por {r.firmado_por || "—"}</div>
                {!mes && q.length >= 2 && (() => {
                  const m = casosDe(r).filter((c) => coincideBusqueda(c, busca));
                  if (!m.length || m.length === (r.dids || []).length) return null;
                  const c = m[0];
                  return <div style={{ fontSize: 12, color: C.teal, marginTop: 4, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>Contiene: {c.ml_venta_id || c.tracking || `#${c.did}`}{c.direccion ? ` · ${c.direccion}` : ""}{m.length > 1 ? ` y ${m.length - 1} más` : ""}</div>;
                })()}
                <div style={{ display: "flex", gap: 6, marginTop: 8 }}>
                  <button className="dv-btn" style={{ flex: 1 }} onClick={() => { setVisorVista("digital"); setVisor(enVista.indexOf(r)); }}>Ver remito</button>
                  <MasAcciones rem={r} subiendo={subiendo === r.codigo} onReemplazar={(f) => onReemplazar(r, f)} onImprimir={() => onImprimir(r)} />
                </div>
                {r.calidad && r.calidad.problemas && r.calidad.problemas.length > 0 && <div style={{ fontSize: 12, color: C.ambar, marginTop: 6 }}>{textoCalidad(r.calidad)} · revisar</div>}
                {(r.fotos_anteriores || []).length > 0 && <div style={{ fontSize: 11, color: C.ink3, marginTop: 6 }}>Foto reemplazada ({r.fotos_anteriores.length} anterior{r.fotos_anteriores.length > 1 ? "es" : ""} guardada{r.fotos_anteriores.length > 1 ? "s" : ""})</div>}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// ---------------- Por confirmar: revisión de las fotos antes de tocar LightData ----------------
// Doble verificación (pedido de Alejo 22/10): la foto deja el remito "por_confirmar". Acá se revisa la tanda
// de un vistazo y recién al confirmar pasa a "procesando" (el sync lo marca Devuelto al cliente en LightData).
// Las fotos con problemas de calidad arrancan destildadas para que la atención vaya ahí.
function PorConfirmar({ remitos, casosDe, onConfirmar, onRepetir, subiendo, refPanel }) {
  const pend = useMemo(() => remitos.filter((r) => r.estado === "por_confirmar").sort((a, b) => String(b.firmado_at).localeCompare(String(a.firmado_at))), [remitos]);
  const dudosa = (r) => !!(r.calidad && r.calidad.problemas && r.calidad.problemas.length);
  const [tildes, setTildes] = useState({});
  const [fotos, setFotos] = useState({});
  const [grande, setGrande] = useState(null);
  const [enviando, setEnviando] = useState(false);
  const inputs = useRef({});
  useEffect(() => {
    const paths = pend.map((r) => r.foto_path).filter((p) => p && !fotos[p]);
    if (paths.length) firmarFotos(paths).then((m) => setFotos((f) => ({ ...f, ...m }))).catch(() => {});
  }, [pend]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!pend.length) return null;
  const tildado = (r) => (tildes[r.id + ":" + r.foto_path] ?? !dudosa(r));
  const elegidos = pend.filter(tildado);
  const envios = elegidos.reduce((s, r) => s + (r.dids || []).length, 0);
  async function confirmar() {
    setEnviando(true);
    await onConfirmar(elegidos);
    setEnviando(false);
  }
  return (
    <div ref={refPanel} style={{ ...card, padding: 16, borderColor: "rgba(46,230,182,.35)" }}>
      <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
        <div style={{ flex: "1 1 240px" }}>
          <div style={{ fontWeight: 700, fontSize: 15 }}>Por confirmar · {pend.length} remito{pend.length > 1 ? "s" : ""}</div>
          <div style={{ fontSize: 13, color: C.ink3, marginTop: 2 }}>Mirá que en cada foto se vea la hoja entera con la firma. Lo que confirmes pasa a “Devuelto al cliente” en LightData; lo destildado queda acá esperando.</div>
        </div>
        <button className="dv-btn" onClick={() => setTildes(Object.fromEntries(pend.map((r) => [r.id + ":" + r.foto_path, elegidos.length !== pend.length])))}>{elegidos.length === pend.length ? "Destildar todas" : "Tildar todas"}</button>
        <button className="dv-btn pri dv-btn-grande" disabled={!elegidos.length || enviando} onClick={confirmar}>
          {enviando ? "Confirmando…" : `Confirmar ${elegidos.length} remito${elegidos.length !== 1 ? "s" : ""} · ${num(envios)} envíos`}
        </button>
      </div>
      <div className="dv-fotos" style={{ marginTop: 14 }}>
        {pend.map((r) => {
          const on = tildado(r);
          const casos = casosDe(r);
          return (
            <div key={r.id} className={"dv-foto dv-pc" + (on ? " on" : "") + (dudosa(r) ? " dudosa" : "")}>
              <button className="dv-foto-img" style={{ height: 230, border: 0, cursor: "zoom-in", width: "100%" }} onClick={() => r.foto_path && setGrande(pend.indexOf(r))} aria-label={`Ver grande la foto del remito ${r.codigo}`}>
                {fotos[r.foto_path] ? <img src={fotos[r.foto_path]} alt={`Remito ${r.codigo} firmado`} /> : <span style={{ color: C.ink3, fontSize: 12 }}>Cargando…</span>}
              </button>
              <div style={{ padding: "10px 12px" }}>
                <label style={{ display: "flex", gap: 10, alignItems: "flex-start", cursor: "pointer" }}>
                  <input type="checkbox" checked={on} onChange={(e) => setTildes((t) => ({ ...t, [r.id + ":" + r.foto_path]: e.target.checked }))} style={{ width: 20, height: 20, marginTop: 1, accentColor: C.teal, flexShrink: 0 }} />
                  <span style={{ minWidth: 0 }}>
                    <b style={{ fontFamily: C.grotesk }}>{r.codigo}</b> · {r.cliente}
                    <span style={{ display: "block", fontSize: 12, color: C.ink3 }}>{casos.length} envío{casos.length !== 1 ? "s" : ""} · {r.firmado_por || "—"} · {fecha(r.firmado_at)}</span>
                    {dudosa(r) && <span style={{ display: "block", fontSize: 12, color: C.ambar }}>{textoCalidad(r.calidad)}: revisala antes de confirmar</span>}
                  </span>
                </label>
                <input ref={(el) => (inputs.current[r.id] = el)} type="file" accept="image/*" capture="environment" style={{ display: "none" }} onChange={(e) => { onRepetir(r, e.target.files[0]); e.target.value = ""; }} />
                <button className="dv-btn" style={{ width: "100%", marginTop: 8 }} disabled={subiendo === r.codigo} onClick={() => inputs.current[r.id].click()}>{subiendo === r.codigo ? "Subiendo…" : "Repetir foto"}</button>
              </div>
            </div>
          );
        })}
      </div>
      {grande != null && <Visor items={pend.map((r) => ({ path: r.foto_path, titulo: `${r.codigo} · ${r.cliente}`, sub: `${(r.dids || []).length} envíos · subido por ${r.firmado_por || "—"} · ${fecha(r.firmado_at)}` }))} inicio={grande} onCerrar={() => setGrande(null)} />}
    </div>
  );
}

// ---------------- Fotos que no se pudieron reconocer ----------------
function NoReconocidas({ fallidos, remitos, onAsignar, onDescartar }) {
  const [fotos, setFotos] = useState({});
  const [elegido, setElegido] = useState({});
  const [visor, setVisor] = useState(null);
  useEffect(() => {
    const paths = fallidos.map((f) => f.foto_path).filter((p) => !fotos[p]);
    if (paths.length) firmarFotos(paths).then((m) => setFotos((x) => ({ ...x, ...m }))).catch(() => {});
  }, [fallidos]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!fallidos.length) return null;
  const abiertos = remitos.filter((r) => ["emitido", "error"].includes(r.estado));
  return (
    <div style={{ ...card, padding: 16, borderColor: "rgba(245,192,68,.3)" }}>
      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
        <span className="dv-dot" style={{ background: C.ambar, margin: 0 }} />
        <span style={{ fontWeight: 600 }}>No reconocidas · {fallidos.length}</span>
        <Info texto="Fotos subidas que la app no pudo asignar a un remito (no se leyó el QR o el QR no corresponde a un remito). Elegí a qué remito corresponde cada una viendo la foto, o descartala si no sirve." />
      </div>
      {visor != null && <Visor items={fallidos.map((f) => ({ path: f.foto_path, titulo: "Foto no reconocida", sub: `${f.motivo} · ${fecha(f.at)} · ${f.por || "—"}` }))} inicio={visor} onCerrar={() => setVisor(null)} />}
      <div className="dv-fotos" style={{ marginTop: 12 }}>
        {fallidos.map((f) => (
          <div key={f.id} className="dv-foto">
            <button className="dv-foto-img" style={{ height: 180, border: 0, width: "100%", cursor: "zoom-in" }} onClick={() => setVisor(fallidos.indexOf(f))} aria-label="Ver la foto">
              {fotos[f.foto_path] ? <img src={fotos[f.foto_path]} alt="Foto no reconocida" loading="lazy" /> : <span style={{ color: C.ink3, fontSize: 12 }}>Cargando…</span>}
            </button>
            <div style={{ padding: "10px 12px", display: "flex", flexDirection: "column", gap: 6 }}>
              <div style={{ fontSize: 12, color: C.ambar }}>{f.motivo}{f.calidad && f.calidad.problemas && f.calidad.problemas.length ? ` · ${textoCalidad(f.calidad).toLowerCase()}` : ""}</div>
              <div style={{ fontSize: 12, color: C.ink3 }}>{fecha(f.at)} · {f.por || "—"}</div>
              <select className="dv-input" value={elegido[f.id] || ""} onChange={(e) => setElegido((x) => ({ ...x, [f.id]: e.target.value }))} aria-label="Remito al que corresponde">
                <option value="">¿De qué remito es?</option>
                {abiertos.map((r) => <option key={r.id} value={r.codigo}>{r.codigo} · {r.cliente} ({(r.dids || []).length})</option>)}
              </select>
              <div style={{ display: "flex", gap: 6 }}>
                <button className="dv-btn pri" style={{ flex: 1 }} disabled={!elegido[f.id]} onClick={() => onAsignar(f, abiertos.find((r) => r.codigo === elegido[f.id]))}>Asignar</button>
                <button className="dv-btn" onClick={() => onDescartar(f)}>Descartar</button>
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

// ---------------- Modo escáner: varios remitos seguidos con la cámara ----------------
// Semi-automático (pedido de Alejo 22/10): la cámara RECONOCE el QR sola, pero la foto la saca la persona
// con el botón, encuadrando la hoja entera con la firma del cliente. Abajo queda la última foto para
// controlar de un vistazo que se vea la firma, con "Repetir" (reemplaza la foto de ese remito).
// Lee un QR de remito de una fuente (video o canvas) probando varios tamaños y el centro recortado:
// con la hoja entera en cuadro el QR queda chico, y en algunos celulares un solo tamaño no alcanza.
function leerQRRemito(fuente, fw, fh, intento = 0) {
  const cv = leerQRRemito.cv || (leerQRRemito.cv = document.createElement("canvas"));
  const cx = cv.getContext("2d", { willReadFrequently: true });
  const pruebas = [
    { sx: 0, sy: 0, sw: fw, sh: fh, w: 640 },
    { sx: 0, sy: 0, sw: fw, sh: fh, w: 1000 },
    { sx: fw * 0.2, sy: fh * 0.1, sw: fw * 0.8, sh: fh * 0.6, w: 900 }, // arriba/derecha, donde va el QR
    { sx: fw * 0.15, sy: fh * 0.15, sw: fw * 0.7, sh: fh * 0.7, w: 900 },
  ];
  const lista = intento == null ? pruebas : [pruebas[intento % pruebas.length]];
  for (const p of lista) {
    const w = Math.min(p.w, Math.round(p.sw)); const h = Math.round(p.sh * w / p.sw);
    cv.width = w; cv.height = h;
    cx.drawImage(fuente, p.sx, p.sy, p.sw, p.sh, 0, 0, w, h);
    const r = jsQR(cx.getImageData(0, 0, w, h).data, w, h, { inversionAttempts: "attemptBoth" });
    if (r && codigoDeQR(r.data)) return r.data;
  }
  return null;
}

function Escaner({ remitos, onLectura, onRepetir, onCerrar }) {
  const video = useRef();
  const [detectado, setDetectado] = useState(null); // { codigo, cliente, estado, qr }
  const [ultima, setUltima] = useState(null);       // { url, codigo, cliente, aviso, lectura }
  const [tomados, setTomados] = useState(() => new Set());
  const [error, setError] = useState(null);
  const [disparo, setDisparo] = useState(false);
  const [aviso, setAviso] = useState(null);
  const visto = useRef({ codigo: null, at: 0 });
  const [camara, setCamara] = useState(null); // "1080×1920" cuando ya está andando
  useEffect(() => {
    let stream, timer, vivo = true, n = 0, ocupado = false;
    const det = "BarcodeDetector" in window ? new window.BarcodeDetector({ formats: ["qr_code"] }) : null;
    (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" }, width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false });
        if (!vivo) { stream.getTracks().forEach((t) => t.stop()); return; }
        video.current.srcObject = stream;
        await video.current.play();
      } catch (e) { setError("No se pudo abrir la cámara. Revisá el permiso de cámara del navegador para esta página."); return; }
      timer = setInterval(async () => {
        const v = video.current;
        if (ocupado || !v || !v.videoWidth) return;
        ocupado = true;
        try {
          if (n === 0) setCamara(`${v.videoWidth}×${v.videoHeight}`);
          let dato = null;
          if (det) { const r = await det.detect(v).catch(() => []); const q = (r || []).find((x) => codigoDeQR(x.rawValue)); if (q) dato = q.rawValue; }
          if (!dato) dato = leerQRRemito(v, v.videoWidth, v.videoHeight, n); // un tamaño distinto por vuelta
          n++;
          const codigo = dato && codigoDeQR(dato);
          const ahora = Date.now();
          if (codigo) {
            visto.current = { codigo, at: ahora };
            const rem = remitos.find((x) => x.codigo === codigo);
            setDetectado((d) => (d && d.codigo === codigo ? d : { codigo, qr: dato, cliente: rem ? rem.cliente : null, estado: rem ? rem.estado : "inexistente" }));
          } else if (ahora - visto.current.at > 1600) {
            setDetectado(null);
          }
        } finally { ocupado = false; }
      }, 220);
    })();
    return () => { vivo = false; clearInterval(timer); if (stream) stream.getTracks().forEach((t) => t.stop()); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => () => { if (ultima) URL.revokeObjectURL(ultima.url); }, [ultima]);

  async function capturar() {
    const v = video.current;
    if (!v || !v.videoWidth) return;
    setDisparo(true); setTimeout(() => setDisparo(false), 180);
    const grande = document.createElement("canvas");
    const e2 = Math.min(1, 1600 / Math.max(v.videoWidth, v.videoHeight));
    grande.width = Math.round(v.videoWidth * e2); grande.height = Math.round(v.videoHeight * e2);
    grande.getContext("2d").drawImage(v, 0, 0, grande.width, grande.height);
    // Confirmar el remito con la foto misma (no con lo último que vio la cámara): evita que, sacando
    // seguido, la foto del remito nuevo quede asignada al anterior.
    const qrFoto = leerQRRemito(grande, grande.width, grande.height, null);
    const enFoto = qrFoto && codigoDeQR(qrFoto);
    const fresco = detectado && Date.now() - visto.current.at < 700 && visto.current.codigo === detectado.codigo;
    let det = null;
    if (enFoto) {
      const rem = remitos.find((x) => x.codigo === enFoto);
      if (!rem || !["emitido", "error", "por_confirmar"].includes(rem.estado) && !tomados.has(enFoto)) { setAviso(`${enFoto} no está para devolver`); return; }
      det = { codigo: enFoto, qr: qrFoto, cliente: rem.cliente, estado: rem.estado };
    } else if (fresco) det = detectado;
    const blob = await new Promise((ok) => grande.toBlob(ok, "image/jpeg", 0.75));
    if (!det) {
      // No se leyó el QR: la foto igual se guarda en "No reconocidas" para asignarla a mano viendo la foto
      try { navigator.vibrate && navigator.vibrate([40, 60, 40]); } catch {}
      setUltima({ url: URL.createObjectURL(blob), codigo: "Sin QR", cliente: "", aviso: "No se leyó el QR: quedó en “No reconocidas”", lectura: null });
      onLectura({ blob, qr: null, calidad: null });
      setAviso("No se leyó el QR. La foto quedó en “No reconocidas” para asignarla. ¿Es la hoja “Remito seller”? La del chofer no tiene QR.");
      return;
    }
    const ch = document.createElement("canvas"); ch.width = 400; ch.height = Math.round(grande.height * 400 / grande.width);
    ch.getContext("2d").drawImage(grande, 0, 0, ch.width, ch.height);
    const calidad = medirCalidad(ch);
    try { navigator.vibrate && navigator.vibrate(60); } catch {}
    const lectura = { blob, qr: det.qr, calidad };
    const yaTomado = tomados.has(det.codigo);
    setAviso(null);
    setUltima({ url: URL.createObjectURL(blob), codigo: det.codigo, cliente: det.cliente, aviso: textoCalidad(calidad), lectura });
    if (yaTomado) onRepetir(det.codigo, lectura);
    else { setTomados((t) => new Set(t).add(det.codigo)); onLectura(lectura); }
  }

  const yaTomado = detectado && tomados.has(detectado.codigo);
  const listo = detectado && (yaTomado || ["emitido", "error", "por_confirmar"].includes(detectado.estado));
  const texto = !detectado ? "Buscando el QR del remito…"
    : detectado.estado === "inexistente" ? `${detectado.codigo}: ese remito no existe`
    : detectado.estado === "devuelto" && !yaTomado ? `${detectado.codigo} ya está devuelto`
    : detectado.estado === "anulado" ? `${detectado.codigo} está anulado`
    : detectado.estado === "procesando" && !yaTomado ? `${detectado.codigo} ya está confirmado`
    : `${detectado.codigo} · ${detectado.cliente}${yaTomado ? " · ya tomado (repetir)" : ""}`;

  return createPortal(
    <div className="dv-escaner">
      <video ref={video} playsInline muted className="dv-escaner-video" />
      <div className={"dv-escaner-marco" + (listo ? " ok" : "") + (disparo ? " flash" : "")} />
      <div className="dv-escaner-arriba">
        <div style={{ minWidth: 0 }}>
          <div style={{ fontWeight: 700, color: listo ? "#2ee6b6" : "#fff" }}>{listo ? "✓ " : ""}{texto}</div>
          <div style={{ fontSize: 13, opacity: .8, marginTop: 2 }}>{listo ? "Encuadrá la hoja entera, con la firma, y sacá la foto." : "Apuntá a la hoja “Remito seller” (la que tiene QR). Si no lo toma, sacá la foto igual."}</div>
          {camara && !listo && <div style={{ fontSize: 11, opacity: .5, marginTop: 2 }}>Cámara {camara} · buscando…</div>}
        </div>
        <button className="dv-btn" onClick={onCerrar} style={{ background: "rgba(0,0,0,.5)" }}>Terminar ({tomados.size})</button>
      </div>
      <div className="dv-escaner-abajo">
        <div className="dv-escaner-ultima">
          {ultima ? (
            <>
              <img src={ultima.url} alt={`Última foto, remito ${ultima.codigo}`} />
              <div style={{ minWidth: 0 }}>
                <div style={{ fontWeight: 600, fontSize: 13 }}>{ultima.codigo}</div>
                <div style={{ fontSize: 12, color: ultima.aviso ? "#F5C044" : "rgba(255,255,255,.7)" }}>{ultima.aviso || "¿Se ve la firma?"}</div>
                <div style={{ fontSize: 11, opacity: .7, marginTop: 2 }}>Para repetirla, apuntá a ese QR y sacá otra</div>
              </div>
            </>
          ) : <span style={{ fontSize: 12, opacity: .7 }}>Acá vas a ver la última foto</span>}
        </div>
        <button className={"dv-escaner-disparo" + (listo ? " on" : "")} disabled={!camara} onClick={capturar} aria-label="Sacar foto" />
        <div style={{ width: 120 }} />
      </div>
      {(error || aviso) && <div className="dv-escaner-flash aviso" onClick={() => setAviso(null)}>{error || aviso}</div>}
    </div>, document.body);
}

function Remitos({ remitos, fallidos = [], casosDe, recargar, toast, pedidoEscaner = 0, esCelu = false, abrirRemito = null }) {
  const [filtro, setFiltro] = useState(abrirRemito ? "devueltos" : "abiertos");
  useEffect(() => { if (abrirRemito) setFiltro("devueltos"); }, [abrirRemito]);
  const [subiendo, setSubiendo] = useState(null); // codigo en curso
  // Confirmación CON la foto a la vista cuando el QR no se lee (antes era un confirm a ciegas y se coló una captura de pantalla)
  const [confirmar, setConfirmar] = useState(null); // { url, rem, resolver }
  const confirmarConFoto = (blob, rem) => new Promise((resolver) => setConfirmar({ url: URL.createObjectURL(blob), rem, resolver }));
  const cerrarConfirmar = (ok) => { if (!confirmar) return; URL.revokeObjectURL(confirmar.url); confirmar.resolver(ok); setConfirmar(null); };
  const inputGeneral = useRef();
  const lista = remitos.filter((r) => (filtro === "abiertos" ? ["emitido", "por_confirmar", "procesando", "error"].includes(r.estado) : filtro === "devueltos" ? r.estado === "devuelto" : true));

  // ---- Subida de fotos firmadas ----
  // Una foto que no se puede asignar (QR ilegible o de un remito que no existe) NO se pierde: queda en
  // remitos_fallidos ("No reconocidas") para asignarla a mano viendo la foto, o descartarla.
  async function guardarNoReconocida(blob, motivo, calidad) {
    const path = `pendientes/${Date.now()}-${Math.random().toString(36).slice(2, 7)}.jpg`;
    const up = await authedFetch(`${SUPABASE_URL}/storage/v1/object/remitos-firmados/${path}`, { method: "POST", headers: { "Content-Type": "image/jpeg" }, body: blob });
    if (!up.ok) return false;
    await sbFetch("remitos_fallidos", { method: "POST", headers: { Prefer: "return=minimal" }, body: JSON.stringify({ por: yo(), foto_path: path, motivo, calidad }) }).catch(() => {});
    return true;
  }
  // La foto ya se sabe de qué remito es: subir y dejarlo "por confirmar" (LightData se toca recién al confirmar)
  async function procesarFoto(rem, blob, calidad, pathExistente = null) {
    setSubiendo(rem.codigo);
    const path = pathExistente || `${rem.codigo}/${Date.now()}.jpg`;
    if (!pathExistente) {
      const up = await authedFetch(`${SUPABASE_URL}/storage/v1/object/remitos-firmados/${path}`, { method: "POST", headers: { "Content-Type": "image/jpeg" }, body: blob });
      if (!up.ok) throw new Error("No se pudo subir la foto (" + up.status + ")");
    }
    await sbFetch(`remitos_devolucion?id=eq.${rem.id}`, { method: "PATCH", body: JSON.stringify({ estado: "por_confirmar", foto_path: path, firmado_por: yo(), firmado_at: new Date().toISOString(), error: null, calidad: calidad || null, fotos_anteriores: rem.estado === "por_confirmar" && rem.foto_path ? [...(rem.fotos_anteriores || []), rem.foto_path] : (rem.fotos_anteriores || []) }) });
    return { ok: true, codigo: rem.codigo, cliente: rem.cliente, aviso: textoCalidad(calidad), msg: "Foto guardada · falta confirmarla abajo" };
  }
  // Decide a qué remito va una foto ya leída. remitoEsperado = se subió desde la fila de ese remito.
  async function resolverFoto({ blob, qr, calidad }, remitoEsperado, silencioso) {
    const codigo = codigoDeQR(qr);
    let rem = codigo ? remitos.find((r) => r.codigo === codigo) : null;
    if (remitoEsperado && codigo && codigo !== remitoEsperado.codigo) throw new Error(`La foto es del remito ${codigo}, no del ${remitoEsperado.codigo}`);
    if (!rem && remitoEsperado && !codigo) {
      if (!(await confirmarConFoto(blob, remitoEsperado))) throw new Error("Cancelado. Probá otra foto con el QR bien visible.");
      rem = remitoEsperado;
    }
    if (!rem) {
      const motivo = codigo ? `El QR dice ${codigo}, pero ese remito no existe` : "No se pudo leer el QR";
      const ok = await guardarNoReconocida(blob, motivo, calidad);
      throw new Error(ok ? `${motivo}. La foto quedó en “No reconocidas” para asignarla a mano.` : motivo);
    }
    if (rem.estado === "devuelto") throw new Error(`${rem.codigo} ya estaba devuelto: no se subió de nuevo`);
    if (rem.estado === "anulado") throw new Error(`${rem.codigo} está anulado`);
    if (rem.estado === "procesando") throw new Error(`${rem.codigo} ya está confirmado y procesándose en LightData`);
    const res = await procesarFoto(rem, blob, calidad);
    if (!silencioso) toast(`${rem.codigo}: foto guardada. Revisala y confirmala en “Por confirmar”.${res.aviso ? ` Ojo: ${res.aviso.toLowerCase()}.` : ""}`);
    return res;
  }

  // Devuelve { ok, codigo, cliente, msg, aviso }. silencioso = modo tanda (el resultado va a la lista, no al toast)
  async function subirFirmado(file, remitoEsperado, silencioso = false) {
    if (!file) return null;
    setSubiendo(remitoEsperado ? remitoEsperado.codigo : "…");
    let res;
    try { res = await resolverFoto(await leerFoto(file), remitoEsperado, silencioso); await recargar(); }
    catch (e) { res = { ok: false, msg: String(e.message || e) }; if (!silencioso) toast(res.msg); await recargar(); }
    setSubiendo(null);
    return res;
  }

  // Tanda: fotos de la cámara (de a una, "Sacar otra"), varias de la galería o el escáner continuo.
  const [tanda, setTanda] = useState([]); // [{ id, nombre, estado: 'subiendo'|'ok'|'error', codigo, cliente, msg, aviso }]
  const [escaner, setEscaner] = useState(false);
  useEffect(() => { if (pedidoEscaner) setEscaner(true); }, [pedidoEscaner]);
  const inputGaleria = useRef();
  async function subirTanda(files) {
    const lista = [...(files || [])];
    if (!lista.length) return;
    const base = Date.now();
    const items = lista.map((f, i) => ({ id: base + i, nombre: lista.length > 1 ? `Foto ${i + 1}` : "Foto", estado: "subiendo" }));
    setTanda((t) => [...items, ...t].slice(0, 40));
    for (let i = 0; i < lista.length; i++) {
      const r = await subirFirmado(lista[i], null, true);
      setTanda((t) => t.map((x) => (x.id === items[i].id ? { ...x, ...(r || {}), estado: r && r.ok ? "ok" : "error" } : x)));
    }
  }
  // El escáner ya leyó el QR y sacó la foto: va directo a la tanda
  async function desdeEscaner(lectura) {
    const id = Date.now() + Math.random();
    const codigo = codigoDeQR(lectura.qr);
    const rem = codigo ? remitos.find((r) => r.codigo === codigo) : null;
    setTanda((t) => [{ id, nombre: codigo || "Foto", codigo: rem ? rem.codigo : undefined, cliente: rem ? rem.cliente : undefined, estado: "subiendo" }, ...t].slice(0, 40));
    let r;
    try { r = await resolverFoto(lectura, null, true); } catch (e) { r = { ok: false, msg: String(e.message || e) }; }
    setSubiendo(null);
    setTanda((t) => t.map((x) => (x.id === id ? { ...x, ...r, estado: r.ok ? "ok" : "error" } : x)));
    recargar();
    return r;
  }

  // "Repetir" en el escáner: la foto nueva reemplaza a la recién subida de ese remito (la anterior queda guardada)
  async function repetirDesdeEscaner(codigo, { blob, calidad }) {
    const rem = remitos.find((r) => r.codigo === codigo);
    if (!rem) return;
    try {
      const fresco = (await sbFetch(`remitos_devolucion?id=eq.${rem.id}&select=foto_path,fotos_anteriores,estado`))[0] || rem;
      const path = `${rem.codigo}/${Date.now()}.jpg`;
      const up = await authedFetch(`${SUPABASE_URL}/storage/v1/object/remitos-firmados/${path}`, { method: "POST", headers: { "Content-Type": "image/jpeg" }, body: blob });
      if (!up.ok) throw new Error("No se pudo subir la foto");
      await sbFetch(`remitos_devolucion?id=eq.${rem.id}`, { method: "PATCH", body: JSON.stringify({ foto_path: path, calidad: calidad || null, fotos_anteriores: [...(fresco.fotos_anteriores || []), fresco.foto_path].filter(Boolean) }) });
      setTanda((t) => t.map((x) => (x.codigo === codigo ? { ...x, aviso: textoCalidad(calidad), msg: (x.msg || "") + " · foto repetida" } : x)));
      recargar();
    } catch (e) { toast(`No se pudo repetir la foto de ${codigo}: ${String(e.message || e).slice(0, 60)}`); }
  }

  // No reconocidas: asignar a mano (viendo la foto) o descartar
  async function asignarFallida(f, rem) {
    try {
      const resp = await fetch((await firmarFotos([f.foto_path]))[f.foto_path]);
      const blob = await resp.blob();
      if (!(await confirmarConFoto(blob, rem))) return;
      await procesarFoto(rem, null, f.calidad, f.foto_path);
      await sbFetch(`remitos_fallidos?id=eq.${f.id}`, { method: "PATCH", body: JSON.stringify({ estado: "asignado", remito_codigo: rem.codigo, resuelto_por: yo(), resuelto_at: new Date().toISOString() }) });
      toast(`Foto asignada a ${rem.codigo}. Falta confirmarla en “Por confirmar”.`);
    } catch (e) { toast("No se pudo asignar: " + String(e.message || e).slice(0, 80)); }
    setSubiendo(null);
    await recargar();
  }
  async function descartarFallida(f) {
    try {
      await sbFetch(`remitos_fallidos?id=eq.${f.id}`, { method: "PATCH", body: JSON.stringify({ estado: "descartado", resuelto_por: yo(), resuelto_at: new Date().toISOString() }) });
      await recargar();
    } catch { toast("No se pudo descartar"); }
  }

  const [visorRem, setVisorRem] = useState(null);
  const verFoto = (rem) => setVisorRem(rem);
  // Remito ya devuelto con la foto equivocada: cambia SOLO la imagen (LightData no se vuelve a tocar).
  // La foto anterior queda en fotos_anteriores como registro.
  async function reemplazarFoto(rem, file) {
    if (!file) return;
    setSubiendo(rem.codigo);
    try {
      const { blob, qr } = await leerFoto(file);
      const codigo = codigoDeQR(qr);
      if (codigo && codigo !== rem.codigo) throw new Error(`La foto es del remito ${codigo}, no del ${rem.codigo}`);
      if (!codigo && !(await confirmarConFoto(blob, rem))) throw new Error("Cancelado. Probá otra foto con el QR bien visible.");
      const path = `${rem.codigo}/${Date.now()}.jpg`;
      const up = await authedFetch(`${SUPABASE_URL}/storage/v1/object/remitos-firmados/${path}`, { method: "POST", headers: { "Content-Type": "image/jpeg" }, body: blob });
      if (!up.ok) throw new Error("No se pudo subir la foto (" + up.status + ")");
      await sbFetch(`remitos_devolucion?id=eq.${rem.id}`, { method: "PATCH", body: JSON.stringify({ foto_path: path, fotos_anteriores: [...(rem.fotos_anteriores || []), rem.foto_path].filter(Boolean) }) });
      registrar("remito_firmado", 0, null, { codigo: rem.codigo, reemplazo_foto: true });
      toast(`Foto de ${rem.codigo} reemplazada. En LightData no cambia nada.`);
      await recargar();
    } catch (e) { toast(String(e.message || e)); }
    setSubiendo(null);
  }
  // Confirmación: recién acá el remito pasa a "procesando" y se le avisa al sync de LightData
  async function confirmarRemitos(rems) {
    if (!rems.length) return;
    try {
      const ahora = new Date().toISOString();
      await sbFetch(`remitos_devolucion?id=in.(${rems.map((r) => r.id).join(",")})&estado=eq.por_confirmar`, { method: "PATCH", body: JSON.stringify({ estado: "procesando", confirmado_por: yo(), confirmado_at: ahora }) });
      rems.forEach((r) => registrar("remito_firmado", (r.dids || []).length, null, { codigo: r.codigo, cliente: r.cliente }));
      const j = await pedirAccion("procesar");
      toast(`${rems.length} remito${rems.length > 1 ? "s" : ""} confirmado${rems.length > 1 ? "s" : ""}. ${j.ok ? "Pasan a “Devuelto al cliente” en LightData en 1–2 minutos." : "Se procesan en la próxima corrida horaria."}`);
    } catch (e) { toast("No se pudo confirmar: " + String(e.message || e).slice(0, 80)); }
    await recargar();
  }
  async function repetirPorConfirmar(rem, file) {
    if (!file) return;
    setSubiendo(rem.codigo);
    try {
      const { blob, qr, calidad } = await leerFoto(file);
      const codigo = codigoDeQR(qr);
      if (codigo && codigo !== rem.codigo) throw new Error(`La foto es del remito ${codigo}, no del ${rem.codigo}`);
      if (!codigo && !(await confirmarConFoto(blob, rem))) throw new Error("Cancelado.");
      await procesarFoto(rem, blob, calidad);
      toast(`Foto de ${rem.codigo} cambiada.`);
    } catch (e) { toast(String(e.message || e)); }
    setSubiendo(null);
    await recargar();
  }
  const panelPC = useRef();
  async function anular(rem) {
    // eslint-disable-next-line no-alert
    if (!window.confirm(`¿Anular ${rem.codigo}? Los envíos vuelven a quedar libres para otro remito.`)) return;
    try { await sbFetch(`remitos_devolucion?id=eq.${rem.id}`, { method: "PATCH", body: JSON.stringify({ estado: "anulado" }) }); await recargar(); }
    catch (e) { toast("No se pudo anular"); }
  }

  return (
    <>
      {confirmar && (
        <div className="dv-modal-fondo" onClick={() => cerrarConfirmar(false)}>
          <div className="dv-modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Confirmar foto del remito">
            <div className="dv-modal-cab">
              <div style={{ fontWeight: 700, fontSize: 16 }}>No pude leer el QR de la foto</div>
              <div style={{ fontSize: 13, color: C.ink2, marginTop: 4 }}>Mirala bien: ¿es el remito <b>{confirmar.rem.codigo}</b> de <b>{confirmar.rem.cliente}</b>, firmado por el cliente?</div>
            </div>
            <div className="dv-modal-cuerpo" style={{ padding: 12 }}>
              <img src={confirmar.url} alt="Foto a subir" style={{ width: "100%", borderRadius: 10, display: "block", background: "#0d0e1c" }} />
            </div>
            <div className="dv-modal-pie" style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
              <button className="dv-btn" onClick={() => cerrarConfirmar(false)}>No, saco otra</button>
              <button className="dv-btn pri" onClick={() => cerrarConfirmar(true)}>Sí, es el remito firmado</button>
            </div>
          </div>
        </div>
      )}
      <div style={{ ...card, padding: 16, display: "flex", gap: 14, alignItems: "center", flexWrap: "wrap" }}>
        <div style={{ flex: "1 1 260px" }}>
          <div style={{ fontWeight: 600 }}>Subir remitos firmados</div>
          <div style={{ fontSize: 13, color: C.ink3, marginTop: 2 }}>Sacale una foto con el QR visible. La app reconoce cuál es y la deja “Por confirmar”: cuando terminás, revisás las fotos y confirmás, y recién ahí pasan a “Devuelto al cliente” en LightData.</div>
        </div>
        <input ref={inputGeneral} type="file" accept="image/*" capture="environment" style={{ display: "none" }} onChange={(e) => { subirTanda(e.target.files); e.target.value = ""; }} />
        <input ref={inputGaleria} type="file" accept="image/*" multiple style={{ display: "none" }} onChange={(e) => { subirTanda(e.target.files); e.target.value = ""; }} />
        <div className="dv-subir-btns">
          {esCelu && <button className="dv-btn pri dv-btn-grande" disabled={!!subiendo} onClick={() => setEscaner(true)} style={{ display: "inline-flex", alignItems: "center", justifyContent: "center", gap: 8 }}><IcoCamara size={18} /> Escanear remitos</button>}
          <button className={"dv-btn dv-btn-grande" + (esCelu ? "" : " pri")} disabled={!!subiendo} onClick={() => inputGeneral.current.click()}>
            {subiendo ? `Subiendo ${subiendo}…` : tanda.length ? "📷 Sacar otra foto" : "📷 Sacar foto"}
          </button>
          {!esCelu && <button className="dv-btn" disabled={!!subiendo} onClick={() => setEscaner(true)} title="Pasá los remitos uno atrás de otro: la cámara reconoce el QR y vos sacás la foto">Modo escáner (varios)</button>}
          <button className="dv-btn" disabled={!!subiendo} onClick={() => inputGaleria.current.click()}>Elegir de la galería</button>
        </div>
        {tanda.length > 0 && (
          <div className="dv-tanda">
            {tanda.map((t) => {
              const rem = t.codigo ? remitos.find((x) => x.codigo === t.codigo) : null;
              const listo = rem && rem.estado === "devuelto";
              const porConf = rem && rem.estado === "por_confirmar";
              const fallo = rem && rem.estado === "error";
              return (
                <div key={t.id} className="dv-tanda-fila">
                  <span className={"dv-tanda-ico " + (t.estado === "error" || fallo ? "mal" : listo ? "ok" : "")}>{t.estado === "subiendo" ? "…" : t.estado === "error" || fallo ? "✕" : listo ? "✓" : "↻"}</span>
                  <span style={{ minWidth: 0, flex: 1 }}>
                    <b>{t.codigo ? `${t.codigo} · ${t.cliente}` : t.nombre}</b>
                    <span style={{ display: "block", fontSize: 12, color: t.estado === "error" || fallo ? C.ambar : C.ink3 }}>
                      {t.estado === "subiendo" ? "Leyendo el QR y subiendo…" : fallo ? (rem.error || "LightData no lo pudo procesar") : listo ? "Devuelto al cliente en LightData ✓" : porConf ? "Foto guardada · falta confirmarla abajo" : rem && rem.estado === "procesando" ? "Confirmado · procesando en LightData" : t.msg}
                    </span>
                    {t.aviso && t.estado !== "error" && <span style={{ display: "block", fontSize: 12, color: C.ambar }}>{t.aviso}: revisala antes de confirmar</span>}
                  </span>
                </div>
              );
            })}
            <button className="dv-btn" style={{ alignSelf: "flex-start" }} onClick={() => setTanda([])}>Limpiar lista</button>
          </div>
        )}
      </div>

      {visorRem && <Visor items={[{ path: visorRem.foto_path, titulo: `${visorRem.codigo} · ${visorRem.cliente}`, sub: `${(visorRem.dids || []).length} envíos · ${ESTADO_REMITO[visorRem.estado]} · subido por ${visorRem.firmado_por || "—"}` }]} onCerrar={() => setVisorRem(null)} />}
      <PorConfirmar remitos={remitos} casosDe={casosDe} onConfirmar={confirmarRemitos} onRepetir={repetirPorConfirmar} subiendo={subiendo} refPanel={panelPC} />
      <NoReconocidas fallidos={fallidos} remitos={remitos} onAsignar={asignarFallida} onDescartar={descartarFallida} />
      {escaner && <Escaner remitos={remitos} onLectura={desdeEscaner} onRepetir={repetirDesdeEscaner} onCerrar={() => { setEscaner(false); setTimeout(() => panelPC.current && panelPC.current.scrollIntoView({ behavior: "smooth", block: "start" }), 400); }} />}

      <div className="dv-seg sm" style={{ alignSelf: "flex-start" }}>
        {[["abiertos", "Abiertos"], ["devueltos", "Devueltos · carpetas"]].map(([id, l]) => <button key={id} className={filtro === id ? "on" : ""} onClick={() => setFiltro(id)}>{l}</button>)}
      </div>

      {filtro === "devueltos" ? <Carpetas abrir={abrirRemito} remitos={remitos} casosDe={casosDe} toast={toast} subiendo={subiendo} onReemplazar={reemplazarFoto} onImprimir={(r) => imprimirRemitos([{ ...r, casos: casosDe(r) }])} /> : <div style={{ ...card, overflow: "hidden" }}>
        {lista.length === 0 && <div style={{ padding: 28, textAlign: "center", color: C.ink3, fontSize: 14 }}>No hay remitos en esta vista. Se arman desde Seguimiento → En depósito, seleccionando envíos.</div>}
        {lista.map((rem) => (
          <RemitoFila key={rem.id} rem={rem} casos={casosDe(rem)} subiendo={subiendo === rem.codigo}
            onSubir={(f) => subirFirmado(f, rem)} onImprimir={() => imprimirRemitos([{ ...rem, casos: casosDe(rem) }])}
            onFoto={() => verFoto(rem)} onAnular={() => anular(rem)} onReemplazar={(f) => reemplazarFoto(rem, f)} />
        ))}
      </div>}
    </>
  );
}

function RemitoFila({ rem, casos, subiendo, onSubir, onImprimir, onFoto, onAnular, onReemplazar }) {
  const input = useRef();
  const res = rem.resultado || {};
  return (
    <div className="dv-fila" style={{ padding: "12px 16px" }}>
      <div style={{ display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap" }}>
        <div style={{ flex: "1 1 220px", minWidth: 0 }}>
          <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
            <span style={{ fontFamily: C.grotesk, fontWeight: 700 }}>{rem.codigo}</span>
            <span style={{ fontWeight: 600 }}>{rem.cliente}</span>
          </div>
          <div style={{ fontSize: 12, color: C.ink3, marginTop: 2 }}>
            {casos.length} envío{casos.length !== 1 ? "s" : ""} · {fecha(rem.creado_at)} · {rem.creado_por || "—"}{rem.chofer ? ` · chofer ${rem.chofer}` : ""}
            {rem.firmado_at ? ` · firmado subido ${fecha(rem.firmado_at)}` : ""}
          </div>
        </div>
        <span className="dv-tag" style={rem.estado === "devuelto" ? { color: C.teal, borderColor: "rgba(46,230,182,.3)" } : rem.estado === "error" || rem.estado === "por_confirmar" ? { color: C.ambar, borderColor: "rgba(245,192,68,.3)" } : null}>{ESTADO_REMITO[rem.estado]}</span>
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
          {rem.estado !== "anulado" && <button className="dv-btn" onClick={onImprimir}>Imprimir</button>}
          {["emitido", "error"].includes(rem.estado) && (
            <>
              <input ref={input} type="file" accept="image/*" capture="environment" style={{ display: "none" }} onChange={(e) => { onSubir(e.target.files[0]); e.target.value = ""; }} />
              <button className="dv-btn pri" disabled={subiendo} onClick={() => input.current.click()}>{subiendo ? "Subiendo…" : "Subir firmado"}</button>
            </>
          )}
          {rem.foto_path && <button className="dv-btn" onClick={onFoto}>Ver firma</button>}
          {rem.estado === "devuelto" && <MasAcciones rem={rem} subiendo={subiendo} onReemplazar={onReemplazar} />}
          {rem.estado === "emitido" && <button className="dv-btn" onClick={onAnular}>Anular</button>}
        </div>
      </div>
      {rem.calidad && rem.calidad.problemas && rem.calidad.problemas.length > 0 && <div style={{ fontSize: 12, color: C.ambar, marginTop: 6 }}>{textoCalidad(rem.calidad)}: conviene reemplazarla (⋯ → Reemplazar foto)</div>}
      {rem.estado === "error" && rem.error && <div style={{ fontSize: 12, color: C.ambar, marginTop: 8 }}>{rem.error}. Podés volver a subir la foto para reintentar.</div>}
      {rem.estado === "devuelto" && (res.ok || res.ya_estaban) && <div style={{ fontSize: 12, color: C.ink3, marginTop: 6 }}>{(res.ok || []).length} pasados a devuelto{(res.ya_estaban || []).length ? ` · ${res.ya_estaban.length} ya lo estaban` : ""}{rem.procesado_at ? ` · ${fecha(rem.procesado_at)}` : ""}</div>}
    </div>
  );
}

// Foto → JPEG liviano para guardar + texto del QR (si se pudo leer)
async function leerFoto(file) {
  const bmp = await createImageBitmap(file);
  const lienzo = (lado) => {
    const esc = Math.min(1, lado / Math.max(bmp.width, bmp.height));
    const cv = document.createElement("canvas");
    cv.width = Math.round(bmp.width * esc); cv.height = Math.round(bmp.height * esc);
    cv.getContext("2d").drawImage(bmp, 0, 0, cv.width, cv.height);
    return cv;
  };
  let qr = null;
  if ("BarcodeDetector" in window) {
    try { const d = await new window.BarcodeDetector({ formats: ["qr_code"] }).detect(bmp); qr = (d.find((x) => codigoDeQR(x.rawValue)) || {}).rawValue || null; } catch { /* sigue con jsQR */ }
  }
  for (const lado of [1600, 1000, 2400]) {
    if (qr) break;
    const cv = lienzo(lado);
    const img = cv.getContext("2d").getImageData(0, 0, cv.width, cv.height);
    const r = jsQR(img.data, cv.width, cv.height, { inversionAttempts: "attemptBoth" });
    if (r && codigoDeQR(r.data)) qr = r.data;
  }
  const cv = lienzo(1600);
  const blob = await new Promise((ok) => cv.toBlob(ok, "image/jpeg", 0.72));
  return { blob, qr, calidad: medirCalidad(lienzo(400)) };
}
function medirCalidad(cv) {
  try {
    const { data } = cv.getContext("2d").getImageData(0, 0, cv.width, cv.height);
    const gray = new Float32Array(cv.width * cv.height);
    for (let i = 0, k = 0; k < gray.length; i += 4, k++) gray[k] = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
    return calidadDeImagen(gray, cv.width, cv.height);
  } catch { return null; }
}

// ---------------- Impresión del remito ----------------
// Logo oficial de Flexit (SVG que mandó Alejo 24/10): nítido en cualquier impresora
const LOGO_REMITO = `<svg class="logo" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 424 114" fill="none" aria-label="Flexit"><path fill="#0F0241" d="M234.446 34.42c16.655-.737 29.075 4.518 36.717 19.99 2.888 5.848 4.935 18.996 2.754 25.076-10.862.686-22.81-.272-33.791.096-6.01.2-12.867.105-18.85-.164 4.19 12.894 19.216 15.822 30.614 9.578 1.262-.692 3.067-2.711 4.373-3.746 2.329.525 4.71 2.223 6.881 3.427 1.575 1.051 6.442 3.915 8.021 4.688-.819 2.05-1.873 3.31-3.285 4.968-11.122 13.058-38.972 13.94-51.944 3.377-25.258-20.565-16.172-62.852 18.51-67.29m-13.681 30.555h18.218c2.366.008 16.02.336 16.991-.442 0-1.192-1.054-3.334-1.588-4.429-2.83-5.791-9.269-8.972-15.556-8.938q-.28 0-.561.028c-9.503.493-14.654 4.832-17.504 13.781"/><path fill="#0F0241" d="M307.535 55.652a519 519 0 0 1 13.408-18.514c.778-1.029 7.077-.729 8.686-.725l12.776.045c-.172.494-.464 1.28-.758 1.707-6.622 9.602-13.778 18.826-20.321 28.483-1.037 1.53-1.72 2.586-3.066 3.855 1.139 2.079 24.136 34.862 25.445 35.779.08.057.097.221.124.318-.559.253-1.942.283-2.619.328-6.069.012-12.438.113-18.483-.032-2.96-2.493-9.106-12.486-11.907-15.98-1.148-1.436-2.061-3.21-3.568-4.56a472 472 0 0 0-8.982 12.524c-1.656 2.341-3.329 5.016-5.314 7.072-1.2 1.215-3.664 1.03-5.291 1.01-5.676-.069-11.513.118-17.172-.137 1.745-1.861 7.675-10.372 9.395-12.84 5.347-7.664 11.389-15.522 16.604-23.215-1-1.112-2.631-3.503-3.55-4.77l-7.856-11.044-7.421-10.223c-1.643-2.25-4.378-5.876-5.591-8.321 6.191.404 15.782-.51 21.565.168l8.711 12.17c1.252 1.756 3.759 5.429 5.185 6.902M164.95 6.296l4.863-.046c-.31 4.63-.059 12.46-.044 17.313l-.161-.004c-8.819-.142-14.543 3.52-14.622 12.853l11.656.05c-.28 2.956-.289 14.744.043 17.452-2.732-.19-8.636.032-11.675.04l.018 52.994c-3.772-.06-7.688-.009-11.472-.013l-7.213.017c.138-3.745.011-8.357.009-12.167L136.344 69c-.001-4.88-.1-10.171.066-15.023a363 363 0 0 0-9.952-.012q-.105-8.761.002-17.522l9.975-.031c-.76-18.574 10.283-29.216 28.515-30.116m237.238 10.513.356.176c-.236 5.35-.126 14.055.029 19.395 5.239.13 10.797.061 16.059.072-.163 2.63-.248 15.2.137 17.457-5.099-.136-11.143.036-16.289.079.157 1.812.039 5.485.035 7.425l-.019 14.44c-.004 15.166 1.427 14.537 16.122 14.312-.323 4.349-.073 12.086-.029 16.642-4.656 1.135-8.692.803-13.462.761-21.762-1.86-21.089-15.45-21.091-33.223l.004-20.402-12.004.019-.002-17.494c3.968-.082 8.121-.035 12.106-.05-.083-4.633-.247-9.654.095-14.265a9 9 0 0 1 1.749-.661c5.396-1.447 10.727-3.585 16.204-4.683M175.157 6.256h18.763c-.361 2.834-.115 10.94-.11 14.28l-.001 28.951.006 37.422c-.006 5.4-.321 15.14.152 20.082-1.457-.173-4.914-.075-6.487-.073l-12.328.05z"/><path fill="#60C9C6" d="M49.498 37.584c1.636 1.727 12.73 17.842 13.24 19.681-.082.671-.728 1.819-1.118 2.397-2.778 4.125-5.655 8.252-8.518 12.32-.625.888-2.733 4.164-3.261 4.66-2.643 2.683-13.48 20.021-15.44 20.562-1.384.383-24.757.307-25.435-.098-.219-.13-.427-.543-.481-.783-.172-.764.142-1.907.505-2.588 1.476-2.774 4.67-6.77 6.617-9.458L27.08 68.369c2.38-3.267 6.034-8.053 8.02-11.375l.207-.005c4.88-6.141 9.451-13.053 14.19-19.405Z"/><path fill="#2EE6B6" d="M49.497 37.584c1.636 1.727 12.73 17.842 13.241 19.681-.082.671-.729 1.819-1.118 2.397-2.779 4.125-5.655 8.252-8.518 12.32-.626.888-2.734 4.164-3.262 4.66-3.542-3.069-7.557-9.953-10.427-13.848-1.273-1.727-3.29-3.982-4.106-5.805 4.879-6.141 9.45-13.053 14.19-19.405"/><path fill="#60C9C6" d="M46.681 17.155c4.385-.28 9.753-.07 14.234-.134 2.568-.036 8.233-.137 10.526.189 2.125 2.454 5.74 7.848 7.744 10.71 2.392 3.417 5.266 6.966 7.533 10.25 1.122 1.167 2.506 3.415 3.462 4.82l4.529 6.535c1.466 2.137 4.528 5.727 5.222 8.02C98.47 59.64 87.1 76.378 86.356 76.83c-5.189-6.032-9.337-13.197-14.32-19.397l-.295.067c-.714-1.442-1.604-2.764-2.584-4.039-5.633-7.392-10.837-15.125-16.198-22.716-2.24-3.173-6.995-8.765-7.913-12.361.38-.34 1.192-.904 1.635-1.229"/><path fill="#2EE6B6" d="M86.718 38.17c1.122 1.167 2.506 3.415 3.462 4.82l4.529 6.535c1.466 2.137 4.528 5.727 5.222 8.02C98.47 59.64 87.1 76.378 86.356 76.83c-5.189-6.032-9.337-13.197-14.32-19.397.15-1.07 4.07-5.874 4.865-6.86 2.075-2.569 7.03-11.199 9.817-12.403"/><path fill="#0F0241" d="m347.989 36.46 18.392-.02c.269 6.284-.031 14.904-.031 21.397l.051 49.078-18.421.041z"/><path fill="#97E4C7" d="M72.036 57.433c4.983 6.2 9.131 13.365 14.32 19.397-.935.93-3.124 4.307-4.035 5.61-2.98 4.262-5.931 8.604-9.03 12.782-.815.914-1.383 2.072-2.727 2.112-7.608.231-15.258-.089-22.869.133-.876.121-2.823-.907-2.533-1.91.418-1.441 1.817-3.655 2.679-4.847a2440 2440 0 0 0 18.953-26.59c1.436-2.042 3.284-4.777 4.947-6.618zM35.1 56.995c-6.09-8.049-11.677-16.14-17.543-24.344l-5.79-8.039c-.93-1.266-2.01-2.497-2.841-3.826-.314-.502-.56-1.048-.562-1.65-.003-.538.3-1.054.676-1.422 1.13-1.108 22.242-.668 25.404-.675 1.65 1.515 6.062 8.043 7.684 10.394 2.338 3.39 5.033 6.84 7.37 10.151-4.74 6.353-9.311 13.264-14.19 19.405z"/><path fill="#0F0241" d="M354.79 5.727a11.46 11.46 0 0 1 10.948 3.784 11.45 11.45 0 0 1 2.054 11.395 11.46 11.46 0 0 1-8.941 7.362c-6.166.99-11.989-3.137-13.095-9.28-1.107-6.142 2.911-12.039 9.034-13.26Z"/></svg>`;
const esc = (s) => String(s == null ? "" : s).replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[ch]));
// Planilla de etiquetas para cortar y pegar (18/11/2026): para los cambios que llegan "pelados" (ej. un
// microondas sin etiqueta). 10 por hoja A4 (2×5), con seller, venta, envío, motivo del cambio, lugar y un QR
// {"did":…} que el escáner de ingreso/remitos reconoce. El producto no viene de LightData: se deja una línea.
async function imprimirEtiquetas(items, dia, ventana) {
  const w = ventana || window.open("", "_blank");
  if (!w) { window.alert("El navegador bloqueó la ventana. Permití ventanas emergentes para este sitio."); return; }
  w.document.open();
  const fd = (iso) => (iso ? new Intl.DateTimeFormat("es-AR", { timeZone: "America/Argentina/Buenos_Aires", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(iso)) : "");
  const etqs = [];
  for (const i of items) {
    const qr = await QRCode.toDataURL(JSON.stringify({ did: Number(i.did) }), { margin: 0, width: 220, errorCorrectionLevel: "M" });
    const ch = choferDe(i);
    etqs.push(`<div class="e"><div class="txt">
      <div class="top"><span class="tipo">${esc(tipoTxt(i.tipo).toUpperCase())}</span><span class="lug">${esc(i.lugar || "")}</span></div>
      <div class="sel">${esc(i.cliente || "Sin seller")}</div>
      <div class="l"><span>Venta</span><b>${esc(i.ml_venta_id || i.tracking || "—")}</b></div>
      <div class="l"><span>Envío</span><b>#${esc(i.did)}</b></div>
      ${i.li_texto ? `<div class="l mot"><span>Motivo</span>${esc(String(i.li_texto).slice(0, 90))}</div>` : ""}
      <div class="l prod"><span>Producto</span><i></i></div>
      <div class="pie">${esc(fd(i.ingreso_at))}${ch ? ` · ${esc(ch.nombre)}` : ""}</div>
    </div><img src="${qr}" alt=""></div>`);
  }
  const hojas = [];
  for (let k = 0; k < etqs.length; k += 10) hojas.push(`<section class="hoja">${etqs.slice(k, k + 10).join("")}</section>`);
  w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>Etiquetas ${esc(dia)}</title><style>
    @page{size:A4;margin:8mm}*{box-sizing:border-box}body{font-family:Helvetica,Arial,sans-serif;color:#111;margin:0}
    .hoja{display:grid;grid-template-columns:1fr 1fr;grid-auto-rows:56mm;page-break-after:always}.hoja:last-child{page-break-after:auto}
    .e{border:1px dashed #999;padding:4mm;display:flex;gap:3mm;overflow:hidden}
    .txt{flex:1;min-width:0;display:flex;flex-direction:column;gap:1.2mm}
    .top{display:flex;justify-content:space-between;align-items:center}.tipo{font-size:9px;letter-spacing:.12em;font-weight:700;border:1px solid #111;padding:1px 5px;border-radius:3px}
    .lug{font-size:18px;font-weight:800}
    .sel{font-size:17px;font-weight:800;line-height:1.1;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
    .l{font-size:11px;display:flex;gap:2mm;align-items:baseline}.l span{font-size:8px;color:#666;text-transform:uppercase;letter-spacing:.08em;min-width:13mm}
    .mot{font-size:10px;line-height:1.2}.prod i{flex:1;border-bottom:1px solid #111;height:10px}
    .pie{margin-top:auto;font-size:9px;color:#555}
    img{width:24mm;height:24mm;align-self:center}
  </style></head><body>${hojas.join("")}<script>window.onload=function(){setTimeout(function(){window.print()},300)}<\/script></body></html>`);
  w.document.close();
}

async function imprimirRemitos(remitos, ventana) {
  const w = ventana || window.open("", "_blank");
  if (!w) { window.alert("El navegador bloqueó la ventana del remito. El remito quedó guardado: imprimilo desde la pestaña Remitos o permití ventanas emergentes para este sitio."); return; }
  w.document.open();
  const fmtDia = (d) => new Intl.DateTimeFormat("es-AR", { timeZone: "America/Argentina/Buenos_Aires", day: "2-digit", month: "2-digit", year: "numeric" }).format(d ? new Date(d) : new Date());
  const hojas = [];
  for (const rem of remitos) {
    const qr = await QRCode.toDataURL(QR_PREFIJO + rem.codigo, { margin: 1, width: 320, errorCorrectionLevel: "M" });
    const filas = rem.casos.map((c, i) => `<tr><td>${i + 1}</td><td>${esc(c.ml_venta_id || c.tracking || "—")}</td><td>${esc([c.direccion, c.localidad].filter(Boolean).join(", ") || "—")}</td><td>${tipoTxt(c.tipo)}${c.tipo === "CAMBIO" && c.li_texto ? `<small>${esc(c.li_texto)}</small>` : ""}</td></tr>`).join("");
    const tabla = `<table><thead><tr><th>#</th><th>Venta / tracking</th><th>Dirección</th><th>Tipo</th></tr></thead><tbody>${filas}</tbody></table>`;
    const chofer = rem.chofer ? `<b>${esc(rem.chofer)}</b>` : `<b class="vacio"></b>`;
    const meta = `<div class="meta"><div><span>Seller</span><b>${esc(rem.cliente)}</b></div><div><span>Fecha</span><b>${fmtDia(rem.creado_at)}</b></div><div><span>Paquetes</span><b>${rem.casos.length}</b></div><div class="ch"><span>Chofer</span>${chofer}</div>${rem.ubicacion ? `<div><span>Ubicación</span><b>${esc(rem.ubicacion)}</b></div>` : ""}</div>`;
    const cab = (tipo, der) => `<header><div><div class="marca">${LOGO_REMITO}</div><div class="tit">${tipo}</div><div class="cod">${esc(rem.codigo)}</div></div>${der}</header>`;
    // Remito chofer: lo firma el chofer al retirar del depósito. Sin QR (no se sube a la app).
    hojas.push(`<section class="hoja${rem.casos.length > 12 ? " denso" : ""}">
      ${cab("Remito chofer", `<div class="copia">REMITO CHOFER</div>`)}
      ${meta}${tabla}
      <p class="leyenda">Retiré del depósito de Flexit los ${rem.casos.length} paquete(s) detallados para entregar a <b>${esc(rem.cliente)}</b>.</p>
      <footer class="f4"><div>Firma del chofer</div><div>Aclaración</div><div>DNI</div><div>Fecha y hora de retiro</div></footer>
    </section>`);
    // Remito seller: lo firman el chofer (entregó) y quien recibe (puede ser un empleado). Vuelve a Flexit y se fotografía: lleva el QR.
    hojas.push(`<section class="hoja${rem.casos.length > 12 ? " denso" : ""}">
      ${cab("Remito seller", `<div class="qr"><img src="${qr}" alt=""/><div>REMITO SELLER</div></div>`)}
      ${meta}${tabla}
      <p class="leyenda">Recibí conforme los ${rem.casos.length} paquete(s) detallados.</p>
      <footer class="f2">
        <div class="blq"><div class="t">Entregó (chofer)</div><div class="l">Firma</div><div class="l">Aclaración</div></div>
        <div class="blq"><div class="t">Recibió</div><div class="l">Firma</div><div class="l">Aclaración y DNI</div><div class="l">Fecha y hora</div></div>
      </footer>
    </section>`);
  }
  w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>Remitos ${remitos.map((r) => r.codigo).join(" ")}</title><style>
    @page{size:A4;margin:14mm}*{box-sizing:border-box}body{font-family:Helvetica,Arial,sans-serif;color:#111;margin:0}
    .hoja{page-break-after:always;height:268mm;overflow:hidden;display:flex;flex-direction:column}.hoja:last-child{page-break-after:auto}
    .denso .qr img{width:30mm;height:30mm}.denso .meta{margin:8px 0}.denso .tit{font-size:18px;margin-top:2px}.denso .cod{font-size:22px}
    .denso table{font-size:10px}.denso td,.denso th{padding:2.5px 4px}.denso td small{display:inline;margin-left:6px}.denso .leyenda{margin-top:8px}
    .denso footer{padding-top:18px}.denso footer.f4{padding-top:30px}.denso .blq .l{margin-top:24px}
    header{display:flex;justify-content:space-between;align-items:flex-start;border-bottom:2px solid #111;padding-bottom:10px}
    .marca .logo{height:13mm;width:auto;display:block;margin:-1mm 0 2mm -1mm}.tit{font-size:22px;font-weight:700;margin-top:6px}.cod{font-size:28px;font-weight:800;margin-top:2px;letter-spacing:.02em}
    .qr{text-align:center;font-size:10px;letter-spacing:.15em;color:#444}.qr img{width:38mm;height:38mm;display:block}
    .meta{display:flex;gap:28px;margin:14px 0}.meta span{display:block;font-size:10px;color:#666;text-transform:uppercase;letter-spacing:.08em}.meta b{font-size:15px}
    table{width:100%;border-collapse:collapse;font-size:12px}th{text-align:left;border-bottom:1px solid #111;padding:6px 4px;font-size:10px;text-transform:uppercase;letter-spacing:.06em;color:#444}td{border-bottom:1px solid #ddd;padding:6px 4px;vertical-align:top}
    td small{display:block;color:#555;font-size:10px;margin-top:2px}
    .meta .ch b{min-width:60mm;display:inline-block}.meta b.vacio{border-bottom:1px solid #111;height:18px}
    .copia{font-size:11px;letter-spacing:.15em;color:#444;border:1px solid #111;padding:6px 10px;border-radius:6px}
    .leyenda{margin-top:18px;font-size:12px}
    footer{margin-top:auto;padding-top:40px}
    footer.f4{display:grid;grid-template-columns:1.4fr 1.2fr 1fr 1fr;gap:16px;padding-top:56px}
    footer.f4 div{border-top:1px solid #111;padding-top:6px;font-size:11px;text-align:center}
    footer.f2{display:grid;grid-template-columns:1fr 1fr;gap:28px}
    .blq .t{font-size:12px;font-weight:700;margin-bottom:6px}.blq .l{border-top:1px solid #111;margin-top:34px;padding-top:5px;font-size:11px}
  </style></head><body>${hojas.join("")}<script>window.onload=function(){var f=document.fonts&&document.fonts.ready?document.fonts.ready:Promise.resolve();Promise.race([f,new Promise(function(r){setTimeout(r,2500)})]).then(function(){setTimeout(function(){window.print()},200)})}<\/script></body></html>`);
  w.document.close();
}

const CSS = `
.dv-raiz{container:dv / inline-size}
.dv-etapas{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr) minmax(220px,.75fr);gap:12px}
@container dv (max-width:820px){.dv-etapas{grid-template-columns:minmax(0,1fr) minmax(0,1fr)}.dv-otros{grid-column:1/-1;flex-direction:row!important;flex-wrap:wrap}.dv-otro{flex:1 1 180px}}
@container dv (max-width:520px){.dv-etapas{grid-template-columns:minmax(0,1fr)}}
.dv-etapa{padding:16px 18px 14px;cursor:pointer;transition:border-color .12s,background-color .12s;outline:none}
.dv-etapa:not(.on):hover{border-color:rgba(255,255,255,.22)!important;background-color:rgba(255,255,255,.025)}
.dv-etapa.on{border-color:rgba(46,230,182,.45)!important;background:linear-gradient(180deg,rgba(46,230,182,.07),rgba(27,28,46,.72) 70%)!important;box-shadow:0 0 0 1px rgba(46,230,182,.12),0 0 35px rgba(0,255,180,.06)}
.dv-etapa:focus-visible{border-color:rgba(46,230,182,.45)!important}
.dv-etapa-sub{display:flex;gap:6px;align-items:center;margin-top:12px;flex-wrap:wrap}
.dv-etapa-sub button{background:rgba(255,255,255,.04);border:1px solid rgba(255,255,255,.08);color:#a7adc2;font:inherit;font-size:13px;padding:5px 10px;border-radius:10px;cursor:pointer;display:inline-flex;gap:6px;align-items:center}
.dv-etapa-sub button b{color:#f4f5fa;font-weight:600}
.dv-etapa-sub button.on{background:rgba(46,230,182,.12);border-color:rgba(46,230,182,.35);color:#f4f5fa}
.dv-etapa-sub button.v.on{background:rgba(245,192,68,.1);border-color:rgba(245,192,68,.35)}
.dv-otros{display:flex;flex-direction:column;padding:6px;gap:2px}
.dv-otro{display:flex;align-items:center;gap:6px;background:none;border:1px solid transparent;color:#a7adc2;font:inherit;font-size:13px;padding:10px 12px;border-radius:10px;cursor:pointer;text-align:left}
.dv-otro b{color:#f4f5fa;font-weight:600}
.dv-otro.on{background:rgba(46,230,182,.08);border-color:rgba(46,230,182,.3);color:#f4f5fa}
@media (hover:hover){.dv-otro:hover{background:rgba(255,255,255,.04)}}
.dv-info{position:relative;display:inline-flex;align-items:center;justify-content:center;width:16px;height:16px;border-radius:50%;border:1px solid rgba(255,255,255,.2);color:#a7adc2;font-size:10px;font-weight:700;font-style:italic;font-family:Georgia,serif;cursor:default;flex-shrink:0;outline:none}
.dv-tip{position:absolute;bottom:calc(100% + 8px);left:50%;transform:translateX(-50%);width:max-content;max-width:280px;background:#0d0e1c;border:1px solid rgba(255,255,255,.12);color:#e6e8f2;font:400 12.5px/1.45 -apple-system,'Segoe UI',sans-serif;font-style:normal;padding:9px 11px;border-radius:10px;box-shadow:0 12px 32px rgba(0,0,0,.45);opacity:0;visibility:hidden;transition:opacity .12s;pointer-events:none;z-index:80;text-align:left;white-space:normal}
.dv-info.abajo .dv-tip{bottom:auto;top:calc(100% + 8px);text-transform:none;letter-spacing:normal}
.dv-info:hover .dv-tip,.dv-info:focus .dv-tip{opacity:1;visibility:visible}
.dv-otros .dv-tip{left:auto;right:-10px;transform:none}
.dv-pop{position:absolute;top:calc(100% + 6px);right:0;z-index:60;width:260px;background:#1b1c2e;border:1px solid rgba(255,255,255,.1);border-radius:14px;padding:6px;display:flex;flex-direction:column;box-shadow:0 16px 44px rgba(0,0,0,.45)}
.dv-pop>button{background:none;border:0;color:#f4f5fa;font:inherit;font-size:13px;padding:8px 10px;text-align:left;border-radius:10px;cursor:pointer}
.dv-pop>button.on{background:rgba(46,230,182,.1);color:#2ee6b6}
@media (hover:hover){.dv-pop>button:hover{background:rgba(255,255,255,.06)}}
.dv-pop-rango{border-top:1px solid rgba(255,255,255,.07);margin-top:6px;padding:10px 8px 4px}
.dv-pop-rango input{flex:1;min-width:0;background:rgba(255,255,255,.05);border:1px solid rgba(255,255,255,.1);border-radius:10px;color:#f4f5fa;font:inherit;font-size:12px;padding:6px;color-scheme:dark}
.dv-franja{border:1px solid rgba(255,255,255,.06);border-radius:14px;background:rgba(255,255,255,.025)}
.dv-franja.ok{border-color:rgba(46,230,182,.3)}
.dv-franja-linea{display:flex;align-items:center;gap:16px;flex-wrap:wrap;width:100%;background:none;border:0;padding:10px 16px;color:#a7adc2;font:inherit;font-size:13px;cursor:pointer;text-align:left}
.dv-fr-item{display:inline-flex;align-items:center;gap:7px;white-space:nowrap}.dv-fr-item b{color:#f4f5fa}.dv-fr-item b.ok{color:#2ee6b6}
.dv-fr-sep{color:#71768e}
.dv-mini{display:inline-block;width:110px;height:6px;border-radius:99px;background:rgba(255,255,255,.08);overflow:hidden}.dv-mini>span{display:block;height:100%;background:#2ee6b6;border-radius:99px}
.dv-franja-det{display:grid;grid-template-columns:minmax(0,1.3fr) minmax(0,1fr);gap:28px;padding:4px 16px 16px;border-top:1px solid rgba(255,255,255,.05);margin-top:2px;padding-top:14px}
@container dv (max-width:820px){.dv-franja-det{grid-template-columns:minmax(0,1fr)}.dv-fr-semana{display:none}}
.dv-racha{display:inline-flex;align-items:center;gap:5px;font-size:13px;color:#a7adc2;white-space:nowrap}
.dv-meta{display:block;width:100%;background:none;border:0;padding:0;margin-top:12px;color:inherit;font:inherit;text-align:left;cursor:pointer}
.dv-meta-t{display:flex;justify-content:space-between;gap:8px;font-size:13px;color:#a7adc2;margin-bottom:6px}.dv-meta-t b{color:#f4f5fa;font-variant-numeric:tabular-nums}
.dv-bar{height:8px;border-radius:999px;background:rgba(255,255,255,.07);overflow:hidden}.dv-bar>div{height:100%;border-radius:999px;transition:width .4s ease}
.dv-sem{display:flex;flex-direction:column;gap:7px;margin-top:10px}
.dv-sem>div{display:grid;grid-template-columns:1fr auto 56px;gap:8px;align-items:baseline;font-size:13px;color:#a7adc2}
.dv-sem b{color:#f4f5fa;font-variant-numeric:tabular-nums;text-align:right}.dv-sem>div>span:last-child{font-size:12px;text-align:right}
.dv-modal.ancho{width:min(860px,100%)}
.dv-rt{display:grid;grid-template-columns:minmax(0,1fr) 52px 52px 52px 52px 52px 76px 92px;gap:8px;align-items:center;padding:10px 18px;font-size:14px}
.dv-rt .n{text-align:right;font-variant-numeric:tabular-nums}
.dv-rt-head{font-size:11px;color:#71768e;text-transform:uppercase;letter-spacing:.06em;border-bottom:1px solid rgba(255,255,255,.06);padding-top:8px;padding-bottom:8px}
.dv-rt-fila{border-bottom:1px solid rgba(255,255,255,.05)}.dv-rt-fila>.dv-rt{cursor:pointer}.dv-rt-fila.ab{background:rgba(255,255,255,.025)}.dv-rt-fila.hecho{opacity:.55}
.dv-rec-item{display:flex;justify-content:space-between;gap:10px;font-size:13px;color:#c9cde0;padding:3px 0}
@media (max-width:640px){.dv-rt{grid-template-columns:minmax(0,1fr) 40px 40px 40px 70px;padding:10px 12px}.dv-rt-x,.dv-rt>span:nth-child(7){display:none}}
.dv-miga{display:flex;align-items:center;gap:6px;flex-wrap:wrap;font-size:14px;color:#71768e}
.dv-miga button{background:none;border:0;padding:2px 0;font:inherit;color:#a7adc2;cursor:pointer}.dv-miga button.on{color:#f4f5fa;font-weight:600}
.dv-carpetas{display:grid;grid-template-columns:repeat(auto-fill,minmax(250px,1fr));gap:10px}
.dv-carpeta{display:flex;gap:12px;align-items:center;text-align:left;background:rgba(255,255,255,.03);border:1px solid rgba(255,255,255,.07);border-radius:14px;padding:12px 14px;color:inherit;font:inherit;cursor:pointer}
@media (hover:hover){.dv-carpeta:hover{border-color:rgba(46,230,182,.3);background:rgba(46,230,182,.04)}}
.dv-carpeta-n{display:block;font-weight:600;font-size:14px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dv-carpeta-s{display:block;font-size:12px;color:#71768e;margin-top:2px}
.dv-fotos{display:grid;grid-template-columns:repeat(auto-fill,minmax(210px,1fr));gap:12px}
.dv-foto{border:1px solid rgba(255,255,255,.07);border-radius:14px;overflow:hidden;background:rgba(255,255,255,.02)}
.dv-foto-img{display:flex;align-items:center;justify-content:center;height:220px;background:#0d0e1c;overflow:hidden}
.dv-foto-img img{width:100%;height:100%;object-fit:cover;object-position:top}
.dv-subir-btns{display:flex;gap:8px;flex-wrap:wrap}
.dv-btn-grande{padding:11px 18px;font-size:14px;font-weight:600}
@media (max-width:640px){.dv-subir-btns{width:100%}.dv-subir-btns .dv-btn{flex:1}.dv-btn-grande{flex-basis:100%!important;padding:14px 18px;font-size:15px}}
.dv-pc{border:2px solid transparent;transition:border-color .15s,opacity .15s;opacity:.6}
.dv-pc.on{border-color:rgba(46,230,182,.55);opacity:1}
.dv-pc.dudosa:not(.on){border-color:rgba(245,192,68,.45);opacity:1}
.dv-cadete-link{background:none;border:0;padding:2px 0;font:inherit;font-size:13px;color:#c9cbe0;cursor:pointer;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;text-align:left;border-bottom:1px dashed rgba(255,255,255,.2)}
.dv-cadete-link:hover{color:#2ee6b6;border-bottom-color:#2ee6b6}
.dv-chip-f{display:inline-flex;align-items:center;gap:6px;height:34px;padding:0 12px;border-radius:999px;border:1px solid rgba(46,230,182,.45);background:rgba(46,230,182,.1);color:#2ee6b6;font:inherit;font-size:13px;cursor:pointer;white-space:nowrap}
.dv-visor{position:fixed;inset:0;z-index:9999;background:rgba(6,7,16,.92);display:flex;flex-direction:column;color:#f4f5fa}
.dv-visor-cab{display:flex;justify-content:space-between;align-items:center;gap:12px;padding:14px 18px;flex-wrap:wrap}
.dv-visor-img{flex:1;min-height:0;display:flex;align-items:center;justify-content:center;padding:0 64px 8px;overflow:auto}
.dv-visor-img img{max-width:100%;max-height:100%;object-fit:contain;border-radius:10px;cursor:zoom-in;background:#fff}
.dv-visor-img.zoom{align-items:flex-start;justify-content:flex-start}
.dv-visor-img.zoom img{max-width:none;max-height:none;width:200%;cursor:zoom-out}
.dv-visor-flecha{position:absolute;top:50%;transform:translateY(-50%);width:44px;height:64px;border-radius:14px;border:1px solid rgba(255,255,255,.15);background:rgba(0,0,0,.45);color:#fff;font-size:32px;line-height:1;cursor:pointer}
.dv-visor-flecha.izq{left:12px}.dv-visor-flecha.der{right:12px}
.dv-visor-flecha:disabled{opacity:.25;cursor:default}
.dv-visor-pie{text-align:center;font-size:12px;color:rgba(255,255,255,.45);padding:6px 0 calc(env(safe-area-inset-bottom) + 10px)}
@media (max-width:560px){.dv-visor-img{padding:0 8px 8px}.dv-visor-flecha{top:auto;bottom:34px;transform:none}}
.dv-rd{width:min(860px,100%);margin:0 auto;background:#16172a;border:1px solid rgba(255,255,255,.09);border-radius:14px;padding:18px 20px;color:#f4f5fa}
.dv-rd-cab{display:flex;justify-content:space-between;align-items:flex-start;gap:10px;border-bottom:1px solid rgba(255,255,255,.08);padding-bottom:12px}
.dv-rd-meta{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:12px 16px;padding:14px 0}
.dv-rd-meta span{display:block;font-size:12px;color:#8a8ca6}.dv-rd-meta b{display:block;font-weight:600;font-size:14px}.dv-rd-meta small{display:block;font-size:12px;color:#8a8ca6}
.dv-rd-tabla{border:1px solid rgba(255,255,255,.07);border-radius:10px;overflow:hidden}
.dv-rd-f{display:grid;grid-template-columns:32px minmax(0,1.2fr) minmax(0,1.5fr) 80px 96px;gap:10px;padding:9px 12px;font-size:13px;align-items:center;border-top:1px solid rgba(255,255,255,.05)}
.dv-rd-f small{display:block;font-size:12px;color:#8a8ca6;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dv-rd-th{border-top:0;background:rgba(255,255,255,.03);font-size:11px;color:#8a8ca6;text-transform:uppercase;letter-spacing:.05em}
@media (max-width:620px){.dv-rd-f{grid-template-columns:24px minmax(0,1fr) 84px}.dv-rd-f>:nth-child(3),.dv-rd-f>:nth-child(4){display:none}}
.dv-ing-abajo{position:absolute;left:0;right:0;bottom:0;padding:14px 16px calc(env(safe-area-inset-bottom) + 14px);background:linear-gradient(rgba(0,0,0,0),rgba(0,0,0,.85) 30%);display:flex;flex-direction:column;gap:10px}
.dv-ing-lista{display:flex;flex-direction:column;gap:6px;max-height:30vh;overflow:auto}
.dv-ing-fila{display:flex;gap:10px;align-items:center;color:#fff}
.dv-listo{display:flex;gap:12px;align-items:center;padding:10px 8px;border-top:1px solid rgba(255,255,255,.06);cursor:pointer}
.dv-listo:first-child{border-top:0}
.dv-celu{display:flex;flex-direction:column;gap:10px}
.dv-celu-btn{display:flex;align-items:center;gap:14px;width:100%;min-height:68px;padding:12px 16px;border-radius:14px;border:1px solid rgba(46,230,182,.4);background:rgba(18,40,44,.92);backdrop-filter:blur(10px);-webkit-backdrop-filter:blur(10px);color:#2ee6b6;font:inherit;text-align:left;cursor:pointer}
.dv-celu-btn:nth-child(n+2){border-color:rgba(255,255,255,.14);background:rgba(27,28,46,.92);color:#f4f5fa}
.dv-celu-btn b{display:block;font-size:16px;color:#f4f5fa}.dv-celu-btn small{display:block;font-size:13px;color:#a7adc2;margin-top:2px}
.dv-celu-btn:active{transform:scale(.98)}
.dv-celu-pc{border:1px solid rgba(245,192,68,.4);background:rgba(245,192,68,.1);color:#F5C044;border-radius:14px;padding:11px 14px;font:inherit;font-size:14px;font-weight:600;text-align:left;cursor:pointer}
.dv-celu-stats{display:grid;grid-template-columns:1fr 1fr;gap:8px}
.dv-celu-stat{display:flex;flex-direction:column;align-items:flex-start;gap:2px;padding:12px 14px;border-radius:14px;border:1px solid rgba(255,255,255,.08);background:rgba(27,28,46,.72);color:#a7adc2;font:inherit;font-size:13px;text-align:left;cursor:pointer}
.dv-celu-stat b{font-family:'Space Grotesk',sans-serif;font-size:24px;color:#f4f5fa;line-height:1.1}
.dv-celu-stat small{font-size:12px;color:#F5C044}
.dv-celu-stat.on{border-color:rgba(46,230,182,.45);background:rgba(46,230,182,.07)}
.dv-tag.ub{color:#c9cbe0;border-color:rgba(255,255,255,.18)}
.dv-donde{margin:8px 0 2px;font-size:15px}.dv-donde b{font-family:'Space Grotesk',sans-serif;font-size:30px;color:#2ee6b6;margin-left:6px;vertical-align:-3px}
.dv-notas{margin-top:12px;padding:10px 12px;border:1px solid rgba(255,255,255,.07);border-radius:10px;background:rgba(255,255,255,.02);display:flex;flex-direction:column;gap:6px}
.dv-nota{display:flex;flex-direction:column;font-size:13px;border-left:2px solid rgba(46,230,182,.35);padding-left:8px}
.dv-nota small{font-size:12px;color:#8a8ca6}
.dv-otras{display:flex;gap:8px;align-items:center;flex-wrap:wrap;padding:10px 16px;background:rgba(46,230,182,.06);border-bottom:1px solid rgba(46,230,182,.2);font-size:13px;color:#c9cbe0}
.dv-tanda{width:100%;display:flex;flex-direction:column;gap:8px;border-top:1px solid rgba(255,255,255,.06);padding-top:12px}
.dv-tanda-fila{display:flex;gap:10px;align-items:center;font-size:14px}
.dv-tanda-ico{width:24px;height:24px;border-radius:50%;display:inline-flex;align-items:center;justify-content:center;font-size:12px;font-weight:700;background:rgba(255,255,255,.07);color:#a7adc2;flex-shrink:0}
.dv-tanda-ico.ok{background:rgba(46,230,182,.15);color:#2ee6b6}.dv-tanda-ico.mal{background:rgba(245,192,68,.15);color:#F5C044}
.dv-escaner{position:fixed;inset:0;z-index:90;background:#000;color:#fff;font-family:-apple-system,'Segoe UI',sans-serif}
.dv-escaner-video{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}
.dv-escaner-marco{position:absolute;inset:max(90px,12%) 7% max(130px,16%);border:3px solid rgba(255,255,255,.55);border-radius:20px;transition:border-color .15s,box-shadow .15s;pointer-events:none}
.dv-escaner-marco.ok{border-color:#2ee6b6;box-shadow:0 0 0 9999px rgba(46,230,182,.12)}
.dv-escaner-marco.aviso{border-color:#F5C044}
.dv-escaner-marco.flash{box-shadow:0 0 0 9999px rgba(255,255,255,.35)}
.dv-escaner-abajo{position:absolute;left:0;right:0;bottom:0;display:flex;align-items:center;justify-content:space-between;gap:12px;padding:18px 16px calc(env(safe-area-inset-bottom) + 18px);background:linear-gradient(rgba(0,0,0,0),rgba(0,0,0,.8))}
.dv-escaner-ultima{display:flex;gap:10px;align-items:center;width:150px;min-height:64px}
.dv-escaner-ultima img{width:48px;height:64px;object-fit:cover;border-radius:10px;border:1px solid rgba(255,255,255,.4);flex-shrink:0}
.dv-escaner-disparo{width:76px;height:76px;border-radius:50%;border:5px solid rgba(255,255,255,.45);background:rgba(255,255,255,.25);cursor:pointer;flex-shrink:0;transition:transform .1s}
.dv-escaner-disparo.on{border-color:#fff;background:#2ee6b6}
.dv-escaner-disparo:active{transform:scale(.92)}
.dv-escaner-disparo:disabled{cursor:default}
.dv-escaner-arriba{position:absolute;top:0;left:0;right:0;display:flex;gap:12px;align-items:center;justify-content:space-between;padding:calc(env(safe-area-inset-top) + 14px) 16px 14px;background:linear-gradient(rgba(0,0,0,.75),rgba(0,0,0,0))}
.dv-escaner-flash{position:absolute;left:50%;bottom:calc(env(safe-area-inset-bottom) + 28px);transform:translateX(-50%);background:rgba(10,12,24,.9);border:1px solid rgba(46,230,182,.5);color:#fff;border-radius:14px;padding:12px 16px;font-size:15px;font-weight:600;max-width:calc(100vw - 32px);text-align:center}
.dv-escaner-flash.aviso{border-color:rgba(245,192,68,.6)}.dv-escaner-flash.info{border-color:rgba(255,255,255,.3);font-weight:500}
.dv-barra-filtros{display:flex;gap:10px;align-items:center;flex-wrap:wrap;padding:12px 14px;border:1px solid rgba(255,255,255,.06);border-radius:14px;background:rgba(255,255,255,.02)}
.dv-dot{display:inline-block;width:7px;height:7px;border-radius:50%;margin-right:6px;vertical-align:middle}
.dv-seg{display:inline-flex;background:rgba(255,255,255,.04);border:1px solid rgba(255,255,255,.06);border-radius:10px;padding:3px}
.dv-seg button{background:none;border:0;color:#a7adc2;font:inherit;font-size:13px;padding:7px 14px;border-radius:10px;cursor:pointer}
.dv-seg.sm button{padding:5px 11px;font-size:12px}
.dv-seg button.on{background:rgba(255,255,255,.08);color:#f4f5fa}
.dv-btn{background:rgba(255,255,255,.05);border:1px solid rgba(255,255,255,.08);color:#f4f5fa;font:inherit;font-size:13px;padding:7px 12px;border-radius:10px;cursor:pointer;white-space:nowrap}
.dv-btn-ico{display:inline-flex;align-items:center;gap:6px}.dv-btn-ico svg{opacity:.85;flex-shrink:0}
.dv-grupo{display:inline-flex;border:1px solid rgba(255,255,255,.08);border-radius:11px;background:rgba(255,255,255,.03);padding:2px;gap:2px}
.dv-grupo .dv-btn{border-color:transparent;background:transparent;border-radius:9px}.dv-grupo .dv-btn:hover{background:rgba(255,255,255,.06)}
.dv-etapa-ico{width:32px;height:32px;border-radius:10px;display:inline-flex;align-items:center;justify-content:center;flex-shrink:0;background:rgba(255,255,255,.05);color:#a7adc2;border:1px solid rgba(255,255,255,.08)}
.dv-nums{display:flex;gap:6px;margin-top:12px;flex-wrap:wrap}
.dv-num{background:transparent;border:1px solid transparent;border-radius:12px;color:#f4f5fa;font:inherit;cursor:pointer;text-align:left;padding:8px 18px 8px 10px;display:flex;flex-direction:column;gap:6px;position:relative}
.dv-num+.dv-num::before{content:"";position:absolute;left:-4px;top:12px;bottom:12px;width:1px;background:rgba(255,255,255,.08)}
.dv-num b{font-family:${C.grotesk};font-size:42px;font-weight:700;letter-spacing:-0.02em;line-height:1}
.dv-num span{font-size:13px;color:#a7adc2}
.dv-num:hover{background:rgba(255,255,255,.04)}
.dv-num.on{background:rgba(46,230,182,.08);border-color:rgba(46,230,182,.3)}
.dv-num.v.on{background:rgba(245,192,68,.08);border-color:rgba(245,192,68,.3)}
.dv-loc{position:relative;width:56px;height:42px;border-radius:10px;display:inline-flex;align-items:center;justify-content:center;flex-shrink:0;background:rgba(255,255,255,.06);border:1px solid rgba(255,255,255,.08);font-family:${C.grotesk};font-weight:700;font-size:15px;color:#f4f5fa}
.dv-loc.edit{cursor:pointer}.dv-loc.edit:hover{border-color:rgba(255,255,255,.25)}
.dv-loc.manual{border-style:dashed;border-color:rgba(255,255,255,.35)}
.dv-loc select{position:absolute;inset:0;width:100%;height:100%;opacity:0;cursor:pointer;font-size:16px}
.dv-tag.cb{background:rgba(96,165,250,.14);border-color:rgba(96,165,250,.35);color:#93c5fd}
.dv-etapa-acc{margin-top:14px;padding-top:12px;border-top:1px solid rgba(255,255,255,.06);display:flex}
.dv-etapa-ico.chico{width:24px;height:24px;border-radius:8px}.dv-etapa-ico.chico svg{width:14px;height:14px}
.dv-etapa-ico.deposito{background:rgba(46,230,182,.10);color:#2ee6b6;border-color:rgba(46,230,182,.28)}
.dv-etapa-ico.calle{background:rgba(245,192,68,.10);color:#F5C044;border-color:rgba(245,192,68,.28)}
.dv-etapa-ico.devuelto{background:rgba(46,230,182,.06);color:#7fe9cc}
.dv-btn.pri{background:rgba(46,230,182,.12);border-color:rgba(46,230,182,.3);color:#2ee6b6}
.dv-btn.on{border-color:rgba(255,255,255,.25)}
.dv-btn:disabled{opacity:.5;cursor:default}
.dv-nota{width:100%;box-sizing:border-box;background:#fde68a;color:#3b2f00;border:1px solid #f5c044;border-radius:10px;padding:8px 12px;font:inherit;font-size:13px;line-height:1.4;resize:vertical;outline:none;box-shadow:0 2px 8px rgba(0,0,0,.25)}
.dv-nota::placeholder{color:#7a5c00}
.dv-nota-linea{display:block;margin-top:6px;background:#fde68a;color:#3b2f00;border-radius:8px;padding:5px 10px;font-size:12.5px;cursor:pointer;white-space:pre-wrap;word-break:break-word}
.dv-listo.con-nota{box-shadow:inset 3px 0 0 #F5C044}
.dv-tag.nota{background:rgba(245,192,68,.18);color:#F5C044;border-color:rgba(245,192,68,.4)}
.dv-input{background:rgba(255,255,255,.04);border:1px solid rgba(255,255,255,.08);color:#f4f5fa;font:inherit;font-size:13px;padding:7px 12px;border-radius:10px;min-width:0;flex:1 1 220px;outline:none}
.dv-input:focus{border-color:rgba(46,230,182,.35)}
.dv-head,.dv-linea{display:grid;grid-template-columns:28px minmax(0,1fr) 170px 120px 100px 56px;gap:12px;align-items:center;padding:10px 16px}
.dv-head{font-size:11px;color:#71768e;text-transform:uppercase;letter-spacing:.06em;border-bottom:1px solid rgba(255,255,255,.06)}
.dv-r{text-align:right}
.dv-ord{background:none;border:0;padding:0;font:inherit;color:inherit;text-transform:inherit;letter-spacing:inherit;cursor:pointer;text-align:left}
.dv-ord.dv-r{text-align:right}.dv-ord.on{color:#f4f5fa}
.dv-fila{border-bottom:1px solid rgba(255,255,255,.05)}.dv-fila:last-child{border-bottom:0}
.dv-linea{cursor:pointer}.dv-fila.ab{background:rgba(255,255,255,.025)}
.dv-cb{display:flex;align-items:center;justify-content:center;cursor:pointer}.dv-cb input{width:16px;height:16px;accent-color:#2ee6b6;cursor:pointer}
.dv-tag{font-size:11px;color:#a7adc2;border:1px solid rgba(255,255,255,.1);border-radius:6px;padding:1px 6px}
.dv-tag.mk{color:#F5C044;border-color:rgba(245,192,68,.3)}
.dv-det{padding:4px 16px 16px 56px}
.dv-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:10px 16px}
.dv-show-m{display:none}
@container dv (max-width:700px){.dv-head,.dv-linea{grid-template-columns:24px minmax(0,1fr) 80px 36px;gap:8px;padding:10px 12px}.dv-hide-m{display:none!important}.dv-show-m{display:inline}.dv-det{padding:4px 12px 14px 12px}}
.dv-barra{position:sticky;bottom:12px;margin:0 auto;z-index:50;display:flex;gap:8px;align-items:center;background:rgba(22,23,38,.96);border:1px solid rgba(255,255,255,.1);border-radius:14px;padding:10px 12px;box-shadow:0 20px 60px rgba(0,0,0,.45);width:min(720px,100%);flex-wrap:wrap;color:#f4f5fa;font-size:13px}
.dv-menu{position:absolute;bottom:calc(100% + 6px);right:0;background:#1b1c2e;border:1px solid rgba(255,255,255,.1);border-radius:10px;padding:4px;display:flex;flex-direction:column;min-width:190px;box-shadow:0 12px 40px rgba(0,0,0,.4)}
.dv-menu button{background:none;border:0;color:#f4f5fa;font:inherit;font-size:13px;padding:8px 10px;text-align:left;border-radius:6px;cursor:pointer}
@media (hover:hover){.dv-menu button:hover{background:rgba(255,255,255,.06)}}
.dv-modal-fondo{position:fixed;inset:0;z-index:70;background:rgba(5,6,14,.66);display:flex;align-items:center;justify-content:center;padding:16px}
.dv-modal{background:#16172a;border:1px solid rgba(255,255,255,.09);border-radius:20px;width:min(600px,100%);max-height:min(86vh,900px);display:flex;flex-direction:column;color:#f4f5fa;box-shadow:0 30px 90px rgba(0,0,0,.55);overflow:hidden}
.dv-modal-cab{padding:18px 18px 14px;border-bottom:1px solid rgba(255,255,255,.06)}
.dv-modal-cuerpo{overflow-y:auto;padding:4px 18px;flex:1;overscroll-behavior:contain}
.dv-modal-pie{padding:12px 18px;border-top:1px solid rgba(255,255,255,.06);font-size:12px;color:#71768e;line-height:1.45}
.dv-x{background:rgba(255,255,255,.05);border:1px solid rgba(255,255,255,.08);color:#a7adc2;width:32px;height:32px;border-radius:10px;cursor:pointer;font-size:13px}
.dv-rec{padding:12px 0;border-bottom:1px solid rgba(255,255,255,.05)}.dv-rec:last-child{border-bottom:0}
.dv-rec.hecho{opacity:.55}
.dv-rec-fila{display:flex;align-items:center;gap:10px;cursor:pointer}
.dv-rec-acc{display:flex;gap:8px;margin-top:10px}
.dv-chev{color:#71768e;font-size:16px;transition:transform .15s;line-height:1}
.dv-pill{font-size:11px;color:#F5C044;background:rgba(245,192,68,.08);border:1px solid rgba(245,192,68,.25);border-radius:999px;padding:1px 8px}
.dv-prev{white-space:pre-wrap;font-family:inherit;font-size:13px;line-height:1.5;color:#c9cde0;background:rgba(255,255,255,.03);border:1px solid rgba(255,255,255,.06);border-radius:10px;padding:10px 12px;margin:10px 0 0;max-height:240px;overflow:auto}
.dv-btn.wa{background:rgba(37,211,102,.1);border-color:rgba(37,211,102,.28);color:#5be38f}
@media (max-width:560px){.dv-modal-fondo{align-items:flex-end;padding:0}.dv-modal{border-radius:18px 18px 0 0;max-height:92vh}.dv-rec-acc .dv-btn{flex:1}}
.dv-toast{position:fixed;left:50%;transform:translateX(-50%);bottom:84px;z-index:60;background:#f4f5fa;color:#111;border-radius:10px;padding:10px 14px;font-size:13px;max-width:calc(100vw - 32px);box-shadow:0 12px 40px rgba(0,0,0,.35)}
`;
