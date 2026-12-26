// Agenda personal (26/12/2026): notas propias de cada usuario, siempre a mano arriba de la app.
// No es la Pizarra (esa es del equipo). La privacidad la da la RLS de agenda_notas, no la pantalla.
import { useEffect, useRef } from "react";
import { authedFetch, getSession } from "./auth";
import { montarAgenda } from "./agendaUI";

const REST = "https://svlagoosmxxcsbevkrhy.supabase.co/rest/v1/";
const PAGINA = 1000;

// Id del usuario, del token de la sesión: distingue las notas propias de las que le compartieron.
function miId() {
  try { return JSON.parse(atob(getSession().access_token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/"))).sub; } catch { return null; }
}

function apiDe(email) {
  const pedir = async (query, opciones) => {
    // Si en otra pestaña entró otro usuario, no mezclar las notas de los dos.
    if ((getSession() || {}).email !== email) throw new Error("cambió la sesión");
    const r = await authedFetch(REST + query, opciones);
    if (!r.ok) throw new Error(`agenda ${r.status}`);
    return r;
  };
  const rpc = (fn, datos = {}) => pedir(`rpc/${fn}`, { method: "POST", body: JSON.stringify(datos) });
  return {
    yo: miId(),
    equipo: async () => (await rpc("agenda_equipo")).json(),
    hecha: (nota, valor) => rpc("agenda_hecha", { nota, valor }),
    salir: (nota) => rpc("agenda_salir", { nota }),
    cargar: async () => {
      const todas = [];
      for (let desde = 0; ; desde += PAGINA) {
        const filas = await (await pedir(`agenda_notas?select=id,usuario,texto,dia,minuto,dura,hecha,orden,compartida&order=creado_at,id&limit=${PAGINA}&offset=${desde}`)).json();
        todas.push(...filas);
        if (filas.length < PAGINA) return todas;
      }
    },
    guardar: (filas) => pedir("agenda_notas?on_conflict=id", { method: "POST", headers: { Prefer: "resolution=merge-duplicates,return=minimal" }, body: JSON.stringify(filas) }),
    borrar: (ids) => pedir(`agenda_notas?id=in.(${ids.join(",")})`, { method: "DELETE", headers: { Prefer: "return=minimal" } }),
  };
}

export default function Agenda({ email }) {
  const host = useRef(null);
  useEffect(() => {
    const h = host.current;
    return montarAgenda(h.shadowRoot || h.attachShadow({ mode: "open" }), apiDe(email));
  }, [email]);
  return <div ref={host} />;
}
