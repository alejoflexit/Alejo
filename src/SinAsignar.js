import React, { useState, useEffect, useCallback, useMemo, useRef } from "react";
import { sbFetch, todayStr, minutosAR } from "./colectasShared";
import { authedFetch } from "./auth";
import { esLogistica, normNombre } from "./monitoreoShared";
import { FX } from "./theme";
import { armarReferencia, agrupar, mensajeSinAsignar, linkWhatsapp, destino, numeroEnvio, esFlex, KM_CERCA, AMBOS, DESDE } from "./sinAsignarShared";

// Sección "Sin asignar" — envíos que HOY pasaron a planta y no tienen chofer en LightData, agrupados por el
// chofer que está haciendo esa zona hoy, con el mensaje listo. La app copia o abre el chat: NO manda.
// Pedido de Alejo 29/12. Fuente: envios_busqueda. "Hoy a planta" = estado En planta con fecha_estado
// de hoy (fecha_a_planta viene vacía en casi todos los Flex, no sirve para esto).

const C = FX.color;
const soft = "rgba(255,255,255,0.05)";
const card = { background: C.glass, border: `1px solid ${C.line}`, borderRadius: 14, WebkitBackdropFilter: "blur(18px)", backdropFilter: "blur(18px)" };
const boton = { background: soft, border: `1px solid ${C.border}`, borderRadius: 10, color: C.ink, padding: "8px 12px", fontSize: 13, fontWeight: 500, fontFamily: "inherit", cursor: "pointer", whiteSpace: "nowrap", textDecoration: "none" };
const REFRESCO_MS = 5 * 60 * 1000;
const PAGINA = 1000;
const FUNCION = "https://svlagoosmxxcsbevkrhy.supabase.co/functions/v1/refrescar-envios";

const hora = (iso) => new Date(iso).toLocaleTimeString("es-AR", { timeZone: "America/Argentina/Buenos_Aires", hour: "2-digit", minute: "2-digit", hour12: false });
const fmtKm = (d) => (d < 1 ? `${Math.max(1, Math.round(d * 10)) * 100} m` : `${d.toFixed(1).replace(".", ",")} km`);
const plural = (n) => `${n} envío${n === 1 ? "" : "s"}`;

async function copiarTexto(texto) {
  try { await navigator.clipboard.writeText(texto); return true; } catch (e) {}
  // Respaldo donde la API moderna está bloqueada
  try {
    const a = document.createElement("textarea");
    a.value = texto; a.setAttribute("readonly", ""); a.style.cssText = "position:fixed;top:0;left:0;opacity:0";
    document.body.appendChild(a); a.select(); a.setSelectionRange(0, texto.length);
    const ok = document.execCommand("copy"); a.remove(); return ok;
  } catch (e) { return false; }
}

// actualizado_at tiene índice y fecha_estado no: sin ese filtro la consulta recorre toda la tabla.
const filtroHoy = (hoy) => {
  const [a, m, d] = hoy.split("-");
  return `actualizado_at=gte.${hoy}T03:00:00Z&fecha_estado=like.${encodeURIComponent(`${d}/${m}/${a}`)}*`;
};

export default function SinAsignar() {
  // Se habilita a las 17: antes el depósito todavía está asignando y la lista no dice nada.
  const [activo, setActivo] = useState(() => minutosAR() >= DESDE);
  useEffect(() => { const t = setInterval(() => setActivo(minutosAR() >= DESDE), 30 * 1000); return () => clearInterval(t); }, []);
  const hoy = todayStr();
  const [envios, setEnvios] = useState(null);
  const [ref, setRef] = useState(null);
  const [chats, setChats] = useState(null);
  const [err, setErr] = useState("");
  const [aviso, setAviso] = useState("");
  const [elegidos, setElegidos] = useState({});
  const clave = `fx_sin_chofer_${hoy}`;
  const [copiados, setCopiados] = useState(() => { try { return JSON.parse(localStorage.getItem(clave)) || {}; } catch (e) { return {}; } });
  const vivo = useRef(true);
  useEffect(() => { vivo.current = true; return () => { vivo.current = false; }; }, []);

  const cargarEnvios = useCallback(async () => {
    try {
      const xs = await sbFetch(`envios_busqueda?select=id_interno,id_venta_ml,tracking,estado,fecha_estado,cadete,razon_social,direccion,localidad,cp,origen,latitud,longitud,actualizado_at&${filtroHoy(hoy)}&estado=ilike.en%20planta*&or=(cadete.is.null,cadete.eq.)&order=actualizado_at.desc,id_interno`);
      if (!vivo.current) return null;
      setEnvios(xs); setErr("");
      return xs;
    } catch (e) { if (vivo.current) setErr("No se pudieron cargar los envíos sin chofer."); return null; }
  }, [hoy]);

  const cargarRef = useCallback(async () => {
    try {
      const todo = [];
      for (let o = 0; ; o += PAGINA) {
        const xs = await sbFetch(`envios_busqueda?select=cadete,cp,latitud,longitud,estado&${filtroHoy(hoy)}&cadete=neq.&order=actualizado_at.desc,id_interno&limit=${PAGINA}&offset=${o}`);
        todo.push(...xs);
        if (xs.length < PAGINA) break;
      }
      if (vivo.current) setRef(armarReferencia(todo));
    } catch (e) { if (vivo.current) setErr("No se pudo ver quién hace cada zona hoy. Tocá Actualizar."); }
  }, [hoy]);

  useEffect(() => {
    if (!activo) { setEnvios(null); return undefined; }
    const tic = () => { if (document.hidden) return; cargarEnvios(); cargarRef(); };
    tic();
    const t = setInterval(tic, REFRESCO_MS);
    return () => clearInterval(t);
  }, [activo, cargarEnvios, cargarRef]);

  // Los números solo los puede leer Admin (permiso de cadetes_tarifas): el resto ve "Copiar mensaje".
  useEffect(() => {
    if (!activo || chats) return;
    sbFetch("cadetes_tarifas?select=nombre,nombre_lightdata,whatsapp&whatsapp=not.is.null")
      .then((xs) => { if (!vivo.current) return; const m = {}; for (const x of xs) for (const n of [x.nombre, x.nombre_lightdata]) if (n) m[normNombre(n)] = x.whatsapp; setChats(m); })
      .catch(() => { if (vivo.current) setChats({}); });
  }, [activo, chats]);

  const dataAt = useMemo(() => (envios || []).reduce((m, e) => (e.actualizado_at > m ? e.actualizado_at : m), ""), [envios]);
  const { grupos, sueltos } = useMemo(() => (ref ? agrupar(envios, ref, elegidos) : { grupos: [], sueltos: [] }), [envios, ref, elegidos]);
  const choferes = useMemo(() => [...new Set((ref || []).map((r) => r.cadete))].sort((a, b) => a.localeCompare(b)), [ref]);

  const marcar = (cadete, xs) => setCopiados((prev) => {
    const n = { ...prev }, h = hora(new Date().toISOString());
    xs.forEach((e) => { n[`${cadete}|${e.id_interno}`] = h; });
    try { localStorage.setItem(clave, JSON.stringify(n)); } catch (e) {}
    return n;
  });

  const pidiendo = useRef(false);
  const actualizar = async () => {
    if (pidiendo.current) return;
    pidiendo.current = true;
    try {
      setAviso("Pidiendo datos nuevos a LightData…");
      const r = await authedFetch(FUNCION, { method: "POST" }).then((x) => x.json()).catch(() => ({}));
      if (r.ok) {
        setAviso("Bajando de LightData. Tarda unos minutos.");
        for (let i = 0; i < 15 && vivo.current; i++) {
          await new Promise((f) => setTimeout(f, 20000));
          const u = await sbFetch("envios_busqueda?select=actualizado_at&order=actualizado_at.desc.nullslast&limit=1").catch(() => []);
          if (u[0] && (!r.ultima || Date.parse(u[0].actualizado_at) > Date.parse(r.ultima))) break;
        }
      }
      await Promise.all([cargarEnvios(), cargarRef()]);
      if (vivo.current) setAviso(r.ok ? "" : r.motivo === "reciente" ? `Los datos ya son de hace ${r.minutos} min.` : "No se pudo pedir datos nuevos. Se muestra lo último que hay.");
    } finally { pidiendo.current = false; }
  };

  if (!activo) return (
    <div style={{ ...card, padding: 22, color: C.ink }}>
      <div style={{ fontWeight: 600, fontSize: 15 }}>Se habilita a las 17</div>
      <div style={{ fontSize: 13, color: C.ink2, marginTop: 4, lineHeight: 1.5 }}>Desde esa hora vas a ver los envíos que pasaron a planta hoy y siguen sin chofer, con el mensaje para cada uno.</div>
    </div>
  );
  // "Los dos" vuelve a la sugerencia automática
  const elegir = (id, v) => setElegidos((p) => { const n = { ...p }; if (v === AMBOS) delete n[id]; else n[id] = v; return n; });

  return (
    <section aria-label="Envíos en planta sin chofer" style={{ ...card, padding: "14px 14px 6px", color: C.ink }}>
      <div style={{ display: "flex", gap: 10, alignItems: "flex-start", flexWrap: "wrap" }}>
        <div style={{ flex: "1 1 260px", minWidth: 0 }}>
          <div style={{ fontWeight: 600, fontSize: 15 }}>{envios ? `${plural(envios.length)} en planta sin chofer` : "En planta sin chofer"}</div>
          <div style={{ fontSize: 13, color: C.ink2, marginTop: 3, lineHeight: 1.5 }}>
            Pasaron a planta hoy. Agrupados por el chofer que hoy tiene paquetes más cerca; si dos comparten la zona, el envío les aparece a los dos.{dataAt ? ` Datos de las ${hora(dataAt)}.` : ""}
          </div>
          {aviso && <div role="status" style={{ fontSize: 13, color: C.ink2, marginTop: 3 }}>{aviso}</div>}
          {err && <div role="alert" style={{ fontSize: 13, color: C.ambar, marginTop: 3 }}>{err}</div>}
        </div>
        <button onClick={actualizar} style={boton}>Actualizar</button>
      </div>

      {(!envios || (!ref && envios.length > 0)) && !err && <div style={{ fontSize: 13, color: C.ink2, padding: "18px 0" }}>Buscando quién hace cada zona…</div>}
      {envios && envios.length === 0 && <div style={{ fontSize: 14, color: C.ink2, padding: "18px 0" }}>No hay envíos de hoy en planta sin chofer.</div>}

      <div style={{ marginTop: 10 }}>
        {grupos.map((g) => <Grupo key={g.cadete} g={g} chat={(chats || {})[normNombre(g.cadete)]} choferes={choferes} copiados={copiados} onMarcar={marcar} onElegir={elegir} />)}
        {ref && sueltos.length > 0 && (
          <div style={{ borderTop: `1px solid ${C.line}`, padding: "12px 0" }}>
            <div style={{ fontWeight: 600, fontSize: 14 }}>Sin sugerencia · {sueltos.length}</div>
            <div style={{ fontSize: 13, color: C.ink2, margin: "2px 0 4px" }}>Hoy no hay nadie cerca, o los sacaste. Elegí un chofer si querés mandárselo.</div>
            {sueltos.map((e) => <Envio key={e.id_interno} e={e} choferes={choferes} onElegir={elegir} />)}
          </div>
        )}
      </div>
    </section>
  );
}

function Grupo({ g, chat, choferes, copiados, onMarcar, onElegir }) {
  const [ver, setVer] = useState(false);
  const [estado, setEstado] = useState("");
  const texto = mensajeSinAsignar(g.cadete, g.envios);
  const wa = linkWhatsapp(chat, texto);
  const ya = g.envios.map((e) => copiados[`${g.cadete}|${e.id_interno}`]).filter(Boolean);
  const lejos = g.envios.filter((e) => e.dato && e.dato.km > KM_CERCA).length;
  const comp = g.envios.filter((e) => e.otro).length;
  const flex = g.envios.filter(esFlex).length;
  const copiar = async () => {
    const ok = await copiarTexto(texto);
    setEstado(ok ? "ok" : "mal");
    if (ok) { onMarcar(g.cadete, g.envios); setTimeout(() => setEstado(""), 1800); }
  };
  return (
    <div style={ver
      ? { background: "rgba(255,255,255,0.055)", border: `1px solid ${C.border}`, borderRadius: 12, padding: 12, margin: "10px 0" }
      : { borderTop: `1px solid ${C.line}`, padding: "12px 0" }}>
      <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
        <button onClick={() => setVer((v) => !v)} aria-expanded={ver} style={{ all: "unset", cursor: "pointer", flex: "1 1 220px", minWidth: 0 }}>
          <div style={{ fontWeight: 600, fontSize: ver ? 16 : 14 }}>
            <i className={`ti ti-chevron-${ver ? "down" : "right"}`} aria-hidden="true" style={{ fontSize: 14, color: ver ? C.teal : C.ink3, marginRight: 6 }} />
            {g.cadete}
            {esLogistica(g.cadete) && <span style={{ fontSize: 11, fontWeight: 600, color: C.ink2, background: soft, border: `1px solid ${C.line}`, borderRadius: 6, padding: "1px 7px", marginLeft: 8 }}>Logística</span>}
          </div>
          <div style={{ fontSize: 13, color: C.ink2, marginTop: 2, paddingLeft: 20 }}>
            {plural(g.envios.length)}{flex ? ` · ${flex} Flex` : ""}{comp ? ` · ${comp} compartido${comp === 1 ? "" : "s"}` : ""}{lejos ? ` · ${lejos} a más de ${KM_CERCA} km` : ""}
            {ya.length ? ` · ${ya.length === g.envios.length ? "armado" : `${ya.length} ya armados`} ${ya[ya.length - 1]}` : ""}
          </div>
        </button>
        <button onClick={copiar} style={{ ...boton, color: estado === "ok" ? C.teal : C.ink }}>{estado === "ok" ? "Copiado" : "Copiar mensaje"}</button>
        {wa && <a href={wa.url} target="_blank" rel="noreferrer" onClick={() => { if (!wa.conTexto) copiar(); else onMarcar(g.cadete, g.envios); }}
          title={wa.conTexto ? "Abre el chat con el mensaje escrito. Lo mandás vos." : "La lista es larga: copia el mensaje y abre el chat para que lo pegues."}
          style={boton}>{wa.conTexto ? "Abrir WhatsApp" : "Copiar y abrir WhatsApp"}</a>}
      </div>
      {estado === "mal" && (
        <div style={{ marginTop: 8 }}>
          <div style={{ fontSize: 13, color: C.ink2, marginBottom: 4 }}>El navegador no dejó copiar. Copialo de acá:</div>
          <textarea readOnly value={texto} rows={6} onFocus={(e) => e.target.select()} style={{ width: "100%", boxSizing: "border-box", background: soft, border: `1px solid ${C.border}`, borderRadius: 10, color: C.ink, padding: 10, fontSize: 13, fontFamily: "inherit" }} />
        </div>
      )}
      {ver && <div style={{ marginTop: 12, background: "rgba(6,18,37,0.55)", borderLeft: `2px solid ${C.teal}`, borderRadius: "0 10px 10px 0", padding: "2px 12px" }}>{g.envios.map((e, i) => <Envio primero={i === 0} key={e.id_interno} e={e} choferes={choferes} onElegir={onElegir} />)}</div>}
    </div>
  );
}

function Envio({ primero, e, choferes, onElegir }) {
  const sug = e.sug.slice(0, 4);
  const enSug = new Set(sug.map((s) => s.cadete));
  const cerca = (s) => (s.km === null ? "mismo CP" : `a ${fmtKm(s.km)}`);
  return (
    <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap", padding: "9px 0", borderTop: primero ? "none" : `1px solid ${C.line}` }}>
      <div style={{ flex: "1 1 260px", minWidth: 0 }}>
        <div style={{ fontSize: 13, color: "#d9dce8", overflowWrap: "anywhere" }}>{destino(e)}</div>
        <div style={{ fontSize: 12, color: C.ink2, marginTop: 1 }}>
          {[esFlex(e) ? "Flex" : "Particular", numeroEnvio(e), e.razon_social, e.dato ? cerca(e.dato) : e.manual && e.valor ? "elegido a mano" : "", e.otro ? `comparte con ${e.otro}` : ""].filter(Boolean).join(" · ")}
        </div>
      </div>
      <select value={e.valor} onChange={(ev) => onElegir(e.id_interno, ev.target.value)} aria-label={`Chofer para ${destino(e)}`}
        style={{ background: "#1b1c2e", border: `1px solid ${C.border}`, borderRadius: 10, color: C.ink, padding: "7px 8px", fontSize: 13, fontFamily: "inherit", width: 210, maxWidth: "100%" }}>
        {e.zona.length > 1 && <option value={AMBOS}>Los dos: {e.zona.join(" y ")}</option>}
        <option value="">A nadie</option>
        {sug.length > 0 && <optgroup label="Cerca hoy">{sug.map((s) => <option key={s.cadete} value={s.cadete}>{s.cadete} · {cerca(s)}</option>)}</optgroup>}
        <optgroup label="Otros choferes de hoy">{choferes.filter((c) => !enSug.has(c)).map((c) => <option key={c} value={c}>{c}</option>)}</optgroup>
      </select>
    </div>
  );
}
