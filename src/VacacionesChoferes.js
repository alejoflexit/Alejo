// Franja fija de la Pizarra: qué choferes están de vacaciones hoy y quiénes se van próximamente.
// Tabla choferes_vacaciones (chofer, desde, hasta, nota). Es informativa: no cambia Colectas ni Liquidaciones.
import { useState, useEffect, useCallback } from "react";
import { sbFetch, todayStr, normNombre, cargarChoferesFull } from "./colectasShared";
import { getSession } from "./auth";
import { textoPeriodo, validarPeriodo } from "./vacacionesShared";

const AZUL = "#4A9EFF", AMBAR = "#F5C044", ROJO = "#E8615F", TENUE = "rgba(255,255,255,0.5)";
const VACIO = { chofer: "", desde: "", hasta: "", nota: "" };
const inp = { height: 38, padding: "0 10px", borderRadius: 10, border: "1px solid rgba(255,255,255,0.15)", background: "rgba(0,0,0,0.25)", color: "#fff", fontSize: 14, boxSizing: "border-box", colorScheme: "dark" };
const boton = { height: 38, padding: "0 14px", borderRadius: 10, fontSize: 13, fontWeight: 700, cursor: "pointer" };

// Tocar cualquier parte del casillero de fecha abre el calendario (sin esto, solo lo abre el iconito).
// Navegadores sin showPicker: queda el comportamiento de siempre.
const abrirCalendario = (e) => { try { e.currentTarget.showPicker(); } catch { /* no disponible */ } };

export default function VacacionesChoferes() {
  const [filas, setFilas] = useState(null); // null = cargando
  const [choferes, setChoferes] = useState([]);
  const [form, setForm] = useState(null); // null = cerrado
  const [quitando, setQuitando] = useState(null); // id que espera el segundo toque
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState("");
  const hoy = todayStr();

  const cargar = useCallback(() => sbFetch(`choferes_vacaciones?select=id,chofer,desde,hasta,nota,creado_por&hasta=gte.${todayStr()}&order=desde.asc`)
    .then(r => setFilas(r || []))
    .catch(() => { setFilas(f => f || []); setError("No se pudieron cargar las vacaciones."); }), []);
  useEffect(() => { cargar(); const t = setInterval(cargar, 60000); return () => clearInterval(t); }, [cargar]);

  const abrir = () => {
    setForm(f => (f ? null : { ...VACIO, desde: todayStr() })); setError("");
    if (!choferes.length) cargarChoferesFull().then(setChoferes).catch(() => {});
  };
  const hacer = async (accion) => {
    setOcupado(true); setError("");
    try { await accion(); await cargar(); return true; }
    catch { setError("No se pudo guardar. Probá de nuevo."); return false; }
    finally { setOcupado(false); }
  };
  const guardar = async (e) => {
    e.preventDefault();
    const chofer = form.chofer.trim().replace(/\s+/g, " ");
    if (!chofer) { setError("Elegí el chofer."); return; }
    const suyas = (filas || []).filter(v => normNombre(v.chofer) === normNombre(chofer));
    const err = validarPeriodo(form.desde, form.hasta, suyas, hoy);
    if (err) { setError(err); return; }
    const ok = await hacer(() => sbFetch("choferes_vacaciones", {
      method: "POST", headers: { "Prefer": "return=minimal" },
      body: JSON.stringify({ chofer, desde: form.desde, hasta: form.hasta, nota: form.nota.trim() || null, creado_por: getSession()?.nombre || null }),
    }));
    if (ok) setForm(null);
  };
  const quitar = async (v) => {
    if (quitando !== v.id) { setQuitando(v.id); return; }
    await hacer(() => sbFetch(`choferes_vacaciones?id=eq.${v.id}`, { method: "DELETE", headers: { "Prefer": "return=minimal" } }));
    setQuitando(null);
  };

  const ahora = (filas || []).filter(v => v.desde <= hoy).sort((a, b) => (a.hasta < b.hasta ? -1 : 1));
  const proximas = (filas || []).filter(v => v.desde > hoy);
  const ficha = (v, color, texto) => (
    <span key={v.id} title={[v.nota, v.creado_por && `Cargado por ${v.creado_por}`].filter(Boolean).join(" · ") || undefined}
      style={{ display: "inline-flex", alignItems: "center", gap: 6, minHeight: 30, padding: "0 4px 0 10px", borderRadius: 8, fontSize: 13, border: `1px solid ${color}55`, background: `${color}1A` }}>
      <b style={{ color: "#fff", fontWeight: 600 }}>{v.chofer}</b>
      <span style={{ color }}>{texto}</span>
      {v.nota && <span style={{ color: TENUE }}>{v.nota}</span>}
      <button type="button" disabled={ocupado} onClick={() => quitar(v)} onBlur={() => setQuitando(null)} aria-label={`Quitar vacaciones de ${v.chofer}`}
        style={{ minWidth: 28, height: 28, border: "none", background: "none", cursor: "pointer", fontSize: quitando === v.id ? 12 : 16, fontWeight: 700, color: quitando === v.id ? ROJO : TENUE }}>
        {quitando === v.id ? "¿Quitar?" : "×"}
      </button>
    </span>
  );
  const renglon = (titulo, lista, color, texto) => lista.length > 0 && (
    <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8, marginTop: 10 }}>
      <span style={{ fontSize: 12, color: TENUE, minWidth: 62 }}>{titulo}</span>
      {lista.map(v => ficha(v, color, texto(v)))}
    </div>
  );

  return (
    <section aria-label="Vacaciones de choferes" style={{ border: "1px solid rgba(74,158,255,0.3)", background: "rgba(74,158,255,0.06)", borderRadius: 12, padding: "10px 14px", marginBottom: "1rem" }}>
      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 10 }}>
        <span style={{ fontSize: 14, fontWeight: 700 }}>Vacaciones de choferes</span>
        <span style={{ fontSize: 13, color: TENUE }}>
          {filas === null ? "Cargando…" : filas.length === 0 ? "Nadie de vacaciones ni próximas cargadas" : `${ahora.length} hoy · ${proximas.length} próxima${proximas.length === 1 ? "" : "s"}`}
        </span>
        <button type="button" onClick={abrir} aria-expanded={!!form}
          style={{ ...boton, height: 32, marginLeft: "auto", border: `1px solid ${AZUL}`, background: "none", color: AZUL }}>
          {form ? "Cerrar" : "+ Agregar"}
        </button>
      </div>
      {renglon("Hoy", ahora, AMBAR, v => (v.desde === v.hasta ? "solo hoy" : `hasta el ${v.hasta.slice(8, 10)}/${v.hasta.slice(5, 7)}`))}
      {renglon("Próximas", proximas, AZUL, textoPeriodo)}
      {form && (
        <form onSubmit={guardar} style={{ display: "flex", flexWrap: "wrap", alignItems: "flex-end", gap: 10, marginTop: 12, paddingTop: 12, borderTop: "1px solid rgba(255,255,255,0.1)" }}>
          <datalist id="fx-choferes-vac">{choferes.map(c => <option key={c} value={c} />)}</datalist>
          {[["chofer", "Chofer", "text", 220], ["desde", "Desde", "date", 150], ["hasta", "Hasta", "date", 150], ["nota", "Nota (opcional)", "text", 200]].map(([k, lbl, type, w]) => (
            <label key={k} style={{ fontSize: 12, color: TENUE }}>
              <span style={{ display: "block", marginBottom: 4 }}>{lbl}</span>
              <input type={type} value={form[k]} autoFocus={k === "chofer"} maxLength={type === "text" ? 60 : undefined}
                list={k === "chofer" ? "fx-choferes-vac" : undefined} placeholder={k === "chofer" ? "Escribí el nombre" : k === "nota" ? "Ej.: lo cubre Juan" : undefined}
                onClick={type === "date" ? abrirCalendario : undefined}
                min={k === "hasta" ? form.desde || undefined : undefined}
                onChange={e => { const val = e.target.value; setForm(p => ({ ...p, [k]: val })); setError(""); }}
                style={{ ...inp, width: w, maxWidth: "100%", cursor: type === "date" ? "pointer" : undefined }} />
            </label>
          ))}
          <button type="submit" disabled={ocupado} style={{ ...boton, border: "none", background: "#1A9E7C", color: "#fff", opacity: ocupado ? 0.6 : 1 }}>{ocupado ? "Guardando…" : "Guardar"}</button>
        </form>
      )}
      {error && <div role="alert" style={{ fontSize: 13, color: "#F87171", marginTop: 8 }}>{error}</div>}
    </section>
  );
}
