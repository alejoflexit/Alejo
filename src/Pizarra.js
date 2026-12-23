// src/Pizarra.js — Pizarra operativa: tablero de notas ancladas a la operación (ver spec-pizarra-operativa).
// No es un chat: cada nota tiene un día en que IMPORTA y aparece sola donde corresponde
// (franja en Colectas / Arribos). El tablero agrupa POR DÍA, no por estado: las notas solo
// están pendientes o resueltas, y lo que hay que ver de un golpe es qué pasa hoy y qué mañana.
import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { getSession } from './auth';
import {
  BRAND, sbFetch, todayStr, minutosAR, sumarDias, labelDia, destinoLabel,
  NOTA_TIPOS, ordenarNotas, estaVencida, cargarNotas, resolverNota, desmarcarNota, borrarNota, patchNota,
  cargarChoferesFull, useNotasRealtime, aplicarCambioNota, LoginFlexit,
  editarNota, cargarComentarios, agregarComentario, borrarComentario, useComentariosRealtime,
  AUSENCIA_PREFIJO, esAusenciaDeCadete, nombreAusente,
  cargarObjetivos, crearObjetivo, marcarObjetivo, desmarcarObjetivo, borrarObjetivo, patchObjetivo,
  useObjetivosRealtime, aplicarCambioObjetivo,
  cargarBackups, crearBackup, patchBackup, borrarBackup, useBackupsRealtime,
} from './colectasShared';
import VacacionesChoferes from './VacacionesChoferes';

// Alto del encabezado de los paneles del pie (Objetivos y Backups). Los dos comparten esta
// constante: si difieren, los títulos no arrancan a la misma altura y la fila queda coja.
const PANEL_HEAD_H = 40;

const ROJO = '#E8615F';
const AMBAR = '#F5C044';
const LILA = '#818CF8';

const inpSt = {
  padding: '8px 10px', borderRadius: 10, border: `1px solid ${BRAND.border}`,
  background: 'rgba(0,0,0,0.28)', color: BRAND.white, fontSize: 13, outline: 'none',
  boxSizing: 'border-box', fontFamily: 'inherit',
};

// Botón chico de acción sobre una tarjeta (mover de día, resolver). Tap, nunca long-press.
function Accion({ onClick, children, color, titulo }) {
  const c = color || 'rgba(255,255,255,0.5)';
  return (
    <button type="button" onClick={onClick} title={titulo}
      style={{
        display: 'inline-flex', alignItems: 'center', gap: 4, minHeight: 26, padding: '0 8px',
        borderRadius: 6, cursor: 'pointer', fontSize: 12, fontWeight: 600, touchAction: 'manipulation',
        border: '1px solid transparent', background: 'rgba(255,255,255,0.05)', color: c, whiteSpace: 'nowrap',
      }}>
      {children}
    </button>
  );
}

// Chip de opción del creador inline.
// Fecha calendario argentina de un timestamp (los hecho_at vienen en UTC: sin esto, algo
// marcado después de las 21hs figuraría como del día siguiente).
const fechaAR = (iso) => new Date(new Date(iso).getTime() - 3 * 3600 * 1000).toISOString().slice(0, 10);

// ── OBJETIVOS DEL EQUIPO ──
// Lista para tachar, del equipo, sin dueño: no está atada a un día (a diferencia de las notas),
// vive hasta que alguien la marca. Cualquiera tacha cualquier objetivo y queda quién lo hizo.
function BloqueObjetivos({ usuario, esMovil }) {
  const [objetivos, setObjetivos] = useState([]);
  const [abierto, setAbierto] = useState(false);  // plegado: el pie no compite con las notas del día
  const [texto, setTexto] = useState('');
  const [creando, setCreando] = useState(false);
  const [verHechos, setVerHechos] = useState(false);
  const [error, setError] = useState('');
  const [editNota, setEditNota] = useState(null); // id del objetivo cuyo comentario se está editando
  const [notaDraft, setNotaDraft] = useState('');
  const inputRef = useRef(null);

  const recargar = useCallback(() => {
    cargarObjetivos().then(r => setObjetivos(Array.isArray(r) ? r : [])).catch(() => {});
  }, []);
  useEffect(() => { recargar(); }, [recargar]);
  useObjetivosRealtime(useCallback((row, ev) => setObjetivos(prev => aplicarCambioObjetivo(prev, row, ev)), []));
  useEffect(() => { if (creando && inputRef.current) inputRef.current.focus(); }, [creando]);

  const pendientes = objetivos.filter(o => !o.hecho_at);
  const hechos = objetivos.filter(o => o.hecho_at)
    .sort((a, b) => String(b.hecho_at).localeCompare(String(a.hecho_at)));
  const total = objetivos.length;
  const pct = total ? Math.round((hechos.length / total) * 100) : 0;

  // Optimista en los tres casos: el realtime confirma después. Si falla, se recarga de la base.
  const agregar = () => {
    const t = texto.trim();
    if (!t) { setCreando(false); return; }
    setTexto('');
    crearObjetivo(t, usuario)
      .then(r => { const fila = Array.isArray(r) ? r[0] : r; if (fila?.id) setObjetivos(prev => prev.some(o => o.id === fila.id) ? prev : [...prev, fila]); })
      .catch(e => { setError('No se pudo agregar: ' + e.message); recargar(); });
  };
  const alternar = (o) => {
    const hecho = !!o.hecho_at;
    setObjetivos(prev => prev.map(x => x.id === o.id
      ? { ...x, hecho_at: hecho ? null : new Date().toISOString(), hecho_por: hecho ? null : usuario }
      : x));
    (hecho ? desmarcarObjetivo(o.id) : marcarObjetivo(o.id, usuario))
      .catch(e => { setError('No se pudo guardar: ' + e.message); recargar(); });
  };
  const quitar = (o) => {
    setObjetivos(prev => prev.filter(x => x.id !== o.id));
    borrarObjetivo(o.id).catch(e => { setError('No se pudo borrar: ' + e.message); recargar(); });
  };
  const abrirNota = (o) => { setEditNota(o.id); setNotaDraft(o.nota || ''); };
  const cerrarNota = () => { setEditNota(null); setNotaDraft(''); };
  const guardarNota = (o) => {
    const t = notaDraft.trim();
    setObjetivos(prev => prev.map(x => x.id === o.id ? { ...x, nota: t || null } : x));
    cerrarNota();
    patchObjetivo(o.id, { nota: t || null }).catch(e => { setError('No se pudo guardar el comentario: ' + e.message); recargar(); });
  };

  const fila = (o) => {
    const hecho = !!o.hecho_at;
    return (
      <div key={o.id} className="fx-nota"
        style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '8px 0', borderTop: `1px solid ${BRAND.border}` }}>
        <button type="button" onClick={() => alternar(o)}
          title={hecho ? 'Desmarcar' : 'Marcar como cumplido'}
          style={{ width: 22, height: 22, flexShrink: 0, borderRadius: 6, cursor: 'pointer', touchAction: 'manipulation',
            display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 13, fontWeight: 800,
            border: `2px solid ${hecho ? BRAND.teal : 'rgba(255,255,255,0.28)'}`,
            background: hecho ? BRAND.teal : 'transparent', color: '#0d1b2a' }}>
          {hecho ? '✓' : ''}
        </button>
        <div style={{ flex: 1, minWidth: 0, fontSize: 14, color: hecho ? BRAND.muted : BRAND.white }}>
          {/* el tachado va SOLO en el texto: si se pone en el contenedor, la línea también
              atraviesa el "✓ quién · cuándo" de abajo (text-decoration no se puede quitar desde el hijo) */}
          <span style={{ textDecoration: hecho ? 'line-through' : 'none' }}>{o.texto}</span>
          <span style={{ display: 'block', fontSize: 11, color: 'rgba(255,255,255,0.35)', marginTop: 1 }}>
            {hecho
              ? `✓ ${o.hecho_por || 'alguien'} · ${labelDia(fechaAR(o.hecho_at), todayStr())}`
              : (o.autor ? `propuesto por ${o.autor}` : '')}
          </span>
        </div>
        {/* Comentario en burbuja a la derecha (ej. quién cubre el backup) */}
        {editNota === o.id ? (
          <div style={{ display: 'flex', gap: 4, alignItems: 'center', flexShrink: 0 }}>
            <input autoFocus value={notaDraft} onChange={e => setNotaDraft(e.target.value)}
              placeholder="quién lo cubre…" maxLength={60}
              onKeyDown={e => { if (e.key === 'Enter') guardarNota(o); if (e.key === 'Escape') cerrarNota(); }}
              style={{ width: esMovil ? 108 : 150, fontSize: 12, padding: '5px 8px', borderRadius: 10, border: `1px solid ${BRAND.teal}55`, background: BRAND.navyCard, color: BRAND.white, outline: 'none' }} />
            <button type="button" onClick={() => guardarNota(o)} title="Guardar"
              style={{ width: 26, height: 26, flexShrink: 0, borderRadius: 6, border: 'none', background: BRAND.teal, color: '#0d1b2a', fontWeight: 800, fontSize: 12, cursor: 'pointer', touchAction: 'manipulation' }}>✓</button>
            <button type="button" onClick={cerrarNota} title="Cancelar"
              style={{ width: 26, height: 26, flexShrink: 0, borderRadius: 6, border: `1px solid ${BRAND.border}`, background: 'none', color: BRAND.muted, fontSize: 12, cursor: 'pointer', touchAction: 'manipulation' }}>✕</button>
          </div>
        ) : o.nota ? (
          <button type="button" onClick={() => abrirNota(o)} title="Editar comentario"
            style={{ flexShrink: 0, maxWidth: esMovil ? 120 : 200, display: 'inline-flex', alignItems: 'center', gap: 5, padding: '4px 10px', borderRadius: 999, cursor: 'pointer',
              border: `1px solid ${BRAND.teal}44`, background: 'rgba(46,230,182,0.10)', color: BRAND.teal, fontSize: 12, fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', touchAction: 'manipulation' }}>
            💬 {o.nota}
          </button>
        ) : (
          <button type="button" onClick={() => abrirNota(o)} title="Agregar comentario (ej. quién lo cubre)"
            style={{ flexShrink: 0, padding: '4px 9px', borderRadius: 999, cursor: 'pointer',
              border: '1px dashed rgba(255,255,255,0.20)', background: 'none', color: 'rgba(255,255,255,0.4)', fontSize: 12, fontWeight: 600, whiteSpace: 'nowrap', touchAction: 'manipulation' }}>
            + nota
          </button>
        )}
        <button type="button" onClick={() => quitar(o)} title="Borrar objetivo"
          style={{ background: 'none', border: 'none', color: 'rgba(255,255,255,0.25)', cursor: 'pointer', fontSize: 14, padding: '4px 2px', touchAction: 'manipulation' }}>✕</button>
      </div>
    );
  };

  return (
    <div style={{ flex: esMovil ? '1 1 100%' : '1 1 0', minWidth: 0, borderRadius: 14, border: `1px solid ${BRAND.border}`, background: 'rgba(255,255,255,0.02)', overflow: 'hidden' }}>
      {/* Encabezado calcado del de Backups: alto fijo de 40, caret · título · contador. Antes crecía
          por la píldora "+ Objetivo" adentro y los dos paneles no arrancaban a la misma altura.
          El alta ahora es la fila "＋ nuevo objetivo…" del pie de la lista, igual que en Backups. */}
      <button type="button" onClick={() => setAbierto(v => !v)}
        style={{ display: 'flex', alignItems: 'center', gap: 8, width: '100%', height: PANEL_HEAD_H, padding: '0 14px',
          cursor: 'pointer', textAlign: 'left', touchAction: 'manipulation', border: 'none',
          borderBottom: abierto ? `1px solid ${BRAND.border}` : 'none', background: 'transparent',
          color: BRAND.white, fontSize: 13, fontWeight: 700 }}>
        <span style={{ color: 'rgba(255,255,255,0.35)', fontSize: 11 }}>{abierto ? '▾' : '▸'}</span>
        <span>🎯 Objetivos del equipo</span>
        {total > 0 && (
          <span style={{ marginLeft: 'auto', display: 'inline-flex', alignItems: 'center', gap: 8 }}>
            <span style={{ fontSize: 12, fontWeight: 500, color: BRAND.muted }}>{hechos.length} de {total}</span>
            <span style={{ display: 'block', width: esMovil ? 48 : 64, height: 4, borderRadius: 3, background: 'rgba(255,255,255,0.08)', overflow: 'hidden' }}>
              <span style={{ display: 'block', width: `${pct}%`, height: '100%', background: BRAND.teal, transition: 'width .25s' }} />
            </span>
          </span>
        )}
      </button>

      {abierto && (
      <div style={{ padding: '2px 14px 12px' }}>
      {error && <div style={{ fontSize: 12, color: ROJO, marginTop: 8 }}>{error}</div>}

      {creando && (
        <div className="fx-crear" style={{ display: 'flex', gap: 6, marginTop: 10 }}>
          <input ref={inputRef} value={texto} onChange={e => setTexto(e.target.value)}
            placeholder="Ej: cerrar el mes de colectas sin pendientes"
            onKeyDown={e => {
              if (e.key === 'Enter') agregar();
              if (e.key === 'Escape') { setTexto(''); setCreando(false); }
            }}
            style={{ ...inpSt, flex: 1 }} />
          <button type="button" onClick={agregar}
            style={{ minHeight: 34, padding: '0 14px', borderRadius: 10, border: 'none', background: BRAND.teal, color: '#0d1b2a', fontWeight: 700, fontSize: 13, cursor: 'pointer' }}>Agregar</button>
          <button type="button" onClick={() => { setTexto(''); setCreando(false); }}
            style={{ minHeight: 34, padding: '0 10px', borderRadius: 10, border: `1px solid ${BRAND.border}`, background: 'none', color: BRAND.muted, fontSize: 13, cursor: 'pointer' }}>✕</button>
        </div>
      )}

      {pendientes.length > 0 && <div style={{ marginTop: 4 }}>{pendientes.map(fila)}</div>}

      {/* Sin objetivos no hay nada que explicar: la fila de alta ya dice qué hacer. */}
      {!creando && (
        <div onClick={() => setCreando(true)}
          style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: pendientes.length ? 2 : 6, padding: '7px 0',
            borderTop: pendientes.length ? `1px solid ${BRAND.border}` : 'none',
            cursor: 'pointer', touchAction: 'manipulation', color: 'rgba(255,255,255,0.28)', fontSize: 13 }}>
          <span style={{ fontSize: 14 }}>＋</span>
          <span>nuevo objetivo…</span>
        </div>
      )}

      {hechos.length > 0 && (
        <>
          <button type="button" onClick={() => setVerHechos(v => !v)}
            style={{ marginTop: 8, background: 'none', border: 'none', color: BRAND.muted, cursor: 'pointer', fontSize: 12, padding: 0, touchAction: 'manipulation' }}>
            {verHechos ? '▾' : '▸'} {hechos.length} cumplido{hechos.length > 1 ? 's' : ''}
          </button>
          {verHechos && <div>{hechos.map(fila)}</div>}
        </>
      )}
      </div>
      )}
    </div>
  );
}

// ── Zona (Noroeste / CABA / Sur) de cada backup ─────────────────────────────────────────────
// El texto es libre ("Flores, Floresta y Caballito", "San fer / san isidro"), así que la zona se
// deduce buscando barrios/partidos de la tabla zonas_regiones (la del SLA jerárquico: Norte y
// Oeste = Noroeste) + los barrios porteños que no están ahí. Si no se reconoce nada, va a
// "Sin zona" y se elige a mano (se guarda en backups_equipo.region, que manda sobre lo deducido).
const BK_REGIONES = [['NOROESTE', 'Noroeste', '#bd8ed8'], ['CABA', 'CABA', '#5BA8E8'], ['SUR', 'Sur', '#2EE6B6']]; // de norte a sur, como Colectas
const BK_EXTRA = {
  CABA: ['caba', 'capital', 'balvanera', 'monserrat', 'montserrat', 'san cristobal', 'san nicolas', 'once', 'abasto', 'nueva pompeya', 'congreso', 'parque centenario', 'villa riachuelo', 'centro'],
  NOROESTE: ['san fer', 'ituzaingo', 'matanza norte', 'pacheco', 'jose c paz'],
  SUR: ['lomas', 'lanus', 'varela', 'berazategui', 'echeverria', 'adrogue', 'burzaco'],
};
const bkNorm = (t) => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
let bkClaves = null; // [{ k, region }] más largas primero
function armarClavesBk(filas) {
  const mapa = new Map();
  const sumar = (k, region) => {
    if (!k || k.length < 4) return;
    if (mapa.has(k) && mapa.get(k) !== region) mapa.set(k, null); // ambigua (ej. "avellaneda" CABA/Sur): no sirve sola
    else if (!mapa.has(k)) mapa.set(k, region);
  };
  (filas || []).forEach(({ zona, region }) => {
    const r = region === 'CABA' ? 'CABA' : region === 'Sur' ? 'SUR' : (region === 'Norte' || region === 'Oeste') ? 'NOROESTE' : null;
    if (!r) return;
    const z = bkNorm(zona);
    sumar(z, r);
    const corto = z.replace(/^(villa|parque|pque|ciudad|gral|general)\s+/, ''); // "Villa Devoto" → "devoto"
    if (corto !== z && corto.length >= 5) sumar(corto, r);
  });
  Object.entries(BK_EXTRA).forEach(([r, ks]) => ks.forEach((k) => { if (!mapa.has(k)) mapa.set(k, r); }));
  // "avellaneda" quedó ambigua por Parque Avellaneda, pero sola casi siempre es el partido (Sur).
  if (mapa.get('avellaneda') === null) mapa.set('avellaneda', 'SUR');
  bkClaves = [...mapa.entries()].filter(([, r]) => r).map(([k, region]) => ({ k, region, re: new RegExp(`(^|[^a-z])${k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^a-z]|$)`) }))
    .sort((a, b) => b.k.length - a.k.length);
}
function regionDeTexto(texto) {
  if (!bkClaves) return null;
  const t = bkNorm(texto);
  let mejor = null;
  for (const c of bkClaves) {
    const m = c.re.exec(t);
    if (m && (!mejor || m.index < mejor.i)) mejor = { i: m.index, region: c.region }; // la primera que aparece en el texto
  }
  return mejor ? mejor.region : null;
}

// Backups del equipo: refuerzos que se organizan (típico los lunes, día pico). Cada uno tiene una
// zona a cubrir, quién la cubre y si está confirmado. Persistente y plegado; no se borra solo.
// Ícono del bloque — se cambia acá en un solo lugar.
const BACKUP_ICON = '🛟';
// Hoja imprimible de Backups (20/12): A4 blanca, agrupada por zona como en pantalla, con casilla
// para tildar a mano y línea en blanco donde falta quién cubre. Los ya confirmados salen tachados.
const escBk = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));
function imprimirBackups(grupos) {
  const w = window.open('', '_blank');
  if (!w) { window.alert('El navegador bloqueó la ventana. Permití ventanas emergentes para este sitio.'); return; }
  const dia = new Intl.DateTimeFormat('es-AR', { timeZone: 'America/Argentina/Buenos_Aires', weekday: 'long', day: '2-digit', month: '2-digit', year: 'numeric' }).format(new Date());
  const total = grupos.reduce((n, g) => n + g.rows.length, 0);
  const pend = grupos.reduce((n, g) => n + g.rows.filter(b => b.estado !== 'ok').length, 0);
  const secciones = grupos.map(g => `
    <tr class="reg"><td colspan="3"><span class="dot" style="background:${g.color}"></span>${escBk(g.lbl)}<span class="cnt">${g.rows.length}</span></td></tr>
    ${g.rows.map(b => { const ok = b.estado === 'ok'; return `<tr class="${ok ? 'ok' : ''}">
      <td class="chk"><span class="box">${ok ? '✓' : ''}</span></td>
      <td class="z">${escBk(b.zona)}</td>
      <td class="c">${b.cubre ? escBk(b.cubre) : '<i></i>'}</td></tr>`; }).join('')}`).join('');
  w.document.open();
  w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>Backups ${escBk(dia)}</title><style>
    @page{size:A4;margin:12mm}*{box-sizing:border-box}body{font-family:Helvetica,Arial,sans-serif;color:#111;margin:0}
    h1{font-size:20px;margin:0}.sub{font-size:12px;color:#555;margin:2px 0 10px}.d{text-transform:capitalize}
    table{width:100%;border-collapse:collapse;font-size:13px}th{font-size:10px;letter-spacing:.08em;text-transform:uppercase;color:#666;text-align:left;padding:5px 8px;border-bottom:2px solid #111}
    td{padding:7px 8px;border-bottom:1px solid #ccc;vertical-align:middle}tr{page-break-inside:avoid}
    .reg td{background:#f0f0f0;font-size:11px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;border-bottom:1px solid #999;-webkit-print-color-adjust:exact;print-color-adjust:exact}
    .dot{display:inline-block;width:8px;height:8px;border-radius:50%;margin-right:6px;-webkit-print-color-adjust:exact;print-color-adjust:exact}.cnt{float:right;color:#666}
    .chk{width:28px}.box{display:inline-flex;align-items:center;justify-content:center;width:14px;height:14px;border:1.5px solid #111;border-radius:3px;font-size:11px;font-weight:800}
    .z{width:55%;font-weight:600}.c i{display:block;border-bottom:1px solid #111;height:14px;width:80%}
    .ok .z,.ok .c{text-decoration:line-through;color:#777}
  </style></head><body><h1>Backups</h1><div class="sub"><span class="d">${escBk(dia)}</span> · ${total} en total · ${pend} sin confirmar</div>
  <table><thead><tr><th></th><th>Necesita backup</th><th>Lo cubre</th></tr></thead><tbody>${secciones}</tbody></table>
  <script>window.onload=function(){setTimeout(function(){window.print()},300)}<\/script></body></html>`);
  w.document.close();
}

function BloqueBackups({ usuario, esMovil }) {
  const [backups, setBackups] = useState([]);
  const [abierto, setAbierto] = useState(false);  // plegado: los backups se arman los lunes, no todos los días
  const [zona, setZona] = useState('');
  const [error, setError] = useState('');
  const [editCubre, setEditCubre] = useState(null);
  const [cubreDraft, setCubreDraft] = useState('');
  const [editZona, setEditZona] = useState(null);
  const [zonaDraft, setZonaDraft] = useState('');

  const [, setClavesListas] = useState(!!bkClaves);
  useEffect(() => {
    if (bkClaves) return;
    sbFetch('zonas_regiones?select=zona,region').then((r) => { armarClavesBk(Array.isArray(r) ? r : []); setClavesListas(true); })
      .catch(() => { armarClavesBk([]); setClavesListas(true); });
  }, []);
  const recargar = useCallback(() => {
    cargarBackups().then(r => setBackups(Array.isArray(r) ? r : [])).catch(() => {});
  }, []);
  useEffect(() => { recargar(); }, [recargar]);
  useBackupsRealtime(useCallback((row, ev) => setBackups(prev => aplicarCambioObjetivo(prev, row, ev)), []));

  const total = backups.length;
  const pend = backups.filter(b => b.estado !== 'ok').length;

  const agregar = () => {
    const z = zona.trim();
    if (!z) return;
    setZona('');
    crearBackup(z, usuario)
      .then(r => { const fila = Array.isArray(r) ? r[0] : r; if (fila?.id) setBackups(prev => prev.some(b => b.id === fila.id) ? prev : [...prev, fila]); })
      .catch(e => { setError('No se pudo agregar: ' + e.message); recargar(); });
  };
  const alternarEstado = (b) => {
    const ok = b.estado === 'ok';
    setBackups(prev => prev.map(x => x.id === b.id ? { ...x, estado: ok ? 'pendiente' : 'ok' } : x));
    patchBackup(b.id, { estado: ok ? 'pendiente' : 'ok' }).catch(e => { setError('No se pudo guardar: ' + e.message); recargar(); });
  };
  const quitar = (b) => {
    setBackups(prev => prev.filter(x => x.id !== b.id));
    borrarBackup(b.id).catch(e => { setError('No se pudo borrar: ' + e.message); recargar(); });
  };
  const abrirCubre = (b) => { setEditCubre(b.id); setCubreDraft(b.cubre || ''); };
  const guardarCubre = (b) => {
    const t = cubreDraft.trim();
    setBackups(prev => prev.map(x => x.id === b.id ? { ...x, cubre: t || null } : x));
    setEditCubre(null); setCubreDraft('');
    patchBackup(b.id, { cubre: t || null }).catch(e => { setError('No se pudo guardar: ' + e.message); recargar(); });
  };
  const elegirRegion = (b, region) => {
    setBackups(prev => prev.map(x => x.id === b.id ? { ...x, region } : x));
    patchBackup(b.id, { region }).catch(e => { setError('No se pudo guardar: ' + e.message); recargar(); });
  };
  const regionDe = (b) => b.region || regionDeTexto(b.zona) || 'SIN';
  const abrirZona = (b) => { setEditZona(b.id); setZonaDraft(b.zona || ''); };
  const guardarZona = (b) => {
    const t = zonaDraft.trim();
    if (!t) { setEditZona(null); return; }
    setBackups(prev => prev.map(x => x.id === b.id ? { ...x, zona: t } : x));
    setEditZona(null); setZonaDraft('');
    patchBackup(b.id, { zona: t }).catch(e => { setError('No se pudo guardar: ' + e.message); recargar(); });
  };

  const bLine = `1px solid ${BRAND.border}`;
  const cellInput = { width: '100%', fontSize: 13, padding: '2px 0', borderRadius: 0, border: 'none', background: 'transparent', color: BRAND.white, outline: 'none' };
  const cellTxt = { fontSize: 13, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' };

  // Cuadriculado tipo Apple Notes: izquierda quién/qué necesita backup, derecha quién lo cubre.
  // Al confirmar (check) se tacha toda la fila. Mínimo ruido: sin chips ni botones sueltos.
  const fila = (b) => {
    const ok = b.estado === 'ok';
    return (
      <div key={b.id} className="fx-bkrow" style={{ display: 'flex', borderTop: bLine }}>
        <div style={{ flex: '1 1 56%', minWidth: 0, display: 'flex', alignItems: 'center', gap: 8, padding: '8px 10px', borderRight: bLine }}>
          <button type="button" onClick={() => alternarEstado(b)} title={ok ? 'Marcar pendiente' : 'Confirmar'}
            style={{ width: 18, height: 18, flexShrink: 0, borderRadius: 6, cursor: 'pointer', touchAction: 'manipulation', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 11, fontWeight: 800, border: `2px solid ${ok ? BRAND.teal : 'rgba(255,255,255,0.28)'}`, background: ok ? BRAND.teal : 'transparent', color: '#0d1b2a' }}>{ok ? '✓' : ''}</button>
          {editZona === b.id ? (
            <input autoFocus value={zonaDraft} onChange={e => setZonaDraft(e.target.value)} maxLength={60}
              onKeyDown={e => { if (e.key === 'Enter') guardarZona(b); if (e.key === 'Escape') setEditZona(null); }} onBlur={() => guardarZona(b)}
              style={cellInput} />
          ) : (
            <span onClick={() => abrirZona(b)} style={{ ...cellTxt, flex: 1, cursor: 'text', fontWeight: 600, color: ok ? BRAND.muted : BRAND.white, textDecoration: ok ? 'line-through' : 'none' }}>{b.zona}</span>
          )}
          {(editZona === b.id || regionDe(b) === 'SIN') && (
            <span style={{ display: 'flex', gap: 4, flexShrink: 0, marginLeft: editZona === b.id ? 0 : 'auto' }}>
              {BK_REGIONES.map(([r, lbl, color]) => (
                <button key={r} type="button" title={`Pasar a ${lbl}`}
                  onMouseDown={e => e.preventDefault()} onClick={() => elegirRegion(b, r)}
                  style={{ fontSize: 11, padding: '2px 7px', borderRadius: 10, cursor: 'pointer', touchAction: 'manipulation',
                    border: `1px solid ${b.region === r ? color : 'rgba(255,255,255,0.2)'}`, background: b.region === r ? `${color}22` : 'transparent',
                    color: b.region === r ? color : 'rgba(255,255,255,0.7)' }}>{lbl}</button>
              ))}
            </span>
          )}
        </div>
        <div style={{ flex: '1 1 44%', minWidth: 0, display: 'flex', alignItems: 'center', gap: 6, padding: '8px 10px' }}>
          {editCubre === b.id ? (
            <input autoFocus value={cubreDraft} onChange={e => setCubreDraft(e.target.value)} maxLength={60} list="fx-choferes"
              onKeyDown={e => { if (e.key === 'Enter') guardarCubre(b); if (e.key === 'Escape') { setEditCubre(null); setCubreDraft(''); } }} onBlur={() => guardarCubre(b)}
              style={cellInput} />
          ) : (
            <span onClick={() => abrirCubre(b)} style={{ ...cellTxt, flex: 1, cursor: 'text', fontWeight: 600, color: b.cubre ? (ok ? BRAND.muted : LILA) : 'rgba(255,255,255,0.3)', fontStyle: b.cubre ? 'normal' : 'italic', textDecoration: ok && b.cubre ? 'line-through' : 'none' }}>{b.cubre || 'quién…'}</span>
          )}
          <button type="button" onClick={() => quitar(b)} title="Borrar" className="fx-bkx"
            style={{ flexShrink: 0, background: 'none', border: 'none', color: 'rgba(255,255,255,0.2)', cursor: 'pointer', fontSize: 12, padding: '0 2px', touchAction: 'manipulation' }}>✕</button>
        </div>
      </div>
    );
  };

  return (
    <div style={{ flex: esMovil ? '1 1 100%' : '1 1 0', minWidth: 0, borderRadius: 14, border: `1px solid ${BRAND.border}`, background: 'rgba(255,255,255,0.02)', overflow: 'hidden' }}>
      <style>{`.fx-bkrow .fx-bkx{opacity:0;transition:opacity .12s}.fx-bkrow:hover .fx-bkx{opacity:1}@media(hover:none){.fx-bkrow .fx-bkx{opacity:.5}}`}</style>
      <button type="button" onClick={() => setAbierto(v => !v)}
        style={{ display: 'flex', alignItems: 'center', gap: 8, width: '100%', height: PANEL_HEAD_H, padding: '0 14px', cursor: 'pointer', textAlign: 'left', touchAction: 'manipulation',
          border: 'none', borderBottom: abierto ? `1px solid ${BRAND.border}` : 'none', background: 'transparent', color: BRAND.white, fontSize: 13, fontWeight: 700 }}>
        <span style={{ color: 'rgba(255,255,255,0.35)', fontSize: 11 }}>{abierto ? '▾' : '▸'}</span>
        <span>{BACKUP_ICON} Backups</span>
        {total > 0 && (
          <span style={{ marginLeft: 'auto', fontSize: 12, fontWeight: 700, color: pend > 0 ? AMBAR : BRAND.teal }}>
            {pend > 0 ? `${pend} sin confirmar` : `${total} ✓`}
          </span>
        )}
      </button>

      {abierto && (
        <div style={{ padding: '10px 14px 12px' }}>
          {error && <div style={{ fontSize: 12, color: ROJO, marginBottom: 6 }}>{error}</div>}
          <div style={{ borderRadius: 10, border: bLine, overflow: 'hidden', background: 'rgba(255,255,255,0.02)' }}>
            <div style={{ display: 'flex', fontSize: 10, fontWeight: 700, letterSpacing: '0.05em', textTransform: 'uppercase', color: 'rgba(255,255,255,0.32)' }}>
              <div style={{ flex: '1 1 56%', padding: '6px 10px', borderRight: bLine }}>Necesita backup</div>
              <div style={{ flex: '1 1 44%', padding: '6px 10px', display: 'flex', alignItems: 'center' }}>
                <span>Lo cubre</span>
                {total > 0 && (
                  <button type="button" title="Imprimir la lista de backups" onClick={() => imprimirBackups(
                      [...BK_REGIONES, ['SIN', 'Sin zona', AMBAR]].map(([r, lbl, color]) => ({ lbl, color, rows: backups.filter(b => regionDe(b) === r) })).filter(g => g.rows.length))}
                    style={{ marginLeft: 'auto', background: 'none', border: 'none', cursor: 'pointer', touchAction: 'manipulation', padding: 0, fontSize: 10, fontWeight: 700, letterSpacing: '0.05em', textTransform: 'uppercase', color: 'rgba(255,255,255,0.55)' }}>
                    🖨 Imprimir
                  </button>
                )}
              </div>
            </div>
            {/* Agrupado por zona (Noroeste · CABA · Sur · Sin zona), cada una con su pendiente. */}
            {[...BK_REGIONES, ['SIN', 'Sin zona', AMBAR]].map(([r, lbl, color]) => {
              const rows = backups.filter(b => regionDe(b) === r);
              if (!rows.length) return null;
              const p = rows.filter(b => b.estado !== 'ok').length;
              return (
                <React.Fragment key={r}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 7, padding: '6px 10px', borderTop: bLine, background: 'rgba(255,255,255,0.03)', fontSize: 11, fontWeight: 700, letterSpacing: '0.06em', textTransform: 'uppercase', color: 'rgba(255,255,255,0.55)' }}>
                    <span style={{ width: 7, height: 7, borderRadius: '50%', background: color, flexShrink: 0 }} />
                    {lbl}
                    <span style={{ marginLeft: 'auto', textTransform: 'none', letterSpacing: 0, fontSize: 11, color: p ? AMBAR : 'rgba(255,255,255,0.4)' }}>
                      {r === 'SIN' ? 'elegí la zona' : p ? `${p} sin confirmar` : `${rows.length} ✓`}
                    </span>
                  </div>
                  {rows.map(fila)}
                </React.Fragment>
              );
            })}
            {/* Fila de alta: escribí en la celda izquierda, Enter para sumar. */}
            <div style={{ display: 'flex', borderTop: bLine }}>
              <div style={{ flex: '1 1 56%', display: 'flex', alignItems: 'center', gap: 8, padding: '7px 10px', borderRight: bLine }}>
                <span style={{ color: 'rgba(255,255,255,0.28)', fontSize: 14, flexShrink: 0 }}>＋</span>
                <input value={zona} onChange={e => setZona(e.target.value)} placeholder="cadete o zona…"
                  onKeyDown={e => { if (e.key === 'Enter') agregar(); if (e.key === 'Escape') setZona(''); }}
                  style={cellInput} />
              </div>
              <div style={{ flex: '1 1 44%', padding: '7px 10px', fontSize: 13, color: 'rgba(255,255,255,0.22)' }}>—</div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function Chip({ activo, onClick, children, color }) {
  const c = color || BRAND.teal;
  return (
    <button type="button" onClick={onClick}
      style={{
        display: 'inline-flex', alignItems: 'center', gap: 4, minHeight: 32, padding: '0 10px',
        borderRadius: 999, cursor: 'pointer', fontSize: 12, fontWeight: 600, touchAction: 'manipulation',
        border: `1px solid ${activo ? c : BRAND.border}`,
        background: activo ? `${c}1f` : 'rgba(255,255,255,0.04)',
        color: activo ? c : BRAND.muted, whiteSpace: 'nowrap',
      }}>
      {children}
    </button>
  );
}

// Selector de hora con máscara manual (mismo criterio que la ETA de Arribos: el <input type="time">
// nativo se ve mal o no abre en Firefox y en varios móviles).
function SelectorHora({ valor, onElegir, onCerrar }) {
  const [text, setText] = useState(valor || '');
  const ref = useRef(null);
  useEffect(() => { if (ref.current) { ref.current.focus(); ref.current.select(); } }, []);

  const commit = (t) => {
    const cand = /^\d{1,2}$/.test(t) ? `${t.padStart(2, '0')}:00` : t;
    const m = /^(\d{2}):(\d{2})$/.exec(cand);
    if (m && Number(m[1]) <= 23 && Number(m[2]) <= 59) { onElegir(cand); return true; }
    return false;
  };

  return (
    <div style={{ position: 'absolute', top: 'calc(100% + 6px)', left: 0, zIndex: 200, padding: 11, borderRadius: 14, border: `1px solid ${AMBAR}55`, background: BRAND.navyCard, boxShadow: '0 12px 34px rgba(0,0,0,0.6)', width: 208 }}>
      <div style={{ fontSize: 11, color: BRAND.muted, marginBottom: 7 }}>Antes de las…</div>
      <input ref={ref} type="text" inputMode="numeric" placeholder="HH:MM" maxLength={5} value={text}
        onChange={e => {
          const d = e.target.value.replace(/[^\d]/g, '').slice(0, 4);
          setText(d.length > 2 ? d.slice(0, 2) + ':' + d.slice(2) : d);
        }}
        onKeyDown={e => {
          if (e.key === 'Enter') { e.preventDefault(); commit(text); }
          if (e.key === 'Escape') onCerrar();
        }}
        style={{ ...inpSt, width: '100%', fontSize: 17, fontWeight: 700, textAlign: 'center', letterSpacing: '0.06em' }} />
      <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap', marginTop: 9 }}>
        {['12:00', '15:00', '18:00', '21:00'].map(h => (
          <button key={h} type="button" onClick={() => onElegir(h)}
            style={{ minHeight: 30, padding: '0 9px', borderRadius: 6, cursor: 'pointer', fontSize: 12, fontWeight: 600, touchAction: 'manipulation', border: `1px solid ${BRAND.border}`, background: 'rgba(255,255,255,0.04)', color: BRAND.muted }}>
            {h}
          </button>
        ))}
      </div>
      <div style={{ display: 'flex', gap: 6, marginTop: 9 }}>
        <button type="button" onClick={() => { if (!commit(text)) onCerrar(); }}
          style={{ flex: 1, minHeight: 32, borderRadius: 10, cursor: 'pointer', fontSize: 13, fontWeight: 700, touchAction: 'manipulation', border: `1px solid ${AMBAR}`, background: `${AMBAR}22`, color: AMBAR }}>Listo</button>
        <button type="button" onClick={onCerrar}
          style={{ minHeight: 32, padding: '0 11px', borderRadius: 10, cursor: 'pointer', fontSize: 13, touchAction: 'manipulation', border: `1px solid ${BRAND.border}`, background: 'transparent', color: BRAND.muted }}>✕</button>
      </div>
    </div>
  );
}

// ── CREADOR INLINE (al pie de cada columna) ──
// La columna ya define el día: en Hoy y Mañana no hay nada que elegir; solo Próximos pide fecha.
function CreadorInline({ autor, fechaFija, clientes, onListo, onCancelar }) {
  const [texto, setTexto] = useState('');
  const [tipo, setTipo] = useState('aviso');
  const [fecha, setFecha] = useState(fechaFija || sumarDias(todayStr(), 2));
  const [hasta, setHasta] = useState('');   // vacío = un solo día
  const [cadete, setCadete] = useState('');
  const [cubre, setCubre] = useState('');
  const [clienteId, setClienteId] = useState('');
  const [busy, setBusy] = useState(false);
  const [aviso, setAviso] = useState('');
  const ref = useRef(null);
  const refCad = useRef(null);
  // En una ausencia lo que se carga es un NOMBRE, así que el foco va ahí; en el resto, al texto.
  useEffect(() => {
    const el = tipo === 'ausencia' ? refCad.current : ref.current;
    if (el) el.focus();
  }, [tipo]);

  // Días que cubre la nota. Un rango genera una nota POR DÍA: si falta un cadete toda la semana,
  // cada día se cubre y se resuelve por separado. Se saltean los domingos (no se opera).
  const dias = useMemo(() => {
    if (!fecha) return [];
    const fin = hasta && hasta > fecha ? hasta : fecha;
    const out = [];
    for (let f = fecha; f <= fin && out.length < 31; f = sumarDias(f, 1)) {
      if (new Date(f + 'T12:00:00').getDay() !== 0) out.push(f);
    }
    return out;
  }, [fecha, hasta]);

  // Botones de día rápido para la columna "Próximos": los próximos días hábiles (sin domingos),
  // para elegir "el viernes" de un toque en vez de pelear con el selector de fecha.
  const DIAS_CORTO = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'];
  const chipDia = (f) => { const d = new Date(f + 'T12:00:00'); return `${DIAS_CORTO[d.getDay()]} ${String(d.getDate()).padStart(2, '0')}`; };
  const proximos = useMemo(() => {
    const out = [];
    for (let i = 2; out.length < 6 && i < 14; i++) {
      const f = sumarDias(todayStr(), i);
      if (new Date(f + 'T12:00:00').getDay() !== 0) out.push(f);
    }
    return out;
  }, []);

  // En una ausencia el campo obligatorio es el nombre, no el texto.
  const falta = tipo === 'ausencia'
    ? (!cadete.trim() ? 'Elegí o escribí quién falta.' : !dias.length ? 'Elegí la fecha.' : '')
    : (!texto.trim() ? 'Escribí de qué se trata la nota.' : !dias.length ? 'Elegí la fecha.' : '');

  const publicar = async () => {
    if (busy) return;
    if (falta) { setAviso(falta); return; }
    setBusy(true); setAviso('');
    try {
      const base = {
        texto: texto.trim(),
        tipo,
        prioridad: 'normal',
        hora_limite: null,
        cliente_id: tipo === 'colecta' && clienteId ? clienteId : null,
        cadete: tipo === 'ausencia' && cadete.trim() ? cadete.trim() : null,
        cubre: tipo === 'ausencia' && cubre.trim() ? cubre.trim() : null,
        autor,
      };
      await sbFetch('notas_operativas', {
        method: 'POST',
        body: JSON.stringify(dias.map(d => ({ ...base, fecha_objetivo: d }))),
      });
      onListo();
    } catch (e) {
      setAviso('No se pudo publicar: ' + e.message);
      setBusy(false);
    }
  };

  return (
    <div className="fx-crear" style={{ padding: 10, borderRadius: 10, border: `1px solid ${BRAND.teal}55`, background: 'rgba(46,230,182,0.05)', display: 'flex', flexDirection: 'column', gap: 8 }}>
      {/* El tipo va primero porque decide qué se carga: una ausencia pide un NOMBRE, el resto un texto. */}
      <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}>
        {Object.entries(NOTA_TIPOS).map(([k, t]) => (
          <Chip key={k} activo={tipo === k} onClick={() => setTipo(k)}>{t.emoji} {t.label}</Chip>
        ))}
      </div>

      {tipo === 'ausencia' && (
        <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap', alignItems: 'center' }}>
          <span style={{ fontSize: 14, fontWeight: 700, color: 'rgba(255,255,255,0.6)', whiteSpace: 'nowrap' }}>{AUSENCIA_PREFIJO}</span>
          <input ref={refCad} type="text" list="fx-choferes" value={cadete} onChange={e => setCadete(e.target.value)}
            placeholder="¿quién?"
            onKeyDown={e => { if (e.key === 'Enter' && !falta) { e.preventDefault(); publicar(); } if (e.key === 'Escape') onCancelar(); }}
            style={{ ...inpSt, fontSize: 14, fontWeight: 600, flex: 1, minWidth: 120 }} />
        </div>
      )}

      <textarea ref={ref} value={texto} onChange={e => setTexto(e.target.value)} rows={tipo === 'ausencia' ? 1 : 2}
        placeholder={tipo === 'ausencia' ? 'Motivo o detalle (opcional)' : 'Qué hay que saber…'}
        onKeyDown={e => {
          if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); publicar(); }
          if (e.key === 'Escape') onCancelar();
        }}
        style={{ ...inpSt, width: '100%', resize: 'vertical', fontSize: tipo === 'ausencia' ? 12.5 : 13.5 }} />

      {/* Cuándo: en Hoy/Mañana el día ya está fijo; en Próximos se elige con botones de día. */}
      {!fechaFija && (
        <div>
          <div style={{ fontSize: 11, fontWeight: 700, color: 'rgba(255,255,255,0.4)', textTransform: 'uppercase', letterSpacing: '0.06em', marginBottom: 5 }}>¿Qué día?</div>
          <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap', alignItems: 'center' }}>
            {proximos.map(f => (
              <Chip key={f} activo={fecha === f && !hasta} color={LILA} onClick={() => { setFecha(f); setHasta(''); }}>{chipDia(f)}</Chip>
            ))}
            <input type="date" value={fecha} min={sumarDias(todayStr(), 2)} onChange={e => { setFecha(e.target.value); setHasta(''); }}
              title="Otra fecha" style={{ ...inpSt, fontSize: 12, maxWidth: 150 }} />
          </div>
          <div style={{ marginTop: 6 }}>
            <Chip activo={!!hasta} color={LILA}
              onClick={() => setHasta(h => (h ? '' : sumarDias(fecha, 1)))}>📅 Varios días seguidos</Chip>
            {!!hasta && (
              <input type="date" value={hasta} min={sumarDias(fecha, 1)} onChange={e => setHasta(e.target.value)}
                style={{ ...inpSt, fontSize: 12, marginLeft: 6, maxWidth: 150 }} />
            )}
          </div>
        </div>
      )}

      {dias.length > 1 && (
        <div style={{ fontSize: 11, color: LILA }}>
          Se van a crear {dias.length} notas, una por día ({labelDia(dias[0])} → {labelDia(dias[dias.length - 1])}).
          Cada día se cubre y se resuelve por separado.
        </div>
      )}

      {tipo === 'ausencia' && (
        <input type="text" list="fx-choferes" value={cubre} onChange={e => setCubre(e.target.value)}
          placeholder="Lo cubre (opcional)" style={{ ...inpSt, fontSize: 13, width: '100%' }} />
      )}

      {tipo === 'colecta' && (
        <select value={clienteId} onChange={e => setClienteId(e.target.value)} style={{ ...inpSt, fontSize: 13, maxWidth: '100%' }}>
          <option value="">Sin cliente</option>
          {clientes.map(c => <option key={c.id} value={c.id}>{c.nombre}</option>)}
        </select>
      )}

      {aviso && <div style={{ color: AMBAR, fontSize: 12 }}>{aviso}</div>}

      <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
        <button type="button" onClick={publicar} disabled={busy}
          style={{
            minHeight: 32, padding: '0 14px', borderRadius: 10, fontSize: 13, fontWeight: 700, touchAction: 'manipulation',
            cursor: busy ? 'default' : 'pointer',
            border: `1px solid ${falta ? BRAND.border : BRAND.teal}`,
            background: falta ? 'rgba(255,255,255,0.04)' : 'rgba(46,230,182,0.14)',
            color: falta ? 'rgba(255,255,255,0.45)' : BRAND.teal,
          }}>
          {busy ? 'Publicando…' : 'Publicar'}
        </button>
        <button type="button" onClick={onCancelar}
          style={{ minHeight: 32, padding: '0 10px', borderRadius: 10, cursor: 'pointer', fontSize: 13, touchAction: 'manipulation', border: `1px solid ${BRAND.border}`, background: 'transparent', color: BRAND.muted }}>✕</button>
      </div>
    </div>
  );
}

// ── TARJETA ──
function Tarjeta({ nota, clientesById, usuario, comentariosByNota = {}, onResolver, onDesmarcar, onBorrar, onCubrir, onMover, onEditar, onComentar, onBorrarComentario, hoy, mostrarDia, arrastrable, vencida }) {
  const comentarios = comentariosByNota[nota.id] || [];
  const [cubre, setCubre] = useState(nota.cubre || '');
  const [abierta, setAbierta] = useState(false);
  const [hover, setHover] = useState(false);
  const [armado, setArmado] = useState(false);   // borrar: primer toque arma, segundo confirma
  const [editando, setEditando] = useState(false);
  const [txtEdit, setTxtEdit] = useState(nota.texto);
  const [tipoEdit, setTipoEdit] = useState(nota.tipo);
  const [comOpen, setComOpen] = useState(false);
  const [comTxt, setComTxt] = useState('');
  const [detalle, setDetalle] = useState(false);   // móvil: un toque en la tarjeta muestra destino/autor/hora
  const [menu, setMenu] = useState(false);         // acciones escondidas atrás del ⋯
  const [cadEdit, setCadEdit] = useState(nota.cadete || '');
  const esAutor = usuario && nota.autor === usuario;
  const ausCadete = esAusenciaDeCadete(nota);
  // En una ausencia el nombre es lo obligatorio; el texto es la nota opcional del motivo.
  const guardarEdit = () => {
    const esAus = tipoEdit === 'ausencia';
    if (esAus ? cadEdit.trim() : txtEdit.trim()) {
      onEditar(nota, { texto: txtEdit.trim(), tipo: tipoEdit, ...(esAus ? { cadete: cadEdit.trim() } : {}) });
      setEditando(false);
    }
  };
  const enviarCom = () => { if (comTxt.trim()) { onComentar(nota, comTxt.trim()); setComTxt(''); } };
  const tBorrar = useRef(null);
  useEffect(() => () => { if (tBorrar.current) clearTimeout(tBorrar.current); }, []);
  const armarBorrar = () => {
    setArmado(true);
    if (tBorrar.current) clearTimeout(tBorrar.current);
    tBorrar.current = setTimeout(() => setArmado(false), 4000);
  };
  const resuelta = !!nota.resuelta_at;
  const t = NOTA_TIPOS[nota.tipo] || NOTA_TIPOS.aviso;
  // Sobria (pedido 22/10): el tipo va en gris; el color queda solo en un punto chico de urgencia.
  const urgente = !resuelta && nota.prioridad === 'ahora';
  const conHora = !resuelta && nota.prioridad === 'hora' && nota.hora_limite;
  const acento = urgente ? ROJO : conHora ? AMBAR : null;
  const creada = nota.created_at
    ? new Date(new Date(nota.created_at).getTime() - 3 * 3600 * 1000).toISOString().slice(11, 16)
    : '';
  const meta = { fontSize: 11, fontWeight: 500, color: 'rgba(255,255,255,0.38)', whiteSpace: 'nowrap' };

  return (
    <div
      draggable={arrastrable && !resuelta}
      onDragStart={e => { e.dataTransfer.setData('text/plain', String(nota.id)); e.dataTransfer.effectAllowed = 'move'; }}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      // En desktop el detalle (destino · autor · hora) aparece al pasar el mouse; en móvil no hay
      // hover, así que un toque en la tarjeta lo muestra. Los controles se ignoran para no
      // desplegar el detalle cada vez que alguien toca un botón o escribe en un campo.
      onClick={e => {
        if (e.target.closest && e.target.closest('button, input, textarea, select, a, [data-ctrl]')) return;
        setDetalle(d => !d);
      }}
      className="fx-nota"
      style={{
        padding: '8px 10px', borderRadius: 10,
        background: hover && !resuelta ? '#1a3550' : BRAND.navyCard,
        border: `1px solid ${hover && !resuelta ? 'rgba(255,255,255,0.16)' : BRAND.border}`,
        boxShadow: hover && !resuelta ? '0 4px 14px rgba(0,0,0,0.35)' : 'none',
        opacity: resuelta ? 0.45 : 1, cursor: arrastrable && !resuelta ? 'grab' : 'default',
        transition: 'background .15s ease, border-color .15s ease, box-shadow .15s ease, opacity .2s ease',
      }}>

      <div style={{ display: 'flex', gap: 9, alignItems: 'flex-start' }}>
        <div data-ctrl onClick={() => (resuelta ? onDesmarcar(nota) : onResolver(nota))}
          title={resuelta ? 'Tocar para desmarcar (si se marcó por error)' : 'Marcar como resuelta'}
          style={{
            width: 32, height: 32, marginTop: -3, marginLeft: -4, flexShrink: 0, borderRadius: '50%',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            cursor: 'pointer', touchAction: 'manipulation', WebkitUserSelect: 'none', userSelect: 'none',
          }}>
          <span style={{
            width: 19, height: 19, borderRadius: '50%', display: 'flex', alignItems: 'center', justifyContent: 'center',
            border: `2px solid ${resuelta ? BRAND.teal : (hover ? 'rgba(255,255,255,0.5)' : 'rgba(255,255,255,0.28)')}`,
            background: resuelta ? BRAND.teal : 'transparent', color: '#0d1b2a', fontWeight: 800, fontSize: 12,
            transition: 'background .18s ease, border-color .18s ease',
          }}>{resuelta ? '✓' : ''}</span>
        </div>

        <div style={{ flex: 1, minWidth: 0 }}>
          {(urgente || conHora) && (
            <div style={{ marginBottom: 4, display: 'flex', alignItems: 'center', gap: 6, fontSize: 11, fontWeight: 600, color: 'rgba(255,255,255,0.6)' }}>
              <span style={{ width: 7, height: 7, borderRadius: 6, background: acento, flexShrink: 0 }} />
              {urgente ? 'Ahora' : `Antes de las ${nota.hora_limite}`}
            </div>
          )}

          {editando ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 7, marginBottom: 4 }}>
              {tipoEdit === 'ausencia' && (
                <input type="text" list="fx-choferes" value={cadEdit} onChange={e => setCadEdit(e.target.value)} autoFocus
                  placeholder="¿Quién falta?"
                  onKeyDown={e => { if (e.key === 'Enter') guardarEdit(); if (e.key === 'Escape') setEditando(false); }}
                  style={{ ...inpSt, fontSize: 14, fontWeight: 600, width: '100%' }} />
              )}
              <textarea value={txtEdit} onChange={e => setTxtEdit(e.target.value)} rows={2} autoFocus={tipoEdit !== 'ausencia'}
                placeholder={tipoEdit === 'ausencia' ? 'Motivo o detalle (opcional)' : ''}
                onKeyDown={e => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) guardarEdit(); if (e.key === 'Escape') setEditando(false); }}
                style={{ ...inpSt, fontSize: 14, resize: 'vertical', width: '100%', boxSizing: 'border-box' }} />
              <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap', alignItems: 'center' }}>
                {Object.entries(NOTA_TIPOS).map(([k, v]) => (
                  <button key={k} type="button" onClick={() => setTipoEdit(k)}
                    style={{ minHeight: 30, padding: '0 9px', borderRadius: 6, fontSize: 12, cursor: 'pointer', touchAction: 'manipulation',
                      border: `1px solid ${tipoEdit === k ? BRAND.teal : BRAND.border}`, background: tipoEdit === k ? 'rgba(46,230,182,0.14)' : 'transparent', color: tipoEdit === k ? BRAND.teal : BRAND.muted, fontWeight: tipoEdit === k ? 700 : 500 }}>
                    {v.emoji} {v.label}
                  </button>
                ))}
                <span style={{ marginLeft: 'auto', display: 'flex', gap: 5 }}>
                  <button type="button" onClick={guardarEdit} disabled={!(tipoEdit === 'ausencia' ? cadEdit.trim() : txtEdit.trim())}
                    style={{ minHeight: 30, padding: '0 12px', borderRadius: 6, fontSize: 13, fontWeight: 700, cursor: (tipoEdit === 'ausencia' ? cadEdit.trim() : txtEdit.trim()) ? 'pointer' : 'default', border: `1px solid ${BRAND.teal}`, background: 'rgba(46,230,182,0.14)', color: BRAND.teal }}>Guardar</button>
                  <button type="button" onClick={() => { setEditando(false); setTxtEdit(nota.texto); setTipoEdit(nota.tipo); setCadEdit(nota.cadete || ''); }}
                    style={{ minHeight: 30, padding: '0 10px', borderRadius: 6, fontSize: 13, cursor: 'pointer', border: `1px solid ${BRAND.border}`, background: 'transparent', color: BRAND.muted }}>✕</button>
                </span>
              </div>
            </div>
          ) : ausCadete ? (
            /* Ausencia: el tag "🚫 Ausencia" se absorbió en el título. "No viene" va en rojo y el
               nombre en blanco — decir las dos cosas era ruido puro. El motivo, si lo hay, abajo. */
            <div style={{ fontWeight: 600, lineHeight: 1.3, textDecoration: resuelta ? 'line-through' : 'none', wordBreak: 'break-word' }}>
              <span style={{ color: 'rgba(255,255,255,0.55)', fontSize: 14, fontWeight: 500 }}>{AUSENCIA_PREFIJO}</span>{' '}
              <span style={{ color: BRAND.white, fontSize: 14 }}>{nota.cadete}</span>
              {nota.texto && (
                <span style={{ display: 'block', fontSize: 13, fontWeight: 500, color: 'rgba(255,255,255,0.55)', marginTop: 2 }}>{nota.texto}</span>
              )}
            </div>
          ) : (
            /* El tag va AL LADO del título, no en una línea propia debajo: ahorra una línea por tarjeta. */
            <div style={{ fontSize: 14, fontWeight: 500, color: BRAND.white, lineHeight: 1.4, textDecoration: resuelta ? 'line-through' : 'none', wordBreak: 'break-word' }}>
              {nota.texto}
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 3, marginLeft: 8, padding: '1px 7px', borderRadius: 6, background: 'rgba(255,255,255,0.06)', fontSize: 11, fontWeight: 600, color: 'rgba(255,255,255,0.5)', textDecoration: 'none', verticalAlign: 2, whiteSpace: 'nowrap' }}>
                {t.emoji} {t.label}{nota.cadete ? ` · ${nota.cadete}` : ''}
              </span>
            </div>
          )}

          {/* El chip de día ubica y queda; el resto del detalle solo en hover o al tocar. */}
          {(mostrarDia || detalle) && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 7, flexWrap: 'wrap', marginTop: 6 }}>
              {mostrarDia && (
                <span style={{ display: 'inline-flex', padding: '1px 7px', borderRadius: 6, background: 'rgba(255,255,255,0.06)', color: 'rgba(255,255,255,0.6)', fontSize: 11, fontWeight: 600 }}>
                  {labelDia(nota.fecha_objetivo, hoy)}
                </span>
              )}
              {detalle && nota.tipo !== 'aviso' && <span style={meta}>{destinoLabel(nota, clientesById, hoy, true)}</span>}
              {detalle && <span style={meta}>{nota.autor}{creada ? ` · ${creada}` : ''}</span>}
              {/* Quién la resolvió también es detalle: en reposo alcanza con el ✓ verde. */}
              {resuelta && detalle && (
                <span style={{ ...meta, color: BRAND.teal }}>
                  ✓ {nota.tipo === 'ausencia' && nota.cubre ? `Cubierto por ${nota.cubre}` : `Resuelta por ${nota.resuelta_por || '—'}`}
                </span>
              )}
            </div>
          )}

          {/* Vencida: las tres salidas a un toque, sin abrir el ⋯ (pedido 22/10: que no se acumulen). */}
          {vencida && !resuelta && !editando && (
            <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap', marginTop: 8 }}>
              <Accion onClick={() => onResolver(nota)} color={BRAND.teal} titulo="Ya se hizo">✓ Hecho</Accion>
              <Accion onClick={() => onMover(nota, hoy)} titulo="Sigue pendiente: pasarla a hoy">→ Pasar a hoy</Accion>
              {armado
                ? <Accion onClick={() => onBorrar(nota)} color={ROJO} titulo="Borrar definitivamente">Borrar ✓</Accion>
                : <Accion onClick={armarBorrar} titulo="Ya no aplica">Borrar</Accion>}
            </div>
          )}

          {/* Todas las acciones viven atrás del ⋯: la tarjeta en reposo es solo ✓ + mensaje. */}
          {menu && (
            <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap', alignItems: 'center', marginTop: 8 }}>
              {!resuelta && esAutor && !editando && <Accion onClick={() => setEditando(true)} titulo="Editar tu nota">✏️ Editar</Accion>}
              <Accion onClick={() => setComOpen(o => !o)} color={comentarios.length ? BRAND.teal : undefined} titulo="Comentarios del equipo">💬 {comentarios.length || ''}</Accion>
              {!resuelta && nota.fecha_objetivo !== hoy && <Accion onClick={() => onMover(nota, hoy)} titulo="Traer para hoy">↓ Hoy</Accion>}
              {!resuelta && nota.tipo === 'ausencia' && (
                <Accion onClick={() => setAbierta(a => !a)} color={BRAND.teal} titulo="Definir el reemplazo">
                  {nota.cubre ? `Cubre: ${nota.cubre}` : 'Cubrir'}
                </Accion>
              )}
              {resuelta && <Accion onClick={() => onDesmarcar(nota)} titulo="Se marcó por error">↩ Desmarcar</Accion>}

              <span style={{ marginLeft: 'auto' }}>
                {armado ? (
                  <Accion onClick={() => onBorrar(nota)} color={ROJO} titulo="Borrar definitivamente">Borrar ✓</Accion>
                ) : (
                  <Accion onClick={armarBorrar} titulo="Borrar la nota">✕</Accion>
                )}
              </span>
            </div>
          )}

          {!resuelta && nota.tipo === 'ausencia' && abierta && (
            <div style={{ display: 'flex', gap: 5, marginTop: 7, flexWrap: 'wrap' }}>
              <input type="text" list="fx-choferes" value={cubre} onChange={e => setCubre(e.target.value)}
                placeholder="Lo cubre (a mano o de la lista)" autoFocus
                onKeyDown={e => { if (e.key === 'Enter' && cubre.trim()) onCubrir(nota, cubre.trim()); }}
                style={{ ...inpSt, fontSize: 13, flex: 1, minWidth: 130 }} />
              <button type="button" onClick={() => onCubrir(nota, cubre.trim())} disabled={!cubre.trim()}
                style={{
                  minHeight: 32, padding: '0 11px', borderRadius: 10, fontSize: 12, fontWeight: 700, touchAction: 'manipulation',
                  cursor: cubre.trim() ? 'pointer' : 'default',
                  border: `1px solid ${cubre.trim() ? BRAND.teal : BRAND.border}`,
                  background: cubre.trim() ? 'rgba(46,230,182,0.14)' : 'rgba(255,255,255,0.04)',
                  color: cubre.trim() ? BRAND.teal : 'rgba(255,255,255,0.3)',
                }}>
                Cubrir ausencia
              </button>
            </div>
          )}

          {/* Comentarios del equipo (cualquiera puede sumar uno) */}
          {comOpen && (
            <div style={{ marginTop: 9, paddingTop: 9, borderTop: `1px solid ${BRAND.border}`, display: 'flex', flexDirection: 'column', gap: 7 }}>
              {comentarios.length === 0 && <div style={{ fontSize: 12, color: 'rgba(255,255,255,0.4)' }}>Sin comentarios todavía.</div>}
              {comentarios.map(c => {
                const h = c.created_at ? new Date(new Date(c.created_at).getTime() - 3 * 3600 * 1000).toISOString().slice(11, 16) : '';
                return (
                  <div key={c.id} style={{ display: 'flex', gap: 8, alignItems: 'flex-start' }}>
                    <div style={{ width: 22, height: 22, borderRadius: 6, flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 11, fontWeight: 700, color: BRAND.teal, background: 'rgba(46,230,182,0.14)' }}>{(c.autor || '?')[0].toUpperCase()}</div>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontSize: 13, color: BRAND.white, lineHeight: 1.35, wordBreak: 'break-word' }}>{c.texto}</div>
                      <div style={{ fontSize: 10, color: 'rgba(255,255,255,0.35)', marginTop: 1 }}>{c.autor}{h ? ` · ${h}` : ''}{c.autor === usuario ? <span onClick={() => onBorrarComentario(c.id)} style={{ color: ROJO, cursor: 'pointer', marginLeft: 6 }}>borrar</span> : null}</div>
                    </div>
                  </div>
                );
              })}
              <div style={{ display: 'flex', gap: 5 }}>
                <input type="text" value={comTxt} onChange={e => setComTxt(e.target.value)} placeholder="Escribir un comentario…"
                  onKeyDown={e => { if (e.key === 'Enter' && comTxt.trim()) enviarCom(); }}
                  style={{ ...inpSt, fontSize: 13, flex: 1, minWidth: 120 }} />
                <button type="button" onClick={enviarCom} disabled={!comTxt.trim()}
                  style={{ minHeight: 32, padding: '0 12px', borderRadius: 10, fontSize: 13, fontWeight: 700, touchAction: 'manipulation', cursor: comTxt.trim() ? 'pointer' : 'default', border: `1px solid ${comTxt.trim() ? BRAND.teal : BRAND.border}`, background: comTxt.trim() ? 'rgba(46,230,182,0.14)' : 'rgba(255,255,255,0.04)', color: comTxt.trim() ? BRAND.teal : 'rgba(255,255,255,0.3)' }}>Enviar</button>
              </div>
            </div>
          )}
        </div>

        {/* En desktop el ⋯ aparece al pasar el mouse (con 6 notas eran 6 puntitos flotando);
            en táctil no hay hover, así que queda siempre visible pero tenue (ver .fx-dots). */}
        <button type="button" data-ctrl onClick={() => setMenu(m => !m)}
          className="fx-dots" data-abierto={menu ? '1' : undefined}
          title={menu ? 'Ocultar acciones' : 'Acciones'}
          style={{
            flexShrink: 0, alignSelf: 'flex-start', width: 26, height: 26, marginTop: -2,
            borderRadius: 6, cursor: 'pointer', touchAction: 'manipulation',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            border: '1px solid transparent', fontSize: 15, fontWeight: 700, lineHeight: 1,
            background: menu ? 'rgba(255,255,255,0.08)' : 'transparent',
            color: menu ? BRAND.white : (hover ? 'rgba(255,255,255,0.45)' : 'rgba(255,255,255,0.22)'),
            transition: 'color .15s, background .15s',
          }}>⋯</button>
      </div>
    </div>
  );
}

// ── AUSENCIAS DEL DÍA EN UN RENGLÓN ──
// "No vienen: A, B, C". Tocar un nombre despliega su tarjeta (cubrir, motivo, resolver).
function BloqueAusencias({ notas, ...rest }) {
  const [abierto, setAbierto] = useState(null);
  const sel = notas.find(n => n.id === abierto);
  return (
    <div style={{ padding: '8px 10px', borderRadius: 10, background: BRAND.navyCard, border: `1px solid ${BRAND.border}` }}>
      <div style={{ fontSize: 14, lineHeight: 1.7, color: BRAND.white }}>
        <span style={{ color: 'rgba(255,255,255,0.55)', fontWeight: 500 }}>{notas.length === 1 ? 'No viene' : 'No vienen'}: </span>
        {notas.map((n, i) => (
          <span key={n.id}>
            <span onClick={() => setAbierto(abierto === n.id ? null : n.id)} role="button" tabIndex={0}
              style={{ fontWeight: 600, cursor: 'pointer', textDecoration: abierto === n.id ? 'underline' : 'none', textUnderlineOffset: 3 }}>{n.cadete}</span>
            {n.cubre ? <span style={{ color: 'rgba(255,255,255,0.45)', fontSize: 13 }}> (cubre {n.cubre})</span> : null}
            {i < notas.length - 1 ? ', ' : ''}
          </span>
        ))}
      </div>
      {sel && <div style={{ marginTop: 8 }}><Tarjeta nota={sel} {...rest} /></div>}
    </div>
  );
}

// ── COLUMNA ──
function Columna({ col, notas, hechas = [], archivadas = [], esMovil, creando, onCrear, onSoltar, modo, onModo, children, ...rest }) {
  const [encima, setEncima] = useState(false);
  const [verHechas, setVerHechas] = useState(false);
  const [verArch, setVerArch] = useState(false);
  // 5. Lo que dejó el turno noche va primero, en su propio bloque.
  // 2. Las ausencias del día se juntan en un renglón ("No vienen: A, B, C").
  const turno = notas.filter(n => n.tipo === 'turno');
  const aus = col.agruparAus ? notas.filter(n => esAusenciaDeCadete(n)) : [];
  const resto = notas.filter(n => n.tipo !== 'turno' && !aus.includes(n));
  const puedeSoltar = !!col.fecha;
  const vacia = !notas.length && !hechas.length && !creando;
  // Sin decisión manual, una columna vacía se pliega sola. Con decisión manual, manda Alejo:
  // se puede plegar Mañana aunque tenga notas, y volver a abrir una vacía.
  const plegada = col.colapsable && (modo ? modo === 'cerrada' : vacia);

  const dropProps = {
    onDragOver: e => { if (puedeSoltar) { e.preventDefault(); setEncima(true); } },
    onDragLeave: () => setEncima(false),
    onDrop: e => {
      setEncima(false);
      if (!puedeSoltar) return;
      e.preventDefault();
      const id = Number(e.dataTransfer.getData('text/plain'));
      if (id) onSoltar(id, col.fecha);
    },
  };

  // ── Columna plegada → tira angosta ──
  // Con 1 nota en Hoy, dos columnas vacías del mismo ancho se comían 2/3 de la pantalla en
  // placeholders. Se pliegan a una tira (vertical en desktop, una línea en móvil) que igual
  // recibe notas arrastradas; un toque la abre completa.
  if (plegada) {
    const pend = notas.length;
    return (
      <div {...dropProps} onClick={() => onModo('abierta')} title={`Abrir ${col.titulo}`}
        style={{
          flex: esMovil ? '1 1 100%' : '0 0 46px', minWidth: esMovil ? 0 : 46,
          alignSelf: esMovil ? 'auto' : 'stretch', minHeight: esMovil ? 42 : 0,
          display: 'flex', flexDirection: esMovil ? 'row' : 'column', alignItems: 'center',
          gap: esMovil ? 8 : 10, padding: esMovil ? '0 14px' : '10px 0',
          borderRadius: 14, cursor: 'pointer', touchAction: 'manipulation',
          border: `1px ${encima ? 'dashed' : 'solid'} ${encima ? BRAND.teal : BRAND.border}`,
          background: encima ? 'rgba(46,230,182,0.07)' : 'rgba(255,255,255,0.015)',
          transition: 'background .15s, border-color .15s',
        }}>
        <span style={{ width: 8, height: 8, borderRadius: '50%', background: col.color, opacity: 0.7, flexShrink: 0 }} />
        <span style={{
          writingMode: esMovil ? 'horizontal-tb' : 'vertical-rl', textOrientation: 'mixed',
          fontSize: 12, fontWeight: 600, letterSpacing: '0.04em', color: 'rgba(255,255,255,0.6)',
        }}>{col.titulo}</span>
        {/* Plegada con notas adentro: el número se ve en el color de la columna para que no
            parezca que ahí no hay nada. */}
        <span style={{ fontSize: 11, fontWeight: pend ? 700 : 400, color: pend ? col.color : 'rgba(255,255,255,0.3)' }}>{pend}</span>
        <span onClick={e => { e.stopPropagation(); onModo('abierta'); onCrear(); }} title="Nueva nota"
          style={{ marginLeft: esMovil ? 'auto' : 0, marginTop: esMovil ? 0 : 'auto', fontSize: 15, color: 'rgba(255,255,255,0.28)', padding: '2px 6px' }}>＋</span>
      </div>
    );
  }

  return (
    <div {...dropProps}
      style={{
        // Vencidas no necesita crecer (nunca tiene muchas): ancho contenido para que el resto
        // del espacio se lo quede Hoy, que es la columna protagonista.
        flex: esMovil ? '1 1 100%' : (col.anchoFijo ? `0 1 ${col.anchoFijo}px` : '1 1 0'),
        minWidth: esMovil ? 0 : (col.anchoFijo ? 250 : 232),
        display: 'flex', flexDirection: 'column', gap: 6,
        padding: 8, borderRadius: 14,
        // Tinte apenas perceptible del color de la columna: el cerebro ubica Hoy/Mañana/Próximos sin leer.
        background: encima ? 'rgba(46,230,182,0.07)' : 'rgba(255,255,255,0.02)',
        border: `1px dashed ${encima ? BRAND.teal : 'transparent'}`,
        // Hoy es el protagonista; Mañana y Próximos van apenas más apagados.
        opacity: (col.id === 'manana' || col.id === 'proximos') ? 0.72 : 1,
        transition: 'background .12s, border-color .12s, opacity .12s',
      }}>

      <div style={{ display: 'flex', alignItems: 'center', gap: 7, padding: '2px 3px 6px' }}>
        <span style={{ width: 8, height: 8, borderRadius: '50%', background: col.color, flexShrink: 0 }} />
        <span style={{ fontSize: 13, fontWeight: 600, color: 'rgba(255,255,255,0.85)', letterSpacing: '0.01em' }}>{col.titulo}</span>
        {/* El contador cuenta PENDIENTES; las hechas van aparte en verde (antes decía "Hoy 0"
            con una nota resuelta a la vista y parecía un error). */}
        <span style={{ fontSize: 12, fontWeight: 500, color: 'rgba(255,255,255,0.3)' }}>
          {notas.length}
          {hechas.length > 0 && (
            <span style={{ color: BRAND.teal, opacity: 0.65 }}> · {hechas.length} hecha{hechas.length > 1 ? 's' : ''}</span>
          )}
        </span>
        {col.colapsable && (
          <button type="button" onClick={() => onModo('cerrada')} title={`Minimizar ${col.titulo}`}
            style={{ marginLeft: 'auto', width: 22, height: 22, borderRadius: 6, cursor: 'pointer', touchAction: 'manipulation',
              display: 'flex', alignItems: 'center', justifyContent: 'center', border: 'none', background: 'transparent',
              color: 'rgba(255,255,255,0.28)', fontSize: 13, lineHeight: 1 }}>‹</button>
        )}
      </div>

      {turno.length > 0 && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6, padding: '6px 6px 8px', borderRadius: 10, background: 'rgba(255,255,255,0.03)', border: `1px solid ${BRAND.border}` }}>
          <div style={{ fontSize: 12, fontWeight: 600, color: 'rgba(255,255,255,0.55)', padding: '0 3px' }}>🌙 Del turno noche · {turno.length}</div>
          {turno.map(n => <Tarjeta key={n.id} nota={n} arrastrable={!esMovil} mostrarDia={col.mostrarDia} vencida={col.id === 'vencidas'} {...rest} />)}
        </div>
      )}

      {aus.length > 0 && <BloqueAusencias notas={aus} esMovil={esMovil} {...rest} />}

      {resto.map(n => <Tarjeta key={n.id} nota={n} arrastrable={!esMovil} mostrarDia={col.mostrarDia} vencida={col.id === 'vencidas'} {...rest} />)}

      {archivadas.length > 0 && (
        <>
          <button type="button" onClick={() => setVerArch(v => !v)} title="Vencidas de hace 2 días o más que nadie tocó"
            style={{ display: 'flex', alignItems: 'center', gap: 7, width: '100%', padding: '8px 3px 2px', border: 'none', background: 'transparent', cursor: 'pointer', touchAction: 'manipulation' }}>
            <span style={{ flex: 1, height: 1, background: BRAND.border }} />
            <span style={{ fontSize: 11, color: 'rgba(255,255,255,0.35)' }}>{verArch ? '▾' : '▸'} Archivadas {archivadas.length}</span>
            <span style={{ flex: 1, height: 1, background: BRAND.border }} />
          </button>
          {verArch && archivadas.map(n => <Tarjeta key={n.id} nota={n} mostrarDia vencida {...rest} />)}
        </>
      )}

      {!notas.length && !hechas.length && !archivadas.length && !creando && (
        <div style={{ padding: '14px 6px 10px', textAlign: 'center' }}>
          <div style={{ fontSize: 13, color: 'rgba(255,255,255,0.3)' }}>{col.vacio}</div>
          {col.creable && (
            <div style={{ fontSize: 11, color: 'rgba(255,255,255,0.2)', marginTop: 4 }}>{col.pista}</div>
          )}
        </div>
      )}

      {/* Lo hecho no desaparece: queda a la vista, tachado, para saber que se resolvió.
          El separador "Hechas N" solo se muestra si hay notas pendientes ARRIBA que separar;
          si la columna solo tiene hechas, las tarjetas arrancan pegadas al encabezado y así
          quedan alineadas con las otras columnas. */}
      {/* Lo hecho arranca plegado: la columna muestra SOLO lo que falta hacer. El separador es el
          botón para desplegarlo. Antes las hechas ocupaban tarjeta completa y pesaban lo mismo
          que lo pendiente, así que la columna "parecía toda lo mismo". */}
      {hechas.length > 0 && (
        <>
          <button type="button" onClick={() => setVerHechas(v => !v)}
            title={verHechas ? 'Ocultar lo hecho' : 'Ver lo hecho'}
            style={{ display: 'flex', alignItems: 'center', gap: 7, width: '100%', padding: '8px 3px 2px',
              border: 'none', background: 'transparent', cursor: 'pointer', touchAction: 'manipulation' }}>
            <span style={{ flex: 1, height: 1, background: BRAND.border }} />
            <span style={{ fontSize: 11, color: verHechas ? 'rgba(255,255,255,0.45)' : 'rgba(255,255,255,0.3)' }}>
              {verHechas ? '▾' : '▸'} Hechas {hechas.length}
            </span>
            <span style={{ flex: 1, height: 1, background: BRAND.border }} />
          </button>
          {verHechas && hechas.map(n => <Tarjeta key={n.id} nota={n} mostrarDia={col.mostrarDia} {...rest} />)}
        </>
      )}

      {creando ? children : col.creable && (
        <button type="button" onClick={onCrear}
          style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6, minHeight: 38, padding: '0 8px', borderRadius: 10, cursor: 'pointer', fontSize: 13, fontWeight: 600, touchAction: 'manipulation', border: '1px dashed rgba(255,255,255,0.16)', background: 'transparent', color: 'rgba(255,255,255,0.6)', textAlign: 'center' }}>
          + Nueva nota{esMovil ? ` en ${col.titulo}` : ''}
        </button>
      )}
    </div>
  );
}

function PizarraInner({ usuario }) {
  const [notas, setNotas] = useState([]);
  const [clientes, setClientes] = useState([]);
  const [choferes, setChoferes] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [creandoEn, setCreandoEn] = useState(null); // id de la columna con el creador abierto
  const [modoCol, setModoCol] = useState({}); // { manana: 'abierta' | 'cerrada' } — decisión manual sobre el auto-plegado
  const [esMovil, setEsMovil] = useState(typeof window !== 'undefined' && window.innerWidth < 900);
  useEffect(() => {
    const h = () => setEsMovil(window.innerWidth < 900);
    window.addEventListener('resize', h);
    return () => window.removeEventListener('resize', h);
  }, []);

  // Reloj interno: una nota con hora límite tiene que pasar sola a Vencidas sin recargar.
  const [ahora, setAhora] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setAhora(Date.now()), 30000);
    return () => clearInterval(t);
  }, []);

  const hoy = todayStr();
  const manana = sumarDias(hoy, 1);

  const recargar = useCallback(() => cargarNotas(hoy).then(setNotas).catch(e => setError('Error cargando notas: ' + e.message)), [hoy]);

  useEffect(() => {
    let vivo = true;
    Promise.all([
      cargarNotas(hoy),
      sbFetch('colectas_clientes?select=id,nombre&activo=eq.true&bot_prueba=not.is.true&order=nombre.asc').catch(() => []),
      cargarChoferesFull(),
    ]).then(([ns, cs, chs]) => {
      if (!vivo) return;
      setNotas(ns); setClientes(cs); setChoferes(chs);
    }).catch(e => vivo && setError('Error cargando la pizarra: ' + e.message))
      .finally(() => vivo && setLoading(false));
    return () => { vivo = false; };
  }, [hoy]);

  const onRow = useCallback((row, evento) => setNotas(prev => aplicarCambioNota(prev, row, evento)), []);
  useNotasRealtime(onRow);

  // Comentarios del equipo (hilo por nota)
  const [comentarios, setComentarios] = useState([]);
  useEffect(() => { cargarComentarios().then(setComentarios).catch(() => {}); }, []);
  useComentariosRealtime(useCallback((row, ev) => setComentarios(prev => aplicarCambioNota(prev, row, ev)), []));
  const comentariosByNota = useMemo(() => {
    const m = {};
    [...comentarios].sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)))
      .forEach(c => { (m[c.nota_id] = m[c.nota_id] || []).push(c); });
    return m;
  }, [comentarios]);
  const comentar = (nota, texto) => {
    agregarComentario(nota.id, usuario, texto)
      .then(rows => { const c = Array.isArray(rows) ? rows[0] : null; if (c) setComentarios(prev => prev.some(x => x.id === c.id) ? prev : [...prev, c]); })
      .catch(e => setError('No se pudo comentar: ' + e.message));
  };
  const quitarComentario = (id) => { setComentarios(prev => prev.filter(c => c.id !== id)); borrarComentario(id).catch(() => {}); };
  const editar = (nota, campos) => {
    setNotas(prev => prev.map(n => n.id === nota.id ? { ...n, ...campos } : n));
    editarNota(nota.id, campos).catch(e => { setError('No se pudo editar: ' + e.message); recargar(); });
  };

  // ── Seguimiento: ausencias de días anteriores → sugerir si el cadete se reincorporó ──
  const nrm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim();
  const [ausPrevias, setAusPrevias] = useState([]);
  const [sugOcultas, setSugOcultas] = useState(() => { try { return new Set(JSON.parse(localStorage.getItem('flexit_pizarra_sug_ocultas') || '[]')); } catch { return new Set(); } });
  useEffect(() => {
    const desde = sumarDias(hoy, -4);
    sbFetch(`notas_operativas?select=*&tipo=eq.ausencia&fecha_objetivo=gte.${desde}&fecha_objetivo=lt.${hoy}&order=fecha_objetivo.desc`)
      .then(rows => setAusPrevias(Array.isArray(rows) ? rows : [])).catch(() => {});
  }, [hoy]);
  const ocultarSug = (id) => setSugOcultas(prev => { const n = new Set(prev); n.add(id); try { localStorage.setItem('flexit_pizarra_sug_ocultas', JSON.stringify([...n])); } catch {} return n; });
  const ausHoyTxt = useMemo(() => new Set(
    notas.filter(n => n.tipo === 'ausencia' && n.fecha_objetivo === hoy).map(n => nrm(nombreAusente(n)))
  ), [notas, hoy]);
  const sugerencias = useMemo(() => {
    const vistos = new Set();
    return ausPrevias.filter(a => {
      if (sugOcultas.has(a.id)) return false;
      const k = nrm(nombreAusente(a));
      if (!k) return false; // sin nombre no hay a quién seguirle el rastro
      if (ausHoyTxt.has(k) || vistos.has(k)) return false; // ya se cargó hoy, o repetido
      vistos.add(k); return true;
    });
  }, [ausPrevias, sugOcultas, ausHoyTxt]);
  const seguirFaltando = async (a) => {
    ocultarSug(a.id);
    try {
      await sbFetch('notas_operativas', { method: 'POST', body: JSON.stringify({ texto: a.texto, tipo: 'ausencia', prioridad: 'normal', fecha_objetivo: hoy, cadete: a.cadete || null, autor: usuario }) });
      recargar();
    } catch (e) { setError('No se pudo crear la nota: ' + e.message); }
  };

  const clientesById = useMemo(() => Object.fromEntries(clientes.map(c => [c.id, c.nombre])), [clientes]);

  const parchar = async (id, patch) => {
    setNotas(prev => prev.map(n => n.id === id ? { ...n, ...patch } : n));
    try { await patchNota(id, patch); }
    catch (e) { setError('No se pudo guardar: ' + e.message); recargar(); }
  };

  const resolver = (nota, extra = {}) => {
    const patch = { resuelta_por: usuario, resuelta_at: new Date().toISOString(), ...extra };
    setNotas(prev => prev.map(n => n.id === nota.id ? { ...n, ...patch } : n));
    return resolverNota(nota.id, usuario, extra)
      .catch(e => { setError('No se pudo resolver: ' + e.message); recargar(); });
  };

  const desmarcar = (nota) => {
    setNotas(prev => prev.map(n => n.id === nota.id ? { ...n, resuelta_por: null, resuelta_at: null } : n));
    return desmarcarNota(nota.id)
      .catch(e => { setError('No se pudo desmarcar: ' + e.message); recargar(); });
  };

  const borrar = (nota) => {
    setNotas(prev => prev.filter(n => n.id !== nota.id));
    return borrarNota(nota.id)
      .catch(e => { setError('No se pudo borrar: ' + e.message); recargar(); });
  };

  const mover = (nota, fecha) => parchar(nota.id, { fecha_objetivo: fecha });
  const soltar = (id, fecha) => parchar(id, { fecha_objetivo: fecha });

  const { cols } = useMemo(() => {
    const min = minutosAR(ahora);
    const pend = notas.filter(n => !n.resuelta_at);
    // 1. Vencidas de hace 2 días o más que nadie tocó se archivan solas (no se borran: "Archivadas").
    const limiteArch = sumarDias(hoy, -2);
    const vencTodas = ordenarNotas(pend.filter(n => estaVencida(n, hoy, min)));
    const venc = vencTodas.filter(n => n.fecha_objetivo > limiteArch);
    const archivadas = vencTodas.filter(n => n.fecha_objetivo <= limiteArch);
    const resto = pend.filter(n => !estaVencida(n, hoy, min));
    // Próximos junta varios días: primero por fecha, y dentro de cada fecha el mismo orden por urgencia.
    const porDia = {};
    resto.filter(n => n.fecha_objetivo > manana)
      .forEach(n => { (porDia[n.fecha_objetivo] = porDia[n.fecha_objetivo] || []).push(n); });
    const prox = Object.keys(porDia).sort().flatMap(f => ordenarNotas(porDia[f]));
    // Las resueltas van a la columna de SU día, no solo a Hoy: si no, una nota del viernes marcada
    // por error se evaporaba de la pizarra y encima no se podía desmarcar.
    const porResuelta = (a, b) => String(a.resuelta_at).localeCompare(String(b.resuelta_at));
    const hechas = notas.filter(n => n.resuelta_at);
    const hechasDe = (f) => hechas.filter(n => n.fecha_objetivo === f).sort(porResuelta);
    const comp = hechasDe(hoy);
    const compMan = hechasDe(manana);
    const compProx = hechas.filter(n => n.fecha_objetivo > manana)
      .sort((a, b) => String(a.fecha_objetivo).localeCompare(String(b.fecha_objetivo)) || porResuelta(a, b));
    return {
      cols: [
        { id: 'vencidas', titulo: 'Vencidas', color: ROJO, notas: venc, hechas: [], archivadas, vacio: '', soloSiHay: true, anchoFijo: 300 },
        { id: 'hoy', titulo: 'Hoy', color: BRAND.teal, fecha: hoy, creable: true, agruparAus: true, vacio: '✨ El día está limpio', pista: 'Agregá lo que haya que saber hoy', notas: ordenarNotas(resto.filter(n => n.fecha_objetivo === hoy)), hechas: comp },
        { id: 'manana', titulo: 'Mañana', color: '#8EC5FF', fecha: manana, creable: true, colapsable: true, agruparAus: true, vacio: '✨ Nada para mañana', pista: 'O arrastrá algo desde Hoy', notas: ordenarNotas(resto.filter(n => n.fecha_objetivo === manana)), hechas: compMan },
        { id: 'proximos', titulo: 'Próximos', color: LILA, creable: true, colapsable: true, mostrarDia: true, vacio: '✨ Sin notas más adelante', pista: 'Ausencias avisadas, colectas especiales…', notas: prox, hechas: compProx },
      ],
    };
  }, [notas, hoy, manana, ahora]);

  const visibles = cols.filter(c => !c.soloSiHay || c.notas.length || c.hechas.length || (c.archivadas || []).length);
  const props = {
    clientesById, hoy, usuario, comentariosByNota,
    onResolver: n => resolver(n),
    onDesmarcar: desmarcar,
    onBorrar: borrar,
    onCubrir: (n, c) => resolver(n, { cubre: c }),
    onMover: mover,
    onEditar: editar,
    onComentar: comentar,
    onBorrarComentario: quitarComentario,
  };

  return (
    <div>
      <style>{`
        @keyframes fxNotaIn { from { opacity: 0; transform: translateY(-4px); } to { opacity: 1; transform: none; } }
        .fx-nota { animation: fxNotaIn .2s ease both; }
        .fx-crear { animation: fxNotaIn .18s ease both; }
        .fx-dots { opacity: 0; transition: opacity .12s ease; }
        .fx-nota:hover .fx-dots, .fx-dots[data-abierto] { opacity: 1; }
        @media (hover: none) { .fx-dots { opacity: .45; } }
      `}</style>

      {/* Sugerencias para "lo cubre": se elige de la lista o se escribe a mano (el reemplazo
          puede ser alguien que no esté en el padrón de cadetes). */}
      <datalist id="fx-choferes">
        {choferes.map(c => <option key={c} value={c} />)}
      </datalist>

      {error && (
        <div style={{ background: 'rgba(232,97,95,0.15)', color: ROJO, border: `1px solid rgba(232,97,95,0.3)`, padding: '10px 14px', borderRadius: 10, fontSize: 13, marginBottom: 14, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          {error}
          <button onClick={() => setError('')} style={{ background: 'none', border: 'none', color: ROJO, cursor: 'pointer', fontSize: 16 }}>✕</button>
        </div>
      )}

      {/* Franja fija: choferes de vacaciones hoy y próximos (pedido de Alejo 23/12/2026) */}
      <VacacionesChoferes />

      {loading ? (
        <div style={{ color: BRAND.muted, padding: '3rem', textAlign: 'center' }}>Cargando…</div>
      ) : (
        <>
          {/* Lo principal arriba: las columnas Hoy / Mañana / Próximos. Cada una tiene su
              propio "+ Nueva nota" (antes había además un botón enorme arriba, molesto). */}
          <div style={{ display: 'flex', gap: 6, alignItems: 'flex-start', flexWrap: esMovil ? 'wrap' : 'nowrap' }}>
            {visibles.map(col => (
              <Columna key={col.id} col={col} notas={col.notas} hechas={col.hechas} archivadas={col.archivadas || []} esMovil={esMovil}
                creando={creandoEn === col.id}
                modo={modoCol[col.id]}
                onModo={v => setModoCol(m => ({ ...m, [col.id]: v }))}
                onCrear={() => setCreandoEn(col.id)}
                onSoltar={soltar} {...props}>
                <CreadorInline
                  autor={usuario}
                  fechaFija={col.fecha}
                  choferes={choferes}
                  clientes={clientes}
                  onListo={() => { setCreandoEn(null); recargar(); }}
                  onCancelar={() => setCreandoEn(null)} />
              </Columna>
            ))}
          </div>

          {/* Seguimiento: la pizarra recuerda las faltas de días anteriores y pregunta si volvió.
              Es transitorio y accionable, así que va ancho completo y a la vista — antes estaba
              escondido detrás de un acordeón cerrado y nadie lo veía. */}
                {sugerencias.length > 0 && (
                  <div style={{ marginTop: 14, padding: '11px 14px', borderRadius: 14, border: `1px solid ${BRAND.border}`, background: 'rgba(255,255,255,0.02)' }}>
                    <div style={{ fontSize: 12, fontWeight: 600, color: 'rgba(255,255,255,0.6)', marginBottom: 8 }}>Seguimiento de ausencias</div>
                    {sugerencias.map(a => (
                      <div key={a.id} style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', padding: '7px 0', borderTop: `1px solid ${BRAND.border}` }}>
                        <span style={{ flex: 1, minWidth: 170, fontSize: 13, color: BRAND.white }}>
                          {labelDia(a.fecha_objetivo, hoy) === 'ayer' ? 'Ayer' : `El ${labelDia(a.fecha_objetivo, hoy)}`} faltó <b>{nombreAusente(a)}</b>
                          {a.cadete && a.texto && a.texto.trim() ? <span style={{ color: 'rgba(255,255,255,0.55)' }}> ({a.texto.trim()})</span> : null}
                          . ¿Se reincorporó hoy?
                        </span>
                        <div style={{ display: 'flex', gap: 6 }}>
                          <button type="button" onClick={() => ocultarSug(a.id)}
                            style={{ minHeight: 32, padding: '0 11px', borderRadius: 10, fontSize: 12, fontWeight: 700, cursor: 'pointer', touchAction: 'manipulation', border: `1px solid ${BRAND.teal}`, background: 'rgba(46,230,182,0.12)', color: BRAND.teal }}>✓ Volvió</button>
                          <button type="button" onClick={() => seguirFaltando(a)}
                            style={{ minHeight: 32, padding: '0 11px', borderRadius: 10, fontSize: 12, fontWeight: 600, cursor: 'pointer', touchAction: 'manipulation', border: `1px solid ${BRAND.border}`, background: 'rgba(255,255,255,0.04)', color: 'rgba(255,255,255,0.75)' }}>Sigue faltando</button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}

          {/* Pie: Objetivos y Backups como dos paneles abiertos del mismo ancho, alineados con las
              columnas de arriba. Antes eran dos acordeones cerrados abajo a la izquierda: el resto
              del ancho quedaba vacío y "N sin confirmar" no se veía sin abrir nada. */}
          <div style={{ marginTop: 14, display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'flex-start' }}>
            <BloqueObjetivos usuario={usuario} esMovil={esMovil} />
            <BloqueBackups usuario={usuario} esMovil={esMovil} />
          </div>

        </>
      )}
    </div>
  );
}

export default function Pizarra() {
  const [usuario, setUsuario] = useState(() => (getSession() || {}).nombre || '');
  if (!usuario) return <LoginFlexit icono="🗒️" titulo="Pizarra operativa" onOk={setUsuario} />;
  return <PizarraInner usuario={usuario} />;
}
