// Agenda personal: fechas, lectura de notas escritas en castellano y acomodo de bloques (sin DOM).
export const H0 = 6, HF = 24; // la grilla va de 6 a 24 hs
const p2=n=>String(n).padStart(2,'0');
export const iso=d=>d.getFullYear()+'-'+p2(d.getMonth()+1)+'-'+p2(d.getDate());
export const dt=s=>{const[a,b,c]=s.split('-');return new Date(+a,b-1,+c)};
export const mas=(s,n)=>{const d=dt(s);d.setDate(d.getDate()+n);return iso(d)};
export const hoy=()=>iso(new Date());
export const lun=s=>mas(s,-((dt(s).getDay()+6)%7));
export const hm=m=>Math.floor(m/60)+':'+p2(m%60);
export const ahora=()=>{const d=new Date();return d.getHours()*60+d.getMinutes()};

// Nota en pantalla {id,t,d,h,m,ok,o,de,con} <-> fila de agenda_notas
export const aFila=n=>({id:n.id,texto:n.t.trim(),dia:n.d||null,minuto:n.d?n.h??null:null,dura:n.m,hecha:n.ok,orden:n.o,compartida:n.con});
export const deFila=f=>({id:f.id,t:f.texto,d:f.dia,h:f.minuto,m:f.dura,ok:f.hecha,o:f.orden,de:f.usuario,con:f.compartida||[]});

/* Entiende día, hora y duración escritos en castellano */
export function leer(txt){let q=[...txt].map(c=>c.normalize('NFD')[0].toLowerCase()).join('');if(q.length!==txt.length)q=txt.toLowerCase();let t=txt,d=null,h=null,m=30;
 const come=(re,f)=>{const x=re.exec(q);if(!x||f(x)===false)return false;const b=' '.repeat(x[0].length);q=q.slice(0,x.index)+b+q.slice(x.index+x[0].length);t=t.slice(0,x.index)+b+t.slice(x.index+x[0].length);return true};
 const hora=(a,b,s)=>{a=+a;b=+(b||0);if(a>23||b>59)return false;if(/pm|tarde|noche/.test(s||'')){if(a<12)a+=12}else if(!/am|manana/.test(s||'')&&a>=1&&a<6)a+=12;h=a*60+b};
 come(/\b(?:por|durante) (\d+|una|media) ?(min(?:utos?)?|hs?|horas?)\b/,x=>{const n=x[1]==='una'?1:x[1]==='media'?.5:+x[1];m=Math.max(15,Math.min(480,/^m/.test(x[2])?n:n*60))});
 const suf='(?: ?(hs?|am|pm)\\b)?(?: (?:de|a|por) la (tarde|noche|manana)\\b)?';
 come(/\bde (\d{1,2})(?::(\d{2}))? a (\d{1,2})(?::(\d{2}))? ?hs?\b/,x=>{if(hora(x[1],x[2])===false)return false;const i=h;if(hora(x[3],x[4])===false){h=null;return false}m=Math.max(15,h-i);h=i})
 ||come(new RegExp('\\b(?:a las? )?(\\d{1,2}):(\\d{2})'+suf),x=>hora(x[1],x[2],(x[3]||'')+(x[4]||'')))
 ||come(/\b(?:a las? )?(\d{1,2}) ?(hs?|am|pm)\b(?: (?:de|a|por) la (tarde|noche|manana)\b)?/,x=>hora(x[1],0,x[2]+(x[3]||'')))
 ||come(/\ba las? (\d{1,2})( y media| y cuarto)?\b(?: de la (tarde|noche|manana)\b)?/,x=>hora(x[1],x[2]?(/media/.test(x[2])?30:15):0,x[3]))
 ||come(/\b(?:a las? )?(\d{1,2}) de la (tarde|noche|manana)\b/,x=>hora(x[1],0,x[2]))
 ||come(/\bal? mediodia\b/,()=>{h=720});
 const T=hoy();
 come(/\b(?:para )?pasado manana\b/,()=>{d=mas(T,2)})||come(/\b(?:para )?(?<!la )manana\b/,()=>{d=mas(T,1)})||come(/\b(?:para )?hoy\b/,()=>{d=T})
 ||come(/\b(?:para )?(?:el )?(domingo|lunes|martes|miercoles|jueves|viernes|sabado)(?: que viene| proximo)?\b/,x=>{const w=['domingo','lunes','martes','miercoles','jueves','viernes','sabado'].indexOf(x[1]);let k=(w-dt(T).getDay()+7)%7;if(!k&&/viene|proximo/.test(x[0]))k=7;d=mas(T,k)})
 ||come(/\b(?:para )?(?:el )?(\d{1,2})\/(\d{1,2})\b/,x=>{const a=dt(T),f=new Date(a.getFullYear(),x[2]-1,+x[1]);if(f.getDate()!==+x[1]||f.getMonth()!==x[2]-1)return false;if(iso(f)<mas(T,-60))f.setFullYear(f.getFullYear()+1);d=iso(f)});
 if(h!=null&&!d)d=h<ahora()?mas(T,1):T;
 if(h!=null&&h<H0*60)h=H0*60;if(h!=null)m=Math.min(m,HF*60-h);
 t=t.replace(/\s+/g,' ').replace(/^[\s,.-]+|[\s,-]+$/g,'');return{t:t?t[0].toUpperCase()+t.slice(1):'',d,h,m}}

export function lugares(a){a=a.slice().sort((x,y)=>x.h-y.h||y.m-x.m);const o={};let g=[],fin=-1;const cierra=()=>{const cs=[];g.forEach(n=>{let c=cs.findIndex(e=>e<=n.h);if(c<0)c=cs.length;cs[c]=n.h+Math.max(n.m,30);o[n.id]=c});g.forEach(n=>o[n.id]=[o[n.id],cs.length]);g=[]};
 a.forEach(n=>{if(n.h>=fin&&g.length)cierra();g.push(n);fin=Math.max(g.length>1?fin:0,n.h+Math.max(n.m,30))});cierra();return o}
