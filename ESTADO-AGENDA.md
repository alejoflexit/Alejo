# Estado — Agenda personal

## Objetivo y alcance
Notas propias de cada usuario, siempre a mano: ícono fijo arriba en todas las secciones que despliega la semana. Pedido y aprobado por Alejo el 26/12/2026 sobre prototipo.

## Responsables
- Implementa: Claude. Revisa: ChatGPT.

## Decisiones aprobadas (conservar)
- Solo ícono, sin texto; el número son los pendientes de hoy.
- Se despliega hacia abajo y se cierra (X, Escape, tocar afuera). No es una sección.
- Es personal. Las notas del equipo siguen en la Pizarra.
- En celular se ve un día y se edita tocando (sin arrastre).
- Las notas sin día son un bloc estilo iPhone (26/12): círculo para tachar, se escribe en el renglón, Enter agrega otro, las hechas bajan al final. Se reordenan arrastrando (columna `orden`).
- Compartir (26/12): botón de personas en cada nota; se eligen compañeros o todos. Solo el dueño edita, mueve o borra; los demás la ven, la marcan hecha (para todos) o la quitan de su agenda. Sin día aparece en sus Notas.
- Al editar una nota, hora y duración van plegadas detrás de un ícono de reloj (verde si tiene hora).
- Alerta a la hora (26/12), solo con la app abierta: cartel arriba a la derecha con sonido, posponer 10 min, cerrar o hecha; notificación del sistema si la pestaña está de fondo. Con la app cerrada no avisa (haría falta sumar la agenda al push del VPS).
- No aparece para los usuarios que solo tienen el escáner de Palermo.

## Cambios y archivos
- `src/Agenda.js` (datos), `src/agendaUI.js` (pantalla, en shadow DOM), `src/agendaShared.js` (fechas y lectura de texto) y su test.
- `src/App.js`: montaje. `src/Home.js`, `src/index.css`: lugar para el ícono; en celular los botones del Home bajan a una segunda línea.
- Tabla `agenda_notas` (migración 20261226124500), RLS por `auth.uid()`.

## Pruebas
- RLS en la base real, con rollback: el dueño ve su nota; otro usuario no la ve ni la borra; anónimo sin acceso.
- App compilada con datos simulados (1360, 820 y 390 px): anotar, arrastrar, borrar, deshacer, reintento al fallar el guardado.
- Tests nuevos: 10 pasan. Fallan 2 que ya fallaban antes (App.test.js, devolucionesShared.test.js).

## Pendientes
- Validación de Alejo en producción con su usuario y en iPhone real.
