// Agenda personal (26/12/2026): notas propias de cada usuario, siempre a mano arriba de la app.
// No es la Pizarra (esa es del equipo). La privacidad la da la RLS de agenda_notas, no la pantalla.
import { useEffect, useRef } from "react";
import { authedFetch, getSession } from "./auth";
import { montarAgenda } from "./agendaUI";

const URL_NOTAS = "https://svlagoosmxxcsbevkrhy.supabase.co/rest/v1/agenda_notas";
const PAGINA = 1000;

function apiDe(email) {
  const pedir = async (query, opciones) => {
    // Si en otra pestaña entró otro usuario, no mezclar las notas de los dos.
    if ((getSession() || {}).email !== email) throw new Error("cambió la sesión");
    const r = await authedFetch(URL_NOTAS + query, opciones);
    if (!r.ok) throw new Error(`agenda ${r.status}`);
    return r;
  };
  return {
    cargar: async () => {
      const todas = [];
      for (let desde = 0; ; desde += PAGINA) {
        const filas = await (await pedir(`?select=id,texto,dia,minuto,dura,hecha,orden&order=creado_at,id&limit=${PAGINA}&offset=${desde}`)).json();
        todas.push(...filas);
        if (filas.length < PAGINA) return todas;
      }
    },
    guardar: (filas) => pedir("?on_conflict=id", { method: "POST", headers: { Prefer: "resolution=merge-duplicates,return=minimal" }, body: JSON.stringify(filas) }),
    borrar: (ids) => pedir(`?id=in.(${ids.join(",")})`, { method: "DELETE", headers: { Prefer: "return=minimal" } }),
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
