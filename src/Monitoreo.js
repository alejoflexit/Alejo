import React, { useState, useEffect, useCallback, useRef, useMemo } from "react";
import { armarCadetes, resumen, enMano, quedaronPlanta, gestionados, enAlerta, minSinEntregar, saludDatos, hhmm, hace, INICIO_REPARTO, FIN_REPARTO, BALDE,
  indexarHistorial, antiguedadDe, mensajeReclamo, esLogistica, textoAntiguedad, nuevosRecientes, normNombre, RECIENTES_DIAS, NUEVO_JORNADAS } from "./monitoreoShared";
import { slaMeli } from "./slaShared";
import CierreTurno from "./CierreTurno";
import SinAsignar from "./SinAsignar";
import { DESDE as SIN_CHOFER_DESDE } from "./sinAsignarShared";
import { ABRIR_CADETE_KEY, ActivarAvisos } from "./AlertasReparto";
import { sbFetch, todayStr } from "./colectasShared";
import { FX_FONT } from "./theme";
import { bridgeFetch } from './bridge';

// Monitoreo — avance del reparto POR CADETE, en vivo, + detector de caída de datos.
// Fuente: bridge del VPS GET /reparto (Excel A planta = hoy, obs=2, cache 3 min). El bridge clasifica
// cada pendiente con las MISMAS reglas que Métricas (demorados, Repro 21hs, demora Flexit) cruzando el
// historial interno de LightData. Reglas y criterios: wiki analisis/spec-monitoreo-reparto.
// Estética: la del Inicio (vidrio, grises, un solo acento). Color solo en un punto chico de estado.

const REFRESH_MS = 3 * 60 * 1000;

const C = {
  ink: "#f4f5fa", ink2: "#a7adc2", ink3: "#71768e",
  glass: "rgba(27,28,46,0.72)", line: "rgba(255,255,255,0.06)", soft: "rgba(255,255,255,0.05)",
  teal: "#2ee6b6", ambar: "#F5C044", rojo: "#E8615F",
  grotesk: FX_FONT.display,
};
const card = { background: C.glass, border: `1px solid ${C.line}`, borderRadius: 14, WebkitBackdropFilter: "blur(18px)", backdropFilter: "blur(18px)" };
const PUNTO = { ok: C.teal, atencion: C.ambar, critico: C.rojo, neutro: C.ink3 };
const num = (n) => new Intl.NumberFormat("es-AR").format(Math.round(n || 0));
function minutosDe(iso) {
  const p = new Intl.DateTimeFormat("en-GB", { timeZone: "America/Argentina/Buenos_Aires", hour: "2-digit", minute: "2-digit", hour12: false }).formatToParts(iso ? new Date(iso) : new Date());
  return (+p.find((x) => x.type === "hour").value % 24) * 60 + +p.find((x) => x.type === "minute").value;
}
const tonoEstado = (e) => (e.clave === "termino" ? "ok" : e.atencion || e.clave === "no_salio" ? "atencion" : "neutro");

const FILTROS = [["atencion", "Para mirar"], ["nuevos", "Nuevos"], ["en_ruta", "En ruta"], ["termino", "Terminaron"], ["todos", "Todos"]];
const slaColor = (s) => (s === null ? C.ink3 : s >= 98 ? C.teal : s >= 95 ? C.ambar : C.rojo);
const fmtSla = (s) => (s === null ? "—" : `${s.toFixed(1).replace(".", ",")}%`);
const ddmm = (iso) => (iso ? `${+iso.slice(8, 10)}/${+iso.slice(5, 7)}` : "—");
// "18/10/2026" (bridge) → "2026-10-18"
const isoDe = (f) => { const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(f || ""); return m ? `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}` : todayStr(); };
const esAtencion = (c) => c.estado.atencion || c.estado.clave === "no_salio";

export default function Monitoreo() {
  const [datos, setDatos] = useState(null);
  const [error, setError] = useState(null);
  const [sinEndpoint, setSinEndpoint] = useState(false);
  const [cargando, setCargando] = useState(false);
  const [filtro, setFiltro] = useState("atencion");
  const [busca, setBusca] = useState("");
  const [abierto, setAbierto] = useState(null);
  const [verCierre, setVerCierre] = useState(false);
  const [cierreN, setCierreN] = useState(0);
  const [verSinChofer, setVerSinChofer] = useState(false);
  const [sinChoferN, setSinChoferN] = useState(0);
  // Venir desde el pop-up "Ojo, cadete frenado": abrir ese cadete
  const [irA, setIrA] = useState(null);
  useEffect(() => {
    const tomar = () => { try { const n = sessionStorage.getItem(ABRIR_CADETE_KEY); if (n) { sessionStorage.removeItem(ABRIR_CADETE_KEY); setIrA(n); } } catch (e) {} };
    tomar();
    window.addEventListener("fx-abrir-cadete", tomar);
    return () => window.removeEventListener("fx-abrir-cadete", tomar);
  }, []);
  const [, setTick] = useState(0);
  const [hist, setHist] = useState(null); // historial por cadete (vista cadetes_antiguedad) para detectar nuevos
  const enCurso = useRef(false);
  const hayDatos = useRef(false);
  const cargarRef = useRef(null);

  const cargar = useCallback(async () => {
    if (enCurso.current) return;
    enCurso.current = true; setCargando(true);
    try {
      const r = await bridgeFetch("reparto");
      if (r.status === 404) { setSinEndpoint(true); return; }
      const j = await r.json().catch(() => null);
      if (!r.ok || !j || !j.porCadete) throw new Error((j && j.error) || (r.status === 401 ? "Iniciá sesión para ver el reparto en vivo" : `bridge → ${r.status}`));
      setSinEndpoint(false); setDatos(j); setError(null); hayDatos.current = true;
    } catch (e) {
      setError({ msg: String(e.message || e) }); // conserva el último dato bueno
      // Primera carga del día: el bridge sigue calculando en segundo plano → reintentar pronto, no a los 3'
      if (!hayDatos.current) setTimeout(() => cargarRef.current && cargarRef.current(), 20000);
    } finally { enCurso.current = false; setCargando(false); }
  }, []);
  cargarRef.current = cargar;

  // Historial de Métricas: cambia una vez por día (la carga nocturna), alcanza con traerlo cada 30'
  useEffect(() => {
    let vivo = true;
    const traer = () => sbFetch("cadetes_antiguedad?select=*")
      .then((rows) => { if (vivo && Array.isArray(rows)) setHist(rows); })
      .catch(() => {});
    traer();
    const t = setInterval(traer, 30 * 60 * 1000);
    return () => { vivo = false; clearInterval(t); };
  }, []);

  useEffect(() => {
    cargar();
    const t = setInterval(cargar, REFRESH_MS);
    const reloj = setInterval(() => setTick((x) => x + 1), 60 * 1000);
    const vis = () => { if (document.visibilityState === "visible") cargar(); };
    document.addEventListener("visibilitychange", vis);
    return () => { clearInterval(t); clearInterval(reloj); document.removeEventListener("visibilitychange", vis); };
  }, [cargar]);

  const ahoraDato = datos ? minutosDe(datos.actualizado) : null;
  const ahoraReal = minutosDe();
  const sinChoferActivo = ahoraReal >= SIN_CHOFER_DESDE;
  const hoyISO = isoDe(datos && datos.fecha);
  const idxHist = useMemo(() => (hist ? indexarHistorial(hist) : null), [hist]);
  const cadetes = useMemo(() => (datos ? armarCadetes(datos.porCadete, ahoraDato) : [])
    .map((c) => ({ ...c, antig: antiguedadDe(idxHist, c.nombre, hoyISO), logistica: esLogistica(c.nombre) })), [datos, ahoraDato, idxHist, hoyISO]);
  useEffect(() => {
    if (!irA || !cadetes.some((c) => c.nombre === irA)) return;
    setBusca(""); setFiltro("todos"); setAbierto(irA); setIrA(null);
    setTimeout(() => { const el = document.getElementById("cad-" + irA); if (el) el.scrollIntoView({ behavior: "smooth", block: "center" }); }, 80);
  }, [irA, cadetes]);
  const nuevosHoy = useMemo(() => cadetes.filter((c) => c.antig), [cadetes]);
  const res = useMemo(() => resumen(cadetes, datos), [cadetes, datos]);
  const salud = useMemo(() => saludDatos(datos, ahoraReal), [datos, ahoraReal]);
  const datosCaidos = !!error || salud.nivel === "crit";
  const conReglas = cadetes.some((c) => c.flexRiesgo !== undefined);

  // "Solo personas": oculta las logísticas de la lista (se recuerda por navegador)
  const [soloPersonas, setSoloPersonas] = useState(() => { try { return localStorage.getItem("fx_mon_solo_personas") === "1"; } catch (e) { return false; } });
  useEffect(() => { try { localStorage.setItem("fx_mon_solo_personas", soloPersonas ? "1" : "0"); } catch (e) {} }, [soloPersonas]);
  const nLogisticas = useMemo(() => cadetes.filter((c) => c.logistica).length, [cadetes]);
  const lista = useMemo(() => (soloPersonas ? cadetes.filter((c) => !c.logistica) : cadetes), [cadetes, soloPersonas]);
  const cuenta = useMemo(() => ({
    atencion: lista.filter(esAtencion).length,
    nuevos: lista.filter((c) => c.antig).length,
    en_ruta: lista.filter((c) => c.estado.clave !== "termino" && !esAtencion(c)).length,
    termino: lista.filter((c) => c.estado.clave === "termino").length,
    todos: lista.length,
  }), [lista]);

  const visibles = useMemo(() => {
    const q = busca.trim().toLowerCase();
    return lista.filter((c) => {
      if (q) return c.nombre.toLowerCase().includes(q);
      if (filtro === "atencion") return esAtencion(c);
      if (filtro === "nuevos") return !!c.antig;
      if (filtro === "en_ruta") return c.estado.clave !== "termino" && !esAtencion(c);
      if (filtro === "termino") return c.estado.clave === "termino";
      return true;
    });
  }, [lista, filtro, busca]);

  if (sinEndpoint) {
    return (
      <div style={{ ...card, padding: 28, maxWidth: 620 }}>
        <div style={{ fontSize: 17, fontWeight: 600, marginBottom: 8, color: C.ink }}>Falta activar el monitoreo en el servidor</div>
        <div style={{ fontSize: 14, color: C.ink2, lineHeight: 1.6 }}>
          Falta correr <code>deploy-bridge.sh</code> en el VPS (endpoint <code>/reparto</code>). Después esta pantalla arranca sola.
        </div>
      </div>
    );
  }

  const pct = res.total ? Math.round((res.e / res.total) * 100) : 0;
  // SLA Meli si el día cerrara ahora: misma fórmula que Métricas (slaShared). Tiene sentido de noche.

  return (
    <div style={{ color: C.ink }}>
      <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center", justifyContent: "flex-end" }}>
        <ChipSalud salud={salud} error={error} datos={datos} ahoraReal={ahoraReal} ahoraDato={ahoraDato} />
        <ActivarAvisos compacto />
        <button onClick={() => setVerSinChofer((v) => !v)} disabled={!sinChoferActivo} aria-expanded={sinChoferActivo && verSinChofer} title="Envíos que hoy pasaron a planta y no tienen chofer. Se habilita a las 17." style={{ ...chip, cursor: sinChoferActivo ? "pointer" : "default", color: !sinChoferActivo ? C.ink3 : verSinChofer ? C.ink : C.ink2 }}>
          Sin chofer{!sinChoferActivo ? " · desde las 17" : sinChoferN ? <span style={{ color: C.ink, fontWeight: 600 }}> · {sinChoferN}</span> : null}
        </button>
        <button onClick={() => setVerCierre((v) => !v)} aria-expanded={verCierre} style={{ ...chip, cursor: "pointer", color: verCierre ? C.ink : C.ink2 }}>
          Cierre de turno{cierreN ? <span style={{ color: C.ink, fontWeight: 600 }}> · {cierreN}</span> : null}
        </button>
        <button onClick={cargar} disabled={cargando} style={{ ...chip, cursor: "pointer" }} title="Volver a bajar el dato ahora">
          {cargando ? "Actualizando…" : "Actualizar"}
        </button>
      </div>
      <SinAsignar activo={sinChoferActivo} abierto={verSinChofer} onCerrar={() => setVerSinChofer(false)} onResumen={setSinChoferN} />
      <CierreTurno cadetes={cadetes.map((c) => c.nombre)} abierto={verCierre} onCerrar={() => setVerCierre(false)} onResumen={setCierreN} />
      <SaludBanner salud={salud} error={error} datos={datos} ahoraReal={ahoraReal} ahoraDato={ahoraDato} />
      <BandaAlerta pausada={datosCaidos} cadetes={cadetes} ahora={ahoraDato} onIr={(n) => { setBusca(""); setFiltro("atencion"); setAbierto(n); setTimeout(() => { const el = document.getElementById("cad-" + n); if (el) el.scrollIntoView({ behavior: "smooth", block: "center" }); }, 50); }} />
      {nuevosHoy.length > 0 && filtro !== "nuevos" && <AvisoNuevos nuevos={nuevosHoy} onVer={() => { setFiltro("nuevos"); setBusca(""); }} />}

      {!datos && !error && <div style={{ color: C.ink2, fontSize: 14, padding: "30px 4px" }}>Bajando el reparto de hoy desde LightData… (puede tardar un minuto)</div>}

      {datos && (<>
        <div style={{ ...card, display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: 4, margin: "12px 0", padding: "6px 4px" }}>
          <Kpi titulo="Entregados" valor={`${num(res.e)}`} extra={`/ ${num(res.total)}`} sub={`${pct}% del día`} barra={pct} />
          {conReglas ? (<>
            <Kpi titulo="Flex en riesgo de demora" valor={num(res.flexRiesgo)} punto={res.flexRiesgo ? "atencion" : "ok"}
              sub={`de ${num(res.flexPend)} Flex pendientes`} />
            <Kpi titulo="Repro 21hs" valor={num(res.repro21)} punto={res.repro21 ? "atencion" : null} sub="Flex con intento después de las 21" />
            <Kpi titulo="Con intento" valor={num(res.nadie + res.repro + res.otros)} sub={`${num(res.nadie)} Nadie · ${num(res.repro)} reprog.${res.otros ? ` · ${num(res.otros)} otros` : ""}`} />
          </>) : <Kpi titulo="En la calle" valor={num(res.camino)} sub={`${res.enRuta} cadetes en ruta`} />}
          <Kpi titulo="Cadetes" valor={num(res.termino)} extra={`/ ${num(cadetes.length)}`} sub={`terminaron · ${res.noSalio} sin salir`} />
        </div>

        <Actividad datos={datos} huecos={salud.huecos || []} ahora={ahoraReal} />

        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", margin: "16px 0 10px" }}>
          <div style={{ display: "flex", background: C.soft, border: `1px solid ${C.line}`, borderRadius: 10, padding: 3, flexWrap: "wrap" }}>
            {FILTROS.map(([k, lbl]) => {
              const on = filtro === k && !busca;
              return (
                <button key={k} onClick={() => { setFiltro(k); setBusca(""); }}
                  style={{ background: on ? "rgba(255,255,255,0.09)" : "none", border: "none", borderRadius: 10, color: on ? C.ink : C.ink2, padding: "6px 12px", fontSize: 13, fontWeight: on ? 600 : 500, cursor: "pointer" }}>
                  {lbl} <span style={{ color: C.ink3 }}>{cuenta[k]}</span>
                </button>
              );
            })}
          </div>
          <input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Buscar cadete…"
            style={{ background: C.soft, border: `1px solid ${C.line}`, borderRadius: 10, color: C.ink, padding: "8px 12px", fontSize: 13, width: 170, maxWidth: "50vw" }} />
          {nLogisticas > 0 && (
            <button onClick={() => setSoloPersonas((v) => !v)} aria-pressed={soloPersonas}
              title={soloPersonas ? `Ocultando ${nLogisticas} logística${nLogisticas > 1 ? "s" : ""}` : "Ocultar las logísticas (redes que reparten entre varios choferes)"}
              style={{ background: soloPersonas ? "rgba(255,255,255,0.09)" : C.soft, border: `1px solid ${C.line}`, borderRadius: 10, color: soloPersonas ? C.ink : C.ink2, padding: "8px 12px", fontSize: 13, fontWeight: soloPersonas ? 600 : 500, cursor: "pointer" }}>
              {soloPersonas ? `Solo personas · ${nLogisticas} logísticas ocultas` : "Solo personas"}
            </button>
          )}
        </div>

        {visibles.length === 0 ? (
          <div style={{ ...card, padding: 22, color: C.ink2, fontSize: 14 }}>
            {filtro === "atencion" && !busca ? "Nadie para mirar: todos los cadetes con carga vienen avanzando."
              : filtro === "nuevos" && !busca ? "Hoy no salió ningún cadete nuevo." : "No hay cadetes para mostrar."}
          </div>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            {visibles.map((c) => (
              <FilaCadete key={c.nombre} id={"cad-" + c.nombre} sinAlertas={datosCaidos} c={c} ahora={ahoraDato} abierto={abierto === c.nombre} onToggle={() => setAbierto(abierto === c.nombre ? null : c.nombre)} />
            ))}
          </div>
        )}
        {filtro === "nuevos" && !busca && <Incorporaciones hist={hist} hoy={hoyISO} cadetesHoy={cadetes} />}
        <div style={{ fontSize: 12, color: C.ink3, marginTop: 14, lineHeight: 1.6 }}>
          Mismas reglas que Métricas. Flex en riesgo = en camino, en planta o sin estado sin un Nadie/reprogramado antes de las 21 (historial de hoy o ayer): sería demorado si el día cerrara ahora.
          Repro 21hs = Nadie o reprogramado a las 21:00 o después sin intento previo. Particulares sin visita = en camino, en planta o sin estado.
          Frenado = lleva envíos sin intento y no entrega hace 60' o más. Nuevo = está en sus primeras {NUEVO_JORNADAS} jornadas según Métricas;
          vuelve = hacía 45 días o más que no salía. Se actualiza cada 3 minutos.
        </div>
      </>)}
    </div>
  );
}

function Punto({ tono }) {
  if (!tono) return null;
  return <span aria-hidden="true" style={{ display: "inline-block", width: 7, height: 7, borderRadius: 6, background: PUNTO[tono] || PUNTO.neutro, flexShrink: 0 }} />;
}

const chip = { display: "inline-flex", alignItems: "center", gap: 6, background: C.soft, border: `1px solid ${C.line}`, borderRadius: 999, color: C.ink2, padding: "5px 12px", fontSize: 13, fontFamily: "inherit" };

// Estado del dato en una línea chica arriba a la derecha; el cartel grande aparece solo si hay problema.
function ChipSalud({ salud, error, datos, ahoraReal, ahoraDato }) {
  if (!datos && !error) return null;
  const viejo = datos && ahoraReal - ahoraDato >= 10;
  const tono = error || salud.nivel === "crit" ? "critico" : salud.nivel === "warn" || viejo ? "atencion" : "ok";
  const huecos = salud.huecos || [];
  const txt = tono === "ok" ? `Datos al día${datos && datos.ultimoEvento !== null && datos.ultimoEvento !== undefined ? ` · ${hhmm(datos.ultimoEvento)}` : ""}` : tono === "critico" ? "Problema con el dato" : "Dato demorado";
  return (
    <span style={chip} title={huecos.length ? `Tramos sin datos hoy: ${huecos.map((h) => `${hhmm(h.desde)}–${hhmm(h.hasta)}`).join(" · ")}` : salud.detalle || ""}>
      <Punto tono={tono} />{txt}{huecos.length ? <span style={{ color: C.ink3 }}> · {huecos.length === 1 ? "1 tramo" : `${huecos.length} tramos`} sin datos hoy</span> : null}
    </span>
  );
}

const iniciales = (n) => String(n || "").trim().split(/\s+/).slice(0, 2).map((x) => x[0] || "").join("").toUpperCase();

// Copia el mensaje de reclamo sin mostrarlo: para pegar directo en el WhatsApp del cadete.
function CopiarReclamo({ texto }) {
  const [ok, setOk] = useState(false);
  const copiar = async () => {
    try { await navigator.clipboard.writeText(texto); setOk(true); setTimeout(() => setOk(false), 1800); } catch (e) {}
  };
  return (
    <button onClick={copiar} title="Copia el mensaje con los pendientes (Flex y particulares) para mandarle por WhatsApp"
      style={{ background: "none", border: "none", padding: "2px 0", fontSize: 12, color: ok ? C.teal : C.ink3, cursor: "pointer", fontFamily: "inherit" }}>
      {ok ? "Reclamo copiado" : "Copiar reclamo"}
    </button>
  );
}

function SaludBanner({ salud, error, datos, ahoraReal, ahoraDato }) {
  if (!datos && !error) return null;
  if (!error && salud.nivel === "ok" && !(datos && ahoraReal - ahoraDato >= 10)) return null; // todo bien: alcanza con el chip de arriba
  let tono = salud.nivel === "crit" ? "critico" : salud.nivel === "warn" ? "atencion" : "ok";
  let titulo = salud.titulo, detalle = salud.detalle;
  if (error) {
    tono = "critico"; titulo = "No se pudo bajar el dato de LightData";
    detalle = datos ? `Mostrando lo último que llegó (${hhmm(ahoraDato)}, ${hace(ahoraReal - ahoraDato)}). ${error.msg}` : error.msg;
  } else if (datos && ahoraReal - ahoraDato >= 10 && tono === "ok") {
    tono = "atencion"; titulo = "El dato no se está actualizando"; detalle = `Último dato bajado a las ${hhmm(ahoraDato)} (${hace(ahoraReal - ahoraDato)}).`;
  }
  return (
    <div role="status" style={{ ...card, padding: "11px 14px", display: "flex", gap: 10, alignItems: "baseline", marginTop: 12 }}>
      <Punto tono={tono} />
      <div style={{ flex: 1, minWidth: 0 }}>
        <span style={{ fontWeight: 600, fontSize: 14 }}>{titulo}</span>
        {detalle && <span style={{ fontSize: 13, color: C.ink2 }}> · {detalle}</span>}
        {salud.huecos && salud.huecos.length > 0 && (
          <div style={{ fontSize: 13, color: C.ink2, marginTop: 3 }}>
            Hoy hubo {salud.huecos.length === 1 ? "un tramo" : `${salud.huecos.length} tramos`} sin datos: {salud.huecos.map((h) => `${hhmm(h.desde)}–${hhmm(h.hasta)}`).join(" · ")}
          </div>
        )}
      </div>
    </div>
  );
}

// Entregas cada 15' de 10 a 23 hs. Un tramo sin ningún movimiento queda como hueco gris rayado.
function Actividad({ datos, huecos, ahora }) {
  const baldes = [];
  for (let b = INICIO_REPARTO; b < FIN_REPARTO; b += BALDE) baldes.push(b);
  const max = Math.max(1, ...baldes.map((b) => datos.entregas[String(b)] || 0));
  const ultimo = datos.ultimoEvento;
  const hueco = (b) => huecos.some((h) => b >= h.desde && b < h.hasta) || (ultimo !== null && b > ultimo && b + BALDE <= ahora && ahora - ultimo >= 45);
  return (
    <div style={{ ...card, padding: "12px 14px 8px" }}>
      <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12, color: C.ink3, marginBottom: 8 }}>
        <span>Entregas cada 15 minutos</span>
        <span>{datos.ultimaEntrega !== null ? `última ${hhmm(datos.ultimaEntrega)}` : "sin entregas todavía"}</span>
      </div>
      <div style={{ display: "flex", alignItems: "flex-end", gap: 2, height: 48 }}>
        {baldes.map((b) => {
          const n = datos.entregas[String(b)] || 0;
          return (
            <div key={b} title={`${hhmm(b)}–${hhmm(b + BALDE)}: ${n} entregas`}
              style={{ flex: 1, height: "100%", display: "flex", alignItems: "flex-end", borderRadius: 2,
                background: hueco(b) ? "repeating-linear-gradient(135deg, rgba(255,255,255,0.10) 0 2px, transparent 2px 5px)" : "transparent" }}>
              <div style={{ width: "100%", height: `${Math.max(n ? 5 : 0, (n / max) * 100)}%`, background: b > ahora ? C.soft : "rgba(46,230,182,0.55)", borderRadius: 2 }} />
            </div>
          );
        })}
      </div>
      <div style={{ display: "flex", justifyContent: "space-between", fontSize: 11, color: C.ink3, marginTop: 4 }}>
        {[10, 13, 16, 19, 21, 23].map((h) => <span key={h}>{h}h</span>)}
      </div>
    </div>
  );
}

function Kpi({ titulo, valor, extra, sub, barra, punto }) {
  return (
    <div style={{ padding: "8px 12px" }}>
      <div style={{ fontSize: 12, color: C.ink3, marginBottom: 6, display: "flex", alignItems: "center", gap: 6 }}><Punto tono={punto} />{titulo}</div>
      <div style={{ fontFamily: C.grotesk, fontSize: 24, fontWeight: 600, letterSpacing: "-0.5px" }}>
        {valor}{extra && <span style={{ fontSize: 15, color: C.ink3, fontWeight: 500 }}> {extra}</span>}
      </div>
      {barra !== undefined && (
        <div style={{ height: 3, borderRadius: 2, background: C.soft, margin: "7px 0 2px", overflow: "hidden" }}>
          <div style={{ width: `${barra}%`, height: "100%", background: C.teal, opacity: 0.8 }} />
        </div>
      )}
      <div style={{ fontSize: 12, color: C.ink2, marginTop: 3 }}>{sub}</div>
    </div>
  );
}

function FilaCadete({ id, c, ahora, abierto, onToggle, sinAlertas }) {
  const alerta = !sinAlertas && enAlerta(c, ahora);
  const sinEnt = minSinEntregar(c, ahora);
  const reclamo = mensajeReclamo(c, ahora);
  // Avance = entregados + ya gestionados (Nadie, reprogramado, rechazado…): un Nadie no es un pendiente abierto
  const pct = c.t ? (c.e / c.t) * 100 : 0;
  const pctGest = c.t ? (Math.min(c.t, gestionados(c)) / c.t) * 100 : pct;
  const pr = c.estado.pr;
  const ref = c.ultimaEnt ?? null;
  const conReglas = c.flexRiesgo !== undefined;
  const dato = (lbl, val) => (
    <div style={{ minWidth: 0 }}>
      <div style={{ fontSize: 11, color: C.ink3 }}>{lbl}</div>
      <div style={{ fontSize: 13, fontWeight: 500, color: C.ink }}>{val}</div>
    </div>
  );
  // Qué le queda: lo que es peligro (Flex en riesgo, Repro 21hs) resaltado; el resto en gris
  const queda = [];
  const peligro = [];
  if (conReglas) {
    if (c.flexRiesgo) peligro.push(`${c.flexRiesgo} Flex en riesgo`);
    if (c.repro21) peligro.push(`${c.repro21} Repro 21hs`);
    if (c.partSinVisita) queda.push(`${c.partSinVisita} particular${c.partSinVisita > 1 ? "es" : ""} sin visita`);
    if (quedaronPlanta(c)) queda.push(`${quedaronPlanta(c)} en planta`);
    if (c.nadie) queda.push(`${c.nadie} Nadie`);
    if (c.repro) queda.push(`${c.repro} reprogramado${c.repro > 1 ? "s" : ""}`);
    for (const [nom, n] of Object.entries(c.otroRes || {})) queda.push(`${n} ${nom}`);
  }
  const horas = Object.keys(c.entH || {}).map(Number);
  const hMin = horas.length ? Math.min(...horas) : null, hMax = horas.length ? Math.max(...horas) : null;
  const finTxt = pr && pr.fin !== null ? (pr.fin >= 23 * 60 ? "después de las 23" : hhmm(pr.fin)) : enMano(c) === 0 ? "listo" : "—";
  return (
    <div id={id} style={{ ...card, borderRadius: 14, padding: "12px 14px", ...(alerta ? { borderColor: "rgba(232,97,95,0.45)", boxShadow: `inset 3px 0 0 ${C.rojo}` } : {}) }}>
      <button onClick={onToggle} aria-expanded={abierto} style={{ all: "unset", display: "block", width: "100%", cursor: "pointer" }}>
        {alerta && (
          <div style={{ fontSize: 12, fontWeight: 700, color: C.rojo, marginBottom: 6, letterSpacing: "0.02em" }}>
            ALERTA · {c.flexRiesgo} Flex en riesgo y {c.e ? `sin entregar hace ${hace(sinEnt).replace("hace ", "")}` : `sin ninguna entrega desde que salió (${hhmm(c.salida)})`}
          </div>
        )}
        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", marginBottom: 8 }}>
          <span aria-hidden="true" style={{ width: 26, height: 26, borderRadius: 14, display: "inline-flex", alignItems: "center", justifyContent: "center", fontSize: 11, fontWeight: 600, flexShrink: 0,
            background: alerta ? "rgba(232,97,95,0.14)" : C.soft, color: alerta ? C.rojo : C.ink2 }}>{iniciales(c.nombre)}</span>
          <span style={{ fontWeight: 600, fontSize: 14 }}>{c.nombre}</span>
          {c.logistica && <span title="Logística: red que reparte entre varios choferes" style={{ fontSize: 11, fontWeight: 600, color: C.ink2, background: C.soft, border: `1px solid ${C.line}`, borderRadius: 6, padding: "1px 7px", whiteSpace: "nowrap" }}>Logística</span>}
          {c.antig && <EtiquetaNuevo a={c.antig} />}
          <span style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12, color: C.ink2 }}>
            <Punto tono={tonoEstado(c.estado)} />{c.estado.label}
          </span>
          <span style={{ marginLeft: "auto", fontSize: 13, color: C.ink2, fontFamily: C.grotesk }}>
            <span style={{ color: C.ink }}>{c.e}</span>{gestionados(c) > c.e ? <span title="con intento: Nadie, reprogramado, rechazado…"> + {gestionados(c) - c.e}</span> : null}/{c.t}
            {c.mlPend !== undefined && <> · <span style={{ color: C.ink }}>{c.mlPend}</span> Flex pend.</>}
          </span>
        </div>
        <div style={{ height: 4, borderRadius: 2, background: C.soft, overflow: "hidden", marginBottom: 9, display: "flex" }}>
          <div style={{ width: `${pct.toFixed(1)}%`, height: "100%", background: C.teal, opacity: 0.75, transition: "width .5s" }} />
          <div title="con intento" style={{ width: `${Math.max(0, pctGest - pct).toFixed(1)}%`, height: "100%", background: C.teal, opacity: 0.3, transition: "width .5s" }} />
        </div>
        {(peligro.length > 0 || queda.length > 0) && (
          <div style={{ fontSize: 13, color: C.ink2, marginBottom: 9, display: "flex", gap: 10, alignItems: "baseline" }}>
            <span style={{ flex: 1 }}>
              {peligro.length > 0 && (
                <span style={{ color: C.ink, fontWeight: 600, display: "inline-flex", alignItems: "center", gap: 6 }}>
                  <Punto tono="atencion" />{peligro.join(" · ")}
                </span>
              )}
              {peligro.length > 0 && queda.length > 0 ? " · " : ""}{queda.join(" · ")}
            </span>
            {(c.detalle || []).length > 0 && <span style={{ color: C.ink3, whiteSpace: "nowrap" }}>{abierto ? "ocultar" : "ver envíos"}</span>}
          </div>
        )}
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(130px, 1fr))", gap: 8 }}>
          {dato("Salió", c.salida !== null ? hhmm(c.salida) : "—")}
          {dato("Última entrega", ref !== null ? `${hhmm(ref)} · ${hace(Math.max(0, ahora - ref))}` : "—")}
          {dato("Ritmo", pr ? `${String(pr.ritmo).replace(".", ",")} por hora` : "—")}
          {dato("Fin estimado", finTxt)}
        </div>
      </button>
      {reclamo && <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 4, marginBottom: -4 }}><CopiarReclamo texto={reclamo} /></div>}
      {abierto && (
        <div style={{ borderTop: `1px solid ${C.line}`, marginTop: 10, paddingTop: 10 }}>
          <DetalleEnvios detalle={c.detalle || []} nombre={c.nombre} />
          {hMin !== null && (
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: (c.detalle || []).length ? 12 : 0 }}>
              <span style={{ fontSize: 11, color: C.ink3, alignSelf: "center", marginRight: 2 }}>Entregas por hora</span>
              {Array.from({ length: hMax - hMin + 1 }, (_, i) => hMin + i).map((h) => (
                <span key={h} style={{ background: C.soft, borderRadius: 6, padding: "3px 9px", fontSize: 12, color: C.ink2 }}>
                  {h}h <span style={{ color: C.ink, fontWeight: 600 }}>{c.entH[h] || 0}</span>
                </span>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// Envíos que todavía se pueden gestionar (o ya penalizan), agrupados y copiables para mandar por WhatsApp.
const GRUPOS = [["riesgo", "Flex en riesgo de demora"], ["repro21", "Repro 21hs"], ["particular", "Particulares sin visita"]];
const capital = (t) => t.charAt(0).toUpperCase() + t.slice(1);
function DetalleEnvios({ detalle, nombre }) {
  const [copiado, setCopiado] = useState(false);
  if (!detalle.length) return null;
  const linea = (d) => [`#${d.id}`, d.cliente, d.dir || "sin dirección", capital(d.est || "sin estado")].filter(Boolean).join(" · ");
  const texto = [nombre, ...GRUPOS.flatMap(([k, t]) => {
    const xs = detalle.filter((d) => d.tipo === k);
    return xs.length ? [`${t} (${xs.length}):`, ...xs.map((d) => `• ${linea(d)}`)] : [];
  })].join("\n");
  const copiar = async (e) => {
    e.stopPropagation();
    try { await navigator.clipboard.writeText(texto); setCopiado(true); setTimeout(() => setCopiado(false), 1800); } catch (err) {}
  };
  return (
    <div>
      {GRUPOS.map(([k, t]) => {
        const xs = detalle.filter((d) => d.tipo === k);
        if (!xs.length) return null;
        return (
          <div key={k} style={{ marginBottom: 8 }}>
            <div style={{ fontSize: 11, color: C.ink3, marginBottom: 3 }}>{t} · {xs.length}</div>
            {xs.map((d) => (
              <div key={d.id} style={{ fontSize: 13, color: C.ink2, lineHeight: 1.6 }}>
                <span style={{ color: C.ink, fontFamily: C.grotesk }}>#{d.id}</span>{d.cliente ? ` · ${d.cliente}` : ""} · {d.dir || "sin dirección"} · <span style={{ color: C.ink3 }}>{capital(d.est || "sin estado")}</span>
              </div>
            ))}
          </div>
        );
      })}
      <button onClick={copiar}
        style={{ background: C.soft, border: `1px solid ${C.line}`, borderRadius: 10, color: copiado ? C.teal : C.ink2, padding: "6px 12px", fontSize: 13, cursor: "pointer" }}>
        {copiado ? "Copiado" : "Copiar envíos"}
      </button>
    </div>
  );
}

// ── Nuevos ──
function EtiquetaNuevo({ a }) {
  return (
    <span style={{ fontSize: 11, fontWeight: 600, color: C.ambar, background: "rgba(245,192,68,0.12)", border: "1px solid rgba(245,192,68,0.28)", borderRadius: 6, padding: "1px 7px", whiteSpace: "nowrap" }}>
      {textoAntiguedad(a)}
    </span>
  );
}

// Aviso chico arriba: quién es nuevo hoy, con un toque lleva a la solapa.
function AvisoNuevos({ nuevos, onVer }) {
  const nombres = nuevos.slice(0, 3).map((c) => `${c.nombre} (${textoAntiguedad(c.antig).replace("Nuevo · ", "")})`).join(", ");
  const resto = nuevos.length > 3 ? ` y ${nuevos.length - 3} más` : "";
  return (
    <button type="button" onClick={onVer}
      style={{ ...card, display: "flex", gap: 10, alignItems: "baseline", width: "100%", boxSizing: "border-box", marginTop: 8, padding: "10px 14px", textAlign: "left", cursor: "pointer",
        background: "rgba(245,192,68,0.06)", border: "1px solid rgba(245,192,68,0.22)", borderRadius: 14, color: C.ink, font: "inherit" }}>
      <Punto tono="atencion" />
      <span style={{ flex: 1, minWidth: 0, fontSize: 14 }}>
        <b style={{ fontWeight: 600 }}>{nuevos.length === 1 ? "1 cadete nuevo hoy" : `${nuevos.length} cadetes nuevos hoy`}</b>
        <span style={{ color: C.ink2 }}> · {nombres}{resto}</span>
      </span>
      <span style={{ fontSize: 13, color: C.ambar, fontWeight: 600, whiteSpace: "nowrap" }}>Ver nuevos →</span>
    </button>
  );
}

// Los que arrancaron en el último mes, con cómo les fue jornada por jornada (datos de Métricas, hasta ayer).
function Incorporaciones({ hist, hoy, cadetesHoy }) {
  const lista = useMemo(() => nuevosRecientes(hist, hoy), [hist, hoy]);
  const enVivo = useMemo(() => new Map(cadetesHoy.map((c) => [normNombre(c.nombre), c])), [cadetesHoy]);
  if (!hist) return <div style={{ color: C.ink3, fontSize: 13, marginTop: 16 }}>Cargando el historial de cadetes…</div>;
  return (
    <div style={{ marginTop: 18 }}>
      <div style={{ display: "flex", alignItems: "baseline", gap: 10, margin: "0 2px 8px" }}>
        <span style={{ fontWeight: 600, fontSize: 14 }}>Incorporaciones del último mes</span>
        <span style={{ fontSize: 12, color: C.ink3 }}>{lista.length} cadete{lista.length === 1 ? "" : "s"} · datos de Métricas hasta ayer</span>
      </div>
      {lista.length === 0 ? (
        <div style={{ ...card, padding: 18, color: C.ink2, fontSize: 14 }}>No entró nadie nuevo en los últimos {RECIENTES_DIAS} días.</div>
      ) : (
        <div style={{ ...card, padding: "4px 14px" }}>
          {lista.map((f, i) => {
            const sla = slaMeli(f.envios_ml, f.demorados, f.dem21);
            const fallas = (f.demorados || 0) + (f.dem21 || 0);
            const hoyC = enVivo.get(normNombre(f.cadete));
            const enPrueba = f.jornadas < NUEVO_JORNADAS;
            return (
              <div key={f.cadete} style={{ padding: "11px 0", borderTop: i ? `1px solid ${C.line}` : "none" }}>
                <div style={{ display: "flex", alignItems: "baseline", gap: 10, flexWrap: "wrap" }}>
                  <span style={{ fontWeight: 600, fontSize: 14 }}>{f.cadete}</span>
                  <span style={{ fontSize: 12, color: C.ink3 }}>
                    empezó {ddmm(f.primer_dia)} · {f.jornadas} jornada{f.jornadas === 1 ? "" : "s"}{f.ultimo_dia !== f.primer_dia ? ` · última ${ddmm(f.ultimo_dia)}` : ""}
                  </span>
                  {hoyC && <span style={{ fontSize: 12, color: C.teal }}>hoy en la calle · {hoyC.e}/{hoyC.t}</span>}
                  <span style={{ marginLeft: "auto", textAlign: "right", whiteSpace: "nowrap" }}>
                    <span style={{ fontFamily: C.grotesk, fontWeight: 600, fontSize: 15, color: slaColor(sla) }}>{fmtSla(sla)}</span>
                    <span style={{ fontSize: 12, color: C.ink3 }}> SLA · {fallas} falla{fallas === 1 ? "" : "s"}</span>
                  </span>
                </div>
                {Array.isArray(f.dias) && f.dias.length > 0 && (
                  <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 7 }}>
                    {f.dias.map((d) => {
                      const s = slaMeli(d.ml, d.dem, d.d21);
                      const fl = (d.dem || 0) + (d.d21 || 0);
                      return (
                        <span key={d.f} title={`${ddmm(d.f)}: ${d.n} envíos · ${d.ml} Flex · ${d.dem} demorados · ${d.d21} post-21${d.fin ? ` · terminó ${d.fin}` : ""}`}
                          style={{ background: C.soft, border: `1px solid ${fl ? "rgba(232,97,95,0.25)" : C.line}`, borderRadius: 6, padding: "3px 8px", fontSize: 12, color: C.ink2, whiteSpace: "nowrap" }}>
                          {ddmm(d.f)} · {d.n} env · <span style={{ color: slaColor(s), fontWeight: 600 }}>{fmtSla(s)}</span>{d.fin ? <span style={{ color: C.ink3 }}> · fin {d.fin}</span> : null}
                        </span>
                      );
                    })}
                  </div>
                )}
                {enPrueba && sla !== null && sla < 95 && fallas >= 2 && ( /* con 1 sola falla en pocos envíos es ruido */
                  <div style={{ fontSize: 12, color: C.rojo, marginTop: 6 }}>Arrancó flojo: conviene hablarle antes de la próxima salida o bajarle la carga.</div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

// Banda arriba de todo: cadetes frenados con Flex en riesgo (opción C, 26/10). Se va sola cuando no queda ninguno.
function BandaAlerta({ cadetes, ahora, onIr, pausada }) {
  const al = cadetes.filter((c) => enAlerta(c, ahora));
  // Con la data caída todos parecen frenados: no alarmar por cadete hasta que vuelva a entrar data.
  if (!al.length || pausada) return null;
  const flex = al.reduce((s, c) => s + (c.flexRiesgo || 0), 0);
  return (
    <div role="alert" style={{ ...card, padding: "11px 14px", marginTop: 12, borderColor: "rgba(232,97,95,0.45)" }}>
      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
        <Punto tono="critico" />
        <span style={{ fontWeight: 600, fontSize: 14 }}>
          {al.length === 1 ? "1 cadete frenado" : `${al.length} cadetes frenados`} con Flex en riesgo · {flex} Flex
        </span>
      </div>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginTop: 8 }}>
        {al.map((c) => {
          const m = minSinEntregar(c, ahora);
          return (
            <button key={c.nombre} onClick={() => onIr(c.nombre)}
              style={{ background: C.soft, border: `1px solid ${C.line}`, borderRadius: 10, padding: "4px 10px", fontSize: 13, color: C.ink2, cursor: "pointer" }}>
              <b style={{ color: C.ink }}>{c.nombre}</b> · {c.flexRiesgo} Flex · {c.e ? hace(m) : "sin entregas"}
            </button>
          );
        })}
      </div>
    </div>
  );
}
