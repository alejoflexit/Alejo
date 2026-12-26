// Agenda personal: ícono fijo arriba que despliega la semana. Vive en un shadow DOM para que sus
// estilos no toquen la app ni al revés. Los datos entran y salen por `api` (ver Agenda.js).
import { H0, HF, dt, mas, hoy, lun, hm, ahora, leer, lugares, aFila, deFila } from "./agendaShared";

const CSS = `:host{color-scheme:dark;--bg:#061225;--ink:#f4f5fa;--ink2:#a7b3cc;--ink3:#8592ae;--teal:#2EE6B6;--azul:#8fc2f0;--line:rgba(150,185,225,.13);--line2:rgba(150,185,225,.24);--disp:'Space Grotesk',-apple-system,'Segoe UI',sans-serif}
*{box-sizing:border-box;min-width:0}
.ag{color:var(--ink);font:15px/1.45 -apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;text-align:left}
button,input,textarea,select{font:inherit;color:inherit}
button{cursor:pointer;background:none;border:0;padding:0}
:focus-visible{outline:2px solid var(--teal);outline-offset:2px}
svg.i{width:18px;height:18px;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round;flex:none}
[hidden]{display:none!important}
@media(prefers-reduced-motion:reduce){*,*::before,*::after{animation:none!important;transition:none!important}}


#pill{position:fixed;z-index:50;top:max(20px,env(safe-area-inset-top));left:50%;translate:-50% 0;width:44px;height:44px;display:grid;place-items:center;border-radius:22px;background:#12243f;border:1px solid var(--line2);box-shadow:0 8px 24px rgba(0,0,0,.35);transition:background .15s}
#pill:hover,#pill[aria-expanded=true]{background:#1a3154}
#pill em{position:absolute;top:-5px;right:-5px;min-width:20px;text-align:center;font:600 13px/20px var(--disp);background:var(--teal);color:#06222b;border-radius:10px;padding:0 5px}
@media(max-width:1200px){#pill{left:auto;right:16px;translate:none}}


#velo{position:fixed;inset:0;z-index:900;background:rgba(2,8,18,.5);opacity:0;pointer-events:none;transition:opacity .2s}
.open #pill{z-index:902}
#panel{position:fixed;z-index:901;top:74px;left:max(12px,50% - 640px);right:max(12px,50% - 640px);height:min(780px,100dvh - 86px);display:flex;flex-direction:column;background:linear-gradient(165deg,#1b3357 0,#0f2140 34%,#0a1730 100%);border:1px solid var(--line2);border-radius:20px;box-shadow:0 30px 80px rgba(0,0,0,.55);overflow:hidden;transform-origin:50% 0;opacity:0;visibility:hidden;transform:translateY(-16px) scale(.98);transition:opacity .18s,transform .24s cubic-bezier(.2,.8,.2,1),visibility 0s .24s}
.open #panel{opacity:1;visibility:visible;transform:none;transition-delay:0s}.open #velo{opacity:1;pointer-events:auto}
.bar{display:flex;align-items:center;gap:8px;padding:14px 16px 10px;flex-wrap:wrap}
.bar h2{font:600 20px/1.2 var(--disp);letter-spacing:-.01em;margin:0 8px 0 4px;white-space:nowrap}
.ic{width:40px;height:40px;border-radius:20px;display:grid;place-items:center;color:var(--ink2)}.ic:hover{background:rgba(150,185,225,.12);color:var(--ink)}.ic[aria-pressed=true]{background:rgba(150,185,225,.18);color:var(--ink)}
.txt{height:36px;padding:0 14px;border-radius:18px;border:1px solid var(--line2);font-size:14px;white-space:nowrap}.txt:hover{background:rgba(150,185,225,.12)}
.sp{flex:1}
#alta{display:flex;gap:8px;margin:0 16px;background:rgba(4,12,26,.45);border:1px solid var(--line2);border-radius:14px;padding:4px 4px 4px 14px;align-items:center}
#alta:focus-within{border-color:var(--azul)}
#nueva{flex:1;height:42px;background:none;border:0;outline:0;font-size:16px}#nueva::placeholder{color:var(--ink3)}
#alta button{height:40px;padding:0 16px;border-radius:11px;background:var(--teal);color:#06222b;font-weight:600}
#lee{min-height:34px;padding:7px 20px;font-size:13px;color:var(--ink2);display:flex;gap:6px 14px;flex-wrap:wrap}#lee b{color:var(--ink);font-weight:600}
#lee button{color:var(--azul)}#lee button:hover{text-decoration:underline}


#cuerpo{flex:1;min-height:0;display:flex;border-top:1px solid var(--line)}
#sc{flex:1;overflow:auto;overscroll-behavior:contain;scrollbar-width:thin;scrollbar-color:rgba(150,185,225,.3) transparent}
#g{display:grid;grid-template-columns:52px repeat(var(--n),minmax(0,1fr));position:relative}
.hd{position:sticky;top:0;z-index:6;background:#10223f;border-bottom:1px solid var(--line2);padding:8px 5px 6px;text-align:center}
.hd+.hd{border-left:1px solid var(--line)}
.hd small{display:block;font-size:13px;color:var(--ink2)}.hd strong{font:600 24px/1.1 var(--disp)}
.hd.h{background:#1c365c}.hd.h strong,.hd.h small{color:var(--teal)}
.hd.sobre,.col.sobre{box-shadow:inset 0 0 0 1px var(--azul)}
.col{position:relative;height:calc(18*var(--hh));border-left:1px solid var(--line);background:repeating-linear-gradient(to bottom,transparent 0,transparent calc(var(--hh) - 1px),var(--line) calc(var(--hh) - 1px),var(--line) var(--hh))}
.col.h{background-color:rgba(143,194,240,.07)}
.hs{position:relative}.hs i{position:absolute;right:8px;translate:0 -50%;font:normal 13px/1 var(--disp);color:var(--ink3)}
.n{position:absolute;overflow:hidden;text-align:left;border-radius:8px;padding:3px 7px;background:#28466f;border:1px solid rgba(143,194,240,.42);border-left:3px solid var(--azul);font-size:13px;line-height:1.25;cursor:grab;user-select:none;-webkit-user-select:none;touch-action:manipulation}
.n:hover{background:#31537f}.n b{font-weight:600;display:block;overflow-wrap:break-word}.n.c b{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.n span{color:#c3d6ee;font-size:12px}
.n.ok{background:#12233f;border-color:var(--line2);border-left-color:#56709a;color:var(--ink3)}.n.ok b{text-decoration:line-through;font-weight:500}.n.ok span{color:var(--ink3)}
.hd .n{position:relative;margin-top:4px;width:100%}
.n.fan,.l.fan{opacity:.35}
#vuela{position:fixed;z-index:905;pointer-events:none;box-shadow:0 14px 34px rgba(0,0,0,.5);background:#3d659a;cursor:grabbing}
.asa{position:absolute;left:0;right:0;bottom:0;height:8px;cursor:ns-resize}
#ya{position:absolute;left:0;right:0;height:2px;background:var(--teal);z-index:3;pointer-events:none}#ya::before{content:'';position:absolute;left:-4px;top:-3px;width:8px;height:8px;border-radius:4px;background:var(--teal)}
#su{width:272px;cursor:text;border-left:1px solid var(--line2);padding:14px;overflow:auto;background:rgba(4,12,26,.25)}#su.sobre{box-shadow:inset 0 0 0 1px var(--azul)}
#su h3,#res h3{font:600 15px/1.3 var(--disp);margin:0 0 6px}#su p{font-size:13px;color:var(--ink2);margin:4px 0}
.l{display:flex;align-items:flex-start;gap:10px;position:relative}
.l button{flex:none;width:22px;height:22px;margin:9px 0;position:relative}.l button::before{content:'';position:absolute;inset:-10px -8px}
.l .c{border-radius:11px;border:1.6px solid var(--ink3);display:grid;place-items:center;transition:background .15s,border-color .15s}.l .c:hover{border-color:var(--teal)}
.l .c svg{width:12px;height:12px;stroke:#06222b;stroke-width:2.4;opacity:0}.l.ok .c{background:var(--teal);border-color:var(--teal)}.l.ok .c svg{opacity:1}
.l .tx{flex:1;border-bottom:1px solid var(--line)}.l small{display:block;margin-top:-6px;padding-bottom:8px;font-size:13px;color:var(--azul)}
.l textarea{display:block;width:100%;height:40px;resize:none;overflow:hidden;background:none;border:0;outline:0;border-radius:0;padding:9px 0 10px;font-size:15px;line-height:21px}
.l.ok textarea{text-decoration:line-through;color:var(--ink3)}
.l.antes{box-shadow:0 -2px 0 var(--teal)}.l textarea:not(:focus){cursor:grab}
.l .f,.l .s{color:var(--ink3);opacity:.75}.l .f svg,.l .s svg{width:16px;height:16px}.l .f:hover,.l .s:hover{color:var(--ink)}.l .s.si{color:var(--azul);opacity:1}
.n .g{width:13px;height:13px;margin-right:4px;vertical-align:-2px;color:var(--azul)}.n.aj{background:#1d4256;border-color:rgba(120,205,220,.42);border-left-color:#78cddc;cursor:pointer}.n.aj:hover{background:#255068}.n.aj .g,.l.aj small{color:#78cddc}.n.ok.aj{background:#12233f}
.l.aj textarea{cursor:default}
.l.nueva{width:100%;color:var(--ink3);text-align:left;font-size:15px;line-height:40px;height:40px}.l.nueva i{width:22px;height:22px;margin:9px 0;border-radius:11px;border:1.6px dashed var(--ink3);opacity:.7}
@media(hover:hover){.l .f{opacity:0}.l:hover .f,.l:focus-within .f{opacity:1}}
@media(pointer:coarse),(max-width:640px){.l textarea,.l.nueva{font-size:16px}}
#res{flex:1;overflow:auto;padding:16px 20px}.r{display:flex;width:100%;gap:16px;text-align:left;padding:12px 4px;border-bottom:1px solid var(--line)}.r span{width:130px;flex:none;color:var(--ink2)}.r.ok b{text-decoration:line-through;color:var(--ink3)}.r b{font-weight:500}
#tira{display:none;grid-template-columns:repeat(8,1fr);gap:3px;padding:8px 10px;border-top:1px solid var(--line)}
#tira button{height:54px;border-radius:12px;font-size:13px;color:var(--ink2);line-height:1.2}#tira b{display:block;font:600 18px/1.2 var(--disp);color:var(--ink)}#tira .h b{color:var(--teal)}#tira [aria-pressed=true]{background:rgba(143,194,240,.2)}#tira i{display:block;width:4px;height:4px;border-radius:2px;margin:1px auto 0;background:var(--azul)}
.pie{display:flex;gap:4px 14px;flex-wrap:wrap;padding:9px 20px;border-top:1px solid var(--line);font-size:13px;color:var(--ink2)}.pie button{color:var(--azul)}
@media(max-width:1000px){#su{width:204px;padding:12px 10px}#panel{transform-origin:100% 0}}
@media(max-width:820px){#cuerpo{flex-direction:column}#su{width:auto;max-height:168px;border-left:0;border-top:1px solid var(--line2);flex:none}#g{grid-template-columns:40px repeat(var(--n),minmax(0,1fr))}.hs i{right:5px}.n{padding:3px 5px}}
.mv #tira{display:grid}.mv .hd strong,.mv .hd small{display:none}.mv .hd{min-height:8px;padding:2px 6px}.mv #su{max-height:none;flex:1;border:0}.mv #g{grid-template-columns:48px 1fr}.mv .n{font-size:15px;cursor:pointer}.mv .bar{padding:10px 8px 8px;flex-wrap:nowrap;gap:2px}.mv .bar h2{font-size:18px;margin-right:2px}.mv #alta{margin:0 10px}.mv #lee{padding:7px 14px}.mv #lee .ej+.ej{display:none}


#ed,#co{position:fixed;z-index:910;width:312px;background:#1a2f50;border:1px solid var(--line2);border-radius:18px;box-shadow:0 24px 60px rgba(0,0,0,.6);padding:14px}
#ed textarea{width:100%;height:72px;resize:none;background:none;border:0;outline:0;font-size:17px;font-weight:600;line-height:1.35}
#ed label,#co label,#ecomp{display:flex;align-items:center;justify-content:space-between;border-top:1px solid var(--line);min-height:46px;color:var(--ink2);font-size:14px}
#ed input,#ed select,#co input{background:rgba(4,12,26,.4);border:0;border-radius:8px;height:34px;padding:0 8px;font-size:16px;color:var(--ink)}
#ed div,#co .bt{display:flex;gap:8px;margin-top:10px}#ed div button,#co .bt button{flex:1;height:44px;border-radius:12px;background:rgba(150,185,225,.14);font-weight:600;font-size:14px}#ed #eok,#co #cok{background:var(--teal);color:#06222b}#ed #edel{color:#ff9d9a}
#ecomp{width:100%}.fe{display:flex;align-items:center;gap:6px}#ereloj{width:40px;height:40px;border-radius:20px;display:grid;place-items:center;color:var(--ink3)}#ereloj:hover,#ereloj[aria-expanded=true]{background:rgba(150,185,225,.16);color:var(--ink)}#ereloj.si{color:var(--teal)}
#ecomp b{font-weight:500;color:var(--ink);text-align:right}#ed :disabled{opacity:.75;-webkit-text-fill-color:var(--ink)}
#co{z-index:912}#co h3{font:600 17px/1.3 var(--disp);margin:2px 0 12px}#cg{display:flex;flex-wrap:wrap;gap:8px;margin-bottom:12px}
#cg button{height:40px;padding:0 14px;border-radius:20px;border:1px solid var(--line2);font-size:14px}#cg [aria-pressed=true]{background:var(--azul);border-color:var(--azul);color:#0b1a30;font-weight:600}
#co p{margin:0 0 4px;font-size:13px;color:var(--ink2)}
#avisos{position:fixed;z-index:2900;top:max(74px,env(safe-area-inset-top));right:16px;width:340px;max-width:calc(100vw - 32px);display:grid;gap:10px}
.open #avisos{top:204px;right:max(24px,50% - 628px)}@media(max-width:820px){.open #avisos{top:auto;bottom:max(16px,env(safe-area-inset-bottom))}}
.av{background:#1a2f50;border:1px solid var(--teal);border-radius:18px;box-shadow:0 24px 60px rgba(0,0,0,.6);padding:14px;animation:baja .25s cubic-bezier(.2,.8,.2,1)}@keyframes baja{from{opacity:0;transform:translateY(-14px)}}
.av small{font-size:13px;color:var(--teal);font-weight:600}.av p{margin:2px 0 12px;font-size:17px;font-weight:600;line-height:1.35;overflow-wrap:anywhere;max-height:95px;overflow:auto}
.av div{display:flex;gap:8px}.av button{flex:1;height:44px;border-radius:12px;background:rgba(150,185,225,.14);font-weight:600;font-size:14px}.av [data-a=hecha]{background:var(--teal);color:#06222b}
#toast{position:fixed;z-index:920;bottom:max(24px,env(safe-area-inset-bottom));left:50%;translate:-50% 0;background:#e9eff8;color:#0b1a30;border-radius:14px;padding:10px 16px;display:flex;gap:16px;font-size:14px;box-shadow:0 12px 36px rgba(0,0,0,.5);white-space:nowrap}#toast button{font-weight:700;color:#0a5c8f}
@media(max-width:640px){#ed,#co{left:8px!important;right:8px;top:auto!important;bottom:8px;width:auto}#panel{left:8px;right:8px;height:calc(100dvh - 82px)}}`;

const HTML = `<button id="pill" aria-expanded="false" aria-controls="panel"><svg class="i"><rect x="2" y="3" width="14" height="13" rx="3"/><path d="M2 7h14M6 1v3M12 1v3"/></svg><em id="cuenta"></em></button>
<div id="velo"></div>
<section id="panel" role="dialog" aria-label="Agenda personal" inert>
<div class="bar"><h2 id="mes"></h2><button class="ic" id="ant" aria-label="Anterior"><svg class="i"><path d="M11 4 6 9l5 5"/></svg></button><button class="txt" id="hoy">Hoy</button><button class="ic" id="sig" aria-label="Siguiente"><svg class="i"><path d="m7 4 5 5-5 5"/></svg></button><div class="sp"></div><button class="ic" id="lupa" aria-label="Buscar en mis notas" aria-pressed="false"><svg class="i"><circle cx="8" cy="8" r="5"/><path d="m12 12 4 4"/></svg></button><button class="ic" id="cerrar" aria-label="Cerrar agenda"><svg class="i"><path d="m4 4 10 10M14 4 4 14"/></svg></button></div>
<form id="alta"><input id="nueva" maxlength="1000" autocomplete="off" enterkeyhint="done" aria-label="Nueva nota" placeholder="Anotá como lo dirías: llamar al taller mañana 15hs"><button id="ok">Anotar</button></form>
<div id="lee" aria-live="polite"></div>
<div id="tira"></div><div id="cuerpo"><div id="sc"><div id="g"></div></div><aside id="su"></aside><div id="res" hidden></div></div>
<div class="pie"><span>Tus notas las ves solo vos, salvo las que compartís.</span><button type="button" id="permiso" hidden>Activar notificaciones en esta compu</button><span id="estado" role="status"></span></div>
</section>
<form id="ed" role="dialog" aria-label="Editar nota" hidden><textarea id="et" maxlength="2000" aria-label="Nota" placeholder="¿Qué querés anotar?"></textarea><label>Día<span class="fe"><input type="date" id="edia"><button type="button" id="ereloj" aria-expanded="false" aria-controls="ehora"><svg class="i" viewBox="0 0 18 18"><circle cx="9" cy="9" r="7"/><path d="M9 5v4l2.500 1.500"/></svg></button></span></label><section id="ehora" hidden><label>Hora<input type="time" id="eho" step="900"></label><label>Dura<select id="edu"><option value="15">15 min</option><option value="30">30 min</option><option value="45">45 min</option><option value="60">1 hora</option><option value="90">1 h 30</option><option value="120">2 horas</option><option value="180">3 horas</option><option value="240">4 horas</option></select></label></section><button type="button" id="ecomp"><span>Compartir</span><b></b></button><div><button type="button" id="edel">Borrar</button><button type="button" id="edone">Hecha</button><button id="eok">Listo</button></div></form>
<form id="co" role="dialog" aria-label="Compartir nota" hidden><h3>Compartir con</h3><div id="cg"></div><label id="cl">Día<input type="date" id="cdia"></label><p id="ch"></p><div class="bt"><button type="button" id="cno">Cancelar</button><button id="cok">Compartir</button></div></form>
<div id="avisos" role="alert"></div>
<div id="toast" role="status" hidden><span></span><button>Deshacer</button></div>`;

export function montarAgenda(sombra, api) {
sombra.innerHTML = '<style>'+CSS+'</style><div class="ag">'+HTML+'</div>';
const root=sombra.querySelector('.ag'),$=i=>sombra.getElementById(i);
const sueltas=[],escucha=(t,f)=>{window.addEventListener(t,f);sueltas.push(()=>window.removeEventListener(t,f))};
const esc=s=>String(s).replace(/[&<>"']/g,c=>'&#'+c.charCodeAt(0)+';');
const p2=n=>String(n).padStart(2,'0');
const DS=['dom','lun','mar','mié','jue','vie','sáb'],DL=['domingo','lunes','martes','miércoles','jueves','viernes','sábado'],ME=['enero','febrero','marzo','abril','mayo','junio','julio','agosto','septiembre','octubre','noviembre','diciembre'];
const nom=d=>d===hoy()?'hoy':d===mas(hoy(),1)?'mañana':DL[dt(d).getDay()]+' '+dt(d).getDate()+'/'+(dt(d).getMonth()+1);
const uuid=()=>crypto.randomUUID?crypto.randomUUID():'10000000-1000-4000-8000-100000000000'.replace(/[018]/g,c=>(+c^(crypto.getRandomValues(new Uint8Array(1))[0]&(15>>(+c/4)))).toString(16));
const N=(t,d,h=null,m=30,ok=false,o=Date.now()/1000)=>({id:uuid(),t,d,h,m,ok,o,de:null,con:[]});
// Equipo y notas ajenas: las que otro me compartió se ven y se marcan hechas, no se editan.
let equipo=[];const ajena=n=>!!n.de&&n.de!==api.yo,otros=()=>equipo.filter(p=>!p.yo),nombre=i=>equipo.find(p=>p.id===i)?.nombre||'un compañero';
const conQuien=n=>{if(ajena(n))return'De '+nombre(n.de);const c=n.con;if(!c.length)return'';if(c.length>2&&otros().every(p=>c.includes(p.id)))return'Con todo el equipo';return'Con '+(c.length>2?nombre(c[0])+' y '+(c.length-1)+' más':c.map(nombre).join(' y '))};
let S=[],vivo=true,cargada=false;
let arr=null,traga=false;
let dia=hoy(),modo='dia',busca=false,sel=null,previo=null,tt;
// Guardado: compara contra lo último confirmado por la base y manda solo lo que cambió.
const base=new Map();let tg=null,mandando=false;
const huella=n=>JSON.stringify(aFila(n)),hechaEnBase=n=>base.has(n.id)&&JSON.parse(base.get(n.id)).hecha;
function cambios(){const ids=new Set(S.map(n=>n.id)),dif=S.filter(n=>n.t.trim()&&base.get(n.id)!==huella(n));
 return{sube:dif.filter(n=>!ajena(n)),marca:dif.filter(n=>ajena(n)&&hechaEnBase(n)!==n.ok),baja:[...base.keys()].filter(i=>!ids.has(i))}}
const sucio=()=>{const c=cambios();return c.sube.length+c.marca.length+c.baja.length>0};
const estado=t=>{$('estado').textContent=t};
function guarda(){clearTimeout(tg);tg=setTimeout(manda,600)}
async function manda(){clearTimeout(tg);if(mandando)return;const{sube,marca,baja}=cambios();if(!sube.length&&!marca.length&&!baja.length){estado('');return}
 mandando=true;let ok=true;const pone=l=>l.map(n=>[n.id,huella(n)]).forEach(([i,x])=>base.set(i,x));
 try{// `hecha` viaja solo si la cambié yo, para no pisar la marca de un compañero.
  const con=sube.filter(n=>!base.has(n.id)||hechaEnBase(n)!==n.ok),sin=sube.filter(n=>!con.includes(n)),copia=l=>JSON.parse(JSON.stringify(l));
  for(const[l,f]of[[con,x=>x],[sin,({hecha,...x})=>x]])if(l.length){const c=copia(l);await api.guardar(c.map(aFila).map(f));pone(c)}
  for(const n of copia(marca)){await api.hecha(n.id,n.ok);pone([n])}
  const suyas=baja.filter(i=>fuera.has(i)),mias=baja.filter(i=>!fuera.has(i));
  for(const i of suyas){await api.salir(i);base.delete(i)}if(mias.length){await api.borrar(mias);mias.forEach(i=>base.delete(i))}}catch{ok=false}
 mandando=false;if(!vivo)return;estado(ok?'':'Sin guardar todavía. Reintentando…');if(!ok)tg=setTimeout(manda,5000);else if(sucio())guarda()}
const fuera=new Set(); // ids de notas ajenas
async function trae(eq){if(cargada&&(sel||arr||mandando||escribe()||sucio()))return;let f;try{let q;[f,q]=await Promise.all([api.cargar(),eq||!equipo.length?api.equipo():equipo]);equipo=q}catch{if(vivo&&!cargada){estado('No se pudieron cargar tus notas. Reintentando…');setTimeout(()=>vivo&&trae(),5000)}return}
 if(!vivo||(cargada&&(sel||arr||mandando||escribe()||sucio())))return;const ids=new Set(f.map(x=>x.id)),nuevas=S.filter(n=>!ids.has(n.id)&&!base.has(n.id));const antes=new Set(base.keys());base.clear();S=f.map(deFila);const llegan=cargada?S.filter(n=>ajena(n)&&!antes.has(n.id)):[];S.filter(ajena).forEach(n=>fuera.add(n.id));S.forEach(n=>base.set(n.id,huella(n)));S.push(...nuevas);cargada=true;estado('');setTimeout(revisa,0);if(nuevas.length)guarda();pinta();if(llegan.length)aviso(llegan.length>1?'Te compartieron '+llegan.length+' notas':nombre(llegan[0].de)+' te compartió: '+(llegan[0].t.length>40?llegan[0].t.slice(0,40)+'…':llegan[0].t),false)}
const foto=()=>{previo=JSON.stringify(S)};
function aviso(t,deshacer=true){$('toast').lastElementChild.hidden=!deshacer;$('toast').firstElementChild.textContent=t;$('toast').hidden=false;clearTimeout(tt);tt=setTimeout(()=>$('toast').hidden=true,5000)}
const movil=()=>window.innerWidth<=640;

const GENTE='<path d="M6.500 8.500a2.700 2.700 0 1 0 0-5.400 2.700 2.700 0 0 0 0 5.400M1.500 15c.3-2.600 2.300-4 5-4s4.700 1.400 5 4M12 3.400a2.600 2.600 0 0 1 0 4.900M13.700 11.300c1.600.6 2.600 1.900 2.800 3.700"/>';
const pieza=(n,st='',c='')=>`<div class="n ${n.ok?'ok ':''}${ajena(n)?'aj ':''}${c}" title="${esc(n.t+(conQuien(n)?' · '+conQuien(n):''))}" data-id="${n.id}" role="button" tabindex="0" style="${st}"><b>${conQuien(n)?`<svg class="i g" viewBox="0 0 18 18">${GENTE}</svg>`:''}${esc(n.t)||'Nota nueva'}</b>${n.h!=null&&!c?`<span>${hm(n.h)}${conQuien(n)?' · '+esc(conQuien(n)):''}</span>`:''}${n.h!=null&&!movil()&&!ajena(n)?'<i class="asa"></i>':''}</div>`;
// Bloc de notas sin día: renglones con círculo, como la lista de Notas del iPhone.
const renglon=n=>`<div class="l ${n.ok?'ok ':''}${ajena(n)?'aj':''}" data-id="${n.id}"><button type="button" class="c" role="checkbox" aria-checked="${n.ok}" aria-label="Hecha"><svg class="i" viewBox="0 0 12 12"><path d="m2.5 6.5 2.5 2.5 4.500-5.500"/></svg></button><div class="tx"><textarea rows="1" maxlength="2000" enterkeyhint="next" aria-label="Nota"${ajena(n)?' readonly':''}>${esc(n.t)}</textarea>${conQuien(n)?`<small>${esc(conQuien(n))}</small>`:''}</div>${ajena(n)?'':`<button type="button" class="s ${n.con.length?'si':''}" title="Compartir" aria-label="Compartir"><svg class="i" viewBox="0 0 18 18">${GENTE}</svg></button>`}<button type="button" class="f" title="Ponerle día o borrar" aria-label="Ponerle día o borrar"><svg class="i" viewBox="0 0 18 18"><rect x="2" y="3" width="14" height="13" rx="3"/><path d="M2 7h14M6 1v3M12 1v3"/></svg></button></div>`;
const escribe=()=>{const a=sombra.activeElement;return a&&a.matches('#su textarea')?a:null};
const alto=t=>{t.style.height='auto';t.style.height=t.scrollHeight+1+'px'};
const deRenglon=el=>S.find(n=>n.id===el.closest('.l').dataset.id);
const cursor=t=>{t.focus();t.setSelectionRange(t.value.length,t.value.length)};
// Lugar entre dos renglones: el orden es un número y el nuevo va al medio.
const entre=(a,b)=>a&&b?(a.o+b.o)/2:a?a.o+1:b?b.o-1:Date.now()/1000;
function renglonNuevo(tras){escribe()?.blur();const l=S.filter(n=>!n.d&&!n.ok).sort((x,y)=>x.o-y.o),i=tras&&!tras.ok?l.indexOf(tras):l.length-1,n=N('',null);n.o=i>=0&&i<l.length-1?entre(l[i],l[i+1]):Math.max(n.o,i>=0?l[i].o+1e-3:0);S.push(n);pinta();const t=root.querySelector(`#su [data-id="${n.id}"] textarea`);t.focus();t.scrollIntoView({block:'nearest'})}
const HH=()=>movil()?56:46;
function pinta(){const T=hoy(),mv=movil(),L=lun(dia),ds=mv?[dia]:[0,1,2,3,4,5,6].map(i=>mas(L,i)),hh=HH();
 $('panel').classList.toggle('mv',mv);const a=dt(L),b=dt(mas(L,6)),M=mv?dt(dia):a;
 $('mes').textContent=mv?DL[M.getDay()][0].toUpperCase()+DL[M.getDay()].slice(1)+' '+M.getDate():a.getMonth()===b.getMonth()?`${a.getDate()} al ${b.getDate()} de ${ME[a.getMonth()]}`:`${a.getDate()} ${ME[a.getMonth()].slice(0,3)} al ${b.getDate()} ${ME[b.getMonth()].slice(0,3)}`;
 $('g').style.cssText=`--n:${ds.length};--hh:${hh}px`;
 let s='<div class="hd"></div>'+ds.map(d=>`<div class="hd ${d===T?'h':''}" data-d="${d}"><small>${DS[dt(d).getDay()]}</small><strong>${dt(d).getDate()}</strong>${S.filter(n=>n.d===d&&n.h==null).map(n=>pieza(n,'','c')).join('')}</div>`).join('');
 s+='<div class="hs">'+Array.from({length:HF-H0-1},(_,i)=>`<i style="top:${(i+1)*hh}px">${H0+i+1}</i>`).join('')+'</div>';
 s+=ds.map(d=>{const x=S.filter(n=>n.d===d&&n.h!=null),o=lugares(x);return`<div class="col ${d===T?'h':''}" data-d="${d}">${x.map(n=>{const[c,k]=o[n.id],al=Math.max(n.m,30)*hh/60-2;return pieza(n,`top:${(n.h-H0*60)*hh/60}px;height:${al}px;left:calc(${c/k*100}% + 2px);width:calc(${100/k}% - 4px)`,al<34?'c':'')}).join('')}${d===T&&ahora()>=H0*60?`<div id="ya" style="top:${(ahora()-H0*60)*hh/60}px"></div>`:''}</div>`}).join('');
 $('g').innerHTML=s;
 const su=S.filter(n=>!n.d).sort((x,y)=>x.o-y.o);if(!escribe())$('su').innerHTML='<h3>Notas</h3>'+[...su.filter(n=>!n.ok),...su.filter(n=>n.ok)].map(renglon).join('')+'<button type="button" class="l nueva"><i></i>Nueva nota</button>';
 $('tira').innerHTML=[0,1,2,3,4,5,6].map(i=>{const d=mas(L,i);return`<button data-d="${d}" class="${d===T?'h':''}" aria-pressed="${modo==='dia'&&d===dia}">${DS[dt(d).getDay()]}<b>${dt(d).getDate()}</b>${S.some(n=>n.d===d&&!n.ok)?'<i></i>':''}</button>`}).join('')+`<button data-d="" aria-pressed="${modo==='su'}">Notas<b style="font-size:14px">${su.length}</b></button>`;
 $('sc').hidden=busca||(mv&&modo==='su');$('su').hidden=busca||(mv&&modo!=='su');$('res').hidden=!busca;$('tira').hidden=busca;
 if(busca){const q=$('nueva').value.trim().toLowerCase(),r=S.filter(n=>n.t.toLowerCase().includes(q)).sort((x,y)=>(y.d||'9')<(x.d||'9')?-1:1);$('res').innerHTML=r.length?r.map(n=>`<button class="r ${n.ok?'ok':''}" data-id="${n.id}"><span>${n.d?nom(n.d)+(n.h!=null?' '+hm(n.h):''):'Notas'}</span><b>${esc(n.t)}</b></button>`).join(''):'<p>No hay notas con ese texto.</p>'}
 const pend=S.filter(n=>n.d===T&&!n.ok),px=pend.filter(n=>n.h!=null&&n.h+n.m>=ahora()).sort((x,y)=>x.h-y.h)[0];
 $('cuenta').textContent=pend.length;$('cuenta').hidden=!pend.length;$('pill').title=px?'Agenda. Próxima: '+hm(px.h)+' '+px.t:'Agenda';$('pill').setAttribute('aria-label','Agenda, '+pend.length+' pendientes hoy');
 $('su').querySelectorAll('textarea').forEach(alto);
 lectura()}
function lectura(){const v=$('nueva').value,el=$('lee');if(busca){el.textContent='Buscando en todas tus notas';return}
 if(v.trim()){const r=leer(v);el.innerHTML=`<span><b>${esc(r.t)||'Falta el texto'}</b> · ${r.d?nom(r.d)+(r.h!=null?` de ${hm(r.h)} a ${hm(r.h+r.m)}`:', sin hora'):'queda en Notas'}</span>`;return}
 const v0=S.filter(n=>n.d&&n.d<hoy()&&!n.ok&&!ajena(n)).length;
 el.innerHTML=(v0?`<span><b>${v0===1?'Quedó 1 nota':`Quedaron ${v0} notas`} sin hacer</b> de días anteriores</span><button id="pasar" type="button">${v0===1?'Pasarla':'Pasarlas'} a hoy</button>`:['reunión lunes 10:30 por 45 min','pagar seguro 5/1'].map(e=>`<button class="ej" type="button">${e}</button>`).join(''))}
function abrir(o){root.classList.toggle('open',o);$('panel').inert=!o;$('pill').setAttribute('aria-expanded',o);if(o){trae(true);dia=hoy();modo='dia';pinta();irHora();if(window.matchMedia('(hover:hover)').matches)$('nueva').focus({preventScroll:true})}else{cierraCo();listo();escribe()?.blur();manda();if(busca)buscar(false);$('pill').focus({preventScroll:true})}}
const irHora=()=>{$('sc').scrollTop=Math.max(0,(Math.min(ahora(),1200)/60-H0-2)*HH())};
function buscar(b){busca=b;$('nueva').value='';$('lupa').setAttribute('aria-pressed',b);$('ok').hidden=b;$('nueva').placeholder=b?'Buscar en mis notas':'Anotá como lo dirías: llamar al taller mañana 15hs';pinta()}
function editar(id,x,y){listo();sel=S.find(n=>n.id===id);if(!sel)return;foto();const e=$('ed');$('et').value=sel.t;$('edia').value=sel.d||'';$('eho').value=sel.h!=null?p2(Math.floor(sel.h/60))+':'+p2(sel.h%60):'';if(![...$('edu').options].some(o=>+o.value===sel.m))$('edu').add(new Option(sel.m+' min',sel.m));$('edu').value=sel.m;verHora(false);pintaReloj();$('edone').textContent=sel.ok?'Reabrir':'Hecha';const aj=ajena(sel);['et','edia','eho','edu','ecomp'].forEach(i=>{$(i).disabled=aj});$('edel').textContent=aj?'Quitar':'Borrar';$('ecomp').firstElementChild.textContent=aj?'Compartida':'Compartir';$('ecomp').lastElementChild.textContent=conQuien(sel)||'Solo yo';e.hidden=false;e.style.left=Math.max(12,Math.min(x,window.innerWidth-324))+'px';e.style.top=Math.max(12,Math.min(y,window.innerHeight-e.offsetHeight-12))+'px';if(!sel.t||!movil())$('et').focus()}
function listo(){if(!sel)return;$('ed').hidden=true;const v=sel;sel=null;if(!v.t.trim()){S=S.filter(n=>n!==v);if(base.has(v.id))aviso('Nota borrada')}guarda();pinta()}
// La hora y la duración van detrás del reloj: verde si la nota tiene hora.
function verHora(v){$('ehora').hidden=!v;$('ereloj').setAttribute('aria-expanded',v);const e=$('ed');if(v&&!movil())e.style.top=Math.max(12,Math.min(parseFloat(e.style.top),window.innerHeight-e.offsetHeight-12))+'px'}
function pintaReloj(){const t=sel.h!=null?hm(sel.h)+' · '+$('edu').selectedOptions[0]?.text:'Ponerle hora';$('ereloj').title=t;$('ereloj').setAttribute('aria-label',sel.h!=null?'Hora: '+t:t);$('ereloj').classList.toggle('si',sel.h!=null)}
$('ereloj').onclick=()=>verHora($('ehora').hidden);
$('ed').oninput=()=>{sel.t=$('et').value;sel.d=$('edia').value||null;const h=$('eho').value;sel.h=h&&sel.d?Math.max(H0*60,Math.min(1425,+h.slice(0,2)*60+ +h.slice(3))):null;if(h&&!sel.d){sel.d=hoy();$('edia').value=sel.d;sel.h=Math.max(H0*60,+h.slice(0,2)*60+ +h.slice(3))}sel.m=Math.min(+$('edu').value,HF*60-(sel.h??0));guarda();pinta();pintaReloj()};
$('ed').onsubmit=e=>{e.preventDefault();listo()};
$('et').onkeydown=e=>{if(e.key==='Enter'&&!e.shiftKey){e.preventDefault();listo()}};
$('edone').onclick=()=>{sel.ok=!sel.ok;listo()};
$('edel').onclick=()=>{if(ajena(sel)&&$('edel').textContent==='Quitar'){$('edel').textContent='¿Quitar?';return}const aj=ajena(sel),con=sel.con.length;const vacia=!sel.t.trim();S=S.filter(n=>n!==sel);sel=null;$('ed').hidden=true;guarda();pinta();if(!vacia)aviso(aj?'Quitada de tu agenda':con?'Borrada para todos':'Nota borrada',!aj)};
// Compartir: se eligen compañeros y, si la nota no tiene día, en qué día les aparece.
let cs=null,cq=[];
const cierraCo=()=>{cs=null;$('co').hidden=true};
function pintaCo(){const o=otros(),t=o.length&&o.every(p=>cq.includes(p.id));$('cg').innerHTML=o.length?`<button type="button" data-p="*" aria-pressed="${!!t}">Todos</button>`+o.map(p=>`<button type="button" data-p="${p.id}" aria-pressed="${cq.includes(p.id)}">${esc(p.nombre)}</button>`).join(''):'<p>No hay otros usuarios para compartir.</p>';
 const n=S.find(x=>x.id===cs);$('cok').disabled=!cq.length&&!n?.con.length;$('cok').style.opacity=$('cok').disabled?.45:1;$('cok').textContent=n?.con.length?(cq.length?'Guardar':'Dejar de compartir'):'Compartir';
 $('ch').textContent=n?.d||$('cdia').value?'Les aparece en el calendario de ese día. La pueden marcar hecha, no editar.':'Sin día, les aparece en sus Notas. La pueden marcar hecha, no editar.'}
function compartir(id,x,y){listo();const n=S.find(k=>k.id===id);if(!n||ajena(n)||!n.t.trim())return;cs=id;cq=[...n.con];$('cl').hidden=!!n.d;$('cdia').value=n.d||hoy();pintaCo();const e=$('co');e.hidden=false;e.style.left=Math.max(12,Math.min(x,window.innerWidth-324))+'px';e.style.top=Math.max(12,Math.min(y,window.innerHeight-e.offsetHeight-12))+'px'}
$('cg').onclick=e=>{const p=e.target.dataset.p;if(!p)return;const t=otros().map(q=>q.id);cq=p==='*'?(t.every(i=>cq.includes(i))?[]:t):cq.includes(p)?cq.filter(i=>i!==p):[...cq,p];pintaCo();$('cg').querySelector(`[data-p="${p}"]`)?.focus()};
$('cdia').oninput=pintaCo;$('cno').onclick=cierraCo;
$('co').onsubmit=e=>{e.preventDefault();const n=S.find(k=>k.id===cs);if(n){foto();n.con=[...cq];if(!n.d&&cq.length&&$('cdia').value)n.d=$('cdia').value;guarda();aviso(cq.length?'Compartida: '+conQuien(n).replace('Con','con'):'Ya no está compartida')}cierraCo();pinta()};
$('ecomp').onclick=()=>{if(!sel.t.trim()){$('et').focus();return}const q=$('ed').getBoundingClientRect();compartir(sel.id,q.left,q.top)};
$('panel').addEventListener('click',e=>{if(cs){cierraCo();e.stopPropagation()}},true);
$('toast').lastElementChild.onclick=()=>{if(previo){S=JSON.parse(previo);previo=null;guarda();pinta()}$('toast').hidden=true};
$('pill').onclick=()=>abrir(!root.classList.contains('open'));$('cerrar').onclick=()=>abrir(false);
$('velo').onclick=()=>cs?cierraCo():sel?listo():abrir(false);
escucha('keydown',e=>{if(e.key==='Escape'){if(arr)suelta(false);else if(cs)cierraCo();else if(sel)listo();else if(escribe())escribe().blur();else if(busca)buscar(false);else if(root.classList.contains('open'))abrir(false)}});
root.addEventListener('keydown',e=>{if((e.key==='Enter'||e.key===' ')&&e.target.classList.contains('n')){e.preventDefault();const r=e.target.getBoundingClientRect();editar(e.target.dataset.id,r.right+8,r.top)}});
const paso=k=>{dia=mas(dia,k*(movil()?1:7));modo='dia';pinta()};$('ant').onclick=()=>paso(-1);$('sig').onclick=()=>paso(1);$('hoy').onclick=()=>{dia=hoy();modo='dia';pinta();irHora()};
$('lupa').onclick=()=>{buscar(!busca);$('nueva').focus()};
$('nueva').oninput=()=>busca?pinta():lectura();
$('alta').onsubmit=e=>{e.preventDefault();if(busca)return;const r=leer($('nueva').value);if(!r.t){lectura();return}foto();const n=N(r.t,r.d,r.h,r.m);S.push(n);$('nueva').value='';if(r.d){dia=r.d;modo='dia'}else modo='su';guarda();pinta();root.querySelector(`#panel [data-id="${n.id}"]`)?.scrollIntoView({block:'center'});aviso(r.d?'Anotado para '+nom(r.d)+(r.h!=null?' a las '+hm(r.h):''):'Anotado en Notas')};
$('lee').onclick=e=>{if(e.target.id==='pasar'){foto();S.forEach(n=>{if(n.d&&n.d<hoy()&&!n.ok&&!ajena(n)){n.d=hoy();n.h=null}});dia=hoy();guarda();pinta();aviso('Pasado a hoy, sin hora')}else if(e.target.classList.contains('ej')){$('nueva').value=e.target.textContent;lectura();$('nueva').focus()}};
$('tira').onclick=e=>{const b=e.target.closest('button');if(!b)return;if(b.dataset.d){dia=b.dataset.d;modo='dia'}else modo='su';pinta()};
$('res').onclick=e=>{const b=e.target.closest('.r');if(b){const n=S.find(x=>x.id===b.dataset.id);buscar(false);if(n.d){dia=n.d;modo='dia'}else modo='su';pinta();const el=root.querySelector(`#cuerpo [data-id="${n.id}"]`);el?.scrollIntoView({block:'center'});const r=el.getBoundingClientRect();editar(n.id,r.right+8,r.top)}};

/* Arrastrar con mouse; en el celular se toca y se edita */
$('cuerpo').addEventListener('pointerdown',e=>{if(e.button||e.pointerType==='touch')return;const el=e.target.closest('.n,.l[data-id]');if(!el||e.target.closest('.l button')||(escribe()&&escribe()===e.target))return;const n=S.find(x=>x.id===el.dataset.id),r=el.getBoundingClientRect();if(ajena(n))return;arr={n,el,x:e.clientX,y:e.clientY,dx:e.clientX-r.left,dy:e.clientY-r.top,est:e.target.classList.contains('asa'),m:n.m,w:r.width}});
escucha('pointermove',e=>{if(!arr)return;const A=arr;if(!A.va){if(Math.hypot(e.clientX-A.x,e.clientY-A.y)<5)return;A.va=true;cierraCo();
 // Con el cuadro de edición abierto también se arrastra: se cierra y, si era esa nota, se reabre al soltar.
 if(sel){A.reabre=sel===A.n;if(A.reabre){sel=null;$('ed').hidden=true}else{listo();A.el=root.querySelector(`#cuerpo [data-id="${A.n.id}"]`)}}
 if(!A.est){const f=A.f=A.el.cloneNode(true);if(A.el.classList.contains('l')){f.className='n c';f.innerHTML='<b>'+esc(A.n.t)+'</b>'}f.id='vuela';f.style.cssText=`width:${Math.min(A.w,200)}px;height:${A.el.offsetHeight}px`;A.dx=Math.min(A.dx,180);$('panel').after(f);A.el.classList.add('fan')}}
 e.preventDefault();const hh=HH();if(A.est){A.nm=Math.max(15,Math.min(HF*60-A.n.h,Math.round((A.m+(e.clientY-A.y)*60/hh)/15)*15));A.el.style.height=Math.max(A.nm,30)*hh/60-2+'px';return}
 A.f.style.left=e.clientX-A.dx+'px';A.f.style.top=e.clientY-A.dy+'px';root.querySelectorAll('.sobre,.antes').forEach(x=>x.classList.remove('sobre','antes'));
 const z=sombra.elementFromPoint(e.clientX,e.clientY)?.closest('.col,.hd[data-d],#su');A.a=null;let l='Soltá sobre un día';if(z){z.classList.add('sobre');if(z.id==='su'){const f=[...$('su').querySelectorAll('.l[data-id]')].filter(x=>x!==A.el&&deRenglon(x)?.ok===A.n.ok);let i=f.findIndex(x=>{const q=x.getBoundingClientRect();return e.clientY<q.top+q.height/2});if(i<0)i=f.length;
  const m=f[i]||(f.length?f[f.length-1].nextElementSibling:null);m?.classList.add('antes');A.a={d:null,h:null,o:entre(f[i-1]&&deRenglon(f[i-1]),f[i]&&deRenglon(f[i]))};l=A.n.d?'Notas':''}else if(z.classList.contains('hd')){A.a={d:z.dataset.d,h:null};l='Sin hora'}else{const h=Math.max(H0*60,Math.min(HF*60-A.n.m,H0*60+Math.round((e.clientY-A.dy-z.getBoundingClientRect().top)*60/hh/15)*15));A.a={d:z.dataset.d,h};l=hm(h)}}
 let sp=A.f.querySelector('span');if(!sp){sp=document.createElement('span');A.f.append(sp)}sp.textContent=l;
 const b=$('sc').getBoundingClientRect();if(e.clientX<b.right){if(e.clientY>b.bottom-30)$('sc').scrollTop+=10;else if(z?.classList.contains('col')&&e.clientY<b.top+100)$('sc').scrollTop-=10}});
function suelta(ok){const A=arr;arr=null;if(!A||!A.va)return;traga=true;setTimeout(()=>traga=false,0);A.f?.remove();const de=A.n.d;if(ok&&(A.est?A.nm:A.a)){foto();if(A.est)A.n.m=A.nm;else Object.assign(A.n,A.a);guarda();if(A.est||de||A.a.d)aviso(A.est?'Dura '+A.nm+' min':A.a.d?'Movida a '+nom(A.a.d)+(A.a.h!=null?' '+hm(A.a.h):''):'Movida a Notas')}pinta();if(A.reabre){const q=root.querySelector(`#cuerpo [data-id="${A.n.id}"]`)?.getBoundingClientRect();if(q)editar(A.n.id,q.right+330>window.innerWidth?q.left-320:q.right+8,q.top)}}
$('su').addEventListener('mousedown',e=>{if(e.target.matches('textarea')&&e.target!==escribe())e.preventDefault()}); // deja arrastrar; el clic enfoca
$('su').addEventListener('click',e=>{if(traga||sel)return;const c=e.target,b=c.closest('.l button');
 if(c.matches('textarea')){if(c!==escribe())cursor(c);return}
 if(b){e.stopPropagation();escribe()?.blur();const n=deRenglon(b);if(!n)return;if(b.classList.contains('c')){foto();n.ok=!n.ok;guarda();pinta()}else{const q=b.getBoundingClientRect();(b.classList.contains('s')?compartir:editar)(n.id,q.right-320,q.bottom+6)}return}
 if(!c.closest('.l[data-id]'))renglonNuevo()});
$('su').addEventListener('focusin',e=>{if(e.target.matches('textarea'))foto()});
$('su').addEventListener('input',e=>{const n=deRenglon(e.target);if(n){n.t=e.target.value;alto(e.target);guarda()}});
$('su').addEventListener('focusout',e=>{const t=e.target;if(!t.matches('textarea')||!t.isConnected)return;const n=deRenglon(t);if(!n||n.t.trim())return;S=S.filter(x=>x!==n);setTimeout(()=>t.closest('.l')?.remove(),0);if(base.has(n.id))aviso('Nota borrada');guarda()});
$('su').addEventListener('keydown',e=>{const t=e.target;if(!t.matches('textarea')||t.readOnly||e.isComposing)return;if(e.key==='Enter'&&!e.shiftKey){e.preventDefault();if(t.value.trim())renglonNuevo(deRenglon(t));else t.blur()}else if(e.key==='Backspace'&&!t.value){e.preventDefault();const a=t.closest('.l').previousElementSibling?.querySelector('textarea');if(a)cursor(a);else t.blur()}});
escucha('pointerup',()=>suelta(true));escucha('pointercancel',()=>suelta(false));
$('panel').addEventListener('click',e=>{if(traga)return;const c=e.target;if(!c.closest('#cuerpo')){if(sel)listo();return}if(c.closest('#res'))return;const el=c.closest('.n');if(el){const r=el.getBoundingClientRect();editar(el.dataset.id,r.right+330>window.innerWidth?r.left-320:r.right+8,r.top);return}if(sel){listo();return}
 const k=c.closest('.col');if(k){const h=Math.min(1410,H0*60+Math.floor((e.clientY-k.getBoundingClientRect().top)*60/HH()/30)*30),n=N('',k.dataset.d,h);S.push(n);pinta();const r=root.querySelector(`#g [data-id="${n.id}"]`).getBoundingClientRect();editar(n.id,r.right+330>window.innerWidth?r.left-320:r.right+8,r.top)}});
let an=window.innerWidth;escucha('resize',()=>{if(window.innerWidth!==an){an=window.innerWidth;pinta()}});
// Alerta a la hora de la nota, con la app abierta: cartel, sonido y, si la pestaña está de fondo,
// notificación del sistema. Lo cerrado (0) o pospuesto (hora en ms) queda por usuario en este navegador.
const LS_AV='fx_agenda_avisos_'+(api.yo||''),UNA_HORA=3600e3;
const leeAv=()=>{try{return JSON.parse(localStorage.getItem(LS_AV))||{}}catch{return{}}};
const guardaAv=(k,v)=>{const t=leeAv(),lim=mas(hoy(),-2);t[k]=v;Object.keys(t).forEach(i=>{if(i.split('|')[1]<lim)delete t[i]});try{localStorage.setItem(LS_AV,JSON.stringify(t))}catch{}};
const claveAv=n=>n.id+'|'+n.d+'|'+n.h,cuando=n=>dt(n.d).getTime()+n.h*60000;
let activas=[],desde=Date.now()-UNA_HORA,audio=null; // al abrir la app avisa lo de la última hora
const destraba=()=>{try{audio=audio||new (window.AudioContext||window.webkitAudioContext)();if(audio.state==='suspended')audio.resume()}catch{}};
escucha('pointerdown',destraba);escucha('keydown',destraba);
function suena(){if(!audio||audio.state!=='running')return;[[0,880],[.18,1175],[.36,1568]].forEach(([t,f])=>{const o=audio.createOscillator(),g=audio.createGain(),i=audio.currentTime+t;o.frequency.value=f;g.gain.setValueAtTime(.0001,i);g.gain.exponentialRampToValueAtTime(.22,i+.02);g.gain.exponentialRampToValueAtTime(.0001,i+.5);o.connect(g).connect(audio.destination);o.start(i);o.stop(i+.55)})}
function notifica(n){if(document.visibilityState==='visible'||typeof Notification==='undefined'||Notification.permission!=='granted')return;try{const x=new Notification(n.t.slice(0,120),{body:hm(n.h)+(conQuien(n)?' · '+conQuien(n):''),tag:'fx-agenda-'+n.id,icon:'/flexit-app-icon-192.png',requireInteraction:true});x.onclick=()=>{window.focus();x.close()}}catch{}}
function revisa(){if(!cargada)return;const t=Date.now(),av=leeAv();let nueva=false;const vivas=new Map();
 S.forEach(n=>{if(!n.d||n.h==null||n.ok||!n.t.trim())return;const k=claveAv(n),v=av[k];if(v===0||v>t)return;vivas.set(k,n);
  if(!activas.includes(k)&&(v?true:cuando(n)>desde&&cuando(n)<=t)){activas.push(k);nueva=true;notifica(n)}});
 desde=t;activas=activas.filter(k=>vivas.has(k));if(nueva)suena();
 const h=activas.map(k=>{const n=vivas.get(k),x=Math.floor((t-cuando(n))/60000);return`<div class="av" data-k="${esc(k)}"><small>${hm(n.h)}${x>=1?' · hace '+(x<60?x+' min':Math.floor(x/60)+' h'):''}${conQuien(n)?' · '+esc(conQuien(n)):''}</small><p>${esc(n.t)}</p><div><button type="button" data-a="pos">En 10 min</button><button type="button" data-a="cierra">Cerrar</button><button type="button" data-a="hecha">Hecha</button></div></div>`}).join('');
 if($('avisos').dataset.h!==h){$('avisos').dataset.h=h;$('avisos').innerHTML=h}}
$('avisos').onclick=e=>{const a=e.target.dataset.a;if(!a)return;const k=e.target.closest('.av').dataset.k,n=S.find(x=>claveAv(x)===k);activas=activas.filter(x=>x!==k);guardaAv(k,a==='pos'?Date.now()+600e3:0);if(a==='hecha'&&n){foto();n.ok=true;guarda();if(!sel&&!arr)pinta();aviso('Marcada como hecha')}else if(a==='pos')aviso('Te aviso de nuevo en 10 min',false);revisa()};
const relojAv=setInterval(revisa,5000);
escucha('storage',e=>{if(e.key===LS_AV)revisa()});
// Notificación del sistema: solo en compu; el navegador pide el permiso con un clic.
const verPermiso=()=>{$('permiso').hidden=typeof Notification==='undefined'||Notification.permission!=='default'||/iPhone|iPad|Android/.test(navigator.userAgent)};
$('permiso').onclick=async()=>{try{await Notification.requestPermission()}catch{}verPermiso();if(Notification.permission==='granted')aviso('Listo: te aviso aunque estés en otra ventana',false)};
verPermiso();
const reloj=setInterval(()=>{if(!arr&&!sel&&!escribe())pinta();if(document.visibilityState==='visible')trae()},60000);
// Al volver a la pestaña trae lo cargado desde otro equipo; al irse, guarda lo pendiente.
const visible=()=>{if(document.visibilityState==='hidden')manda();else{revisa();trae()}};
document.addEventListener('visibilitychange',visible);
escucha('beforeunload',e=>{if(sucio())e.preventDefault()});
pinta();trae();
return ()=>{manda();vivo=false;clearInterval(reloj);clearInterval(relojAv);if(audio)audio.close();clearTimeout(tt);clearTimeout(tg);document.removeEventListener('visibilitychange',visible);sueltas.forEach(f=>f());sombra.innerHTML=''};
}
