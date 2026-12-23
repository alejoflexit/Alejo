import { cartelOpera } from "./operanShared";
import { cartelVacaciones, periodosDe, textoPeriodo, validarPeriodo } from "./vacacionesShared";
import React, { useState, useEffect, useRef, useCallback, useMemo, Suspense } from 'react';
import { getSession, getToken } from './auth';
import {
  BRAND, VEHICULOS, normNombre, estadoEfectivo, ChoferPicker, montoColecta, cargarPreciosChofer, precioChofer,
  SUPABASE_URL, SUPABASE_KEY, sbFetch, todayStr, minutosAR, mergeChoferes, LoginFlexit, NotasHoy,
} from './colectasShared';
import ColectasBot from './ColectasBot';
import { FX_FONT } from "./theme";
import { bridgeFetch } from './bridge';
import ControlColectas from './ControlColectas';
import { CORTE_COLECTAS, minutosDe, indexVinculos, colectasAsignadas, evaluarControl, buscarCuentas, ingresoPorCuenta, normCuenta } from './controlColectasShared';

const ColectasMapa = React.lazy(() => import('./ColectasMapa'));
const ClienteUbicacion = React.lazy(() => import('./ClienteUbicacion'));

// Bridge LightData (VPS): se accede vía src/bridge.js (función de Supabase con sesión; la clave no va en el front)
const GEO_ALERTA_M = 800; // umbral: alerta cuando el cadete está a <= 800 m de la base

const SECCIONES = ['CABA', 'SUR', 'NOROESTE', 'SABADOS'];
// Secciones con bot de confirmación por link (piloto CABA 10/2026; Sur y Noroeste desde 22/10)
const SECCIONES_BOT = ['CABA', 'SUR', 'NOROESTE'];
const DEFAULT_CHOFERES = ['Alric','Capra','Cepero','Vaccaro','Dani Vargas','Gonzalo','Maxi','Renzo','Cris','Pedro'];

function fmtMonto(n) {
  return n ? '$' + Number(n).toLocaleString('es-AR') : '—';
}

// Devuelve una función canon(nombre) que resuelve alias (pagos_cadete_alias, regla=merge) a su nombre canónico
function buildCanonAlias(aliasList) {
  const map = new Map();
  (aliasList || []).forEach(a => {
    if (a.regla === 'merge' && a.nombre_lightdata && a.paga_como) {
      map.set(normNombre(a.nombre_lightdata), normNombre(a.paga_como));
    }
  });
  return nombre => { const n = normNombre(nombre); return map.get(n) || n; };
}

function getWeekRange(fechaStr) {
  const d = new Date(fechaStr + 'T12:00:00');
  const day = d.getDay();
  const mon = new Date(d);
  mon.setDate(d.getDate() - (day === 0 ? 6 : day - 1));
  const sat = new Date(mon);
  sat.setDate(mon.getDate() + 5);
  const fmt = dt => dt.toISOString().slice(0, 10);
  const fmtD = dt => `${String(dt.getDate()).padStart(2,'0')}/${String(dt.getMonth()+1).padStart(2,'0')}`;
  return { start: fmt(mon), end: fmt(sat), label: `${fmtD(mon)} – ${fmtD(sat)}` };
}

const thSt = {
  padding: '9px 12px', textAlign: 'left', fontSize: 11, fontWeight: 600,
  color: 'rgba(255,255,255,0.35)', textTransform: 'uppercase', letterSpacing: '0.06em',
  borderBottom: '1px solid rgba(255,255,255,0.08)', whiteSpace: 'nowrap',
};

// Hora de llegada: opcional y discreta. Por defecto es solo un ícono de reloj chico
// (sin ocupar lugar); al tocarlo se expande a un input HH:MM con máscara manual (solo
// dígitos, valida 00:00–23:59 al confirmar) — reemplaza el <input type="time"> nativo,
// que en Firefox y algunos móviles se veía mal o no abría el selector.
const ETA_DEFAULT = '15:00';

// Marcar/desmarcar llegada con DOBLE TOQUE (evita el toque accidental; robusto en iPhone porque son taps normales).
// 1er toque (círculo o su fila) arma y muestra el botón "Confirmar"; 2º toque confirma. Se cancela solo a los 4s.
// Verde "✓ Confirmar" al marcar; rojo "Sacar llegada" al desmarcar (eso borra la hora, el error caro).
function LlegadaConfirm({ llego, cerca, nombre, subtitle, onToggle }) {
  const [armed, setArmed] = useState(false);
  const t = useRef(null);
  const arm = () => { setArmed(true); if (t.current) clearTimeout(t.current); t.current = setTimeout(() => setArmed(false), 4000); };
  const cancel = () => { if (t.current) clearTimeout(t.current); setArmed(false); };
  const confirm = () => { if (t.current) clearTimeout(t.current); setArmed(false); onToggle(); };
  useEffect(() => () => { if (t.current) clearTimeout(t.current); }, []);

  const borderColor = armed ? '#F5C044' : (llego ? '#2EE6B6' : 'rgba(255,255,255,0.3)');

  return (
    <div style={{ display:'flex', alignItems:'center', gap:12, flex:1, minWidth:0 }}>
      <div onClick={armed ? confirm : arm}
        title={llego ? 'Tocar para sacar la llegada' : 'Tocar para marcar la llegada'}
        style={{ width:32, height:32, borderRadius:'50%', flexShrink:0, display:'flex', alignItems:'center', justifyContent:'center', cursor:'pointer', touchAction:'manipulation', WebkitUserSelect:'none', userSelect:'none',
          border:`2px ${armed ? 'dashed' : 'solid'} ${borderColor}`, background: (llego && !armed) ? '#2EE6B6' : 'transparent', color:'#0d1b2a', fontWeight:800, fontSize:17, transition:'all 0.15s' }}>
        {(llego && !armed) ? '✓' : ''}
      </div>
      <div style={{ flex:1, minWidth:0 }}>
        <div onClick={armed ? undefined : arm}
          style={{ fontSize:15, fontWeight:600, color: llego ? BRAND.white : 'rgba(255,255,255,0.9)', whiteSpace:'nowrap', overflow:'hidden', textOverflow:'ellipsis', cursor:'pointer' }}>
          {cerca && <span title="está por llegar" style={{ marginRight:6 }}>🚚</span>}{nombre}
        </div>
        {armed ? (
          <div style={{ display:'flex', alignItems:'center', gap:6, marginTop:4 }}>
            <button onClick={confirm}
              style={{ display:'flex', alignItems:'center', gap:4, height:30, padding:'0 12px', borderRadius:10, cursor:'pointer', fontSize:13, fontWeight:700, whiteSpace:'nowrap', touchAction:'manipulation',
                border:`1px solid ${llego ? '#E8615F' : '#2EE6B6'}`, background: llego ? 'rgba(232,97,95,0.15)' : 'rgba(46,230,182,0.15)', color: llego ? '#E8615F' : '#2EE6B6' }}>
              {llego ? 'Sacar llegada' : '✓ Confirmar'}
            </button>
            <button onClick={cancel} title="Cancelar"
              style={{ width:30, height:30, borderRadius:10, cursor:'pointer', touchAction:'manipulation', border:'1px solid rgba(255,255,255,0.15)', background:'rgba(255,255,255,0.05)', color:'rgba(255,255,255,0.6)', fontSize:13, display:'flex', alignItems:'center', justifyContent:'center', flexShrink:0 }}>✕</button>
          </div>
        ) : subtitle}
      </div>
    </div>
  );
}

// Muestra la hora estimada en el slot central de la fila. La edición se abre desde acá (tocando la hora)
// o desde el botón reloj fijo de la derecha (editing controlado por el padre).
function EtaInput({ value, onChange, editing, onEditingChange }) {
  const [text, setText] = useState(value || '');
  const inputRef = useRef(null);

  useEffect(() => { if (!editing) setText(value || ''); }, [value, editing]);
  // al abrir la edición, arranca en la hora cargada o 15:00 (horario habitual) para no tipear las 4 cifras
  useEffect(() => { if (editing) setText(value || ETA_DEFAULT); }, [editing]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (editing && inputRef.current) { inputRef.current.focus(); inputRef.current.select(); } }, [editing]);

  const handleChange = e => {
    const digits = e.target.value.replace(/[^\d]/g, '').slice(0, 4);
    setText(digits.length > 2 ? digits.slice(0, 2) + ':' + digits.slice(2) : digits);
  };

  const commit = () => {
    onEditingChange(false);
    if (text === '') { onChange(''); return; }
    // si solo cargó la hora (2 cifras, sin ':'), completa los minutos en 00
    const candidate = /^\d{2}$/.test(text) ? `${text}:00` : text;
    const m = candidate.match(/^(\d{2}):(\d{2})$/);
    if (m && Number(m[1]) <= 23 && Number(m[2]) <= 59) onChange(candidate);
    else setText(value || '');
  };

  if (editing) {
    return (
      <div style={{ display:'flex', alignItems:'center', gap:5, height:28, padding:'0 8px', borderRadius:14,
        border:'1px solid rgba(58,143,212,0.5)', background:'rgba(58,143,212,0.12)' }}>
        <span style={{ fontSize:12 }}>🕐</span>
        <input
          ref={inputRef}
          type="text" inputMode="numeric" placeholder="HH:MM" maxLength={5}
          value={text} onChange={handleChange} onBlur={commit}
          onKeyDown={e => {
            if (e.key === 'Enter') e.target.blur();
            if (e.key === 'Escape') { setText(value || ''); onEditingChange(false); }
          }}
          title="Hora estimada de llegada (HH:MM)"
          style={{ width:36, border:'none', outline:'none', background:'transparent', padding:0,
            fontSize:13, fontWeight:600, color:'#8EC5FF' }} />
      </div>
    );
  }

  if (!value) return null;

  return (
    <button type="button" onClick={() => onEditingChange(true)}
      title={`Hora estimada ${value} · tocar para editar`}
      style={{ display:'flex', alignItems:'center', gap:4, height:28, padding:'0 8px',
        justifyContent:'center', borderRadius:14, border:'none', cursor:'pointer',
        background: 'rgba(58,143,212,0.10)', color: '#8EC5FF' }}>
      <span style={{ fontSize:14 }}>🕐</span>
      <span style={{ fontSize:13, fontWeight:600 }}>{value}</span>
    </button>
  );
}

// Aísla la vista Mapa: si algo revienta ahí adentro, se muestra un aviso y la tabla sigue viva
// (sin esto, un TypeError del mapa desmonta todo el árbol y Colectas queda en pantalla negra).
class MapaBoundary extends React.Component {
  constructor(props) { super(props); this.state = { error: null }; }
  static getDerivedStateFromError(error) { return { error }; }
  componentDidCatch(error) { console.error('Error en la vista Mapa:', error); }
  render() {
    if (this.state.error) {
      return (
        <div style={{ padding:'2rem', textAlign:'center', color:BRAND.muted, border:`1px solid rgba(232,97,95,0.3)`, background:'rgba(232,97,95,0.07)', borderRadius:14 }}>
          <div style={{ fontSize:28, marginBottom:8 }}>🗺️</div>
          <div style={{ fontSize:14, color:'#E8615F', marginBottom:6 }}>El mapa se cayó.</div>
          <div style={{ fontSize:13, marginBottom:12 }}>{String(this.state.error?.message || this.state.error)}</div>
          <button onClick={() => { this.setState({ error: null }); this.props.onVolver?.(); }}
            style={{ padding:'7px 16px', borderRadius:10, border:`1px solid ${BRAND.teal}`, background:'transparent', color:BRAND.teal, cursor:'pointer', fontSize:13 }}>
            Volver a la tabla
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

// "14:05" si es de hoy, "06/10 14:05" si es de otro día (hora Argentina)
function horaSync(iso) {
  const d = new Date(iso); const tz = { timeZone: 'America/Argentina/Buenos_Aires' };
  const hora = d.toLocaleTimeString('es-AR', { ...tz, hour: '2-digit', minute: '2-digit' });
  const dia = d.toLocaleDateString('es-AR', { ...tz, day: '2-digit', month: '2-digit' });
  return dia === new Date().toLocaleDateString('es-AR', { ...tz, day: '2-digit', month: '2-digit' }) ? hora : `${dia} ${hora}`;
}

function ColectasInner({ soloArribos = false, irA }) {
  const [navView, setNavView] = useState(soloArribos ? 'arribos' : 'colectas'); // 'colectas' | 'arribos' | 'pagos' | 'clientes' | 'choferes'
  const [tab, setTab] = useState('CABA');
  const [botPanel, setBotPanel] = useState(false);
  const [mapaForm, setMapaForm] = useState(false); // mini mapa para ubicar el cliente en el formulario // panel "Bot de confirmación" (piloto CABA)
  const [vistaColectas, setVistaColectas] = useState('tabla'); // 'tabla' | 'mapa'
  const [fecha, setFecha] = useState(todayStr);
  const [montoEdit, setMontoEdit] = useState(null); // { id, valor } — edición del precio del día
  const [dirEdit, setDirEdit] = useState(null); // { id, valor } — dirección puntual del día
  const [zonaEdit, setZonaEdit] = useState(null); // { id, valor } — zona puntual del día
  // Ver días anteriores (solo mirar): fechaVolver = día al que vuelve "Volver a hoy"; null = modo normal.
  const [fechaVolver, setFechaVolver] = useState(null);
  const [calAbierto, setCalAbierto] = useState(false);
  const soloLecturaRef = useRef(false);
  // Fin de semana en CABA/SUR/NOROESTE: se muestra el viernes (ya pasó) → también es solo mirar.
  const dowHoy = new Date(todayStr() + 'T12:00:00').getDay();
  const finDeSemanaSemana = tab !== 'SABADOS' && (dowHoy === 6 || dowHoy === 0);
  // Día siguiente EDITABLE (Alejo 05/10): se carga un día antes ("mañana no viene X").
  // Lun–Jue → mañana; sáb/dom → lunes. El viernes no hay: el sábado se carga en la pestaña Sábados.
  // Más adelante que eso va a la Pizarra. Hacia atrás sigue siendo solo mirar.
  const diaSiguiente = (() => {
    if (tab === 'SABADOS' || dowHoy === 5) return null;
    const d = new Date(todayStr() + 'T12:00:00');
    d.setDate(d.getDate() + (dowHoy === 6 ? 2 : 1));
    return d.toISOString().slice(0, 10);
  })();
  const esFutura = diaSiguiente !== null && fecha === diaSiguiente;
  const soloLectura = !esFutura && (fechaVolver !== null || finDeSemanaSemana);

  // Señal de vida del bot (colecta_bot_estado): si el sync de grupos no corre hace +40 min,
  // WhatsApp está caído y a las 9 no se mandan los links. Se muestra en rojo en el botón y el panel.
  const [botEstado, setBotEstado] = useState(null);
  useEffect(() => {
    if (!SECCIONES_BOT.includes(tab)) return;
    let vivo = true;
    const cargar = () => sbFetch('rpc/colecta_bot_estado', { method: 'POST', body: '{}' })
      .then(r => { if (vivo) setBotEstado(r || null); })
      .catch(() => { if (vivo) setBotEstado(null); });
    cargar();
    const t = setInterval(cargar, 60 * 1000);
    return () => { vivo = false; clearInterval(t); };
  }, [tab]);
  soloLecturaRef.current = soloLectura;
  const verDia = (d) => {
    setCalAbierto(false);
    const base = fechaVolver ?? fecha;
    if (d === base) { soloLecturaRef.current = false; setFechaVolver(null); setFecha(base); return; }
    soloLecturaRef.current = d !== diaSiguiente;
    if (fechaVolver === null) setFechaVolver(fecha);
    setFecha(d);
  };
  const [menuChofer, setMenuChofer] = useState(null); // ⋮ del grupo: { chofer, x, y, paso:'menu'|'pasar', q, a }
  const [zonasSabCerradas, setZonasSabCerradas] = useState({}); // pestaña Sábados: zonas plegadas
  const [filtroEstado, setFiltroEstado] = useState(null); // null = todos | verde/amarillo/blanco/rojo
  const [rojasOpen, setRojasOpen] = useState({}); // grupos con las canceladas desplegadas
  const [busqueda, setBusqueda] = useState(''); // buscador de cliente o chofer
  const [clientes, setClientes] = useState([]);
  const [registros, setRegistros] = useState({});
  const [saveStatus, setSaveStatus] = useState('saved');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [copiedChofer, setCopiedChofer] = useState(null);
  const [hoverChofer, setHoverChofer] = useState(null); // resalta el grupo del cadete al pasar el mouse
  const [arribos, setArribos] = useState({}); // Arribos: cadete -> { id, llego_at }
  const [colectaLD, setColectaLD] = useState({ porChofer: {}, idPorChofer: {}, actualizado: null, ok: false }); // Fase 2 bridge: badge 📦 + idChofer para el detalle
  const [gpsPos, setGpsPos] = useState({ porNombre: {}, actualizado: null, ok: false, estado: 'cargando', total: 0, frescos: 0, error: null }); // GPS real por nombre normalizado
  const [detalleLD, setDetalleLD] = useState({}); // cache lazy del detalle de colecta por cadete: { [canonNombre]: {loading, ok, total, localidades, fecha} }
  const [detalleAbierto, setDetalleAbierto] = useState(null); // cadete cuyo panel de detalle está expandido
  const [aliasCadetes, setAliasCadetes] = useState([]); // pagos_cadete_alias, para matchear nombres LightData
  // Control de colectas (25/11): vínculos cliente ↔ cuenta(s) LightData y lista de cuentas para vincular
  const [vinculosLD, setVinculosLD] = useState([]); // filas de colectas_cliente_ld
  const [cuentasLD, setCuentasLD] = useState([]); // [{ id, nombre }] de clientes_tokens (id_interno = idCliente LD)
  const [controlFalta, setControlFalta] = useState(false); // la migración todavía no se corrió
  const [cuentaQ, setCuentaQ] = useState(''); // buscador de cuentas LD en la ficha del cliente
  const [ingresoLD, setIngresoLD] = useState(null); // { [idCliente LD]: envíos del día ya ingresados } (respaldo del control)
  const [codigoAId, setCodigoAId] = useState({}); // clientes_tokens: codigo LD → id_interno
  const [verControlCol, setVerControlCol] = useState(false); // Arribos: pantalla aparte del control de colectas (Alejo: Arribos = solo llegadas)
  const [busquedaArribos, setBusquedaArribos] = useState(''); // filtro por nombre de cadete en Arribos
  const [zonasArribosAbierto, setZonasArribosAbierto] = useState(false); // desglose por zona plegable (arranca cerrado)
  const [zonaArribos, setZonaArribos] = useState(null); // zona elegida en el desglose: filtra la lista
  const [etaEdit, setEtaEdit] = useState(null); // cadete cuya hora estimada se está editando
  const [esMovil, setEsMovil] = useState(typeof window !== 'undefined' && window.innerWidth < 700);
  useEffect(() => {
    const h = () => setEsMovil(window.innerWidth < 700);
    window.addEventListener('resize', h);
    return () => window.removeEventListener('resize', h);
  }, []);

  // Reloj para la alerta de "cadete acercándose" (refresca cada 30s solo en Arribos)
  const [ahora, setAhora] = useState(Date.now());
  useEffect(() => {
    if (navView !== 'arribos') return;
    const t = setInterval(() => setAhora(Date.now()), 30000);
    return () => clearInterval(t);
  }, [navView]);

  // Pagos
  const [semanaFecha, setSemanaFecha] = useState(todayStr);
  const [pagosData, setPagosData] = useState([]);
  const [loadingPagos, setLoadingPagos] = useState(false);

  // Clientes ABM
  const emptyForm = { nombre:'', direccion:'', zona_barrio:'', seccion:'CABA', horario:'', monto:'', activo:true, chat_id:'', opera_sabados:false, vehiculo:'', zona_sabado:'', lat:null, lng:null, geo_fuente:null, geo_direccion:null };
  const [clienteForm, setClienteForm] = useState(emptyForm);
  const [confirmarSoloSab, setConfirmarSoloSab] = useState(false); // aviso antes de pasar una ficha a 'Solo sábados'
  const [editId, setEditId] = useState(null);
  const [showForm, setShowForm] = useState(false);
  const [clienteFiltroSec, setClienteFiltroSec] = useState('todos');

  // Choferes list
  const [choferesList, setChoferesList] = useState(() => {
    try { const s = localStorage.getItem('flexit_choferes'); return s ? JSON.parse(s) : []; }
    catch { return []; }
  });
  const [syncingChoferes, setSyncingChoferes] = useState(false);
  // Choferes agregados a mano: viven en Supabase (colectas_choferes_manuales) — el sync de LightData NO los pisa.
  const [choferesManuales, setChoferesManuales] = useState([]);
  const [choferAviso, setChoferAviso] = useState(''); // aviso al intentar agregar un duplicado
  // Precio de colecta por chofer dentro de cada cliente (tabla colectas_precio_chofer, 11/11/2026)
  const [preciosRows, setPreciosRows] = useState([]);
  const [preciosForm, setPreciosForm] = useState([]); // [{ chofer, monto }] en la ficha que se edita
  const [preciosError, setPreciosError] = useState('');
  const preciosChofer = useMemo(() => { const m = new Map(); for (const r of preciosRows) { const k = String(r.cliente_id); if (!m.has(k)) m.set(k, new Map()); m.get(k).set(normNombre(r.chofer), Number(r.monto) || 0); } return m; }, [preciosRows]);
  const cargarPrecios = useCallback(() => sbFetch('colectas_precio_chofer?select=cliente_id,chofer,monto&order=chofer.asc').then(r => setPreciosRows(Array.isArray(r) ? r : [])).catch(() => setPreciosRows([])), []);
  useEffect(() => { cargarPrecios(); }, [cargarPrecios]);

  const syncChoferes = useCallback(async () => {
    setSyncingChoferes(true);
    try {
      const rows = await sbFetch('semanas?select=cadete&order=fecha.desc&limit=5000');
      const unique = [...new Set(rows.map(r => r.cadete).filter(n => n && !n.includes('⚠️')))].sort();
      if (unique.length > 0) setChoferesList(unique);
    } catch(e) { console.error('Error sincronizando choferes:', e); }
    finally { setSyncingChoferes(false); }
  }, []);

  // Lista completa para los selectores: LightData + manuales, deduplicada por nombre NORMALIZADO
  // (minúsculas, sin tildes, sin dobles espacios) — evita la "doble Analia" cuando el manual y el
  // de LightData difieren solo en mayúsculas/tildes. Si hay match, gana el nombre de LightData.
  const choferesFull = React.useMemo(
    () => mergeChoferes(choferesList, choferesManuales),
    [choferesList, choferesManuales]);

  // Auto-limpieza: cuando un chofer manual aparece en LightData (mismo nombre normalizado),
  // el registro manual ya cumplió su función → se borra solo de colectas_choferes_manuales.
  useEffect(() => {
    if (!choferesList.length || !choferesManuales.length) return;
    const ldNorm = new Set(choferesList.map(normNombre));
    choferesManuales.filter(m => ldNorm.has(normNombre(m))).forEach(m => { quitarChoferManual(m); });
  }, [choferesList, choferesManuales]); // eslint-disable-line react-hooks/exhaustive-deps
  const agregarChoferManual = async (name) => {
    try {
      await sbFetch('colectas_choferes_manuales', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ nombre: name }) });
      setChoferesManuales(prev => prev.includes(name) ? prev : [...prev, name]);
    } catch (e) {
      // best effort: si falla el guardado remoto, al menos queda en esta sesión
      setChoferesList(prev => prev.includes(name) ? prev : [...prev, name]);
    }
  };
  const quitarChoferManual = async (name) => {
    setChoferesManuales(prev => prev.filter(x => x !== name));
    try { await sbFetch(`colectas_choferes_manuales?nombre=eq.${encodeURIComponent(name)}`, { method: 'DELETE' }); } catch (e) { }
  };

  const saveTimer = useRef(null);
  const registrosRef = useRef({});
  const pendingSavesRef = useRef(new Map());
  const diaSemanaRef = useRef(null); // último día de semana visto, para restaurarlo al salir de SÁBADOS

  useEffect(() => { registrosRef.current = registros; }, [registros]);

  // La colecta del sábado vive en la FECHA del sábado (es una colecta distinta a la de semana).
  // Por eso la pestaña SÁBADOS opera sobre el sábado de la semana, no sobre el día seleccionado:
  // así confirmar una colecta entre semana ya no aparece confirmada en SÁBADOS (bug clientes doble-zona).
  useEffect(() => { if (tab !== 'SABADOS') diaSemanaRef.current = fecha; }, [fecha, tab]);
  // CABA/SUR/NOROESTE no operan fin de semana → si caen en sábado o domingo muestran el VIERNES anterior
  // (cómo quedó la semana, con la precarga de choferes). Antes mostraban el sábado vacío y parecía que se había
  // borrado todo. Alejo (03/10): "que quede igual que quedó el viernes" + aviso de que es sábado.
  // Arribos NO: el sábado los cadetes llegan con las colectas del sábado, tiene que mostrar el día real.
  useEffect(() => {
    if (tab === 'SABADOS' || navView === 'arribos' || !fecha) return;
    const d = new Date(fecha + 'T12:00:00');
    const dow = d.getDay();
    if (dow !== 6 && dow !== 0) return;
    d.setDate(d.getDate() - (dow === 6 ? 1 : 2));
    setFecha(d.toISOString().slice(0, 10));
  }, [fecha, tab, navView]);
  // Al entrar a Arribos un sábado desde Colectas (que venía mostrando el viernes), volver al sábado de hoy.
  useEffect(() => {
    if (navView !== 'arribos' || fechaVolver !== null) return;
    const hoy = todayStr();
    if (new Date(hoy + 'T12:00:00').getDay() === 6 && fecha !== hoy) setFecha(hoy);
  }, [navView]); // eslint-disable-line react-hooks/exhaustive-deps
  // Modo vacaciones (tabla colectas_vacaciones). La base marca los días en rojo; al guardar o quitar
  // un período se vuelve a leer el día (vacVersion) para que la tabla lo muestre al toque.
  const [vacaciones, setVacaciones] = useState([]);
  const [vacAbierto, setVacAbierto] = useState(null); // id del cliente con el panel abierto
  const [vacForm, setVacForm] = useState({ desde:'', hasta:'' });
  const [vacError, setVacError] = useState('');
  const [vacGuardando, setVacGuardando] = useState(false);
  const cargarVacaciones = useCallback(() => sbFetch('colectas_vacaciones?select=id,cliente_id,desde,hasta&order=desde.asc')
    .then(rows => setVacaciones(rows || [])).catch(() => {}), []);
  useEffect(() => { cargarVacaciones(); }, [fecha, cargarVacaciones]);
  const abrirVacaciones = (c) => {
    setVacAbierto(prev => (prev === c.id ? null : c.id));
    setVacForm({ desde: todayStr(), hasta:'' }); setVacError('');
  };
  const cambiarVacaciones = async (accion) => {
    setVacGuardando(true); setVacError('');
    try {
      await flushSaves(); // que no quede una edición de la tabla sin guardar antes de releer el día
      await accion();
      await cargarVacaciones();
      setVacVersion(v => v + 1);
      return true;
    } catch (e) { setVacError('No se pudo guardar: ' + e.message); return false; }
    finally { setVacGuardando(false); }
  };
  const guardarVacaciones = async (c) => {
    const err = validarPeriodo(vacForm.desde, vacForm.hasta, periodosDe(vacaciones, c), todayStr());
    if (err) { setVacError(err); return; }
    const ok = await cambiarVacaciones(() => sbFetch('colectas_vacaciones', {
      method:'POST', headers:{ 'Prefer':'return=minimal' },
      body: JSON.stringify({ cliente_id: c.id, desde: vacForm.desde, hasta: vacForm.hasta, creado_por: getSession()?.nombre || null }),
    }));
    if (ok) setVacForm({ desde:'', hasta:'' });
  };
  const quitarVacaciones = (v) => cambiarVacaciones(() => sbFetch(`colectas_vacaciones?id=eq.${v.id}`, { method:'DELETE', headers:{ 'Prefer':'return=minimal' } }));

  // Fiestas: quién opera ese día según el sheet del equipo (tabla colectas_operan, se llena sola cada 5 min).
  // Días sin datos → vacío y no se muestra ningún cartel.
  const [operan, setOperan] = useState({});
  useEffect(() => {
    if (!fecha) return;
    let cancelado = false;
    const cargar = () => sbFetch(`colectas_operan?select=cliente_id,opera,detalle&fecha=eq.${fecha}`)
      .then(rows => { if (!cancelado) setOperan(Object.fromEntries((rows || []).map(r => [r.cliente_id, r]))); })
      .catch(() => {});
    setOperan({});
    cargar();
    const t = setInterval(cargar, 120000);
    return () => { cancelado = true; clearInterval(t); };
  }, [fecha]);
  const cambiarTab = (s) => {
    let fecha_ = fecha;
    if (fechaVolver !== null) { fecha_ = fechaVolver; soloLecturaRef.current = false; setFechaVolver(null); setFecha(fecha_); }
    setCalAbierto(false);
    if (s === 'SABADOS' && tab !== 'SABADOS') {
      const sab = getWeekRange(fecha_).end; // sábado de esa semana
      if (sab !== fecha_) setFecha(sab);
    } else if (s !== 'SABADOS' && tab === 'SABADOS') {
      const volver = diaSemanaRef.current || todayStr();
      if (volver !== fecha_) setFecha(volver);
    }
    setTab(s);
  };

  // Tiempo real: cambios de otros usuarios en el dia activo (Supabase Realtime)
  useEffect(() => {
    if (!fecha || !window.supabase) return;
    let client = null, channel = null, cancelled = false, retryTimer = null;
    const cleanup = () => {
      try { if (channel && client) client.removeChannel(channel); } catch {}
      try { if (client) client.realtime.disconnect(); } catch {}
      channel = null; client = null;
    };
    const connect = async () => {
      const token = await getToken().catch(() => null);
      if (!token || cancelled) return;
      client = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY, { auth: { persistSession: false } });
      client.realtime.setAuth(token);
      channel = client.channel('colectas-rt-' + fecha)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'colectas_registros', filter: `fecha=eq.${fecha}` }, payload => {
          const row = payload.new;
          if (!row || !row.cliente_id) return;
          if (pendingSavesRef.current.has(row.cliente_id)) return; // no pisar una edicion local en curso
          setRegistros(prev => ({ ...prev, [row.cliente_id]: { ...prev[row.cliente_id], ...row } }));
        })
        .subscribe(status => {
          // token vencido o corte de red: reconectar con token fresco
          if (!cancelled && (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED')) {
            clearTimeout(retryTimer);
            retryTimer = setTimeout(() => { cleanup(); connect(); }, 5000);
          }
        });
    };
    connect();
    return () => { cancelled = true; clearTimeout(retryTimer); cleanup(); };
  }, [fecha]);

  // Sincronizar choferes desde Supabase siempre al montar (+ los manuales guardados)
  useEffect(() => {
    syncChoferes();
    (async () => {
      try {
        const rows = await sbFetch('colectas_choferes_manuales?select=nombre&order=nombre.asc');
        setChoferesManuales(rows.map(r => r.nombre).filter(Boolean));
      } catch (e) { console.error('Error cargando choferes manuales:', e); }
    })();
  }, [syncChoferes]);

  // Persistir cambios manuales en localStorage
  useEffect(() => {
    try { localStorage.setItem('flexit_choferes', JSON.stringify(choferesList)); } catch {}
  }, [choferesList]);

  // Load clients
  useEffect(() => {
    sbFetch('colectas_clientes?select=*&bot_prueba=not.is.true&order=seccion.asc,nombre.asc')
      .then(setClientes)
      .catch(e => setError('Error cargando clientes: ' + e.message));
  }, []);

  // Load records for date
  const [vacVersion, setVacVersion] = useState(0);
  useEffect(() => {
    if (!fecha) return;
    setLoading(true);
    setRegistros({});
    sbFetch(`colectas_registros?select=*&fecha=eq.${fecha}`)
      .then(async rows => {
        const map = {};
        rows.forEach(r => {
          map[r.cliente_id] = {
            id: r.id,
            choferes: r.choferes?.length ? r.choferes : ['A coordinar'],
            estado: r.estado || (r.confirmado ? 'verde' : null),
            confirmado_por: r.confirmado_por || [],
            direccion: r.direccion ?? null,
            zona_barrio: r.zona_barrio ?? null,
            link_respuesta: r.link_respuesta ?? null,
            link_at: r.link_at ?? null,
            link_bultos: r.link_bultos ?? null,
          };
        });
        // Carry-forward: pre-cargar choferes del último día anterior para clientes sin registro hoy.
        // El sábado es su propio mundo: un sábado solo hereda de sábados anteriores y un día de semana
        // solo de días de semana. Así asignar a alguien un sábado no cambia quién lo hace el lunes (ni al revés).
        if (!soloLecturaRef.current) try {
          const esSab = (f) => new Date(f + 'T12:00:00').getDay() === 6;
          const hoyEsSab = esSab(fecha);
          // Sábado: pedir solo los últimos 8 sábados (la API corta en ~1000 filas y con días de semana
          // mezclados no llegaría a ver el sábado anterior). Día de semana: lo de siempre.
          let filtroFecha = `fecha=lt.${fecha}`;
          if (hoyEsSab) {
            const sabs = [];
            const d = new Date(fecha + 'T12:00:00');
            for (let i = 0; i < 8; i++) { d.setDate(d.getDate() - 7); sabs.push(d.toISOString().slice(0, 10)); }
            filtroFecha = `fecha=in.(${sabs.join(',')})`;
          }
          const prev = await sbFetch(`colectas_registros?select=cliente_id,choferes,fecha&${filtroFecha}&order=fecha.desc&limit=3000`);
          const latest = {};
          prev.forEach(r => {
            if (esSab(r.fecha) !== hoyEsSab) return;
            if (!latest[r.cliente_id] && r.choferes?.length) latest[r.cliente_id] = r.choferes;
          });
          Object.entries(latest).forEach(([cid, chs]) => {
            if (!map[cid]) map[cid] = { id: null, choferes: chs, estado: null, confirmado_por: [] };
          });
        } catch(_) {}
        setRegistros(map);
      })
      .catch(e => setError('Error cargando registros: ' + e.message))
      .finally(() => setLoading(false));
  }, [fecha, vacVersion]);

  // Flush pending saves
  const flushSaves = useCallback(async () => {
    const saves = [...pendingSavesRef.current.entries()];
    if (!saves.length) return;
    pendingSavesRef.current.clear();
    try {
      for (const [clienteId, data] of saves) {
        const existing = registrosRef.current[clienteId];
        if (existing?.id) {
          await sbFetch(`colectas_registros?id=eq.${existing.id}`, {
            method: 'PATCH',
            headers: { 'Prefer': 'return=minimal' },
            body: JSON.stringify({ choferes: data.choferes, estado: data.estado, confirmado_por: data.confirmado_por, ...('monto' in data ? { monto: data.monto } : {}), ...('direccion' in data ? { direccion: data.direccion } : {}), ...('zona_barrio' in data ? { zona_barrio: data.zona_barrio } : {}) }),
          });
        } else {
          const result = await sbFetch('colectas_registros', {
            method: 'POST',
            body: JSON.stringify({ fecha, cliente_id: clienteId, choferes: data.choferes, estado: data.estado, confirmado_por: data.confirmado_por, ...('monto' in data ? { monto: data.monto } : {}), ...('direccion' in data ? { direccion: data.direccion } : {}), ...('zona_barrio' in data ? { zona_barrio: data.zona_barrio } : {}) }),
          });
          const row = Array.isArray(result) ? result[0] : result;
          if (row?.id) {
            setRegistros(prev => ({ ...prev, [clienteId]: { ...prev[clienteId], id: row.id } }));
          }
        }
      }
      setSaveStatus('saved');
    } catch(e) {
      setSaveStatus('error');
      console.error('Save error:', e);
    }
  }, [fecha]);

  const updateRegistro = useCallback((clienteId, updates) => {
    if (soloLecturaRef.current) return; // viendo un día anterior: solo mirar
    setRegistros(prev => {
      const current = prev[clienteId] || { choferes: ['A coordinar'], estado: 'blanco', confirmado_por: [] };
      const next = { ...current, ...updates };
      // Quedó sin chofer (desasignar, sacar el último, pasar a "A coordinar"): la colecta conserva
      // sus envíos. Solo pierde la confirmación — la daba el chofer — así que verde baja a amarillo.
      // Nunca se pasa a blanco/rojo por desasignar.
      if ('choferes' in updates && !('estado' in updates) && (next.choferes || []).every(x => !x || x === 'A coordinar')) {
        next.confirmado_por = [];
        if (next.estado === 'verde') next.estado = 'amarillo';
      }
      pendingSavesRef.current.set(clienteId, next);
      setSaveStatus('saving');
      clearTimeout(saveTimer.current);
      saveTimer.current = setTimeout(flushSaves, 700);
      return { ...prev, [clienteId]: next };
    });
  }, [flushSaves]);

  // Pagos — se carga cuando navView === 'pagos'
  useEffect(() => {
    if (navView !== 'pagos') return;
    setLoadingPagos(true);
    const { start, end } = getWeekRange(semanaFecha);
    Promise.all([sbFetch(`colectas_registros?select=*,colectas_clientes(nombre,monto)&fecha=gte.${start}&fecha=lte.${end}`), cargarPreciosChofer(sbFetch)])
      .then(([regs, precios]) => {
        const map = {};
        regs.forEach(r => {
          const chsPago = [...new Set(r.choferes || [])]; // sin duplicados: un chofer repetido no cobra doble
          const dividida = chsPago.filter(x => x && x !== 'A coordinar').length > 1;
          chsPago.forEach(ch => {
            if (!ch || ch === 'A coordinar') return;
            if (!map[ch]) map[ch] = { cadete: ch, total: 0, confirmadas: 0, monto: 0 };
            map[ch].total++;
            // Regla de pago (28/07): cobra SOLO el chofer que confirmó — en divididas, estar en
            // confirmado_por (monto completo cada uno); en no divididas, estado verde.
            // Una colecta cancelada (rojo) nunca se paga, aunque haya quedado confirmado_por viejo.
            if (r.estado === 'rojo') return;
            const confirmoEste = dividida ? (r.confirmado_por || []).includes(ch) : r.estado === 'verde';
            if (confirmoEste) { map[ch].confirmadas++; map[ch].monto += montoColecta(r, precios, ch); }
          });
        });
        setPagosData(Object.values(map).sort((a, b) => b.monto - a.monto));
      })
      .catch(e => setError(e.message))
      .finally(() => setLoadingPagos(false));
  }, [navView, semanaFecha]);

  // Control de colectas — vínculos y cuentas de LightData (Arribos y ficha de cliente)
  const cargarVinculosLD = useCallback(async () => {
    try { setVinculosLD(await sbFetch('colectas_cliente_ld?select=id,cliente_id,ld_id,ld_nombre,ld_codigo,origen')); setControlFalta(false); }
    catch (e) { setControlFalta(true); }
  }, []);
  useEffect(() => {
    if (navView !== 'arribos' && navView !== 'clientes') return;
    cargarVinculosLD();
    if (cuentasLD.length === 0) {
      sbFetch('clientes_tokens?select=id_interno,nombre,codigo&limit=5000')
        .then(rows => (setCodigoAId(Object.fromEntries(rows.filter(r => r.codigo != null && r.id_interno != null).map(r => [String(r.codigo).replace(/^0+/, ''), Number(r.id_interno)]))), rows))
        .then(rows => setCuentasLD(rows.filter(r => r.id_interno != null).map(r => ({ id: Number(r.id_interno), nombre: String(r.nombre || '').trim() }))
          .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'))))
        .catch(() => {});
    }
  }, [navView, cargarVinculosLD, cuentasLD.length]);

  // Respaldo del control: envíos del día (Fecha Flexit) que ya no están "A retirar". La tabla
  // envios_busqueda se sincroniza cada 5 min de 13 a 16 hs. Si falla, el control sigue con LightData.
  useEffect(() => {
    if (navView !== 'arribos' || !fecha || !Object.keys(codigoAId).length) return;
    const [y, m, d] = fecha.split('-');
    let vivo = true;
    // La consulta puede tardar (tabla grande): un reintento a los 5 s si da timeout. Si falla, queda el último dato.
    // Código de cada cuenta: clientes_tokens, o el guardado en el vínculo (ld_codigo), o por nombre de fantasía.
    const codigos = { ...codigoAId };
    const nombres = {};
    vinculosLD.forEach(v => {
      if (v.ld_codigo) codigos[String(v.ld_codigo).replace(/^0+/, '')] = Number(v.ld_id);
      if (v.ld_nombre) nombres[normCuenta(v.ld_nombre)] = Number(v.ld_id);
    });
    const traer = (intento = 1) => sbFetch(`envios_busqueda?select=cod_cliente,estado,nombre_fantasia&fecha_flexit=like.${d}/${m}/${y}*&limit=20000`)
      .then(rows => { if (vivo) setIngresoLD(ingresoPorCuenta(rows, codigos, nombres)); })
      .catch(() => { if (vivo && intento < 2) setTimeout(() => { if (vivo) traer(2); }, 5000); });
    setIngresoLD(null);
    traer();
    const iv = fecha === todayStr() ? setInterval(() => traer(), 300000) : null;
    return () => { vivo = false; clearInterval(iv); };
  }, [navView, fecha, codigoAId, vinculosLD]);

  const vincularCuentaLD = async (clienteId, cuenta) => {
    try {
      await sbFetch('colectas_cliente_ld', { method: 'POST', headers: { 'Prefer': 'return=minimal,resolution=ignore-duplicates' },
        body: JSON.stringify({ cliente_id: clienteId, ld_id: cuenta.id, ld_nombre: cuenta.nombre, origen: 'manual' }) });
      await cargarVinculosLD();
    } catch (e) { setError('No se pudo vincular la cuenta: ' + e.message); }
  };
  const desvincularCuentaLD = async (filaId) => {
    try {
      await sbFetch(`colectas_cliente_ld?id=eq.${filaId}`, { method: 'DELETE', headers: { 'Prefer': 'return=minimal' } });
      await cargarVinculosLD();
    } catch (e) { setError('No se pudo desvincular la cuenta: ' + e.message); }
  };
  // Marca manual "colectada" (colectas sin envíos o sin cuenta). Vive en el registro del día.
  const marcarColectada = async (item, si) => {
    const reg = registros[item.clienteId];
    if (!reg || !reg.id) return;
    const patch = si ? { colectado_manual_at: new Date().toISOString(), colectado_manual_por: (getSession() || {}).nombre || null }
                     : { colectado_manual_at: null, colectado_manual_por: null };
    setRegistros(prev => ({ ...prev, [item.clienteId]: { ...prev[item.clienteId], ...patch } }));
    try {
      await sbFetch(`colectas_registros?id=eq.${reg.id}`, { method: 'PATCH', headers: { 'Prefer': 'return=minimal' }, body: JSON.stringify(patch) });
    } catch (e) {
      setRegistros(prev => ({ ...prev, [item.clienteId]: { ...prev[item.clienteId], colectado_manual_at: reg.colectado_manual_at || null, colectado_manual_por: reg.colectado_manual_por || null } }));
      setError('No se pudo guardar la marca: ' + e.message);
    }
  };

  // Arribos — cargar cuando navView === 'arribos'
  useEffect(() => {
    if (navView !== 'arribos' || !fecha) return;
    sbFetch(`colectas_arribos?select=*&fecha=eq.${fecha}`)
      .then(rows => {
        const m = {};
        rows.forEach(r => { m[r.cadete] = { id: r.id, llego_at: r.llego_at, eta: r.eta }; });
        setArribos(m);
      })
      .catch(e => setError('Error cargando arribos: ' + e.message));
  }, [navView, fecha]);

  // Arribos — colecta LightData en vivo (bridge VPS). Fallback silencioso: nunca rompe la vista.
  useEffect(() => {
    if (navView !== 'arribos' || !fecha) return;
    if (aliasCadetes.length === 0) {
      sbFetch('pagos_cadete_alias?select=*').then(setAliasCadetes).catch(() => {});
    }
    const d = new Date(fecha + 'T12:00:00');
    const fechaLD = `${String(d.getDate()).padStart(2,'0')}/${String(d.getMonth()+1).padStart(2,'0')}/${d.getFullYear()}`;
    // Reset al cambiar de fecha/vista: nunca mostrar cantidades de otro día si el bridge falla
    setColectaLD({ porChofer: {}, idPorChofer: {}, porCliente: {}, clientesOk: false, actualizado: null, ok: false });
    let cancelado = false, ctrlActual = null, retryTimer = null;
    const intentar = (nro) => {
      const ctrl = new AbortController();
      ctrlActual = ctrl;
      const timer = setTimeout(() => ctrl.abort(), 10000);
      bridgeFetch('colecta', { fecha: fechaLD }, { signal: ctrl.signal })
        .then(r => { if (!r.ok) throw new Error(r.status === 401 ? 'Iniciá sesión para ver la colecta en vivo' : 'bridge ' + r.status); return r.json(); })
        .then(json => {
          if (cancelado) return;
          const porChofer = {}; const idPorChofer = {}; const porCliente = {};
          (json.choferes || []).forEach(row => {
            const key = normNombre(row.chofer);
            porChofer[key] = (porChofer[key] || 0) + Number(row.cantidad || 0);
            if (row.idChofer != null) idPorChofer[key] = row.idChofer;
          });
          // Control de colectas: envíos colectados hoy por cuenta de LightData (idCliente)
          (json.clientes || []).forEach(row => {
            if (row.idCliente == null) return;
            const k = Number(row.idCliente);
            porCliente[k] = (porCliente[k] || 0) + Number(row.cantidad || 0);
          });
          setColectaLD({ porChofer, idPorChofer, porCliente, clientesOk: Array.isArray(json.clientes), actualizado: json.actualizado || new Date().toISOString(), ok: true });
        })
        .catch(() => {
          // El primer intento puede pillar al bridge haciendo su login inicial (503): reintento deliberado
          if (!cancelado && nro < 2) retryTimer = setTimeout(() => intentar(nro + 1), 4000);
        })
        .finally(() => clearTimeout(timer));
    };
    intentar(1);
    // Control de colectas: el día de hoy se refresca cada 2 min (el bridge cachea 60 s).
    // Sin reset entre refrescos: si uno falla, queda el último dato bueno.
    const iv = fecha === todayStr() ? setInterval(() => { if (document.visibilityState === 'visible') intentar(2); }, 120000) : null;
    return () => { cancelado = true; clearTimeout(retryTimer); clearInterval(iv); if (ctrlActual) ctrlActual.abort(); };
  }, [navView, fecha, aliasCadetes.length]);

  // Arribos — GPS real (bridge /geo). Polling cada 45s. Fallback silencioso: si el bridge no responde,
  // la vista sigue andando con la alerta por hora estimada. Solo corre viendo Arribos.
  useEffect(() => {
    if (navView !== 'arribos') return;
    let vivo = true;
    let ctrlActual = null;
    const canonGps = buildCanonAlias(aliasCadetes);
    const traer = () => {
      if (ctrlActual) ctrlActual.abort();
      const ctrl = new AbortController();
      ctrlActual = ctrl;
      // Una renovación de token puede levantar Chromium y tardar ~20s. El timeout anterior
      // de 6s abortaba justo el camino de autorrecuperación y hacía parecer intermitente al GPS.
      const timer = setTimeout(() => ctrl.abort(), 30000);
      bridgeFetch('geo', null, { signal: ctrl.signal })
        .then(r => { if (!r.ok) throw new Error('geo ' + r.status); return r.json(); })
        .then(json => {
          if (!vivo) return;
          const porNombre = {};
          // Solo posiciones FRESCAS: backgps2 devuelve la última conocida aunque el celu haya dejado de
          // reportar (visto 18/07: un cadete clavado a 28 m del depósito con 138 min de antigüedad →
          // temblaría eternamente como si estuviera llegando). Sin reporte reciente, no hay alerta.
          const MAX_ANTIGUEDAD_MS = 10 * 60 * 1000;
          const ahora = Date.now();
          let frescos = 0;
          (json.cadetes || []).forEach(c => {
            if (c.nombre == null || c.distancia_m == null) return;
            const t = c.hora ? new Date(c.hora).getTime() : NaN;
            if (!isFinite(t) || ahora - t > MAX_ANTIGUEDAD_MS) return; // posición vieja: se ignora
            porNombre[canonGps(c.nombre)] = { dist: Number(c.distancia_m), vel: Number(c.velocidad || 0) };
            frescos++;
          });
          const degradado = Boolean(json.nota) || json.estado?.fuente === 'error';
          setGpsPos({ porNombre: degradado ? {} : porNombre, actualizado: json.actualizado || new Date().toISOString(), ok: !degradado, estado: degradado ? 'error' : frescos ? 'activo' : 'sin-posiciones', total: (json.cadetes || []).length, frescos, error: degradado ? (json.nota || 'GPS no disponible') : null });
        })
        .catch(e => { if (vivo) setGpsPos({ porNombre: {}, actualizado: new Date().toISOString(), ok: false, estado: 'error', total: 0, frescos: 0, error: e.name === 'AbortError' ? 'El GPS tardó demasiado en responder' : e.message }); })
        .finally(() => clearTimeout(timer));
    };
    traer();
    const iv = setInterval(traer, 45000);
    const alVolver = () => { if (document.visibilityState === 'visible') traer(); };
    document.addEventListener('visibilitychange', alVolver);
    window.addEventListener('online', traer);
    return () => { vivo = false; clearInterval(iv); if (ctrlActual) ctrlActual.abort(); document.removeEventListener('visibilitychange', alVolver); window.removeEventListener('online', traer); };
  }, [navView, aliasCadetes]);

  // Arribos — tiempo real
  useEffect(() => {
    if (navView !== 'arribos' || !fecha || !window.supabase) return;
    let client = null, channel = null, cancelled = false, retryTimer = null;
    const cleanup = () => {
      try { if (channel && client) client.removeChannel(channel); } catch {}
      try { if (client) client.realtime.disconnect(); } catch {}
      channel = null; client = null;
    };
    const connect = async () => {
      const token = await getToken().catch(() => null);
      if (!token || cancelled) return;
      client = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY, { auth: { persistSession: false } });
      client.realtime.setAuth(token);
      channel = client.channel('arribos-rt-' + fecha)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'colectas_arribos', filter: `fecha=eq.${fecha}` }, payload => {
          if (payload.eventType === 'DELETE') {
            const oldId = payload.old?.id;
            setArribos(prev => {
              const n = {}; let removed = false;
              for (const [cad, v] of Object.entries(prev)) { if (oldId && v.id === oldId) { removed = true; continue; } n[cad] = v; }
              return removed ? n : prev;
            });
          } else {
            const r = payload.new;
            if (r?.cadete) setArribos(prev => ({ ...prev, [r.cadete]: { id: r.id, llego_at: r.llego_at, eta: r.eta } }));
          }
        })
        .subscribe(status => {
          if (!cancelled && (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED')) {
            clearTimeout(retryTimer);
            retryTimer = setTimeout(() => { cleanup(); connect(); }, 5000);
          }
        });
    };
    connect();
    return () => { cancelled = true; clearTimeout(retryTimer); cleanup(); };
  }, [navView, fecha]);

  // Save cliente
  const saveCliente = async () => {
    const payload = {
      ...clienteForm,
      horario: clienteForm.horario || null,
      monto: clienteForm.monto !== '' ? Number(clienteForm.monto) : null,
      chat_id: clienteForm.chat_id || null,
      opera_sabados: !!clienteForm.opera_sabados,
      vehiculo: clienteForm.vehiculo || null, // '' rompería el CHECK de la columna
      zona_sabado: clienteForm.seccion === 'SABADOS' ? (clienteForm.zona_sabado || null) : null,
    };
    try {
      let clienteId = editId;
      if (editId) {
        await sbFetch(`colectas_clientes?id=eq.${editId}`, {
          method: 'PATCH', headers: { 'Prefer':'return=minimal' }, body: JSON.stringify(payload),
        });
      } else {
        const nuevo = await sbFetch('colectas_clientes', { method: 'POST', headers: { 'Prefer':'return=representation' }, body: JSON.stringify(payload) });
        clienteId = Array.isArray(nuevo) && nuevo[0] ? nuevo[0].id : null;
      }
      // Precios por chofer: se reemplaza la lista completa del cliente (vacía = todos cobran el precio general)
      if (clienteId) {
        const filas = []; const vistos = new Set();
        for (const p of preciosForm) {
          const ch = String(p.chofer || '').trim(); const m = p.monto === '' || p.monto == null ? null : Number(p.monto);
          if (!ch || m == null || !Number.isFinite(m) || vistos.has(normNombre(ch))) continue;
          vistos.add(normNombre(ch)); filas.push({ cliente_id: clienteId, chofer: ch, monto: m });
        }
        const teniaAntes = preciosRows.some(r => String(r.cliente_id) === String(clienteId));
        if (filas.length || teniaAntes) {
          try {
            await sbFetch(`colectas_precio_chofer?cliente_id=eq.${clienteId}`, { method: 'DELETE', headers: { 'Prefer':'return=minimal' } });
            if (filas.length) await sbFetch('colectas_precio_chofer', { method: 'POST', headers: { 'Prefer':'return=minimal' }, body: JSON.stringify(filas) });
            await cargarPrecios();
          } catch (e) {
            setPreciosError('El cliente se guardó, pero los precios por chofer no: ' + e.message);
            return;
          }
        }
      }
      const updated = await sbFetch('colectas_clientes?select=*&bot_prueba=not.is.true&order=seccion.asc,nombre.asc');
      setClientes(updated);
      setShowForm(false); setMapaForm(false);
      setEditId(null);
      setClienteForm(emptyForm); setConfirmarSoloSab(false);
    } catch(e) { setError('Error: ' + e.message); }
  };

  // Persiste la ubicación de un cliente (geocoding automático o pin movido a mano) desde el Mapa.
  const guardarGeoCliente = useCallback(async (clienteId, patch) => {
    // Escritura AUTOMÁTICA (cola de geocoding): condicional EN EL SERVIDOR — solo aplica si el pin
    // no es manual. Sin esto, una cola corriendo en otro navegador (o arrancada antes de la
    // corrección) pisaba los pines puestos a mano (pasó el 28/07: se "revirtieron" direcciones).
    // Las escrituras manuales (drag, buscador, ubicar, ↩ volver a auto) siguen sin condición.
    const esAuto = patch.geo_fuente === 'auto' && patch.lat != null;
    if (esAuto) {
      try {
        const res = await sbFetch(`colectas_clientes?id=eq.${clienteId}&or=(geo_fuente.is.null,geo_fuente.eq.auto)`, {
          method: 'PATCH', body: JSON.stringify(patch),
        });
        // Si el servidor no actualizó ninguna fila, el pin era manual: no tocar el estado local.
        if (Array.isArray(res) && res.length === 0) return;
        setClientes(prev => prev.map(x => x.id === clienteId ? { ...x, ...patch } : x));
      } catch (e) { setError('No se pudo guardar la ubicación: ' + e.message); }
      return;
    }
    setClientes(prev => prev.map(x => x.id === clienteId ? { ...x, ...patch } : x));
    try {
      await sbFetch(`colectas_clientes?id=eq.${clienteId}`, {
        method: 'PATCH', headers: { 'Prefer': 'return=minimal' }, body: JSON.stringify(patch),
      });
    } catch (e) { setError('No se pudo guardar la ubicación: ' + e.message); }
  }, []);

  const editCliente = c => {
    setEditId(c.id);
    setConfirmarSoloSab(false);
    setClienteForm({ nombre:c.nombre, direccion:c.direccion, zona_barrio:c.zona_barrio||'', seccion:c.seccion, horario:c.horario??'', monto:c.monto??'', activo:c.activo, chat_id:c.chat_id||'', opera_sabados:!!c.opera_sabados, vehiculo:c.vehiculo||'', zona_sabado:c.zona_sabado||'', lat:c.lat??null, lng:c.lng??null, geo_fuente:c.geo_fuente??null, geo_direccion:c.geo_direccion??null });
    setPreciosForm(preciosRows.filter(r => String(r.cliente_id) === String(c.id)).map(r => ({ chofer: r.chofer, monto: String(r.monto) })));
    setPreciosError('');
    setShowForm(true); setMapaForm(false);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const toggleFija = async c => {
    await sbFetch(`colectas_clientes?id=eq.${c.id}`, {
      method:'PATCH', headers:{'Prefer':'return=minimal'}, body: JSON.stringify({ fija: !c.fija }),
    });
    // La ficha de sábado vinculada (ficha_semana_id) la sigue: lo hace el trigger colectas_fija_a_sabado
    // en la base; acá solo se refleja en pantalla sin recargar.
    const nueva = !c.fija;
    setClientes(prev => prev.map(x => (x.id === c.id || (c.seccion !== 'SABADOS' && x.ficha_semana_id === c.id)) ? { ...x, fija: nueva } : x));
  };

  const toggleActivo = async c => {
    await sbFetch(`colectas_clientes?id=eq.${c.id}`, {
      method:'PATCH', headers:{'Prefer':'return=minimal'}, body: JSON.stringify({ activo: !c.activo }),
    });
    setClientes(prev => prev.map(x => x.id === c.id ? { ...x, activo: !x.activo } : x));
  };

  // Helpers
  const seccionClientes = clientes.filter(c => c.activo && (tab === 'SABADOS' ? (c.opera_sabados || c.seccion === 'SABADOS') : c.seccion === tab));

  // Estado efectivo de un cliente hoy (los fijos sin estado cuentan como amarillo).
  const estEf = (c) => estadoEfectivo(c, registros[c.id]);

  function getGroups(list) {
    const groups = {}, order = [];
    list.forEach(c => {
      const reg = registros[c.id];
      const chs = reg?.choferes?.length ? reg.choferes : ['A coordinar'];
      chs.forEach(ch => {
        if (!groups[ch]) { groups[ch] = []; order.push(ch); }
        if (!groups[ch].find(x => x.id === c.id)) groups[ch].push(c);
      });
    });
    const uniq = [...new Set(order)].filter(c => c !== 'A coordinar').sort((a,b) => a.localeCompare(b, 'es'));
    return { groups, order: ['A coordinar', ...uniq].filter(c => groups[c]) };
  }

  function buildMsg(chofer) {
    // Solo clientes con colecta real: amarillo (Con envíos) o verde (Confirmado).
    // Quedan afuera blanco (Pendiente) y rojo (Sin envíos). Los fijos sin estado cuentan como amarillo.
    const rows = seccionClientes.filter(c => {
      const reg = registros[c.id];
      if (!reg?.choferes?.includes(chofer)) return false;
      const estEf = (c.fija && (!reg.estado || reg.estado === 'blanco')) ? 'amarillo' : (reg.estado || 'blanco');
      return estEf === 'amarillo' || estEf === 'verde';
    });
    const d = new Date(fecha + 'T12:00:00');
    const fechaFmt = d.toLocaleDateString('es-AR', { weekday:'long', day:'numeric', month:'numeric' });
    let msg = `🚚 *Colectas ${tab} – ${fechaFmt}*\n\n`;
    rows.forEach(c => {
      msg += `• *${c.nombre}*`;
      const zona = registros[c.id]?.zona_barrio || c.zona_barrio;
      if (zona) msg += ` (${zona})`;
      const dir = registros[c.id]?.direccion || c.direccion;
      msg += `\n  📍 ${dir}`;
      const horaCli = c.horario || (c.hora_habitual ? `${c.hora_habitual}:00` : '');
      if (horaCli) msg += ` · ${horaCli}`;
      // Mismo orden que Pagos/Liquidaciones: precio del día > precio de ESTE chofer en el cliente > precio general
      const montoDia = registros[c.id]?.monto ?? precioChofer(preciosChofer, c.id, chofer) ?? c.monto;
      if (montoDia) msg += ` · $${Number(montoDia).toLocaleString('es-AR')}`;
      msg += '\n';
    });
    msg += '\n✅ Confirmá cuando llegues a cada local.';
    return msg;
  }

  function copyMsg(chofer) {
    const msg = buildMsg(chofer);
    navigator.clipboard.writeText(msg).then(() => {
      setCopiedChofer(chofer);
      setTimeout(() => setCopiedChofer(null), 2000);
    });
  }

  // Confirma (pasa a verde) todas las colectas CON ENVÍOS (amarillo) de un cadete.
  // Respeta divididas: suma este chofer a confirmado_por y solo pone verde si ya confirmaron todos.
  function confirmarTodos(chofer) {
    seccionClientes.forEach(c => {
      const reg = registros[c.id];
      const chs = reg?.choferes?.length ? reg.choferes : ['A coordinar'];
      if (!chs.includes(chofer)) return;
      const estEf = (c.fija && (!reg?.estado || reg.estado === 'blanco')) ? 'amarillo' : (reg?.estado || 'blanco');
      // Solo las que el cliente confirmó (amarillo). Blanco = no respondió el link / nadie lo marcó:
      // NO se confirma; si después dice que sí pasa a amarillo y el botón vuelve a aparecer para ese.
      if (estEf !== 'amarillo') return;
      const confirmadoPor = reg?.confirmado_por || [];
      const isDividida = chs.length > 1 && !chs.every(x => x === 'A coordinar');
      if (isDividida) {
        if (confirmadoPor.includes(chofer)) return;
        const nuevos = [...confirmadoPor, chofer];
        const activos = chs.filter(x => x !== 'A coordinar');
        const todosOk = activos.length > 0 && activos.every(x => nuevos.includes(x));
        updateRegistro(c.id, { confirmado_por: nuevos, estado: todosOk ? 'verde' : 'amarillo' });
      } else {
        updateRegistro(c.id, { estado: 'verde' });
      }
    });
  }

  // Pasa TODAS las colectas del día de un chofer a otro (en la pestaña actual). Reemplaza el nombre en
  // choferes y en confirmado_por, sin duplicar; el estado no cambia. Como la precarga copia el último día,
  // mañana quedan precargadas al nuevo chofer (si el original vuelve, se pasan de nuevo con el mismo menú).
  function pasarColectas(de, a) {
    if (!de || !a || de === a) return 0;
    let n = 0;
    seccionClientes.forEach(c => {
      const reg = registros[c.id];
      const chs = reg?.choferes?.length ? reg.choferes : ['A coordinar'];
      if (!chs.includes(de)) return;
      const nuevos = [...new Set(chs.map(x => x === de ? a : x))];
      const conf = [...new Set((reg?.confirmado_por || []).map(x => x === de ? a : x))];
      updateRegistro(c.id, { choferes: nuevos, confirmado_por: conf });
      n++;
    });
    return n;
  }
  // 💡 Ayuda del selector: hasta 3 choferes para una colecta, por historial (quién la hizo antes),
  // cercanía (quién ya pasa cerca ese día) y carga (cuántas lleva ese día). Se calcula al pedirla.
  async function sugerirChoferes(c) {
    const asignados = new Set(registros[c.id]?.choferes || []);
    const valido = ch => ch && ch !== 'A coordinar' && !asignados.has(ch);
    const carga = {}, cerca = {};
    const km = (a, b) => {
      const dy = (a.lat - b.lat) * 111, dx = (a.lng - b.lng) * 111 * Math.cos(a.lat * Math.PI / 180);
      return Math.sqrt(dx * dx + dy * dy);
    };
    const porId = {}; clientes.forEach(x => { porId[x.id] = x; });
    Object.entries(registros).forEach(([cid, r]) => {
      if (Number(cid) === Number(c.id) || String(cid) === String(c.id)) return;
      const cli = porId[cid];
      if (!cli || estadoEfectivo(cli, r) === 'rojo') return;
      (r.choferes || []).forEach(ch => {
        if (!ch || ch === 'A coordinar') return;
        carga[ch] = (carga[ch] || 0) + 1;
        if (c.lat != null && cli.lat != null) {
          const d = km(c, cli);
          if (cerca[ch] == null || d < cerca[ch]) cerca[ch] = d;
        }
      });
    });
    const hist = {}, ult = {};
    try {
      const prev = await sbFetch(`colectas_registros?select=fecha,choferes,estado&cliente_id=eq.${c.id}&fecha=lt.${fecha}&order=fecha.desc&limit=300`);
      prev.forEach(r => {
        if (r.estado === 'rojo') return;
        (r.choferes || []).forEach(ch => {
          if (!ch || ch === 'A coordinar') return;
          hist[ch] = (hist[ch] || 0) + 1;
          if (!ult[ch]) ult[ch] = r.fecha;
        });
      });
    } catch (_) {}
    const ddmm = f => `${f.slice(8, 10)}/${f.slice(5, 7)}`;
    const motivo = ch => [
      hist[ch] ? `la hizo ${hist[ch]} ${hist[ch] === 1 ? 'vez' : 'veces'} · última ${ddmm(ult[ch])}` : null,
      cerca[ch] != null && cerca[ch] <= 3 ? `pasa a ${cerca[ch] < 1 ? Math.round(cerca[ch] * 1000) + ' m' : cerca[ch].toFixed(1).replace('.', ',') + ' km'}` : null,
      `lleva ${carga[ch] || 0} hoy`,
    ].filter(Boolean).join(' · ');
    const porHist = Object.keys(hist).filter(valido).sort((a, b) => hist[b] - hist[a]);
    const porCerca = Object.keys(cerca).filter(ch => valido(ch) && cerca[ch] <= 3).sort((a, b) => cerca[a] - cerca[b]);
    const out = [];
    porHist.slice(0, 2).forEach(ch => out.push(ch));
    porCerca.forEach(ch => { if (out.length < 3 && !out.includes(ch)) out.push(ch); });
    porHist.slice(2).forEach(ch => { if (out.length < 3 && !out.includes(ch)) out.push(ch); });
    return out.map(ch => ({ ch, motivo: motivo(ch) }));
  }
  const abrirMenuChofer = (e, chofer) => {
    const r = e.currentTarget.getBoundingClientRect();
    setMenuChofer(m => m && m.chofer === chofer ? null : { chofer, x: r.right, y: r.bottom + 6, paso: 'menu', q: '', a: null });
  };

  const inpSt = {
    padding:'7px 10px', fontSize:12, border:`1px solid ${BRAND.border}`,
    borderRadius:10, background:BRAND.faint, color:BRAND.white, outline:'none',
  };

  // ── ZONA RENDER ──
  function renderZona() {
    if (loading) return <div style={{ color:BRAND.muted, padding:'3rem', textAlign:'center' }}>Cargando...</div>;

    if (!seccionClientes.length) return (
      <div style={{ color:BRAND.muted, padding:'3rem', textAlign:'center' }}>
        <div style={{ fontSize:32, marginBottom:8 }}>📦</div>
        <div>No hay clientes activos en {tab}.</div>
        <button onClick={() => setNavView('clientes')}
          style={{ marginTop:12, padding:'6px 16px', borderRadius:10, border:`1px solid ${BRAND.teal}`, background:'transparent', color:BRAND.teal, cursor:'pointer', fontSize:13 }}>
          Ir a Clientes →
        </button>
      </div>
    );

    const norm = t => String(t||'').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'');
    const clientesFiltrados = seccionClientes.filter(c => {
      const reg = registros[c.id];
      const estEf = (c.fija && (!reg?.estado || reg.estado === 'blanco')) ? 'amarillo' : (reg?.estado || 'blanco');
      // 'sinlink' = el bot les mandó el link y no respondieron (lo que antes iba como nota a la Pizarra)
      if (filtroEstado === 'sinlink') { if (!(c.bot_habilitado && !c.fija && estEf === 'blanco')) return false; }
      else if (filtroEstado && estEf !== filtroEstado) return false;
      if (busqueda.trim()) {
        const q = norm(busqueda);
        if (!norm(c.nombre).includes(q) && !(reg?.choferes||[]).some(ch => norm(ch).includes(q))) return false;
      }
      return true;
    });
    const { groups, order } = getGroups(clientesFiltrados);
    const sinAsignar = (getGroups(seccionClientes).groups['A coordinar'] || []).filter(c => {
      const reg = registros[c.id];
      const estEf = (c.fija && (!reg?.estado || reg.estado === 'blanco')) ? 'amarillo' : (reg?.estado || 'blanco');
      return estEf !== 'rojo'; // los cancelados / sin envíos no cuentan como "sin asignar"
    }).length;

    // Conteo de estados
    const conteoEstados = seccionClientes.reduce((acc, c) => {
      const _e = registros[c.id]?.estado;
      const est = (c.fija && (!_e || _e === 'blanco')) ? 'amarillo' : (_e || 'blanco');
      acc[est] = (acc[est] || 0) + 1;
      return acc;
    }, {});

    // Pestaña Sábados: bloques por zona real, de norte a sur (Sábados es un día, no una zona)
    const ZONAS_SAB = [
      { id:'NOROESTE', label:'Noroeste', color:'#C4A3F7' },
      { id:'CABA', label:'CABA', color:'#6CB4F5' },
      { id:'SUR', label:'Sur', color:'#F2A65A' },
      { id:'SIN', label:'Sin zona', color:'rgba(255,255,255,0.35)' },
    ];
    const zonaSab = c => (c.seccion === 'SABADOS' ? c.zona_sabado : c.seccion) || 'SIN';
    // Tabla agrupada por chofer (se reutiliza por zona en la pestaña Sábados)
    const tablaDe = (groups, order) => {
      // La columna Vehículo solo aparece si alguna colecta de esta tabla tiene vehículo cargado.
      const conVehiculo = order.some(ch => (groups[ch] || []).some(c => VEHICULOS[c.vehiculo]));
      const nCols = conVehiculo ? 8 : 7;
      return (
        <div style={{ overflowX:'auto', borderRadius:10, border:`1px solid ${BRAND.border}`, background:'rgba(255,255,255,0.025)' }}>
          <table style={{ width:'100%', borderCollapse:'collapse', minWidth:580, pointerEvents: soloLectura ? 'none' : undefined }}>
            <thead>
              <tr style={{ background:'rgba(255,255,255,0.045)' }}>
                {['','Cliente','Chofer(es)','Dirección','Zona', ...(conVehiculo ? ['Vehículo'] : []),'Hora','Monto'].map((h,i) => (
                  <th key={i} style={{ ...thSt, width:i===0?36:undefined }}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {order.map(chofer => {
                const isWarn = chofer === 'A coordinar';
                const rows = groups[chofer];
                // Único cambio (28/07): las canceladas del grupo se pliegan en "▸ N sin envíos".
                // Con filtro o búsqueda activa NO se pliega nada (para poder verlas/des-cancelarlas planas).
                const compactar = !filtroEstado && !busqueda;
                const rojas = compactar ? rows.filter(c => estEf(c) === 'rojo') : [];
                const activasRows = compactar ? rows.filter(c => estEf(c) !== 'rojo') : rows;
                const amarillosConf = isWarn ? 0 : seccionClientes.filter(c => {
                  const reg = registros[c.id];
                  const chs = reg?.choferes?.length ? reg.choferes : ['A coordinar'];
                  if (!chs.includes(chofer)) return false;
                  const estEf = (c.fija && (!reg?.estado || reg.estado === 'blanco')) ? 'amarillo' : (reg?.estado || 'blanco');
                  if (estEf !== 'amarillo') return false; // blanco (sin responder), rojo y verde no cuentan
                  const isDiv = chs.length > 1 && !chs.every(x => x === 'A coordinar');
                  return !(isDiv && (reg?.confirmado_por || []).includes(chofer));
                }).length;
                // Blancas del grupo = clientes que todavía no confirmaron (ni por link ni a mano).
                const blancasGrupo = isWarn ? 0 : rows.filter(c => estEf(c) === 'blanco').length;
                const isActive = hoverChofer === chofer || copiedChofer === chofer;
                return (
                  <React.Fragment key={chofer}>
                    {/* Group header */}
                    <tr onMouseEnter={() => setHoverChofer(chofer)} onMouseLeave={() => setHoverChofer(null)}
                      style={{ background: isActive ? 'rgba(58,143,212,0.14)' : (isWarn ? 'rgba(245,192,68,0.06)' : 'rgba(255,255,255,0.02)'), transition:'background 0.15s' }}>
                      <td colSpan={nCols} style={{ padding:'6px 14px', borderBottom:`1px solid ${BRAND.border}`, borderLeft: isWarn ? '3px solid #F5C044' : `3px solid ${amarillosConf === 0 ? BRAND.teal : '#4A9EFF'}` }}>
                        <div style={{ display:'flex', alignItems:'center', justifyContent:'space-between' }}>
                          <span>
                            <span style={{ fontSize:13, fontWeight:500, color:isWarn?'#F5C044':'rgba(255,255,255,0.85)' }}>
                              {isWarn && <i className="ti ti-alert-triangle" aria-hidden="true" style={{ marginRight:4, verticalAlign:'-2px' }} />}{chofer}
                            </span>
                            <span style={{ fontSize:12, color:isWarn?'rgba(245,192,68,0.7)':BRAND.teal, marginLeft:6 }}>
                              {/* Solo las activas: las "sin envíos" se cuentan aparte en su pliegue (así coincide con "N sin asignar") */}
                              {rows.filter(c => estEf(c) !== 'rojo').length}
                            </span>
                          </span>
                          {!isWarn && (
                            <div style={{ display:'flex', alignItems:'center', gap:8 }}>
                              {amarillosConf > 0 && (
                                <button onClick={() => confirmarTodos(chofer)} title={`Confirmar las ${amarillosConf} colectas con envíos de ${chofer} (pasan a verde)${blancasGrupo ? `; las ${blancasGrupo} sin confirmar quedan en blanco` : ''}`}
                                  style={{ display:'flex', alignItems:'center', gap:4, height:28, padding:'0 10px', borderRadius:10, border:'1px solid rgba(46,230,182,0.5)', color:'#2EE6B6', background:'rgba(46,230,182,0.1)', fontSize:12, fontWeight:600, cursor:'pointer', whiteSpace:'nowrap' }}>
                                  {blancasGrupo > 0 ? `✓ Confirmar ${amarillosConf}` : '✓ Todos'}
                                </button>
                              )}
                            <div style={{ position:'relative', display:'inline-block' }}>
                              <button
                                onClick={() => copyMsg(chofer)}
                                onMouseEnter={e => { const t = e.currentTarget.nextSibling; if(t) t.style.opacity='1'; }}
                                onMouseLeave={e => { const t = e.currentTarget.nextSibling; if(t) t.style.opacity='0'; }}
                                style={{ display:'flex', alignItems:'center', justifyContent:'center', width:28, height:28, borderRadius:10, border:`1px solid ${copiedChofer===chofer?'#2EE6B6':'rgba(46,230,182,0.5)'}`, color:'#2EE6B6', background:copiedChofer===chofer?'rgba(46,230,182,0.2)':'rgba(46,230,182,0.1)', fontSize:14, cursor:'pointer', transition:'all 0.2s' }}>
                                {copiedChofer===chofer ? <i className="ti ti-check" aria-hidden="true" /> : <i className="ti ti-brand-whatsapp" aria-hidden="true" style={{ fontSize:16 }} />}
                              </button>
                              <div style={{ opacity:0, transition:'opacity 0.15s', position:'absolute', bottom:'calc(100% + 6px)', right:0, whiteSpace:'nowrap', background:'#1a2e3a', color:'#2EE6B6', fontSize:11, fontWeight:600, padding:'4px 8px', borderRadius:6, border:'1px solid rgba(46,230,182,0.3)', pointerEvents:'none', zIndex:400 }}>
                                Copiar {chofer}
                              </div>
                            </div>
                            <button onClick={e => abrirMenuChofer(e, chofer)} aria-label={`Más opciones de ${chofer}`} title="Más opciones"
                              style={{ display:'flex', alignItems:'center', justifyContent:'center', width:28, height:28, borderRadius:10, border:`1px solid ${menuChofer?.chofer === chofer ? 'rgba(255,255,255,0.18)' : 'transparent'}`, background: menuChofer?.chofer === chofer ? 'rgba(255,255,255,0.08)' : 'none', color: menuChofer?.chofer === chofer ? '#fff' : 'rgba(255,255,255,0.45)', fontSize:18, lineHeight:1, cursor:'pointer', padding:0 }}>
                              ⋮
                            </button>
                            </div>
                          )}
                        </div>
                      </td>
                    </tr>
                    {/* Data rows */}
                    {(() => { const renderRow = (c) => {
                      const reg = registros[c.id] || { choferes:['A coordinar'], estado:'blanco', confirmado_por:[] };
                      const chs = reg.choferes?.length ? reg.choferes : ['A coordinar'];
                      const estado = (c.fija && (!reg.estado || reg.estado === 'blanco')) ? 'amarillo' : (reg.estado || 'blanco');
                      const confirmadoPor = reg.confirmado_por || [];
                      const unassigned = chs.every(x => x === 'A coordinar');
                      const isDividida = chs.length > 1 && !chs.every(x => x === 'A coordinar');

                      const ECOLOR  = { blanco:'transparent', amarillo:'#F5C044', rojo:'#E8615F', verde:'#2EE6B6' };
                      const EBORDER = { blanco:'rgba(255,255,255,0.2)', amarillo:'#F5C044', rojo:'#E8615F', verde:'#2EE6B6' };
                      const EICON   = { blanco:'', amarillo:'', rojo:'✕', verde:'✓' };

                      // Para divididas: el círculo muestra el estado del chofer de ESTA sección
                      const esteChoferActivo = isDividida && chofer !== 'A coordinar';
                      const esteChoferConfirmado = esteChoferActivo && confirmadoPor.includes(chofer);
                      const circleEstado = esteChoferActivo
                        ? (esteChoferConfirmado ? 'verde' : estado === 'rojo' ? 'rojo' : estado === 'blanco' ? 'blanco' : 'amarillo')
                        : estado;

                      // Opción A (2026-07-28): sin lavados de color en las filas — semitransparentes sobre fondo oscuro
                      // se ensuciaban (rojo→bordó, amarillo→verdoso). El estado vive en el círculo; fondo gris parejo.
                      const rowBg = 'transparent';

                      const handleCircleClick = () => {
                        if (esteChoferActivo) {
                          // Dividida: click confirma/desconfirma solo este chofer
                          const nuevos = esteChoferConfirmado
                            ? confirmadoPor.filter(x => x !== chofer)
                            : [...confirmadoPor, chofer];
                          const activos = chs.filter(x => x !== 'A coordinar');
                          const todosOk = activos.length > 0 && activos.every(c2 => nuevos.includes(c2));
                          let nuevoEstado = estado;
                          if (todosOk) nuevoEstado = 'verde';
                          else if (estado === 'verde') nuevoEstado = 'amarillo';
                          else if (estado === 'blanco') nuevoEstado = 'amarillo';
                          updateRegistro(c.id, { confirmado_por: nuevos, estado: nuevoEstado });
                        } else {
                          // Normal / unassigned: ciclo de estado
                          const ciclo = unassigned
                            ? { blanco:'amarillo', amarillo:'rojo', rojo:'blanco', verde:'blanco' }
                            : { blanco:'amarillo', amarillo:'verde', verde:'rojo', rojo:'blanco' };
                          const nextEstado = ciclo[estado] || 'blanco';
                          // Al cancelar (rojo) también se limpia la confirmación: una colecta
                          // confirmada y después cancelada no debe quedar "confirmada" para pagos.
                          updateRegistro(c.id, { estado: nextEstado, ...(nextEstado === 'blanco' || nextEstado === 'rojo' ? { confirmado_por: [] } : {}) });
                        }
                      };

                      return (
                        <tr key={c.id}
                          onMouseEnter={() => setHoverChofer(chofer)} onMouseLeave={() => setHoverChofer(null)}
                          style={{ background: isActive ? 'rgba(58,143,212,0.10)' : rowBg, borderBottom:`1px solid ${BRAND.border}`, transition:'background 0.15s' }}>
                          {/* Estado */}
                          <td style={{ padding:'8px 8px 8px 10px', width:36 }}>
                            <button
                              onClick={handleCircleClick}
                              title={esteChoferActivo ? `Confirmar ${chofer} (independiente)` : unassigned ? 'blanco → amarillo → cancelado' : 'blanco → amarillo → verde → cancelado'}
                              style={{ width:24, height:24, borderRadius:'50%', border:`2px solid ${EBORDER[circleEstado]}`, background:ECOLOR[circleEstado], cursor:'pointer', color:circleEstado==='verde'?'#0d1b2a':'#fff', fontWeight:700, fontSize:12, display:'flex', alignItems:'center', justifyContent:'center', flexShrink:0 }}>
                              {EICON[circleEstado]}
                            </button>
                          </td>
                          {/* Nombre */}
                          <td style={{ padding:'8px 8px', fontWeight:500, fontSize:13, textDecoration:estado==='rojo'?'line-through':'none', color:estado==='rojo'?BRAND.muted:undefined }}>
                            {c.nombre}
                            {isDividida && (
                              <span style={{ marginLeft:6, fontSize:10, padding:'1px 6px', borderRadius:10, background:'rgba(245,192,68,0.15)', color:'#F5C044' }}>dividida</span>
                            )}
                            {(() => {
                              const cartel = cartelVacaciones(vacaciones, c, fecha, reg) || cartelOpera(operan, c.id, reg);
                              return cartel && (
                                <span title={cartel.title} style={{ marginLeft:6, fontSize:10, fontWeight:600, padding:'1px 6px', borderRadius:10, whiteSpace:'nowrap', display:'inline-block', background:cartel.bg, color:cartel.color }}>
                                  {cartel.texto}
                                </span>
                              );
                            })()}
                            {reg.link_respuesta && (() => {
                              const hora = reg.link_at ? new Date(reg.link_at).toLocaleTimeString('es-AR', { hour:'2-digit', minute:'2-digit', timeZone:'America/Argentina/Buenos_Aires' }) : '';
                              const si = reg.link_respuesta === 'si';
                              return (
                                <span title={`El cliente respondió por el link${hora ? ' a las ' + hora : ''}${reg.link_bultos ? ' · ~' + reg.link_bultos + ' paquetes' : ''}`}
                                  style={{ marginLeft:6, fontSize:10, padding:'1px 6px', borderRadius:10, whiteSpace:'nowrap', textDecoration:'none', display:'inline-block', background: si ? 'rgba(46,230,182,0.12)' : 'rgba(232,97,95,0.12)', color: si ? '#2EE6B6' : '#E8615F' }}>
                                  <i className="ti ti-link" aria-hidden="true" style={{ verticalAlign:'-1px' }} /> {si ? 'Sí' : 'Hoy no'} {hora}{si && reg.link_bultos ? ` · ${reg.link_bultos}` : ''}
                                </span>
                              );
                            })()}
                          </td>
                          {/* Choferes */}
                          <td style={{ padding:'8px 8px', minWidth:160 }}>
                            <div style={{ display:'flex', flexDirection:'column', gap:4 }}>
                              {estado === 'rojo' ? (
                                <span style={{ fontSize:11, color:BRAND.muted, fontStyle:'italic' }}>Cancelada</span>
                              ) : (
                              <ChoferPicker
                                chs={chs}
                                choferesList={choferesFull}
                                onUpdate={updates => updateRegistro(c.id, updates)}
                                hideChips={!isDividida && chofer !== 'A coordinar'}
                                sugerir={() => sugerirChoferes(c)}
                              />
                              )}
                            </div>
                          </td>
                          {/* Dirección — click para poner una dirección puntual de hoy (la fija no se toca) */}
                          <td style={{ padding:'8px 8px', fontSize:12, color:BRAND.muted, maxWidth:210 }}>
                            {dirEdit?.id === c.id ? (
                              <input autoFocus value={dirEdit.valor}
                                onChange={ev => setDirEdit({ id:c.id, valor:ev.target.value })}
                                onKeyDown={ev => { if (ev.key==='Enter') ev.currentTarget.blur(); if (ev.key==='Escape') setDirEdit(null); }}
                                onBlur={() => { const v = dirEdit.valor.trim(); updateRegistro(c.id, { direccion: (v==='' || v===c.direccion) ? null : v }); setDirEdit(null); }}
                                style={{ width:200, background:'#14171c', border:'1px solid #2EE6B6', borderRadius:6, color:'#fff', fontSize:12, padding:'3px 6px' }} />
                            ) : (
                              <span onClick={() => setDirEdit({ id:c.id, valor: reg.direccion || c.direccion || '' })}
                                title={reg.direccion ? `Dirección de hoy · la fija es: ${c.direccion}` : 'Click para una dirección puntual de hoy'}
                                style={{ cursor:'pointer', display:'inline-flex', alignItems:'center', gap:5, maxWidth:210, color: reg.direccion ? '#F5C044' : undefined }}>
                                <span style={{ overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>{reg.direccion ? '📍 ' : ''}{reg.direccion || c.direccion}</span>
                                {reg.direccion
                                  ? <button onClick={ev => { ev.stopPropagation(); updateRegistro(c.id, { direccion: null }); }} title="Volver a la dirección fija" style={{ border:'none', background:'none', color:BRAND.muted, cursor:'pointer', fontSize:13, padding:0, flexShrink:0 }}>↩</button>
                                  : <i className="ti ti-pencil" style={{ fontSize:12, color:"rgba(255,255,255,0.35)", flexShrink:0 }} />}
                              </span>
                            )}
                          </td>
                          {/* Zona — editable por día (override) */}
                          <td style={{ padding:'8px 8px', maxWidth:150 }}>
                            {zonaEdit?.id === c.id ? (
                              <input autoFocus value={zonaEdit.valor}
                                onChange={ev => setZonaEdit({ id:c.id, valor:ev.target.value })}
                                onKeyDown={ev => { if (ev.key==='Enter') ev.currentTarget.blur(); if (ev.key==='Escape') setZonaEdit(null); }}
                                onBlur={() => { const v = zonaEdit.valor.trim(); updateRegistro(c.id, { zona_barrio: (v==='' || v===(c.zona_barrio||'')) ? null : v }); setZonaEdit(null); }}
                                style={{ width:120, background:'#14171c', border:'1px solid #2EE6B6', borderRadius:6, color:'#fff', fontSize:12, padding:'3px 6px' }} />
                            ) : (
                              <span onClick={() => setZonaEdit({ id:c.id, valor: reg.zona_barrio || c.zona_barrio || '' })}
                                title={reg.zona_barrio ? `Zona de hoy · la fija es: ${c.zona_barrio||'—'}` : 'Click para una zona puntual de hoy'}
                                style={{ cursor:'pointer', display:'inline-flex', alignItems:'center', gap:5 }}>
                                {(reg.zona_barrio || c.zona_barrio)
                                  ? <span style={{ fontSize:11, padding:'2px 8px', borderRadius:20, textTransform:'capitalize', background: reg.zona_barrio ? 'rgba(245,192,68,0.15)' : 'rgba(74,158,255,0.15)', color: reg.zona_barrio ? '#F5C044' : '#4A9EFF' }}>{String(reg.zona_barrio || c.zona_barrio).toLowerCase()}</span>
                                  : <span style={{ fontSize:11, color:BRAND.muted }}>+ zona</span>}
                                {reg.zona_barrio
                                  ? <button onClick={ev => { ev.stopPropagation(); updateRegistro(c.id, { zona_barrio: null }); }} title="Volver a la zona fija" style={{ border:'none', background:'none', color:BRAND.muted, cursor:'pointer', fontSize:13, padding:0 }}>↩</button>
                                  : <i className="ti ti-pencil" style={{ fontSize:11, color:"rgba(255,255,255,0.3)" }} />}
                              </span>
                            )}
                          </td>
                          {/* Vehículo — columna propia entre Zona y Hora. Antes era un emoji de color
                              pegado al nombre y competía con lo que uno busca al barrer la lista. Va en
                              gris: es un dato secundario, no una alerta. */}
                          {conVehiculo && <td style={{ padding:'8px 8px', whiteSpace:'nowrap' }}>
                            {VEHICULOS[c.vehiculo]
                              ? <span title={`Vehículo: ${VEHICULOS[c.vehiculo].label}`}
                                  style={{ fontSize:11, padding:'2px 8px', borderRadius:20, border:'1px solid rgba(255,255,255,0.14)', background:'rgba(255,255,255,0.05)', color:'rgba(255,255,255,0.55)' }}>
                                  {VEHICULOS[c.vehiculo].label.toLowerCase()}
                                </span>
                              : <span style={{ fontSize:12, color:'rgba(255,255,255,0.18)' }}>—</span>}
                          </td>}

                          {/* Hora — horario configurado del cliente (se edita en Clientes) */}
                          <td style={{ padding:'8px 8px', whiteSpace:'nowrap', fontSize:12, color:(c.horario || c.hora_habitual) ? 'rgba(255,255,255,0.75)' : BRAND.muted }}>
                            {c.horario || (c.hora_habitual ? `${c.hora_habitual}:00` : '—')}
                          </td>
                          {/* Monto — click para editar el precio del día (default: monto del cliente) */}
                          <td style={{ padding:'8px 10px 8px 8px', fontWeight:500, fontSize:13, whiteSpace:'nowrap', color:estado==='rojo'?BRAND.muted:undefined }}>
                            {montoEdit?.id === c.id ? (
                              <input autoFocus type="number" className="monto-edit" value={montoEdit.valor}
                                onChange={e => setMontoEdit({ id:c.id, valor:e.target.value })}
                                onKeyDown={e => { if (e.key==='Enter') e.currentTarget.blur(); if (e.key==='Escape') setMontoEdit(null); }}
                                onBlur={() => { const v = montoEdit.valor==='' ? null : Number(montoEdit.valor); updateRegistro(c.id, { monto: (v===null || v===Number(c.monto||0)) ? null : v }); setMontoEdit(null); }}
                                style={{ width:80, background:'#14171c', border:'1px solid #2EE6B6', borderRadius:6, color:'#fff', fontSize:13, padding:'3px 6px' }} />
                            ) : (
                              <span onClick={() => setMontoEdit({ id:c.id, valor: (reg.monto ?? c.monto) ?? '' })}
                                title="Click para cambiar el precio de hoy (el predeterminado no se toca)"
                                style={{ cursor:'pointer', color: reg.monto!=null ? '#F5C044' : undefined, display:'inline-flex', alignItems:'center', gap:5 }}>
                                {(() => {
                                  if (reg.monto != null) return fmtMonto(reg.monto);
                                  const chs = [...new Set((reg.choferes || []).filter(x => x && x !== 'A coordinar'))];
                                  const vals = chs.map(ch => precioChofer(preciosChofer, c.id, ch) ?? c.monto);
                                  if (!vals.length || vals.every(v => v === vals[0])) return fmtMonto(vals.length ? vals[0] : c.monto);
                                  return vals.map(v => fmtMonto(v)).join(' / ');
                                })()}
                                <i className="ti ti-pencil" style={{ fontSize:12, color:"rgba(255,255,255,0.35)" }} />
                              </span>
                            )}
                          </td>
                        </tr>
                      );
                    };
                    return (
                      <>
                        {activasRows.map(renderRow)}
                        {compactar && rojas.length > 0 && (
                          <tr onClick={() => setRojasOpen(p => ({ ...p, [chofer]: !p[chofer] }))} style={{ cursor:'pointer' }}>
                            <td colSpan={nCols} style={{ padding:'7px 14px 7px 44px', fontSize:12, color:'rgba(255,255,255,0.5)', borderBottom:`1px solid ${BRAND.border}` }}>
                              <span style={{ color:'#E8615F', opacity:0.75, marginRight:7, fontSize:12 }}>{rojasOpen[chofer] ? '▾' : '▸'}</span>
                              {rojas.length} sin envíos{(() => { const n = rojas.filter(c => cartelVacaciones(vacaciones, c, fecha, registros[c.id])).length; return n ? ` · ${n} de vacaciones` : ''; })()}
                            </td>
                          </tr>
                        )}
                        {compactar && rojasOpen[chofer] && rojas.map(renderRow)}
                      </>
                    ); })()}
                  </React.Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      );
    };

    return (
      <>
        {tab !== 'SABADOS' && !esFutura && (() => { const dow = new Date(todayStr() + 'T12:00:00').getDay(); return (dow === 6 || dow === 0) && (
          <div style={{ display:'flex', alignItems:'center', gap:10, flexWrap:'wrap', padding:'10px 14px', marginBottom:14, borderRadius:10, background:'rgba(245,192,68,0.08)', border:'1px solid rgba(245,192,68,0.3)', color:'#F5C044', fontSize:13 }}>
            <span><i className="ti ti-calendar-event" aria-hidden="true" style={{ verticalAlign:'-2px', marginRight:4 }} />Hoy es {dow === 6 ? 'sábado' : 'domingo'}: acá ves cómo quedó la semana ({fecha.slice(8,10)}/{fecha.slice(5,7)}), solo para mirar. Las colectas de {dow === 6 ? 'hoy' : 'ayer'} están en Sábados.</span>
            <button onClick={() => cambiarTab('SABADOS')}
              style={{ marginLeft:'auto', padding:'4px 12px', borderRadius:10, border:'1px solid rgba(245,192,68,0.5)', background:'rgba(245,192,68,0.12)', color:'#F5C044', fontSize:12, fontWeight:600, cursor:'pointer' }}>
              Ir a Sábados →
            </button>
          </div>
        ); })()}
        {/* Notas de la pizarra cuyo día es la fecha vigente — resolvibles sin salir de Colectas */}
        <NotasHoy fecha={fecha} irAPizarra={irA ? () => irA('pizarra') : undefined} />
        {/* Toolbar */}
        <div style={{ display:'flex', alignItems:'center', gap:10, marginBottom:16, flexWrap:'wrap' }}>
          {/* Fecha como texto; el calendario abre los últimos días para MIRAR cómo quedaron (no editable) */}
          <div style={{ position:'relative', display:'flex', alignItems:'center', gap:6, fontSize:13, color:'rgba(255,255,255,0.8)', fontWeight:500, textTransform:'capitalize' }}>
            <button onClick={() => setCalAbierto(o => !o)} aria-label="Ver cómo quedó otro día" title="Ver cómo quedó otro día"
              style={{ width:28, height:28, display:'flex', alignItems:'center', justifyContent:'center', borderRadius:10, padding:0, cursor:'pointer', border:`1px solid ${calAbierto ? 'rgba(255,255,255,0.18)' : 'transparent'}`, background: calAbierto ? 'rgba(255,255,255,0.08)' : 'none', color: calAbierto ? '#fff' : BRAND.muted }}>
              <i className="ti ti-calendar" aria-hidden="true" style={{ fontSize:16 }} />
            </button>
            {`${new Date(fecha + 'T12:00:00').toLocaleDateString('es-AR', { weekday:'long' })} ${fecha.slice(8,10)}/${fecha.slice(5,7)}`}
            {calAbierto && (() => {
              const base = fechaVolver ?? fecha;
              const dias = [base];
              const d = new Date(base + 'T12:00:00');
              const esSabTab = tab === 'SABADOS';
              while (dias.length < (esSabTab ? 4 : 6)) {
                d.setDate(d.getDate() - (esSabTab ? 7 : 1));
                const w = d.getDay();
                if (!esSabTab && (w === 0 || w === 6)) continue;
                dias.push(d.toISOString().slice(0, 10));
              }
              dias.reverse();
              if (diaSiguiente && diaSiguiente > base) dias.push(diaSiguiente);
              return (<>
                <div onClick={() => setCalAbierto(false)} style={{ position:'fixed', inset:0, zIndex:299 }} />
                <div style={{ position:'absolute', top:'calc(100% + 6px)', left:0, zIndex:300, background:'#0E1E38', border:'1px solid rgba(255,255,255,0.12)', borderRadius:14, padding:10, boxShadow:'0 12px 30px rgba(0,0,0,0.45)', textTransform:'none' }}>
                  <div style={{ fontSize:11, color:BRAND.muted, letterSpacing:'0.04em', marginBottom:8 }}>{diaSiguiente && diaSiguiente > base ? 'VER CÓMO QUEDÓ… O CARGAR MAÑANA' : 'VER CÓMO QUEDÓ…'}</div>
                  <div style={{ display:'flex', gap:6 }}>
                    {dias.map(f => {
                      const esBase = f === base, esSel = f === fecha && !esBase, esSig = f === diaSiguiente;
                      return (
                        <button key={f} onClick={() => verDia(f)} title={esSig ? 'Cargar el día siguiente (editable)' : esBase ? undefined : 'Solo para mirar'}
                          style={{ width:44, padding:'6px 0', borderRadius:10, cursor:'pointer', fontFamily:'inherit', fontSize:11, lineHeight:1.3,
                            border:`1px solid ${esBase ? 'rgba(46,230,182,0.5)' : esSig ? 'rgba(245,192,68,0.55)' : esSel ? 'rgba(74,158,255,0.5)' : 'rgba(255,255,255,0.1)'}`,
                            background: esSig && esSel ? 'rgba(245,192,68,0.15)' : esSel ? 'rgba(74,158,255,0.15)' : 'none', color: esBase ? '#5CF2C4' : esSig ? '#F5C044' : esSel ? '#8EC5FF' : BRAND.white }}>
                          {new Date(f + 'T12:00:00').toLocaleDateString('es-AR', { weekday:'short' }).replace('.', '')}
                          <b style={{ display:'block', fontSize:14, fontWeight:600 }}>{f.slice(8,10)}</b>
                          {esSig && <i className="ti ti-pencil" aria-hidden="true" style={{ fontSize:11 }} />}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </>);
            })()}
          </div>
          <div style={{ position:'relative' }}>
            <i className="ti ti-search" aria-hidden="true" style={{ position:'absolute', left:9, top:'50%', transform:'translateY(-50%)', fontSize:14, color:BRAND.muted, pointerEvents:'none' }} />
            <input value={busqueda} onChange={e => setBusqueda(e.target.value)}
              onKeyDown={e => { if (e.key==='Escape') setBusqueda(''); }}
              placeholder="Buscar cliente o chofer..."
              style={{ ...inpSt, padding:'5px 10px 5px 28px', width:200 }} />
          </div>
          {busqueda && (
            <button onClick={() => setBusqueda('')} title="Limpiar búsqueda"
              style={{ border:'none', background:'none', color:BRAND.muted, cursor:'pointer', fontSize:14, padding:2 }}>✕</button>
          )}
          {sinAsignar > 0 && (
            <div style={{ padding:'3px 12px', borderRadius:20, background:'rgba(245,192,68,0.12)', border:'1px solid rgba(245,192,68,0.3)', color:'#F5C044', fontSize:12, fontWeight:600 }}>
              <i className="ti ti-alert-triangle" aria-hidden="true" style={{ verticalAlign:'-2px' }} /> {sinAsignar} sin asignar
            </div>
          )}
          {SECCIONES_BOT.includes(tab) && !soloLectura && (() => { const preg = seccionClientes.filter(c => !c.fija); const on = preg.filter(c => c.bot_habilitado).length;
            const caido = botEstado && (botEstado.ok === false || botEstado.aviso);
            const col = caido ? '#E8615F' : '#2EE6B6';
            return (
            <button onClick={() => setBotPanel(true)} title={caido ? (botEstado.aviso || 'El bot de WhatsApp no da señal') : 'Configurar el bot que manda el link de confirmación a las 9'}
              style={{ padding:'4px 12px', borderRadius:20, border:`1px solid ${caido ? 'rgba(232,97,95,0.5)' : 'rgba(46,230,182,0.4)'}`, background: caido ? 'rgba(232,97,95,0.10)' : 'rgba(46,230,182,0.08)', color: col, fontSize:12, fontWeight:600, cursor:'pointer' }}>
              <i className={`ti ${caido ? 'ti-alert-triangle' : 'ti-link'}`} aria-hidden="true" style={{ verticalAlign:'-2px' }} /> {caido ? (botEstado.pide_qr ? 'Bot pide QR' : `Bot sin señal${botEstado.ultimo_sync ? ' desde ' + horaSync(botEstado.ultimo_sync) : ''}`) : `Bot de confirmación ${on}/${preg.length}`}
            </button>
          ); })()}
          {botPanel && (
            <ColectasBot
              clientes={clientes.filter(c => c.activo && c.seccion === tab)}
              seccion={tab}
              onClienteActualizado={upd => setClientes(prev => prev.map(c => c.id === upd.id ? { ...c, ...upd } : c))}
              estado={botEstado}
              onClose={() => setBotPanel(false)}
            />
          )}
          <div style={{ marginLeft:'auto', fontSize:12, color: saveStatus==='error'?'#E8615F':saveStatus==='saving'?BRAND.muted:'#2EE6B6' }}>
            {saveStatus==='saving' && 'Guardando...'}
            {saveStatus==='saved'  && '✓ Guardado'}
            {saveStatus==='error'  && '✗ Error al guardar'}
          </div>
        </div>

        {/* Conteo de estados */}
        {seccionClientes.length > 0 && (
          <div style={{ display:'flex', gap:8, marginBottom:12, flexWrap:'wrap' }}>
            {[
              { key:'verde',   label:'Confirmado', color:'#2EE6B6', bg:'rgba(46,230,182,0.1)',  border:'rgba(46,230,182,0.3)'  },
              { key:'amarillo',label:'Con envíos',  color:'#F5C044', bg:'rgba(245,192,68,0.1)', border:'rgba(245,192,68,0.3)'  },
              { key:'blanco',  label:'Pendiente',   color:BRAND.muted, bg:'rgba(255,255,255,0.04)', border:'rgba(255,255,255,0.12)' },
              { key:'rojo',    label:'Sin envíos',  color:'#E8615F', bg:'rgba(232,97,95,0.08)', border:'rgba(232,97,95,0.25)'  },
            ].map(({ key, label, color, bg, border }) => conteoEstados[key] ? (
              <div key={key} onClick={() => setFiltroEstado(filtroEstado === key ? null : key)}
                title={filtroEstado === key ? 'Quitar filtro' : `Ver solo ${label.toLowerCase()}`}
                style={{ display:'flex', alignItems:'center', gap:6, padding:'3px 10px', borderRadius:20, background:bg, border:`1px solid ${filtroEstado === key ? color : border}`, cursor:'pointer', userSelect:'none', opacity: filtroEstado && filtroEstado !== key ? 0.4 : 1, boxShadow: filtroEstado === key ? `0 0 0 1px ${color}` : 'none' }}>
                <span style={{ fontSize:11, fontWeight:700, color }}>{conteoEstados[key]}</span>
                <span style={{ fontSize:11, color }}>{label}</span>
                {filtroEstado === key && <span style={{ fontSize:10, color }}>✕</span>}
              </div>
            ) : null)}
            {(() => {
              // Clientes con el bot prendido que todavía no respondieron el link (se manda a las 9).
              // Reemplaza a la nota "No respondieron el link" que el barrido de las 11:30 dejaba en la Pizarra.
              if (!SECCIONES_BOT.includes(tab) || fecha !== todayStr() || minutosAR() < 9 * 60) return null;
              const sinLink = seccionClientes.filter(c => c.bot_habilitado && !c.fija && estEf(c) === 'blanco');
              if (!sinLink.length) return null;
              const on = filtroEstado === 'sinlink';
              return (<>
                <div onClick={() => setFiltroEstado(on ? null : 'sinlink')}
                  title={on ? 'Quitar filtro' : 'Ver solo los que no respondieron el link'}
                  style={{ display:'flex', alignItems:'center', gap:6, padding:'3px 10px', borderRadius:20, background:'rgba(255,255,255,0.04)', border:`1px solid ${on ? '#8EC5FF' : 'rgba(142,197,255,0.3)'}`, cursor:'pointer', userSelect:'none', opacity: filtroEstado && !on ? 0.4 : 1 }}>
                  <i className="ti ti-link" aria-hidden="true" style={{ fontSize:12, color:'#8EC5FF' }} />
                  <span style={{ fontSize:11, fontWeight:700, color:'#8EC5FF' }}>{sinLink.length}</span>
                  <span style={{ fontSize:11, color:'#8EC5FF' }}>no respondieron el link</span>
                  {on && <span style={{ fontSize:10, color:'#8EC5FF' }}>✕</span>}
                </div>
                {on && (
                  <button onClick={() => { try { navigator.clipboard.writeText(sinLink.map(c => c.nombre).join('\n')); } catch (e) {} }}
                    title="Copiar los nombres para preguntarles a mano"
                    style={{ padding:'3px 10px', borderRadius:20, border:'1px solid rgba(255,255,255,0.12)', background:'none', color:BRAND.muted, fontSize:11, cursor:'pointer', fontFamily:'inherit' }}>
                    Copiar nombres
                  </button>
                )}
              </>);
            })()}
          </div>
        )}

        {fechaVolver !== null && esFutura && (
          <div style={{ display:'flex', alignItems:'center', gap:8, flexWrap:'wrap', padding:'8px 12px', marginBottom:12, borderRadius:10, background:'rgba(245,192,68,0.1)', border:'1px solid rgba(245,192,68,0.45)', color:'#F5C044', fontSize:13 }}>
            <i className="ti ti-alert-triangle" aria-hidden="true" />
            <span><b>Estás cargando el {new Date(fecha + 'T12:00:00').toLocaleDateString('es-AR', { weekday:'long' })} {fecha.slice(8,10)}/{fecha.slice(5,7)}, no hoy.</b> Lo que cambies queda guardado para ese día.</span>
            <button onClick={() => verDia(fechaVolver)}
              style={{ marginLeft:'auto', padding:'4px 12px', borderRadius:10, border:'1px solid rgba(245,192,68,0.5)', background:'rgba(245,192,68,0.12)', color:'#F5C044', fontSize:12, fontWeight:600, cursor:'pointer', fontFamily:'inherit' }}>
              Volver a hoy
            </button>
          </div>
        )}
        {fechaVolver !== null && !esFutura && (
          <div style={{ display:'flex', alignItems:'center', gap:8, flexWrap:'wrap', padding:'8px 12px', marginBottom:12, borderRadius:10, background:'rgba(74,158,255,0.08)', border:'1px solid rgba(74,158,255,0.3)', color:'#8EC5FF', fontSize:13 }}>
            <i className="ti ti-lock" aria-hidden="true" />
            <span>Estás viendo el {new Date(fecha + 'T12:00:00').toLocaleDateString('es-AR', { weekday:'long' })} {fecha.slice(8,10)}/{fecha.slice(5,7)} · solo para mirar, no se puede editar</span>
            <button onClick={() => verDia(fechaVolver)}
              style={{ marginLeft:'auto', padding:'4px 12px', borderRadius:10, border:'1px solid rgba(74,158,255,0.5)', background:'rgba(74,158,255,0.12)', color:'#8EC5FF', fontSize:12, fontWeight:600, cursor:'pointer', fontFamily:'inherit' }}>
              Volver a hoy
            </button>
          </div>
        )}
        {/* Búsqueda B: si hay coincidencias en otras zonas de semana, avisar y permitir saltar (manteniendo la búsqueda) */}
        {busqueda.trim() && tab !== 'SABADOS' && (() => {
          const q = norm(busqueda);
          const ZN = { CABA:{ label:'CABA', color:'#6CB4F5' }, SUR:{ label:'Sur', color:'#F2A65A' }, NOROESTE:{ label:'Noroeste', color:'#C4A3F7' } };
          const otras = ['NOROESTE','CABA','SUR'].filter(z => z !== tab).map(z => ({ z, n: clientes.filter(c => c.activo && c.seccion === z && (
            norm(c.nombre).includes(q) || (registros[c.id]?.choferes || []).some(ch => norm(ch).includes(q))
          )).length })).filter(x => x.n > 0);
          if (!otras.length) return null;
          return (
            <div style={{ display:'flex', alignItems:'center', gap:8, flexWrap:'wrap', padding:'8px 12px', marginBottom:12, borderRadius:10, border:'1px dashed rgba(255,255,255,0.18)', fontSize:13, color:'rgba(255,255,255,0.8)' }}>
              <i className="ti ti-arrow-right" aria-hidden="true" style={{ color:BRAND.muted }} />
              <span>También hay</span>
              {otras.map((x, i) => (
                <React.Fragment key={x.z}>
                  {i > 0 && <span>{i === otras.length - 1 ? 'y' : ','}</span>}
                  <button onClick={() => cambiarTab(x.z)} title={`Ir a ${ZN[x.z].label} con esta búsqueda`}
                    style={{ border:'none', background:'none', padding:0, cursor:'pointer', fontSize:13, fontFamily:'inherit', color:ZN[x.z].color, fontWeight:600, textDecoration:'underline', textUnderlineOffset:3 }}>
                    {x.n} en {ZN[x.z].label}
                  </button>
                </React.Fragment>
              ))}
            </div>
          );
        })()}
        {/* Table */}
        {order.length === 0 && (filtroEstado || busqueda) ? (
          <div style={{ color:BRAND.muted, padding:'2.5rem', textAlign:'center', fontSize:13 }}>
            Sin resultados con el filtro actual.
            <button onClick={() => { setFiltroEstado(null); setBusqueda(''); }}
              style={{ marginLeft:8, padding:'3px 10px', borderRadius:10, border:`1px solid ${BRAND.teal}`, background:'transparent', color:BRAND.teal, cursor:'pointer', fontSize:12 }}>
              Limpiar filtros
            </button>
          </div>
        ) : (
        tab === 'SABADOS' ? (
          <div style={{ display:'flex', flexDirection:'column', gap:14 }}>
            {ZONAS_SAB.map(z => {
              const todos = seccionClientes.filter(c => zonaSab(c) === z.id);
              const visibles = clientesFiltrados.filter(c => zonaSab(c) === z.id);
              if (!visibles.length) return null;
              const conEnvios = todos.filter(c => estEf(c) !== 'rojo');
              const ok = conEnvios.filter(c => estEf(c) === 'verde').length;
              const pctZ = conEnvios.length ? Math.round(ok / conEnvios.length * 100) : 0;
              const cerrada = !!zonasSabCerradas[z.id];
              const { groups: gz, order: oz } = getGroups(visibles);
              return (
                <div key={z.id}>
                  <button onClick={() => setZonasSabCerradas(p => ({ ...p, [z.id]: !p[z.id] }))} aria-expanded={!cerrada}
                    style={{ width:'100%', display:'flex', alignItems:'center', gap:10, padding:'8px 4px', background:'none', border:'none', color:BRAND.white, cursor:'pointer', textAlign:'left', fontFamily:'inherit' }}>
                    <span style={{ display:'inline-block', fontSize:11, color:BRAND.muted, transform: cerrada ? 'rotate(-90deg)' : 'none', transition:'transform .15s' }}>▼</span>
                    <span style={{ width:10, height:10, borderRadius:'50%', background:z.color, flexShrink:0 }} />
                    <span style={{ fontSize:15, fontWeight:600 }}>{z.label}</span>
                    <span style={{ fontSize:12, color:BRAND.muted }}>{todos.length} cliente{todos.length === 1 ? '' : 's'}</span>
                    <span style={{ marginLeft:'auto', fontSize:12, color: conEnvios.length && ok === conEnvios.length ? BRAND.teal : BRAND.muted }}>
                      {ok}/{conEnvios.length} confirmadas
                    </span>
                  </button>
                  <div style={{ height:3, borderRadius:2, background:'rgba(255,255,255,0.08)', margin:'0 4px 8px', overflow:'hidden' }}>
                    <div style={{ width:`${pctZ}%`, height:'100%', background:z.color, transition:'width .3s' }} />
                  </div>
                  {!cerrada && tablaDe(gz, oz)}
                </div>
              );
            })}
          </div>
        ) : tablaDe(groups, order)
        )}
      </>
    );
  }

  // ── PAGOS RENDER ──
  function renderPagos() {
    const { label } = getWeekRange(semanaFecha);
    return (
      <div>
        <div style={{ display:'flex', alignItems:'center', gap:10, marginBottom:20, flexWrap:'wrap' }}>
          <span style={{ fontSize:13, color:BRAND.muted }}>Semana:</span>
          <input type="date" value={semanaFecha} onChange={e => setSemanaFecha(e.target.value)}
            style={{ ...inpSt, padding:'5px 10px' }} />
          <span style={{ fontSize:13, color:BRAND.teal, fontWeight:600 }}>{label}</span>
        </div>

        {loadingPagos && <div style={{ color:BRAND.muted, padding:'2rem', textAlign:'center' }}>Calculando...</div>}
        {!loadingPagos && pagosData.length === 0 && (
          <div style={{ color:BRAND.muted, padding:'3rem', textAlign:'center' }}>
            <div style={{ fontSize:32, marginBottom:8 }}>💰</div>
            Sin colectas confirmadas para esta semana.
          </div>
        )}

        <div style={{ display:'flex', flexDirection:'column', gap:10 }}>
          {pagosData.map(p => (
            <div key={p.cadete} style={{ background:BRAND.navyCard, border:`1px solid ${BRAND.border}`, borderRadius:14, padding:'1rem 1.25rem' }}>
              <div style={{ display:'flex', alignItems:'center', justifyContent:'space-between', marginBottom:12 }}>
                <div>
                  <div style={{ fontSize:16, fontWeight:700 }}>{p.cadete}</div>
                  <div style={{ fontSize:12, color:BRAND.muted, marginTop:2 }}>{label}</div>
                </div>
                <div style={{ fontFamily:FX_FONT.display, fontSize:22, fontWeight:700, color:BRAND.teal }}>{fmtMonto(p.monto)}</div>
              </div>
              <div style={{ display:'grid', gridTemplateColumns:'repeat(3,1fr)', gap:8 }}>
                {[
                  ['Asignadas', p.total, BRAND.white],
                  ['Confirmadas', p.confirmadas, '#2EE6B6'],
                  ['Promedio', p.confirmadas ? fmtMonto(Math.round(p.monto/p.confirmadas)) : '—', BRAND.white],
                ].map(([lbl, val, color]) => (
                  <div key={lbl} style={{ background:BRAND.navyMid, borderRadius:10, padding:'10px', textAlign:'center' }}>
                    <div style={{ fontSize:11, color:BRAND.muted, marginBottom:4 }}>{lbl}</div>
                    <div style={{ fontFamily:FX_FONT.display, fontSize:18, fontWeight:700, color }}>{val}</div>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>
    );
  }

  // ── CLIENTES RENDER ──
  function renderClientes() {
    const filtrados = clienteFiltroSec === 'todos' ? clientes : clienteFiltroSec === 'SABADOS' ? clientes.filter(c => c.opera_sabados || c.seccion === 'SABADOS') : clientes.filter(c => c.seccion === clienteFiltroSec);

    const tabBtn = active => ({
      padding:'4px 12px', fontSize:12, fontWeight:600, borderRadius:20, cursor:'pointer',
      border:`1px solid ${active?BRAND.teal:BRAND.border}`,
      background:active?'rgba(46,230,182,0.12)':BRAND.faint,
      color:active?BRAND.teal:BRAND.muted,
    });

    return (
      <div>
        <div style={{ display:'flex', alignItems:'center', gap:8, marginBottom:16, flexWrap:'wrap' }}>
          <div style={{ display:'flex', gap:4, flexWrap:'wrap' }}>
            {['todos', ...SECCIONES].map(s => (
              <button key={s} onClick={() => setClienteFiltroSec(s)} style={tabBtn(clienteFiltroSec===s)}>
                {s === 'todos' ? 'Todos' : s}
              </button>
            ))}
          </div>
          <button onClick={() => { setShowForm(true); setEditId(null); setClienteForm(emptyForm); setPreciosForm([]); setPreciosError(''); setConfirmarSoloSab(false); setMapaForm(false); }}
            style={{ marginLeft:'auto', padding:'6px 14px', borderRadius:10, border:`1px solid ${BRAND.teal}`, background:'rgba(46,230,182,0.1)', color:BRAND.teal, fontSize:13, fontWeight:600, cursor:'pointer' }}>
            + Agregar cliente
          </button>
        </div>

        {showForm && (
          <div style={{ background:BRAND.navyCard, border:'1px solid rgba(46,230,182,0.3)', borderRadius:14, padding:'1.25rem', marginBottom:16 }}>
            <div style={{ fontSize:14, fontWeight:700, marginBottom:12 }}>{editId ? 'Editar cliente' : 'Nuevo cliente'}</div>
            {(() => {
              // Todos los campos con la misma altura y el rótulo en una sola línea: antes el time input,
              // el checkbox y el rótulo largo del grupo dejaban la fila desalineada (Alejo 06/10).
              const lblSt = { fontSize:11, color:BRAND.muted, marginBottom:5, textTransform:'uppercase', letterSpacing:'0.06em', whiteSpace:'nowrap', overflow:'hidden', textOverflow:'ellipsis' };
              const ctlSt = { ...inpSt, width:'100%', height:36, boxSizing:'border-box', fontSize:13 };
              const ubicado = clienteForm.lat != null && clienteForm.lng != null;
              const dirCambio = ubicado && clienteForm.geo_fuente === 'manual' && clienteForm.geo_direccion && clienteForm.geo_direccion !== clienteForm.direccion;
              return (<>
            <div style={{ display:'grid', gridTemplateColumns:'repeat(auto-fit, minmax(max(200px, calc((100% - 36px) / 4)), 1fr))', gap:12, alignItems:'end' }}>
              {[['nombre','Nombre','text'],['direccion','Dirección','text'],['zona_barrio','Zona / Barrio','text'],['horario','Horario (opcional)','time'],['monto','Monto ($)','number']].map(([key,lbl,type]) => (
                <div key={key}>
                  <div style={lblSt}>{lbl}</div>
                  <input type={type} value={clienteForm[key] ?? ''} onChange={e => setClienteForm(p => ({...p,[key]:e.target.value}))}
                    style={ctlSt} placeholder={type === 'time' ? undefined : lbl} />
                </div>
              ))}
              <div>
                {/* Sábados es un día, no una zona: acá solo se eligen zonas. Una ficha "Solo opera sábados"
                    se guarda como seccion='SABADOS' y su zona va en zona_sabado (la que usa Arribos). */}
                <div style={lblSt}>Sección</div>
                <select value={clienteForm.seccion === 'SABADOS' ? (clienteForm.zona_sabado || '') : clienteForm.seccion}
                  onChange={e => { const v = e.target.value; setClienteForm(p => p.seccion === 'SABADOS' ? { ...p, zona_sabado: v } : { ...p, seccion: v }); }} style={ctlSt}>
                  {clienteForm.seccion === 'SABADOS' && !clienteForm.zona_sabado && <option value="">— Sin definir —</option>}
                  {SECCIONES.filter(s => s !== 'SABADOS').map(s => <option key={s} value={s}>{s}</option>)}
                </select>
              </div>
              <div>
                <div style={lblSt}>Vehículo</div>
                <select value={clienteForm.vehiculo} onChange={e => setClienteForm(p => ({...p,vehiculo:e.target.value}))}
                  title="Vehículo que necesita la colecta de este cliente (fijo, no cambia por día)" style={ctlSt}>
                  <option value="">— Sin definir —</option>
                  {Object.entries(VEHICULOS).map(([k,v]) => <option key={k} value={k}>{v.emoji} {v.label}</option>)}
                </select>
              </div>
              <div>
                <div style={lblSt}>Sábados</div>
                {/* Un solo control del mismo alto que el resto de la ficha. "Solo opera sábados" = la ficha
                    aparece únicamente en la solapa Sábados; pide confirmación (aviso abajo, a lo ancho). */}
                <select value={confirmarSoloSab || clienteForm.seccion === 'SABADOS' ? 'solo' : clienteForm.opera_sabados ? 'si' : 'no'}
                  onChange={e => {
                    const v = e.target.value;
                    if (v === 'solo') { if (clienteForm.seccion !== 'SABADOS') setConfirmarSoloSab(true); return; }
                    setConfirmarSoloSab(false);
                    setClienteForm(p => ({ ...p, opera_sabados: v === 'si', ...(p.seccion === 'SABADOS' ? { seccion: p.zona_sabado || 'CABA' } : {}) }));
                  }}
                  style={{ ...ctlSt, color: (confirmarSoloSab || clienteForm.seccion === 'SABADOS') ? '#F5C044' : ctlSt.color }}>
                  <option value="no">No opera sábados</option>
                  <option value="si">Opera sábados</option>
                  <option value="solo">Solo opera sábados</option>
                </select>
              </div>
              {confirmarSoloSab && clienteForm.seccion !== 'SABADOS' && (
                <div style={{ gridColumn:'1 / -1', padding:'10px 12px', borderRadius:10, background:'rgba(245,192,68,0.10)', border:'1px solid rgba(245,192,68,0.35)', fontSize:13, color:'#F5C044', lineHeight:1.45, display:'flex', alignItems:'center', gap:12, flexWrap:'wrap' }}>
                  <span style={{ flex:'1 1 260px' }}>⚠ Con esto el cliente <b>solo va a aparecer los sábados</b> (solapa Sábados). Deja de aparecer de lunes a viernes.</span>
                  <span style={{ display:'flex', gap:8 }}>
                    <button type="button" onClick={() => { setConfirmarSoloSab(false); setClienteForm(p => ({ ...p, seccion: 'SABADOS', zona_sabado: p.seccion !== 'SABADOS' ? p.seccion : p.zona_sabado, opera_sabados: false })); }}
                      style={{ padding:'6px 12px', borderRadius:6, border:'none', background:'#F5C044', color:'#1a1200', fontWeight:700, fontSize:13, cursor:'pointer' }}>Sí, solo sábados</button>
                    <button type="button" onClick={() => setConfirmarSoloSab(false)}
                      style={{ padding:'6px 12px', borderRadius:6, border:'1px solid rgba(255,255,255,0.18)', background:'transparent', color:'rgba(255,255,255,0.75)', fontSize:13, cursor:'pointer' }}>Cancelar</button>
                  </span>
                </div>
              )}
            </div>

            {/* Precio por chofer (11/11/2026): un chofer puede cobrar distinto en este cliente (ej. Sprinter vs Kangoo) */}
            <div style={{ marginTop:14, paddingTop:14, borderTop:`1px solid ${BRAND.border}` }}>
              <div style={{ display:'flex', alignItems:'baseline', gap:10, flexWrap:'wrap', marginBottom:8 }}>
                <div style={{ ...lblSt, marginBottom:0 }}>Precio por chofer</div>
                <span style={{ fontSize:12, color:BRAND.muted }}>
                  Si un chofer cobra distinto en este cliente. El resto cobra el monto general{clienteForm.monto !== '' && clienteForm.monto != null ? ` (${fmtMonto(Number(clienteForm.monto))})` : ''}.
                </span>
              </div>
              <datalist id="colectas-choferes-precio">
                {[...new Set([...(choferesList || []), ...(choferesManuales || []).map(x => (typeof x === 'string' ? x : x && x.nombre))].filter(Boolean))].map(n => <option key={n} value={n} />)}
              </datalist>
              {preciosForm.map((p, i) => (
                <div key={i} style={{ display:'flex', gap:8, alignItems:'center', marginBottom:6, maxWidth:520 }}>
                  <input list="colectas-choferes-precio" value={p.chofer} placeholder="Chofer"
                    onChange={e => setPreciosForm(arr => arr.map((x, j) => j === i ? { ...x, chofer: e.target.value } : x))}
                    style={{ ...ctlSt, flex:2 }} />
                  <input type="number" value={p.monto} placeholder="$"
                    onChange={e => setPreciosForm(arr => arr.map((x, j) => j === i ? { ...x, monto: e.target.value } : x))}
                    style={{ ...ctlSt, flex:1 }} />
                  <button type="button" title="Quitar" onClick={() => setPreciosForm(arr => arr.filter((_, j) => j !== i))}
                    style={{ height:36, minWidth:36, borderRadius:10, border:`1px solid ${BRAND.border}`, background:'none', color:BRAND.muted, cursor:'pointer', fontSize:15 }}>×</button>
                </div>
              ))}
              <button type="button" onClick={() => setPreciosForm(arr => [...arr, { chofer:'', monto:'' }])}
                style={{ padding:'5px 12px', borderRadius:10, border:`1px dashed ${BRAND.border}`, background:'none', color:BRAND.white, fontSize:12, cursor:'pointer' }}>
                + Agregar precio de un chofer
              </button>
              {preciosError && <div style={{ fontSize:12, color:'#F87171', marginTop:8 }}>{preciosError}</div>}
            </div>

            {/* Cuentas en LightData (25/11/2026): para el control de colectas de Arribos. Un cliente puede tener
                varias cuentas. Se guarda al toque (no espera a "Guardar"). */}
            <div style={{ marginTop:14, paddingTop:14, borderTop:`1px solid ${BRAND.border}` }}>
              <div style={{ display:'flex', alignItems:'baseline', gap:10, flexWrap:'wrap', marginBottom:8 }}>
                <div style={{ ...lblSt, marginBottom:0 }}>Cuentas en LightData</div>
                <span style={{ fontSize:12, color:BRAND.muted }}>Con esto Arribos sabe si la colecta se hizo. Se guarda al elegirla.</span>
              </div>
              {!editId ? (
                <div style={{ fontSize:12, color:BRAND.muted }}>Guardá el cliente primero y después vinculá su cuenta.</div>
              ) : controlFalta ? (
                <div style={{ fontSize:12, color:'#F5C044' }}>Falta correr la migración de control de colectas.</div>
              ) : (
                <>
                  <div style={{ display:'flex', gap:6, flexWrap:'wrap', marginBottom:8 }}>
                    {vinculosLD.filter(v => v.cliente_id === editId).map(v => (
                      <span key={v.id} style={{ display:'flex', alignItems:'center', gap:6, padding:'4px 6px 4px 10px', borderRadius:10, border:`1px solid rgba(46,230,182,0.45)`, color:'#2EE6B6', fontSize:12 }}>
                        {v.ld_nombre || `#${v.ld_id}`} <span style={{ color:BRAND.muted }}>#{v.ld_id}</span>
                        <button type="button" title="Desvincular" onClick={() => desvincularCuentaLD(v.id)}
                          style={{ border:'none', background:'none', color:BRAND.muted, cursor:'pointer', fontSize:14, padding:'0 4px' }}>×</button>
                      </span>
                    ))}
                    {vinculosLD.filter(v => v.cliente_id === editId).length === 0 && (
                      <span style={{ fontSize:12, color:'#F5C044' }}>Sin cuenta vinculada: Arribos no puede controlar esta colecta.</span>
                    )}
                  </div>
                  <input value={cuentaQ} onChange={e => setCuentaQ(e.target.value)} placeholder="Buscar cuenta para agregar"
                    style={{ ...ctlSt, maxWidth:320 }} />
                  {buscarCuentas(cuentasLD, cuentaQ).map(c => (
                    <button key={c.id} type="button" onClick={() => { vincularCuentaLD(editId, c); setCuentaQ(''); }}
                      style={{ display:'flex', justifyContent:'space-between', width:'100%', maxWidth:320, marginTop:4, padding:'6px 10px', borderRadius:8, border:'none', background:BRAND.faint, color:BRAND.white, fontSize:12, cursor:'pointer', textAlign:'left' }}>
                      <span>{c.nombre}</span><span style={{ color:BRAND.muted }}>#{c.id}</span>
                    </button>
                  ))}
                </>
              )}
            </div>

            {/* Ubicación en el mapa */}
            <div style={{ marginTop:14, paddingTop:14, borderTop:`1px solid ${BRAND.border}` }}>
              <div style={{ display:'flex', alignItems:'center', gap:10, flexWrap:'wrap' }}>
                <div style={{ ...lblSt, marginBottom:0 }}>Ubicación en el mapa</div>
                <span style={{ fontSize:12, color: ubicado ? BRAND.teal : BRAND.muted }}>
                  {ubicado ? (clienteForm.geo_fuente === 'manual' ? '📍 Ubicado a mano' : '📍 Ubicado automático (por la dirección)') : 'Sin ubicar — se ubica sola por la dirección al abrir el Mapa'}
                </span>
                <button type="button" onClick={() => setMapaForm(v => !v)}
                  style={{ padding:'5px 12px', borderRadius:10, border:`1px solid ${BRAND.border}`, background:BRAND.faint, color:BRAND.white, fontSize:12, cursor:'pointer' }}>
                  {mapaForm ? 'Cerrar mapa' : ubicado ? 'Ver / cambiar en el mapa' : 'Ubicar en el mapa'}
                </button>
              </div>
              {dirCambio && <div style={{ fontSize:12, color:'#F5C044', marginTop:6 }}>La dirección cambió desde que se ubicó el pin: revisalo en el mapa.</div>}
              {mapaForm && (
                <div style={{ marginTop:10 }}>
                  <React.Suspense fallback={<div style={{ fontSize:12, color:BRAND.muted, padding:12 }}>Cargando mapa…</div>}>
                    <ClienteUbicacion direccion={clienteForm.direccion} lat={clienteForm.lat} lng={clienteForm.lng}
                      onChange={(la, ln) => setClienteForm(p => ({ ...p, lat: la, lng: ln, geo_fuente: 'manual', geo_direccion: p.direccion }))} />
                  </React.Suspense>
                </div>
              )}
            </div>
              </>);
            })()}
            <div style={{ display:'flex', gap:8, marginTop:14 }}>
              <button onClick={saveCliente}
                style={{ padding:'7px 18px', borderRadius:10, border:'none', background:BRAND.teal, color:'#0d1b2a', fontWeight:700, fontSize:13, cursor:'pointer' }}>
                {editId ? 'Guardar cambios' : 'Agregar'}
              </button>
              <button onClick={() => { setShowForm(false); setEditId(null); setMapaForm(false); }}
                style={{ padding:'7px 14px', borderRadius:10, border:`1px solid ${BRAND.border}`, background:'none', color:BRAND.muted, fontSize:13, cursor:'pointer' }}>
                Cancelar
              </button>
            </div>
          </div>
        )}

        <div style={{ overflowX:'auto', borderRadius:10, border:`1px solid ${BRAND.border}`, background:'rgba(255,255,255,0.025)' }}>
          <table style={{ width:'100%', borderCollapse:'collapse', minWidth:480 }}>
            <thead>
              <tr style={{ background:'rgba(255,255,255,0.045)' }}>
                {['Cliente / Dirección','Sección','Zona','Monto','Estado',''].map((h,i) => (
                  <th key={i} style={thSt}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {filtrados.map(c => { const vacs = periodosDe(vacaciones, c).filter(v => v.hasta >= todayStr()); const vacOpen = vacAbierto === c.id; return (
                <React.Fragment key={c.id}>
                <tr style={{ background:BRAND.navy, borderBottom:`1px solid ${BRAND.border}` }}>
                  <td style={{ padding:'8px 12px' }}>
                    <div style={{ fontWeight:500, fontSize:13 }}>{c.nombre}</div>
                    <div style={{ fontSize:11, color:BRAND.muted, marginTop:2 }}>{c.direccion}{c.horario ? ` · 🕐 ${c.horario}` : ''}</div>
                    {vacs.length > 0 && <div style={{ fontSize:11, color:'#4A9EFF', marginTop:3 }}>Vacaciones {vacs.map(textoPeriodo).join(' y ')}</div>}
                  </td>
                  <td style={{ padding:'8px 12px' }}>
                    {c.seccion === 'SABADOS'
                      ? <span style={{ fontSize:11, padding:'2px 8px', borderRadius:20, background:'rgba(245,192,68,0.15)', color:'#F5C044' }}>Solo sábados{c.zona_sabado ? ` · ${c.zona_sabado}` : ''}</span>
                      : <span style={{ fontSize:11, padding:'2px 8px', borderRadius:20, background:'rgba(74,158,255,0.15)', color:'#4A9EFF' }}>{c.seccion}</span>}
                    {c.opera_sabados && <span style={{ marginLeft:4, fontSize:10, padding:'2px 6px', borderRadius:20, background:'rgba(245,192,68,0.15)', color:'#F5C044' }}>🗓️ Sáb</span>}
                    {VEHICULOS[c.vehiculo] && (
                      <span title={`Vehículo: ${VEHICULOS[c.vehiculo].label}`}
                        style={{ marginLeft:4, fontSize:10, padding:'2px 8px', borderRadius:20, border:'1px solid rgba(255,255,255,0.14)', background:'rgba(255,255,255,0.05)', color:'rgba(255,255,255,0.55)' }}>
                        {VEHICULOS[c.vehiculo].label.toLowerCase()}
                      </span>
                    )}
                  </td>
                  <td style={{ padding:'8px 12px', fontSize:12, color:BRAND.muted }}>{c.zona_barrio||'—'}</td>
                  <td style={{ padding:'8px 12px', fontWeight:500, fontSize:13, whiteSpace:'nowrap' }}>{fmtMonto(c.monto)}</td>
                  <td style={{ padding:'8px 12px' }}>
                    <span style={{ fontSize:11, padding:'2px 8px', borderRadius:20, background:c.activo?'rgba(46,230,182,0.12)':'rgba(255,255,255,0.05)', color:c.activo?'#2EE6B6':BRAND.muted }}>
                      {c.activo ? 'Activo' : 'Inactivo'}
                    </span>
                  </td>
                  <td style={{ padding:'8px 12px' }}>
                    <div style={{ display:'flex', gap:6 }}>
                      <button onClick={() => toggleFija(c)} title={c.seccion === 'SABADOS' ? "Colecta fija: arranca todos los sábados en naranja (Con envíos)" : "Colecta fija: arranca todos los días en naranja (Con envíos), sábados incluidos si tiene ficha de sábado"}
                        style={{ padding:'3px 10px', borderRadius:6, border:`1px solid ${c.fija?'#F5C044':'rgba(255,255,255,0.15)'}`, background:c.fija?'rgba(245,192,68,0.12)':'none', color:c.fija?'#F5C044':BRAND.muted, fontSize:11, cursor:'pointer', fontWeight:c.fija?700:400 }}>
                        {c.fija ? '📌 Fija' : '📌 Fijar'}
                      </button>
                      <button onClick={() => abrirVacaciones(c)} aria-expanded={vacOpen} title="Cargar desde qué día hasta qué día no opera"
                        style={{ padding:'3px 10px', borderRadius:6, border:`1px solid ${vacs.length || vacOpen ? '#4A9EFF' : BRAND.border}`, background: vacs.length ? 'rgba(74,158,255,0.12)' : 'none', color: vacs.length || vacOpen ? '#4A9EFF' : BRAND.muted, fontSize:11, cursor:'pointer' }}>
                        Vacaciones
                      </button>
                      <button onClick={() => editCliente(c)}
                        style={{ padding:'3px 10px', borderRadius:6, border:`1px solid ${BRAND.border}`, background:'none', color:BRAND.muted, fontSize:11, cursor:'pointer' }}>
                        Editar
                      </button>
                      <button onClick={() => toggleActivo(c)}
                        style={{ padding:'3px 10px', borderRadius:6, border:`1px solid ${c.activo?'rgba(232,97,95,0.3)':'rgba(46,230,182,0.3)'}`, background:'none', color:c.activo?'#E8615F':'#2EE6B6', fontSize:11, cursor:'pointer' }}>
                        {c.activo ? 'Desactivar' : 'Activar'}
                      </button>
                    </div>
                  </td>
                </tr>
                {vacOpen && (
                  <tr style={{ background:'rgba(74,158,255,0.06)', borderBottom:`1px solid ${BRAND.border}` }}>
                    <td colSpan={6} style={{ padding:'12px' }}>
                      <div style={{ fontSize:13, fontWeight:600, marginBottom:4 }}>Vacaciones de {c.nombre}</div>
                      <div style={{ fontSize:12, color:BRAND.muted, marginBottom:10 }}>Esos días figura con ✕ en Colectas y el bot no le escribe. Las dos fechas inclusive.</div>
                      {vacs.map(v => (
                        <div key={v.id} style={{ display:'flex', alignItems:'center', gap:10, marginBottom:8, fontSize:13 }}>
                          <span style={{ color:'#4A9EFF' }}>No opera {textoPeriodo(v)}</span>
                          {v.cliente_id === c.id
                            ? <button type="button" disabled={vacGuardando} onClick={() => quitarVacaciones(v)}
                                style={{ padding:'4px 10px', borderRadius:6, border:'1px solid rgba(232,97,95,0.3)', background:'none', color:'#E8615F', fontSize:12, cursor:'pointer' }}>Quitar</button>
                            : <span style={{ fontSize:12, color:BRAND.muted }}>Se cambia desde la ficha de semana</span>}
                        </div>
                      ))}
                      <div style={{ display:'flex', gap:10, alignItems:'flex-end', flexWrap:'wrap' }}>
                        {[['desde','Desde'],['hasta','Hasta']].map(([k, lbl]) => (
                          <label key={k} style={{ fontSize:12, color:BRAND.muted }}>
                            <span style={{ display:'block', marginBottom:4 }}>{lbl}</span>
                            <input type="date" value={vacForm[k]} min={k === 'hasta' ? vacForm.desde || undefined : undefined}
                              onChange={e => { const val = e.target.value; setVacForm(p => ({ ...p, [k]: val })); setVacError(''); }}
                              style={{ ...inpSt, height:36, boxSizing:'border-box', fontSize:13, colorScheme:'dark' }} />
                          </label>
                        ))}
                        <button type="button" disabled={vacGuardando} onClick={() => guardarVacaciones(c)}
                          style={{ height:36, padding:'0 16px', borderRadius:10, border:'none', background:BRAND.teal, color:'#0d1b2a', fontWeight:700, fontSize:13, cursor:'pointer', opacity: vacGuardando ? 0.6 : 1 }}>
                          {vacGuardando ? 'Guardando…' : 'Guardar vacaciones'}
                        </button>
                        <button type="button" onClick={() => setVacAbierto(null)}
                          style={{ height:36, padding:'0 14px', borderRadius:10, border:`1px solid ${BRAND.border}`, background:'none', color:BRAND.muted, fontSize:13, cursor:'pointer' }}>Cerrar</button>
                      </div>
                      {vacError && <div role="alert" style={{ fontSize:12, color:'#F87171', marginTop:8 }}>{vacError}</div>}
                    </td>
                  </tr>
                )}
                </React.Fragment>
              ); })}
              {filtrados.length === 0 && (
                <tr><td colSpan={6} style={{ padding:'2rem', textAlign:'center', color:BRAND.muted }}>Sin clientes para este filtro.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    );
  }

  // ── CHOFERES RENDER ──
  function renderChoferes() {
    return (
      <div>
        <div style={{ marginBottom:20 }}>
          <div style={{ fontSize:15, fontWeight:700, marginBottom:4 }}>👤 Choferes disponibles</div>
          <div style={{ fontSize:13, color:BRAND.muted }}>
            Lista que aparece en el selector al asignar colectas.
          </div>
        </div>

        <div style={{ background:BRAND.navyCard, border:`1px solid ${BRAND.border}`, borderRadius:14, padding:'1.25rem', marginBottom:16 }}>
          <div style={{ display:'flex', flexWrap:'wrap', gap:8, marginBottom:14 }}>
            {choferesFull.map(ch => {
              const esManual = choferesManuales.includes(ch) && !choferesList.includes(ch);
              return (
                <div key={ch} title={esManual ? 'Agregado a mano — queda guardado, el sync no lo pisa' : 'Viene de LightData (métricas)'}
                  style={{ display:'flex', alignItems:'center', gap:6, padding:'6px 12px', borderRadius:20, background: esManual ? 'rgba(46,230,182,0.08)' : BRAND.navyMid, border:`1px solid ${esManual ? 'rgba(46,230,182,0.45)' : BRAND.border}`, fontSize:13 }}>
                  <span>{esManual ? '📌' : '👤'}</span>
                  <span>{ch}</span>
                  <button onClick={() => { if (choferesManuales.includes(ch)) quitarChoferManual(ch); if (choferesList.includes(ch)) setChoferesList(prev => prev.filter(x => x !== ch)); }}
                    style={{ background:'none', border:'none', color:BRAND.muted, cursor:'pointer', fontSize:14, padding:'0 0 0 4px', lineHeight:1, display:'flex', alignItems:'center' }}>✕</button>
                </div>
              );
            })}
            {choferesFull.length === 0 && (
              <div style={{ color:BRAND.muted, fontSize:13 }}>No hay choferes cargados.</div>
            )}
          </div>

          <form onSubmit={e => {
            e.preventDefault();
            const name = e.target.chofer.value.trim();
            if (!name) return;
            // Anti-duplicados: compara normalizado (mayúsculas/tildes/espacios no cuentan).
            const existente = choferesFull.find(c => normNombre(c) === normNombre(name));
            const parecidos = existente ? [] : choferesFull.filter(c => normNombre(c).includes(normNombre(name)) || normNombre(name).includes(normNombre(c)));
            if (existente) {
              setChoferAviso(`⚠️ "${name}" ya existe como "${existente}" — no lo agregué para no duplicar.`);
            } else {
              agregarChoferManual(name);
              setChoferAviso(parecidos.length ? `✓ Agregado. Ojo: se parece a "${parecidos[0]}" — si es la misma persona, borrá uno con la ✕.` : '');
            }
            e.target.chofer.value = '';
          }} style={{ display:'flex', gap:8 }}>
            <input name="chofer" placeholder="Nombre del chofer..." style={{ ...inpSt, padding:'7px 12px', flex:1, maxWidth:240 }} />
            <button type="submit"
              style={{ padding:'7px 16px', borderRadius:10, border:`1px solid ${BRAND.teal}`, background:'rgba(46,230,182,0.1)', color:BRAND.teal, cursor:'pointer', fontSize:13, fontWeight:600 }}>
              + Agregar
            </button>
          </form>
          {choferAviso && (
            <div style={{ marginTop:8, fontSize:12, color:choferAviso.startsWith('⚠️') ? '#F5C044' : BRAND.teal, lineHeight:1.5 }}>{choferAviso}</div>
          )}
        </div>

        <div style={{ display:'flex', alignItems:'center', justifyContent:'space-between', padding:'10px 14px', background:'rgba(255,255,255,0.03)', borderRadius:10, border:`1px solid ${BRAND.border}` }}>
          <span style={{ fontSize:12, color:BRAND.muted }}>💡 Los 👤 se sincronizan solos desde métricas (LightData). Los 📌 los agregaste a mano: quedan guardados y el sync no los pisa.</span>
          <button onClick={syncChoferes} disabled={syncingChoferes}
            style={{ padding:'5px 12px', borderRadius:10, border:`1px solid ${BRAND.border}`, background:'transparent', color:syncingChoferes ? BRAND.muted : BRAND.teal, cursor:syncingChoferes ? 'default' : 'pointer', fontSize:12, fontWeight:600, whiteSpace:'nowrap', marginLeft:12 }}>
            {syncingChoferes ? 'Sincronizando...' : '↺ Sincronizar desde métricas'}
          </button>
        </div>
      </div>
    );
  }

  // ── ARRIBOS ──
  // Upsert de un campo del arribo (llego_at o eta). PATCH si ya hay fila, POST si no.
  const upsertArribo = async (cadete, patch) => {
    setSaveStatus('saving');
    const existing = arribos[cadete];
    setArribos(prev => ({ ...prev, [cadete]: { ...(prev[cadete] || {}), ...patch } }));
    try {
      if (existing?.id) {
        await sbFetch(`colectas_arribos?id=eq.${existing.id}`, { method: 'PATCH', headers: { 'Prefer': 'return=minimal' }, body: JSON.stringify(patch) });
      } else {
        const res = await sbFetch('colectas_arribos', { method: 'POST', body: JSON.stringify({ fecha, cadete, ...patch }) });
        const row = Array.isArray(res) ? res[0] : res;
        if (row?.id) setArribos(prev => ({ ...prev, [cadete]: { ...(prev[cadete] || {}), id: row.id } }));
      }
      setSaveStatus('saved');
    } catch (e) { setSaveStatus('error'); }
  };

  const toggleLlego = (cadete) => {
    const llego = arribos[cadete]?.llego_at;
    // al confirmar la llegada se borra la hora estimada (ya no hace falta)
    upsertArribo(cadete, llego ? { llego_at: null } : { llego_at: new Date().toISOString(), eta: null });
  };

  const setEta = (cadete, valor) => {
    upsertArribo(cadete, { eta: valor || null });
  };

  function renderArribos() {
    if (loading) return <div style={{ color:BRAND.muted, padding:'3rem', textAlign:'center' }}>Cargando...</div>;
    // Cadetes con al menos una colecta CONFIRMADA hoy
    const map = {};
    const seccionPorCliente = {};
    // SABADOS es un día, no una zona: las fichas de sábado usan su zona real (zona_sabado)
    clientes.forEach(c => { seccionPorCliente[c.id] = c.seccion === 'SABADOS' ? (c.zona_sabado || null) : c.seccion; });
    Object.entries(registros).forEach(([cid, r]) => {
      (r.choferes || []).forEach(ch => {
        if (!ch || ch === 'A coordinar') return;
        const confirmedForCh = r.estado === 'verde' || (r.confirmado_por || []).includes(ch);
        if (!confirmedForCh) return;
        if (!map[ch]) map[ch] = { cadete: ch, confirmadas: 0, secs: {} };
        map[ch].confirmadas++;
        const sec = seccionPorCliente[cid];
        if (sec) map[ch].secs[sec] = (map[ch].secs[sec] || 0) + 1;
      });
    });
    // Zona del cadete = la sección donde tiene más colectas confirmadas ese día (sale sola, no se carga nada)
    Object.values(map).forEach(c => {
      c.zona = Object.entries(c.secs).sort((a, b) => b[1] - a[1])[0]?.[0] || null;
    });
    let lista = Object.values(map);
    const total = lista.length;
    const canon = buildCanonAlias(aliasCadetes);
    const ddet = new Date(fecha + 'T12:00:00');
    const fechaLDdet = `${String(ddet.getDate()).padStart(2,'0')}/${String(ddet.getMonth()+1).padStart(2,'0')}/${ddet.getFullYear()}`;
    const abrirDetalle = async (cadete) => {
      const key = canon(cadete);
      const yaAbierto = detalleAbierto === cadete;
      setDetalleAbierto(yaAbierto ? null : cadete);
      if (yaAbierto) return;
      const ch = detalleLD[key];
      if (ch && ch.fecha === fechaLDdet && !ch.loading) return;
      const idChofer = colectaLD.idPorChofer[key];
      if (idChofer == null) { setDetalleLD(d => ({ ...d, [key]: { fecha: fechaLDdet, loading: false, ok: false, total: 0, localidades: {} } })); return; }
      setDetalleLD(d => ({ ...d, [key]: { fecha: fechaLDdet, loading: true } }));
      try {
        const j = await bridgeFetch('colecta-detalle', { fecha: fechaLDdet, idChofer: String(idChofer) }).then(r => r.json());
        setDetalleLD(d => ({ ...d, [key]: { fecha: fechaLDdet, loading: false, ok: true, total: j.total || 0, localidades: j.localidades || {} } }));
      } catch (e) { setDetalleLD(d => ({ ...d, [key]: { fecha: fechaLDdet, loading: false, ok: false, total: 0, localidades: {} } })); }
    };
    const llegados = lista.filter(c => arribos[c.cadete]?.llego_at).length;
    const pct = total ? Math.round(llegados / total * 100) : 0;
    // "está por llegar": GPS dentro del radio, o (fallback) ETA a ≤15 min — mismo criterio que la tarjeta.
    const estaPorLlegar = (cadete) => {
      if (arribos[cadete]?.llego_at) return false;
      const gp = gpsPos.porNombre[canon(cadete)];
      if (gp && gp.dist <= GEO_ALERTA_M) return true;
      const eta = arribos[cadete]?.eta ? String(arribos[cadete].eta).slice(0,5) : '';
      if (!eta) return false;
      const [h, m] = eta.split(':').map(Number);
      const dd = new Date(fecha + 'T00:00:00'); dd.setHours(h, m, 0, 0);
      const diff = dd.getTime() - ahora;
      return diff <= 15 * 60000 && diff >= -10 * 60000; // ventana [ETA-15min, ETA+10min]: no temblar todo el día
    };
    // Orden: 1º los que están por llegar (arriba de todo), después el resto sin llegar, y al fondo los que ya llegaron.
    lista.sort((a, b) => {
      const la = !!arribos[a.cadete]?.llego_at, lb = !!arribos[b.cadete]?.llego_at;
      if (la !== lb) return la ? 1 : -1;              // llegaron → al fondo
      if (!la) {
        const pa = estaPorLlegar(a.cadete), pb = estaPorLlegar(b.cadete);
        if (pa !== pb) return pa ? -1 : 1;            // por llegar → arriba de todo
      }
      return a.cadete.localeCompare(b.cadete, 'es');
    });
    const q = normNombre(busquedaArribos);
    const ZONAS_ARR = [
      { id: 'CABA', label: 'CABA', color: '#6CB4F5' },
      { id: 'SUR', label: 'Sur', color: '#F2A65A' },
      { id: 'NOROESTE', label: 'Noroeste', color: '#C4A3F7' },
    ];
    const zonasArr = ZONAS_ARR.map(z => {
      const deZona = lista.filter(c => c.zona === z.id);
      const ok = deZona.filter(c => arribos[c.cadete]?.llego_at).length;
      return { ...z, total: deZona.length, ok, pct: deZona.length ? Math.round(ok / deZona.length * 100) : 0 };
    }).filter(z => z.total > 0);
    const zonaActiva = zonasArribosAbierto && zonasArr.some(z => z.id === zonaArribos) ? zonaArribos : null;
    const listaFiltrada = lista
      .filter(c => !zonaActiva || c.zona === zonaActiva)
      .filter(c => !q || normNombre(c.cadete).includes(q));
    const d = new Date(fecha + 'T12:00:00');
    const fechaFmt = d.toLocaleDateString('es-AR', { weekday:'long', day:'numeric', month:'long' });
    const faltan = lista.filter(c => !arribos[c.cadete]?.llego_at);
    // Control de colectas (25/11): ¿el chofer pasó por cada colecta asignada? Corte 13:30.
    const hoyStr = todayStr();
    const controlCol = evaluarControl({
      asignadas: colectasAsignadas(registros, clientes),
      vinculos: indexVinculos(vinculosLD),
      ldPorCliente: colectaLD.ok && colectaLD.clientesOk ? colectaLD.porCliente : null,
      ingresoPorLd: ingresoLD,
      ahoraMin: minutosAR(ahora), corteMin: minutosDe(CORTE_COLECTAS),
      esHoy: fecha === hoyStr, esPasado: fecha < hoyStr,
    });

    return (
      <div style={{ maxWidth:560 }}>
        <style>{`@keyframes flexitTiemble { 0%, 86%, 100% { transform: translateX(0); } 88% { transform: translateX(-2px) rotate(-0.4deg); } 90% { transform: translateX(2px) rotate(0.4deg); } 92% { transform: translateX(-2px); } 94% { transform: translateX(2px); } 96% { transform: translateX(-1px); } 98% { transform: translateX(1px); } }`}</style>
        <div style={{ display:'flex', alignItems:'center', gap:10, marginBottom:16, flexWrap:'wrap' }}>
          <div style={{ display:'flex', alignItems:'center', gap:6, fontSize:13, color:BRAND.muted }}>
            <i className="ti ti-calendar" aria-hidden="true" style={{ fontSize:16 }} />
            <input type="date" value={fecha} onChange={e => setFecha(e.target.value)} style={{ ...inpSt, padding:'5px 10px' }} />
          </div>
          <input type="text" value={busquedaArribos} onChange={e => setBusquedaArribos(e.target.value)}
            placeholder="Buscar cadete..." style={{ ...inpSt, padding:'5px 10px', width:180 }} />
          {controlCol.total > 0 && !controlFalta && (() => {
            const col = controlCol.vencidas > 0 ? '#E8615F' : controlCol.colectadas === controlCol.total ? '#2EE6B6' : '#F5C044';
            return (
              <button onClick={() => setVerControlCol(v => !v)} aria-pressed={verControlCol}
                style={{ height:32, padding:'0 12px', borderRadius:10, cursor:'pointer', fontSize:13, fontWeight:600, fontFamily:'inherit', display:'flex', alignItems:'center', gap:6,
                  border:`1px solid ${col}`, background: verControlCol ? `${col}22` : 'transparent', color: col }}>
                {verControlCol ? '← Volver a Arribos' : <>Control colectas · {controlCol.colectadas}/{controlCol.total}{controlCol.vencidas > 0 ? ` · ${controlCol.vencidas} sin colectar` : ''}</>}
              </button>
            );
          })()}
          {saveStatus === 'error' && (
            <div style={{ fontSize:12, marginTop:2, color:'#E8615F' }}>✗ Error al guardar</div>
          )}
          <div title={gpsPos.error || ''} style={{ fontSize:11, color: gpsPos.estado === 'activo' ? '#2EE6B6' : gpsPos.estado === 'error' ? '#E8615F' : BRAND.muted }}>
            {gpsPos.estado === 'activo' ? `● GPS activo · ${gpsPos.frescos} posiciones recientes`
              : gpsPos.estado === 'error' ? '● GPS no disponible · se usa la ETA'
              : gpsPos.estado === 'sin-posiciones' ? '○ GPS conectado · sin posiciones recientes'
              : '○ Conectando GPS…'}
          </div>
        </div>

        {verControlCol ? (
          <ControlColectas control={controlCol} corte={CORTE_COLECTAS} ldOk={colectaLD.ok && colectaLD.clientesOk}
            actualizado={colectaLD.actualizado} tablaFalta={controlFalta} cuentasLD={cuentasLD}
            onMarcar={marcarColectada} onVincular={vincularCuentaLD} />
        ) : total === 0 ? (
          <div style={{ color:BRAND.muted, padding:'3rem', textAlign:'center' }}>
            <div style={{ fontSize:32, marginBottom:8 }}>🚚</div>
            <div>No hay cadetes con colectas confirmadas para {fechaFmt}.</div>
            <div style={{ fontSize:12, marginTop:6 }}>Confirmá colectas (círculo verde) en Colectas y aparecen acá para marcar su llegada.</div>
          </div>
        ) : (
          <>
            <div style={{ background:BRAND.navyCard, border:`1px solid ${BRAND.border}`, borderRadius:14, padding:'16px 18px', marginBottom:16 }}>
              <div style={{ display:'flex', justifyContent:'space-between', alignItems:'baseline', marginBottom:10 }}>
                <span style={{ fontSize:14, fontWeight:600, color:BRAND.white }}>{llegados} de {total} cadetes llegaron</span>
                <span style={{ fontFamily:FX_FONT.display, fontSize:24, fontWeight:800, color: pct===100 ? '#2EE6B6' : '#F5C044' }}>{pct}%</span>
              </div>
              <div style={{ height:12, borderRadius:20, background:'rgba(255,255,255,0.08)', overflow:'hidden' }}>
                <div style={{ width:`${pct}%`, height:'100%', borderRadius:20, background: pct===100 ? '#2EE6B6' : 'linear-gradient(90deg,#F5C044,#2EE6B6)', transition:'width 0.3s' }} />
              </div>
              {faltan.length > 0 && (
                <div style={{ fontSize:12, color:BRAND.muted, marginTop:10 }}>
                  <b style={{ color:'#F5C044' }}>Faltan {faltan.length}:</b> {faltan.map(c => c.cadete).join(', ')}
                </div>
              )}
              {faltan.length === 0 && (
                <div style={{ fontSize:12, color:'#2EE6B6', marginTop:10, fontWeight:600 }}>✓ Llegaron todos 🎉</div>
              )}
              {zonasArr.length > 1 && (
                <>
                  <button onClick={() => { if (zonasArribosAbierto) setZonaArribos(null); setZonasArribosAbierto(!zonasArribosAbierto); }}
                    aria-expanded={zonasArribosAbierto}
                    style={{ marginTop:10, padding:'6px 0', background:'transparent', border:'none', color:'#2EE6B6', fontSize:13, fontWeight:600, display:'flex', alignItems:'center', gap:6, cursor:'pointer' }}>
                    <span style={{ display:'inline-block', transform: zonasArribosAbierto ? 'rotate(180deg)' : 'none', fontSize:11 }}>▼</span>
                    {zonasArribosAbierto ? (zonaActiva ? 'Por zona · tocá la zona de nuevo para ver todas' : 'Ocultar zonas') : 'Ver por zona'}
                  </button>
                  {zonasArribosAbierto && (
                    <div style={{ display:'flex', flexDirection:'column', gap:4 }}>
                      {zonasArr.map(z => {
                        const on = zonaActiva === z.id;
                        return (
                          <button key={z.id} onClick={() => setZonaArribos(on ? null : z.id)} aria-pressed={on}
                            style={{ display:'flex', alignItems:'center', gap:10, minHeight:40, padding:'0 8px', borderRadius:10, cursor:'pointer', fontFamily:'inherit',
                              background: on ? 'rgba(255,255,255,0.06)' : 'transparent', border:`1px solid ${on ? z.color : 'transparent'}` }}>
                            <span style={{ width:72, textAlign:'left', fontSize:13, fontWeight:600, color:z.color }}>{z.label}</span>
                            <span style={{ flex:1, height:6, borderRadius:3, background:'rgba(255,255,255,0.08)', overflow:'hidden', display:'block' }}>
                              <span style={{ display:'block', height:'100%', width:`${z.pct}%`, borderRadius:3, background:z.color }} />
                            </span>
                            <span style={{ width:48, textAlign:'right', fontSize:13, color:BRAND.white }}>{z.ok}/{z.total}</span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </>
              )}
            </div>

            {listaFiltrada.length === 0 && (
              <div style={{ color:BRAND.muted, padding:'2rem', textAlign:'center', fontSize:13 }}>
                {q ? <>Ningún cadete coincide con "{busquedaArribos}".</> : 'No hay cadetes en esta zona.'}
              </div>
            )}
            <div style={{ display:'flex', flexDirection:'column', gap:8 }}>
              {listaFiltrada.map(c => {
                const ar = arribos[c.cadete] || {};
                const llego = !!ar.llego_at;
                const hora = ar.llego_at ? new Date(ar.llego_at).toLocaleTimeString('es-AR', { hour:'2-digit', minute:'2-digit' }) : null;
                const eta = ar.eta ? String(ar.eta).slice(0,5) : '';
                // GPS real (si el bridge lo trae): distancia del cadete al depósito
                const gp = gpsPos.porNombre[canon(c.cadete)];
                const cercaGps = !llego && gp && gp.dist <= GEO_ALERTA_M;
                // Alerta por hora estimada (fallback si no hay GPS): faltan ≤15 min y no llegó
                const cercaEta = (() => {
                  if (llego || !eta) return false;
                  const [h, m] = eta.split(':').map(Number);
                  const d = new Date(fecha + 'T00:00:00');
                  d.setHours(h, m, 0, 0);
                  const diff = d.getTime() - ahora;
                  return diff <= 15 * 60000 && diff >= -10 * 60000; // ventana [ETA-15min, ETA+10min]
                })();
                const cerca = cercaGps || cercaEta;
                return (
                  <div key={c.cadete}
                    style={{ display:'flex', flexDirection:'column', gap:8, padding:'12px 14px', borderRadius:14, width:'100%',
                      border:`1px solid ${llego ? 'rgba(46,230,182,0.4)' : cerca ? 'rgba(245,192,68,0.55)' : BRAND.border}`,
                      background: llego ? 'rgba(46,230,182,0.08)' : cerca ? 'rgba(245,192,68,0.07)' : BRAND.faint,
                      animation: cerca ? 'flexitTiemble 3s ease-in-out infinite' : 'none', transition:'all 0.15s' }}>
                    <div style={{ display:'flex', alignItems:'center', gap:10, width:'100%' }}>
                    <LlegadaConfirm llego={llego} cerca={cerca} nombre={c.cadete} onToggle={() => toggleLlego(c.cadete)}
                      subtitle={
                        <div style={{ fontSize:12, color: llego ? '#2EE6B6' : cerca ? '#F5C044' : BRAND.muted }}>
                          {llego ? `llegó ${hora}`
                            : cercaGps ? `está por llegar · a ${gp.dist < 1000 ? gp.dist + ' m' : (gp.dist/1000).toFixed(1) + ' km'} del depósito`
                            : cercaEta ? `está por llegar · ETA ${eta}`
                            : `${c.confirmadas} colecta${c.confirmadas>1?'s':''}`}
                        </div>
                      } />

                    <div style={{ display:'flex', alignItems:'center', justifyContent:'flex-end', gap:6, flexShrink:0 }}>
                      {/* Slot central para la hora estimada. En desktop tiene ancho fijo (nada se desplaza);
                          en mobile solo aparece si hay hora, para no comerle espacio al nombre */}
                      {(!esMovil || eta || etaEdit === c.cadete) && (
                        <div style={{ width: esMovil ? 'auto' : 118, display:'flex', alignItems:'center', justifyContent:'center', gap:5, flexShrink:0 }}>
                          <EtaInput value={eta} onChange={v => setEta(c.cadete, v)}
                            editing={etaEdit === c.cadete} onEditingChange={v => setEtaEdit(v ? c.cadete : null)} />
                          {eta && etaEdit !== c.cadete && (
                            <button onClick={() => setEta(c.cadete, '')} title="Restablecer hora"
                              style={{ width:26, height:26, borderRadius:10, border:`1px solid ${BRAND.border}`, background:BRAND.faint, color:BRAND.muted, fontSize:12, cursor:'pointer', lineHeight:1, display:'flex', alignItems:'center', justifyContent:'center' }}>✕</button>
                          )}
                        </div>
                      )}
                      {(() => {
                        const key = canon(c.cadete);
                        const cantidad = colectaLD.porChofer[key];
                        if (cantidad === undefined) return null;
                        const detAbierto = detalleAbierto === c.cadete;
                        return (
                          <div onClick={(e) => { e.stopPropagation(); abrirDetalle(c.cadete); }}
                            title="Ver localidades que trae (tocar)"
                            style={{ display:'flex', alignItems:'center', gap:4, height:26, padding:'0 9px', borderRadius:14, cursor:'pointer', border:'1px solid rgba(46,230,182,0.45)', background: detAbierto ? 'rgba(46,230,182,0.15)' : 'transparent', color:'#2EE6B6', fontSize:12, fontWeight:700 }}>
                            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                              <path d="M12 3l8 4.5v9l-8 4.5l-8 -4.5v-9l8 -4.5" />
                              <path d="M12 12l8 -4.5" />
                              <path d="M12 12v9" />
                              <path d="M12 12l-8 -4.5" />
                              <path d="M16 5.25l-8 4.5" />
                            </svg>
                            {cantidad}
                          </div>
                        );
                      })()}
                      {/* Botón reloj fijo a la derecha del paquete: abre la edición de hora estimada */}
                      <button onClick={() => setEtaEdit(c.cadete)}
                        title={eta ? `Hora estimada ${eta} · tocar para editar` : 'Poner hora estimada'}
                        style={{ width:28, height:28, borderRadius:14, border:'1px solid rgba(46,230,182,0.45)', background:'transparent', color:'#2EE6B6', cursor:'pointer', display:'flex', alignItems:'center', justifyContent:'center', flexShrink:0 }}>
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                          <circle cx="12" cy="12" r="9" />
                          <path d="M12 7v5l3 3" />
                        </svg>
                      </button>
                    </div>
                    </div>
                    {detalleAbierto === c.cadete && (() => {
                      const det = detalleLD[canon(c.cadete)];
                      if (!det || det.loading || det.fecha !== fechaLDdet) return <div style={{ fontSize:12, color:BRAND.muted, paddingTop:2 }}>Cargando detalle…</div>;
                      if (!det.ok) return <div style={{ fontSize:12, color:BRAND.muted, paddingTop:2 }}>Detalle no disponible.</div>;
                      const locs = Object.entries(det.localidades || {}).sort((a, b) => b[1] - a[1]);
                      if (!locs.length) return <div style={{ fontSize:12, color:BRAND.muted, paddingTop:2 }}>Sin colecta registrada para este cadete.</div>;
                      return (
                        <div style={{ borderTop:`1px solid ${BRAND.border}`, paddingTop:8, display:'flex', flexDirection:'column', gap:3 }}>
                          <div style={{ fontSize:11, color:BRAND.muted, marginBottom:2 }}>Colecta · {det.total} envío{det.total===1?'':'s'} · localidades de destino</div>
                          {locs.map(([l, n]) => (
                            <div key={l} style={{ display:'flex', justifyContent:'space-between', fontSize:12, color:'rgba(255,255,255,0.85)' }}>
                              <span style={{ whiteSpace:'nowrap', overflow:'hidden', textOverflow:'ellipsis' }}>{l}</span>
                              <span style={{ color:BRAND.muted, fontWeight:600, marginLeft:8 }}>{n}</span>
                            </div>
                          ))}
                        </div>
                      );
                    })()}
                  </div>
                );
              })}
            </div>
          </>
        )}
      </div>
    );
  }

  // ── SIDEBAR CONFIG ──
  const sidebarItems = [
    { section: 'OPERACIÓN', items: [
      { id: 'colectas', icon: 'package', label: 'Colectas' },
    ]},
    { section: 'CONFIG', items: [
      { id: 'clientes', icon: 'building-store', label: 'Clientes' },
      { id: 'choferes', icon: 'users', label: 'Choferes' },
    ]},
  ];

  // Zone tabs (solo cuando navView === 'colectas')
  const zoneTabs = (
    <div style={{ display:'flex', gap:0, marginBottom:20, borderBottom:`1px solid ${BRAND.border}` }}>
      {SECCIONES.map(s => {
        const active = tab === s;
        // El badge "sin confirmar" solo tiene sentido si esa colecta ocurre el día que estás mirando:
        //  · entre semana, la colecta de SÁBADOS todavía no pasó → no alerta.
        //  · en sábado, los clientes de CABA/SUR/NOROESTE no operan → tampoco alertan (si no, un
        //    sábado te muestra 32/19/33 pendientes que nunca se van a confirmar).
        const esSabadoHoy = new Date(fecha + 'T12:00:00').getDay() === 6;
        const aplicaHoy = s === 'SABADOS' ? esSabadoHoy : !esSabadoHoy;
        // Sin número mientras carga el día (si no, parpadea un conteo falso) ni en días de solo mirar.
        const sinConfirmar = (!aplicaHoy || loading || soloLectura || esFutura) ? 0 : clientes.filter(c => c.activo && (s === 'SABADOS' ? (c.opera_sabados || c.seccion === 'SABADOS') : c.seccion === s)).filter(c => {
          const reg = registros[c.id];
          const estEf = (c.fija && (!reg?.estado || reg.estado === 'blanco')) ? 'amarillo' : (reg?.estado || 'blanco');
          return estEf === 'amarillo';
        }).length;
        return (
          <button key={s} onClick={() => cambiarTab(s)} style={{
            padding:'8px 18px', fontSize:13, fontWeight:600, cursor:'pointer', border:'none',
            background:'transparent', color: active ? BRAND.teal : BRAND.muted,
            borderBottom: active ? `2px solid ${BRAND.teal}` : '2px solid transparent',
            marginBottom:-1, transition:'color 0.15s', display:'inline-flex', alignItems:'center', gap:6,
          }}>
            {s}
            {sinConfirmar > 0 && (
              <span title={`${sinConfirmar} con envíos sin confirmar`}
                style={{ fontSize:11, fontWeight:700, color:'#F5C044', lineHeight:1, marginLeft:-4, transform:'translateY(-6px)' }}>
                {sinConfirmar}
              </span>
            )}
          </button>
        );
      })}
      <div style={{ marginLeft:'auto', display:'flex', gap:4, alignSelf:'center', paddingBottom:4 }}>
        {[['tabla','table','Tabla'],['mapa','map-2','Mapa']].map(([v,ico,lbl]) => (
          <button key={v} onClick={() => setVistaColectas(v)}
            title={v === 'mapa' ? 'Ver las colectas del día en el mapa y asignar por lazo' : 'Ver la tabla por chofer'}
            style={{ display:'inline-flex', alignItems:'center', gap:5, height:32, padding:'0 12px', borderRadius:10, cursor:'pointer', fontSize:13, fontWeight:600, touchAction:'manipulation',
              border:`1px solid ${vistaColectas===v ? BRAND.teal : BRAND.border}`,
              background: vistaColectas===v ? 'rgba(46,230,182,0.12)' : BRAND.faint,
              color: vistaColectas===v ? BRAND.teal : BRAND.muted }}>
            <i className={`ti ti-${ico}`} aria-hidden="true" style={{ fontSize:15 }} />{lbl}
          </button>
        ))}
      </div>
    </div>
  );

  const viewTitles = {
    colectas: 'Colectas',
    arribos: 'Arribos de cadetes',
    pagos: 'Pagos a cadetes',
    clientes: 'Clientes',
    choferes: 'Choferes',
  };

  // ── MAIN RENDER ──
  if (soloArribos) {
    return (
      <div>
        {error && (
          <div style={{ background:'rgba(232,97,95,0.15)', color:'#E8615F', border:'1px solid rgba(232,97,95,0.3)', padding:'10px 14px', borderRadius:10, fontSize:13, marginBottom:'1rem', display:'flex', justifyContent:'space-between', alignItems:'center' }}>
            {error}
            <button onClick={() => setError('')} style={{ background:'none', border:'none', color:'#E8615F', cursor:'pointer', fontSize:16 }}>✕</button>
          </div>
        )}
        {renderArribos()}
      </div>
    );
  }
  const navFlat = sidebarItems.flatMap(g => g.items);
  return (
    <div style={{ display:'flex', flexDirection: esMovil ? 'column' : 'row', gap:0, minHeight:'60vh', borderRadius:14, overflow:'hidden', border:`1px solid ${BRAND.border}` }}>
      {menuChofer && (() => {
        const m = menuChofer;
        const W = m.paso === 'menu' ? 220 : 280;
        const left = Math.max(8, Math.min(m.x - W, window.innerWidth - W - 8));
        const cant = seccionClientes.filter(c => (registros[c.id]?.choferes || []).includes(m.chofer)).length;
        const qn = normNombre(m.q || '');
        const sugeridos = qn ? choferesFull.filter(ch => ch !== m.chofer && normNombre(ch).includes(qn)).slice(0, 8) : [];
        const panel = { position:'fixed', top:m.y, left, width:W, zIndex:1200, background:'#0E1E38', border:'1px solid rgba(255,255,255,0.12)', borderRadius:14, padding: m.paso === 'menu' ? 4 : 12, boxShadow:'0 12px 30px rgba(0,0,0,0.45)', color:BRAND.white, fontSize:13 };
        return (<>
          <div onClick={() => setMenuChofer(null)} style={{ position:'fixed', inset:0, zIndex:1199 }} />
          {m.paso === 'menu' ? (
            <div role="menu" style={panel}>
              <button role="menuitem" onClick={() => setMenuChofer({ ...m, paso:'pasar' })}
                style={{ width:'100%', display:'flex', alignItems:'center', gap:8, padding:'9px 10px', borderRadius:10, border:'none', background:'none', color:BRAND.white, fontSize:13, cursor:'pointer', textAlign:'left', fontFamily:'inherit' }}>
                <span style={{ color:BRAND.muted }}>⇄</span> Pasar colectas a otro chofer
              </button>
            </div>
          ) : (
            <div style={panel}>
              <div style={{ display:'flex', alignItems:'center', gap:6, fontSize:12, color:BRAND.muted, marginBottom:8 }}>
                <button onClick={() => setMenuChofer({ ...m, paso:'menu', q:'', a:null })} aria-label="Volver"
                  style={{ border:'none', background:'none', color:BRAND.muted, cursor:'pointer', padding:0, fontSize:14 }}>←</button>
                Pasar {cant === 1 ? 'la colecta' : `las ${cant} colectas`} de {m.chofer.split(' ')[0]} a…
              </div>
              <input autoFocus value={m.q} placeholder="Buscar chofer..."
                onChange={e => setMenuChofer({ ...m, q: e.target.value, a: null })}
                onKeyDown={e => { if (e.key === 'Escape') setMenuChofer(null); if (e.key === 'Enter' && sugeridos[0]) setMenuChofer({ ...m, a: sugeridos[0], q: sugeridos[0] }); }}
                style={{ ...inpSt, width:'100%', boxSizing:'border-box', fontSize:13, padding:'8px 10px' }} />
              {!m.a && sugeridos.length > 0 && (
                <div style={{ marginTop:6, maxHeight:220, overflowY:'auto' }}>
                  {sugeridos.map(ch => (
                    <button key={ch} onClick={() => setMenuChofer({ ...m, a: ch, q: ch })}
                      style={{ width:'100%', display:'block', padding:'7px 8px', borderRadius:10, border:'none', background:'none', color:BRAND.white, fontSize:13, cursor:'pointer', textAlign:'left', fontFamily:'inherit' }}>
                      {ch}
                    </button>
                  ))}
                </div>
              )}
              {!m.a && qn && sugeridos.length === 0 && <div style={{ marginTop:8, fontSize:12, color:BRAND.muted }}>Ningún chofer con ese nombre.</div>}
              <button disabled={!m.a} onClick={() => { pasarColectas(m.chofer, m.a); setMenuChofer(null); }}
                style={{ marginTop:10, width:'100%', height:34, borderRadius:10, border:'none', background:'#2EE6B6', color:'#04150f', fontWeight:600, fontSize:13, cursor: m.a ? 'pointer' : 'default', opacity: m.a ? 1 : 0.4, fontFamily:'inherit' }}>
                {m.a ? `Pasar a ${m.a}` : 'Elegí un chofer'}
              </button>
            </div>
          )}
        </>);
      })()}

      {/* NAV — barra horizontal en celular (no se come el ancho), sidebar vertical en desktop */}
      {esMovil ? (
        <div style={{
          display:'flex', gap:6, overflowX:'auto', WebkitOverflowScrolling:'touch',
          background:BRAND.navySide, borderBottom:`1px solid ${BRAND.border}`,
          padding:'10px 12px',
        }}>
          {navFlat.map(item => {
            const active = navView === item.id;
            return (
              <button key={item.id} onClick={() => setNavView(item.id)} style={{
                display:'inline-flex', alignItems:'center', gap:6, flexShrink:0,
                padding:'7px 14px', borderRadius:20, cursor:'pointer',
                border:`1px solid ${active ? BRAND.teal : BRAND.border}`,
                background: active ? 'rgba(46,230,182,0.12)' : BRAND.faint,
                color: active ? BRAND.teal : BRAND.muted,
                fontSize:13, fontWeight:600, whiteSpace:'nowrap', touchAction:'manipulation',
              }}>
                <i className={`ti ti-${item.icon}`} aria-hidden="true" style={{ fontSize:16 }} />{item.label}
              </button>
            );
          })}
        </div>
      ) : (
        <div style={{
          width:152, flexShrink:0, background:BRAND.navySide,
          borderRight:`1px solid ${BRAND.border}`,
          padding:'18px 0',
          display:'flex', flexDirection:'column', gap:0,
        }}>
          {sidebarItems.map(group => (
            <div key={group.section} style={{ marginBottom:8 }}>
              <div style={{
                fontSize:10, fontWeight:700, letterSpacing:'0.1em',
                color:'rgba(255,255,255,0.22)', padding:'0 14px 6px',
                textTransform:'uppercase',
              }}>
                {group.section}
              </div>
              {group.items.map(item => {
                const active = navView === item.id;
                return (
                  <button key={item.id} onClick={() => setNavView(item.id)} style={{
                    display:'flex', alignItems:'center', gap:8,
                    width:'100%', padding:'8px 14px', border:'none', cursor:'pointer',
                    background: active ? 'rgba(46,230,182,0.1)' : 'transparent',
                    color: active ? BRAND.teal : BRAND.muted,
                    fontSize:13, fontWeight: active ? 600 : 400,
                    borderLeft: active ? `2px solid ${BRAND.teal}` : '2px solid transparent',
                    textAlign:'left', transition:'all 0.15s',
                  }}>
                    <i className={`ti ti-${item.icon}`} aria-hidden="true" style={{ fontSize:16 }} />
                    {item.label}
                  </button>
                );
              })}
            </div>
          ))}
        </div>
      )}

      {/* MAIN CONTENT */}
      <div style={{ flex:1, padding: esMovil ? '16px 14px' : '20px 24px', background:BRAND.navy, minWidth:0 }}>
        <div style={{ fontSize:16, fontWeight:700, letterSpacing:'-0.01em', marginBottom:16, color:BRAND.white }}>
          {viewTitles[navView]}
        </div>

        {error && (
          <div style={{ background:'rgba(232,97,95,0.15)', color:'#E8615F', border:'1px solid rgba(232,97,95,0.3)', padding:'10px 14px', borderRadius:10, fontSize:13, marginBottom:'1rem', display:'flex', justifyContent:'space-between', alignItems:'center' }}>
            {error}
            <button onClick={() => setError('')} style={{ background:'none', border:'none', color:'#E8615F', cursor:'pointer', fontSize:16 }}>✕</button>
          </div>
        )}

        {navView === 'colectas' && <>
          {zoneTabs}
          {vistaColectas === 'mapa' ? (
            <MapaBoundary onVolver={() => setVistaColectas('tabla')}>
            <Suspense fallback={<div style={{ color:BRAND.muted, padding:'3rem', textAlign:'center' }}>Cargando mapa…</div>}>
              <ColectasMapa
                clientes={seccionClientes}
                registros={registros}
                choferesFull={choferesFull}
                updateRegistro={updateRegistro}
                onGeoUpdate={guardarGeoCliente}
                fecha={fecha}
                setFecha={setFecha}
                tab={tab}
                esMovil={esMovil}
              />
            </Suspense>
            </MapaBoundary>
          ) : renderZona()}
        </>}
        {navView === 'arribos'  && renderArribos()}
        {navView === 'clientes' && renderClientes()}
        {navView === 'choferes' && renderChoferes()}
      </div>
    </div>
  );
}

export default function Colectas({ soloArribos = false, irA }) {
  const [usuario, setUsuario] = useState(() => (getSession() || {}).nombre || '');
  if (!usuario) return <LoginFlexit icono="📦" titulo="Colectas Flexit" onOk={setUsuario} />;
  return <ColectasInner soloArribos={soloArribos} irA={irA} />;
}
