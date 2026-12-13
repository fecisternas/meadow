/* Meadow · v0.2.0 · Jardín + Entreno + Nutrición
 * App web sin dependencias. Lee y escribe en la planilla a través del Apps Script.
 * La dirección del Apps Script y la clave viven solo en este teléfono (localStorage).
 */
'use strict';

const VERSION = '0.2.0';
const INICIO_PLAN_POR_DEFECTO = '2026-11-30';
const DIAS = ['lunes', 'martes', 'miercoles', 'jueves', 'viernes', 'sabado', 'domingo'];
const DIAS_CORTOS = ['L', 'M', 'M', 'J', 'V', 'S', 'D'];
const DIAS_NOMBRE = ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo'];
const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const SESION_POR_DIA = { 1: 'A', 3: 'B', 5: 'C' }; // lunes, miércoles, viernes
const ESFUERZO_TEXTO = { 1: 'Muy suave', 2: 'Muy suave', 3: 'Suave, frases largas', 4: 'Suave, frases largas', 5: 'Moderado, frases cortas', 6: 'Moderado, frases cortas', 7: 'Exigente', 8: 'Muy duro', 9: 'Casi máximo', 10: 'Máximo' };
// "Mi plan": los docs del plan y la planilla (se abren en Safari)
const ENLACES = {
  rutina: { nombre: 'Rutina de fuerza, cardio y movilidad', url: 'https://claude.ai/artifact/WWMNdT72rc6ZtpCV35ke2B' },
  alimentacion: { nombre: 'Alimentación vegana para entrenar', url: 'https://claude.ai/artifact/Ck55X42q8KZPq5bbr291b5' },
  planilla: { nombre: 'Planilla Meadow', url: 'https://docs.google.com/spreadsheets/d/1FxmbEeRa_urSJRno_NwqNx1YFIRBj4wAEBz8P4kfMM0/edit' },
};
const NUTRI_DIA = {
  fuerza: 'Proteína: 25-40 g a 2-3 h de la sesión',
  larga: 'Carbohidrato 1-3 h antes · cereales hasta 6',
  intervalos: 'Carbohidrato 1-3 h antes · cereales hasta 6',
  domingo: 'Legumbres con pimentón, cítricos o kiwi',
  otro: 'Legumbres con pimentón, cítricos o kiwi',
};

// ------------------------------------------------------------ almacenamiento local

const guardado = {
  leer(clave, defecto) { try { const v = localStorage.getItem('meadow.' + clave); return v === null ? defecto : JSON.parse(v); } catch (e) { return defecto; } },
  escribir(clave, valor) { try { localStorage.setItem('meadow.' + clave, JSON.stringify(valor)); } catch (e) { /* lleno o bloqueado */ } },
  borrar(clave) { try { localStorage.removeItem('meadow.' + clave); } catch (e) {} },
};

const app = {
  config: guardado.leer('config', { url: '', token: '' }),
  estado: guardado.leer('estado', null),
  estadoHora: guardado.leer('estadoHora', 0),
  rutina: null,
  cola: guardado.leer('cola', []),
  local: guardado.leer('local', {}),
  red: 'ok', // ok | cargando | sin-conexion | error
  timers: [],
  wakeLock: null,
};

function guardarLocal() { guardado.escribir('local', app.local); }

// ------------------------------------------------------------ fechas (siempre hora local del teléfono)

function isoLocal(d) {
  const p = n => String(n).padStart(2, '0');
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
}
function desdeIso(s) { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); }
function hoyIso() { return isoLocal(new Date()); }
function ayerIso() { const d = new Date(); d.setDate(d.getDate() - 1); return isoLocal(d); }
function diaSemana(d) { return ((d.getDay() + 6) % 7) + 1; } // 1 = lunes … 7 = domingo
function lunesDe(d) { const x = new Date(d.getFullYear(), d.getMonth(), d.getDate()); x.setDate(x.getDate() - (diaSemana(x) - 1)); return x; }
function fechaLarga(d) { return DIAS_NOMBRE[diaSemana(d) - 1] + ' ' + d.getDate() + ' de ' + MESES[d.getMonth()]; }

// ------------------------------------------------------------ plan del día

function inicioPlan() { return desdeIso((app.estado && app.estado.inicioPlan) || INICIO_PLAN_POR_DEFECTO); }
function semanaDelPlan(d) { return Math.floor((lunesDe(d) - lunesDe(inicioPlan())) / (7 * 86400000)) + 1; }
function fase(semana) { return semana <= 4 ? 'Base' : semana <= 10 ? 'Intensidad' : 'Mantención'; }
function seriesSemana(semana, base) {
  // 2 series en semanas 1-2, después las del plan ("2-3" pasa a 3). La descarga se marca a mano por ahora.
  if (base === 2) return 2;
  return semana <= 2 ? 2 : 3;
}

function planDelDia(d) {
  const dia = diaSemana(d);
  const semana = Math.max(1, semanaDelPlan(d));
  const antesDelPlan = d < inicioPlan();
  const zona = app.rutina ? app.rutina.movilidad.zonas_por_dia[DIAS[dia - 1]] : null;
  const p = { dia, semana, antesDelPlan, zona, tipo: 'descanso', titulo: '', detalle: '', nutri: NUTRI_DIA.otro };
  if (SESION_POR_DIA[dia]) {
    const letra = SESION_POR_DIA[dia];
    Object.assign(p, { tipo: 'fuerza', letra, titulo: 'Fuerza ' + letra, detalle: seriesSemana(semana, 3) + ' series · ' + (app.rutina ? app.rutina.sesiones[letra].enfoque : ''), nutri: NUTRI_DIA.fuerza });
    if ((semana - 1) % 8 === 0) p.prueba = 'fuerza';
  } else if (dia === 2) {
    Object.assign(p, { tipo: 'carrera', carrera: 'Suave', titulo: semana >= 11 ? 'Carrera suave 30 min + 4-6 aceleraciones' : 'Carrera suave 25-30 min', detalle: 'Ritmo de conversación' });
  } else if (dia === 4) {
    if ((semana - 1) % 8 === 0) Object.assign(p, { tipo: 'carrera', carrera: 'Prueba 3 km', titulo: 'Prueba 3 km', detalle: '10 min suaves + 3 km a esfuerzo 8-9 + 5 min de vuelta a la calma' });
    else if (semana >= 5) Object.assign(p, { tipo: 'carrera', carrera: 'Intervalos', titulo: 'Intervalos 4 × 4 min', detalle: '10 min suave → 4 × 4 min fuerte con 3 min suave → 5 min calma', nutri: NUTRI_DIA.intervalos });
    else Object.assign(p, { tipo: 'carrera', carrera: 'Suave', titulo: 'Carrera suave 25-30 min' + (semana <= 2 ? ' (opcional)' : ''), detalle: 'Ritmo de conversación' });
  } else if (dia === 6) {
    const tope = (app.estado && app.estado.topeLarga) || 30;
    Object.assign(p, { tipo: 'carrera', carrera: 'Larga', titulo: 'Carrera larga', detalle: 'Hoy no pases de ' + tope + ' min · ritmo de conversación', nutri: NUTRI_DIA.larga });
  } else if (dia === 7) {
    const yin = semana % 2 === 1 ? 'A' : 'B';
    Object.assign(p, { tipo: 'domingo', yin, titulo: 'Yin yoga + movilidad activa', detalle: yin === 'A' ? 'Yin semana A · tren inferior · 30 min' : 'Yin semana B · cuerpo completo · 45 min', nutri: NUTRI_DIA.domingo });
  }
  if (dia === 4 && (semana - 1) % 4 === 0) p.pruebaMovilidad = true;
  return p;
}

/** Semana de pruebas (1, 9, 17…): aviso de lunes a jueves. */
function avisoPrueba(d) {
  const p = planDelDia(d);
  if (p.antesDelPlan || (p.semana - 1) % 8 !== 0 || p.dia > 4) return null;
  if (p.dia === 4) return { texto: 'Hoy toca la prueba de 3 km: 10 min suaves, 3 km a esfuerzo 8-9 y 5 min de vuelta a la calma. Al registrar la carrera, anota el tiempo.' };
  if (p.dia === 3) return { texto: 'Mañana toca la prueba de 3 km. Duerme bien y llega descansado.' };
  return { texto: 'Semana de pruebas: el jueves toca la prueba de 3 km' + (p.dia === 1 ? ' (y hoy, las pruebas de fuerza).' : '.') };
}

function esMinimaHoy() { return app.local.minima === hoyIso(); }

// ------------------------------------------------------------ red: estado y cola de envíos

/** Pide el estado por POST (la clave va en el cuerpo, nunca en la dirección). */
async function pedirEstado(url, token) {
  const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ token, accion: 'estado' }), cache: 'no-store' });
  return r.json();
}

async function cargarEstado() {
  if (!app.config.url) return;
  app.red = navigator.onLine ? 'cargando' : 'sin-conexion';
  pintarRed();
  if (!navigator.onLine) return;
  try {
    const datos = await pedirEstado(app.config.url, app.config.token);
    if (!datos.ok) throw new Error(datos.error || 'error');
    app.estado = datos;
    app.estadoHora = Date.now();
    guardado.escribir('estado', datos);
    guardado.escribir('estadoHora', app.estadoHora);
    app.red = 'ok';
    if (['', 'entreno', 'nutricion'].includes(rutaActual()) && document.getElementById('hoja').hidden) render(); else pintarRed();
  } catch (e) {
    app.red = 'error';
    pintarRed();
  }
}

function nuevoId() {
  if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
}

/** Agrega un registro a la cola local y lo intenta enviar. Devuelve su id. */
function encolar(datos) {
  const item = Object.assign({ id: nuevoId(), creado: Date.now() }, datos);
  app.cola.push({ item, intentos: 0 });
  guardado.escribir('cola', app.cola);
  marcarLocal(item);
  enviarCola();
  return item.id;
}

/** Refleja al tiro lo registrado, sin esperar a la planilla. */
function marcarLocal(item) {
  const f = item.fecha || hoyIso();
  app.local.hechos = (app.local.hechos || []).filter(h => h.creado > Date.now() - 8 * 86400000);
  if (item.tipo === 'sesion' || item.tipo === 'carrera_app') {
    const ambito = item.tipo === 'carrera_app' ? 'Running' : item.ambito;
    app.local.hechos.push({ fecha: f, ambito, version: item.version || 'Completa', detalle: item.detalle || '', minutos: item.minutos || 0, id: item.id, creado: Date.now() });
  }
  if (item.tipo === 'meditacion' && item.fuente === 'Manual') {
    const plan = app.estado && app.estado.planMeditacion; // por ahora: 15 min completa, 5 mínima (Plan C5:C6)
    const completa = (plan && plan.completa) || 15, minima = (plan && plan.minima) || 5;
    const previos = (app.local.hechos || []).filter(h => h.ambito === 'Meditación' && h.fecha === f).reduce((s, h) => s + (h.minutos || 0), 0);
    const total = previos + (item.minutos || 0);
    app.local.hechos.push({ fecha: f, ambito: 'Meditación', version: total >= completa ? 'Completa' : total >= minima ? 'Mínima' : 'Parcial', detalle: 'Manual', minutos: item.minutos, manual: true, id: item.id, creado: Date.now() });
  }
  if (item.tipo === 'comida' && !app.local.hechos.some(h => h.ambito === 'Alimentación' && h.fecha === f)) {
    app.local.hechos.push({ fecha: f, ambito: 'Alimentación', version: 'Completa', detalle: 'Registro', minutos: 0, id: item.id, creado: Date.now() });
  }
  if (item.tipo === 'deshacer') app.local.hechos = app.local.hechos.filter(h => h.id !== item.objetivo);
  guardarLocal();
}

let enviando = false;
async function enviarCola() {
  if (enviando || !app.config.url || !app.cola.length) { pintarRed(); return; }
  if (!navigator.onLine) { app.red = 'sin-conexion'; pintarRed(); return; }
  enviando = true;
  let alguno = false;
  const probados = new Set();
  let entrada;
  // Recorre la cola hasta vaciarla, incluidos los registros que llegan mientras se envía.
  while ((entrada = app.cola.find(x => !probados.has(x.item.id)))) {
    probados.add(entrada.item.id);
    try {
      const r = await fetch(app.config.url, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' }, // evita la consulta previa de CORS
        body: JSON.stringify(Object.assign({ token: app.config.token }, entrada.item)),
      });
      const resp = await r.json();
      if (!resp.ok) throw new Error(resp.error || 'error');
      app.cola = app.cola.filter(x => x.item.id !== entrada.item.id);
      alguno = true;
    } catch (e) {
      entrada.intentos++;
      if (String(e.message).includes('autorizado')) { app.red = 'error'; break; }
    }
    guardado.escribir('cola', app.cola);
  }
  enviando = false;
  if (alguno) {
    if (!app.local.sesion && rutaActual() !== 'nutricion' && document.getElementById('hoja').hidden && !document.querySelector('.descanso')) avisoBreve('✓ Guardado en la planilla');
    cargarEstado();
  }
  pintarRed();
}

function pintarRed() {
  const el = document.getElementById('estado-red');
  if (!el) return;
  const pend = app.cola.length;
  const txt = app.red === 'sin-conexion' ? 'Sin conexión · lo registrado queda guardado en el teléfono'
    : app.red === 'error' ? 'No pude conectar con la planilla · reintento solo'
    : app.red === 'cargando' ? 'Actualizando…' : '';
  el.textContent = [txt, pend ? pend + (pend === 1 ? ' registro por enviar' : ' registros por enviar') : ''].filter(Boolean).join(' · ');
}

// ------------------------------------------------------------ utilidades de interfaz

function esc(s) { return String(s === undefined || s === null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]); }
function $(sel) { return document.querySelector(sel); }

let toastTimer = null;
function avisoBreve(texto, accion) {
  const t = document.getElementById('toast');
  t.innerHTML = '<span>' + esc(texto) + '</span>' + (accion ? '<button type="button" id="toast-accion">' + esc(accion.texto) + '</button>' : '');
  t.hidden = false;
  if (accion) document.getElementById('toast-accion').onclick = () => { t.hidden = true; accion.hacer(); };
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, accion ? 8000 : 3000);
}

function abrirHoja(html, alMontar) {
  const h = document.getElementById('hoja');
  h.innerHTML = '<div class="hoja" role="dialog" aria-modal="true"><div class="asa"></div>' + html + '</div>';
  h.hidden = false;
  h.onclick = e => { if (e.target === h) cerrarHoja(); };
  if (alMontar) alMontar(h);
}
function cerrarHoja() { const h = document.getElementById('hoja'); h.hidden = true; h.innerHTML = ''; }

function limpiarTimers() { app.timers.forEach(clearInterval); app.timers = []; }

function idVideo(url) {
  if (!url) return '';
  const m = String(url).match(/(?:v=|shorts\/|youtu\.be\/)([\w-]{6,})/);
  return m ? m[1] : '';
}

function bloqueVideo(url, etiqueta) {
  if (!url) return '<div class="video" aria-label="Sin video">Sin video para este nivel</div>';
  return '<div class="fila"><button type="button" class="boton claro" data-video="' + esc(url) + '" aria-label="Ver video: ' + esc(etiqueta) + '">▶ Ver técnica</button>' +
    '<a class="chico muted" href="' + esc(url) + '" target="_blank" rel="noopener" style="flex:0 0 auto">Abrir en YouTube</a></div>';
}

function activarVideos(raiz) {
  raiz.querySelectorAll('[data-video]').forEach(b => {
    b.onclick = () => {
      const id = idVideo(b.dataset.video);
      if (!id) { window.open(b.dataset.video, '_blank'); return; }
      const div = document.createElement('div');
      div.className = 'video';
      div.innerHTML = '<iframe src="https://www.youtube-nocookie.com/embed/' + id + '?autoplay=1&playsinline=1&rel=0&modestbranding=1" allow="autoplay; encrypted-media; picture-in-picture" allowfullscreen title="Video del ejercicio"></iframe>';
      (b.closest('.fila') || b).replaceWith(div);
    };
  });
}

// Pantalla encendida durante las sesiones
async function mantenerPantalla(activar) {
  try {
    if (activar && 'wakeLock' in navigator) {
      if (!app.wakeLock) app.wakeLock = await navigator.wakeLock.request('screen');
      app.wakeLock.addEventListener('release', () => { app.wakeLock = null; });
    } else if (!activar && app.wakeLock) { await app.wakeLock.release(); app.wakeLock = null; }
  } catch (e) { /* no disponible */ }
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') {
    if (app.local.sesion || bloqueCorriendo()) mantenerPantalla(true);
    if (Date.now() - app.estadoHora > 60000) cargarEstado();
    enviarCola();
  }
});

// Sonido al terminar el descanso (también se ve en grande)
let audioCtx = null;
function prepararSonido() { try { audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)(); if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch (e) {} }
function sonar() {
  try {
    prepararSonido();
    [0, 0.35].forEach(t => {
      const o = audioCtx.createOscillator(), g = audioCtx.createGain();
      o.frequency.value = 660; o.connect(g); g.connect(audioCtx.destination);
      g.gain.setValueAtTime(0.0001, audioCtx.currentTime + t);
      g.gain.exponentialRampToValueAtTime(0.4, audioCtx.currentTime + t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, audioCtx.currentTime + t + 0.3);
      o.start(audioCtx.currentTime + t); o.stop(audioCtx.currentTime + t + 0.32);
    });
  } catch (e) {}
}

function rango(r) { return r[0] === r[1] ? String(r[0]) : r[0] + '-' + r[1]; }

// Cronómetro con pausa, guardado en el objeto de la sesión: { inicio, pausadoMs, pausadoDesde }
function segCrono(o) { if (!o || !o.inicio) return 0; const fin = o.pausadoDesde || Date.now(); return Math.max(0, (fin - o.inicio - (o.pausadoMs || 0)) / 1000); }
function pausarCrono(o) { if (o && o.inicio && !o.pausadoDesde) o.pausadoDesde = Date.now(); }
function seguirCrono(o) { if (o && o.pausadoDesde) { o.pausadoMs = (o.pausadoMs || 0) + (Date.now() - o.pausadoDesde); o.pausadoDesde = null; } }

function horaAhora() { const d = new Date(); return d.getHours() + ':' + String(d.getMinutes()).padStart(2, '0'); }

function mmss(seg) { seg = Math.max(0, Math.round(seg)); return Math.floor(seg / 60) + ':' + String(seg % 60).padStart(2, '0'); }

// ------------------------------------------------------------ datos de la semana (planilla + lo local)

function hechoLocal(fecha, ambito) {
  return (app.local.hechos || []).filter(h => h.fecha === fecha && h.ambito === ambito);
}

/** Estado de un ámbito en una fecha: 'hecho' | 'minima' | 'pausa' | '' */
function estadoDia(ambito, fecha) {
  const lunes = app.estado && app.estado.lunes;
  let v = '';
  if (app.estado && lunes) {
    const i = Math.round((desdeIso(fecha) - desdeIso(lunes)) / 86400000);
    const fila = (app.estado.ambitos || []).find(a => a.ambito === ambito);
    if (fila && i >= 0 && i < 7) v = fila.dias[i] === '✓' ? 'hecho' : fila.dias[i] === 'mín' ? 'minima' : '';
  }
  if (v !== 'hecho') {
    const loc = hechoLocal(fecha, ambito);
    if (loc.some(h => h.version === 'Completa')) v = 'hecho';
    else if (!v && loc.some(h => h.version === 'Mínima')) v = 'minima';
  }
  return v;
}

function hechoHoy(ambito) { return estadoDia(ambito, hoyIso()) !== ''; }

function estadoJardin() {
  const e = app.estado;
  if (!e) return { nombre: 'Sano', salud: 70, tutor: false, pausa: false };
  const txt = String(e.estado || 'Sano');
  return { nombre: txt.split(' · ')[0], salud: e.salud, tutor: txt.includes('tutor'), pausa: txt.includes('pausa') || e.pausaHoy };
}

// ------------------------------------------------------------ pantallas

const rutas = {
  '': pantallaJardin,
  'entreno': pantallaEntreno,
  'fuerza': pantallaFuerza,
  'running': pantallaRunning,
  'movilidad': pantallaMovilidad,
  'meditacion': pantallaMeditacion,
  'nutricion': pantallaNutricion,
};

function rutaActual() { return (location.hash.replace(/^#\/?/, '').split('?')[0]) || ''; }
function parametro(nombre) { const q = location.hash.split('?')[1] || ''; const m = q.match(new RegExp('(?:^|&)' + nombre + '=([^&]*)')); return m ? decodeURIComponent(m[1]) : ''; }

function render() {
  limpiarTimers();
  const ruta = rutaActual();
  const enSesion = ruta === 'fuerza' && app.local.sesion;
  document.body.classList.toggle('sin-nav', !!enSesion || !app.config.url);
  document.querySelectorAll('.nav a').forEach(a => {
    const tab = a.dataset.tab;
    a.classList.toggle('activa', (tab === 'jardin' && ruta === '') || tab === ruta || (tab === 'entreno' && ['fuerza', 'running', 'movilidad'].includes(ruta)));
  });
  const raiz = document.getElementById('app');
  if (!app.config.url || !app.config.token) { pantallaInicio(raiz); return; }
  if (!app.rutina) { raiz.innerHTML = '<p class="muted">Cargando…</p>'; return; }
  (rutas[ruta] || pantallaJardin)(raiz);
  pintarRed();
}

window.addEventListener('hashchange', () => { window.scrollTo(0, 0); render(); });

// ---------- primera vez

function pantallaInicio(raiz) {
  raiz.innerHTML = `
    <h1 style="margin-top:24px">Meadow</h1>
    <p class="muted">Para empezar, pega la dirección del Apps Script y tu clave. Quedan guardadas solo en este teléfono.</p>
    <div class="tarjeta">
      <label>Dirección del Apps Script (termina en /exec)<input type="url" id="cfg-url" autocomplete="off" placeholder="https://script.google.com/macros/s/…/exec" value="${esc(app.config.url)}"></label>
      <label>Clave<input type="password" id="cfg-token" autocomplete="off" value="${esc(app.config.token)}"></label>
      <button class="boton" id="cfg-guardar" type="button">Guardar y probar</button>
      <p class="chico muted" id="cfg-msg"></p>
    </div>`;
  $('#cfg-guardar').onclick = async () => {
    const url = $('#cfg-url').value.trim(), token = $('#cfg-token').value.trim();
    const msg = $('#cfg-msg');
    if (!/^https:\/\/script\.google\.com\/.+\/exec$/.test(url)) { msg.textContent = 'La dirección debe empezar con https://script.google.com y terminar en /exec.'; return; }
    msg.textContent = 'Probando…';
    try {
      const d = await pedirEstado(url, token);
      if (!d.ok) { msg.textContent = d.error === 'no autorizado' ? 'La clave no coincide con la del Apps Script.' : 'Respondió con un error: ' + d.error; return; }
      app.config = { url, token };
      guardado.escribir('config', app.config);
      app.estado = d; app.estadoHora = Date.now();
      guardado.escribir('estado', d);
      location.hash = '#/';
      render();
    } catch (e) { msg.textContent = 'No pude conectar. Revisa la dirección y que estés con internet.'; }
  };
}

// ---------- Jardín

function escenaJardin(estado, noche) {
  // Jardín provisorio (se reemplaza por los loops). Cambia con el estado y con la hora.
  const cielo = noche ? ['#2E3550', '#4A4E6A'] : ['#F6EEDC', '#E9E4CF'];
  const hoja = { Florece: '#5E8049', Sano: '#6E8C5C', Sediento: '#A59A5A', Marchito: '#9A8A6A' }[estado.nombre] || '#6E8C5C';
  const caida = { Florece: 0, Sano: 4, Sediento: 14, Marchito: 30 }[estado.nombre] || 4;
  const flores = estado.nombre === 'Florece' ? 5 : estado.nombre === 'Sano' ? 2 : 0;
  const estrellas = noche ? Array.from({ length: estado.nombre === 'Florece' || estado.nombre === 'Sano' ? 40 : 10 }, (_, i) => {
    const x = (i * 73) % 390, y = (i * 47) % 180; return `<circle cx="${x}" cy="${y + 10}" r="${i % 3 ? 1 : 1.6}" fill="#F5F1E6" opacity="${0.4 + (i % 5) / 10}"/>`;
  }).join('') : '';
  let floresSvg = '';
  const pos = [[150, 205], [238, 190], [120, 250], [262, 240], [196, 160]];
  for (let i = 0; i < flores; i++) floresSvg += `<circle cx="${pos[i][0]}" cy="${pos[i][1]}" r="9" fill="#E3B3A2"/><circle cx="${pos[i][0]}" cy="${pos[i][1]}" r="3.5" fill="#F2D7A6"/>`;
  return `<svg class="escena" viewBox="0 0 390 460" preserveAspectRatio="xMidYMax slice" aria-hidden="true">
    <defs><linearGradient id="cielo" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${cielo[0]}"/><stop offset="1" stop-color="${cielo[1]}"/></linearGradient></defs>
    <rect width="390" height="460" fill="url(#cielo)"/>${estrellas}
    ${noche ? '<circle cx="320" cy="70" r="18" fill="#F2E9CF" opacity="0.9"/>' : '<circle cx="320" cy="70" r="26" fill="#F2D7A6" opacity="0.8"/>'}
    <ellipse cx="195" cy="470" rx="320" ry="110" fill="${noche ? '#38402F' : '#C9C7A0'}"/>
    <g transform="rotate(${caida * 0.3} 195 380)">
      <path d="M195 380 C 193 320, 198 270, 195 200" stroke="${hoja}" stroke-width="5" fill="none" stroke-linecap="round"/>
      <path d="M195 300 C 160 ${290 + caida}, 135 ${270 + caida}, 120 ${250 + caida * 1.5} C 150 ${255 + caida}, 180 ${270 + caida}, 195 290" fill="${hoja}"/>
      <path d="M195 260 C 230 ${250 + caida}, 255 ${232 + caida}, 270 ${215 + caida * 1.5} C 240 ${220 + caida}, 210 ${232 + caida}, 195 252" fill="${hoja}"/>
      <path d="M195 225 C 172 ${212 + caida}, 158 ${196 + caida}, 150 ${180 + caida * 1.4} C 168 ${186 + caida}, 185 ${200 + caida}, 195 218" fill="${hoja}"/>
      ${floresSvg}
    </g>
    ${estado.tutor ? '<line x1="222" y1="390" x2="222" y2="200" stroke="#8A6E4B" stroke-width="4" stroke-linecap="round"/><path d="M222 260 Q 210 262 197 258" stroke="#B5A07A" stroke-width="2" fill="none"/>' : ''}
    <path d="M160 380 h70 l-8 44 h-54 z" fill="#B88A68"/>
    ${estado.pausa ? '<g transform="translate(185 395)"><rect width="5" height="16" rx="2" fill="#F5F1E6"/><rect x="10" width="5" height="16" rx="2" fill="#F5F1E6"/></g>' : ''}
  </svg>`;
}

function avisoDelDia() {
  const hora = new Date().getHours();
  const hoy = hoyIso();
  if (hora >= 4 && hora < 12 && app.local.noche !== hoy) {
    const ayer = (app.estado && app.estado.suenoSemana || []).find(s => s.fecha === ayerIso());
    if (!(ayer && ayer.nocheRespondida)) return { tipo: 'noche' };
  }
  const atascados = app.cola.filter(x => x.intentos >= 3).length;
  if (atascados) return { tipo: 'cola', n: atascados };
  const p = planDelDia(new Date());
  if (!p.antesDelPlan && p.dia === 1 && [5, 11].includes(p.semana) && app.local.avisoFase !== p.semana) return { tipo: 'fase', semana: p.semana };
  return null;
}

function pantallaJardin(raiz) {
  const ahora = new Date();
  const noche = ahora.getHours() >= 20 || ahora.getHours() < 6;
  const est = estadoJardin();
  const p = planDelDia(ahora);
  const aviso = avisoDelDia();
  const minima = esMinimaHoy();

  // Tarjetas que se tocan enteras: la sesión del día y el estiramiento del día (el domingo, una sola).
  const tarjeta = (href, etiqueta, titulo, texto, hecha, extra, principal) =>
    `<a class="tarjeta toque ${hecha ? 'hecha' : ''} ${principal ? 'principal' : ''}" href="${href}">
      <span class="cuerpo"><span class="etiqueta">${esc(etiqueta)}</span><h2>${titulo}</h2>${texto ? `<span class="chico muted">${esc(texto)}</span>` : ''}${extra || ''}</span>
      <span class="marca" aria-label="${hecha ? 'Hecho' : 'Abrir'}">${hecha ? '✓' : '›'}</span></a>`;
  const etiquetaMin = minima ? ' · mínima' : '';
  let sesionHtml = '';
  if (p.tipo === 'fuerza') {
    const hecho = hechoHoy('Fuerza');
    const s = app.rutina.sesiones[p.letra];
    const texto = (s.definicion || s.enfoque) + ' · ' + seriesSemana(Math.max(1, p.semana), 3) + ' series';
    sesionHtml = tarjeta('#/fuerza', 'Hoy · fuerza' + etiquetaMin + (app.local.sesion && !hecho ? ' · en curso' : ''), esc(p.titulo) + (p.prueba ? ' <span class="chico muted">+ pruebas</span>' : ''), texto, hecho, '', true);
  } else if (p.tipo === 'carrera') {
    const hecho = hechoHoy('Running');
    sesionHtml = tarjeta('#/running', 'Hoy · running' + etiquetaMin, esc(p.titulo), p.detalle, hecho, '', true);
  } else if (p.tipo === 'domingo') {
    const hecho = hechoHoy('Movilidad');
    sesionHtml = tarjeta('#/movilidad', 'Hoy · domingo' + etiquetaMin, esc(p.titulo), p.detalle, hecho, '', true);
  }
  let estiraHtml = '';
  if (p.zona && p.tipo !== 'domingo') {
    const st = estadoMovilidad(hoyIso());
    const pct = Math.min(100, st.seg / META_MOV_SEG * 100);
    const partes = [Math.floor(st.seg / 60) + ' de 5 min'];
    if (st.pidePost) partes.push('post-sesión ' + (st.post ? '✓' : 'pendiente'));
    const extra = `<span class="progreso"><span style="width:${pct}%"></span></span>`;
    estiraHtml = tarjeta('#/movilidad', 'Estiramiento del día', esc(p.zona.nombre.split(':')[0]), partes.join(' · '), st.hecho, extra, false);
  }
  const recos = (app.estado && Array.isArray(app.estado.recomendaciones)) ? app.estado.recomendaciones.filter(r => r && r.texto) : [];
  const recosHtml = recos.length ? `<section class="tarjeta"><span class="etiqueta">Esta semana</span><div class="recos">${recos.map(r => `<div>${r.ambito ? `<b>${esc(r.ambito)}</b>` : ''}<span>${esc(r.texto)}</span></div>`).join('')}</div></section>` : '';
  const algoPendiente = (p.tipo === 'fuerza' && !hechoHoy('Fuerza')) || (p.tipo === 'carrera' && !hechoHoy('Running')) || (p.tipo === 'domingo' && !hechoHoy('Movilidad'));

  let avisoHtml = '';
  if (aviso && aviso.tipo === 'noche') {
    avisoHtml = `<div class="tarjeta"><p>¿Cómo fue la noche?</p><div class="fila"><button class="boton claro" type="button" data-noche="Tranquila">Tranquila</button><button class="boton claro" type="button" data-noche="Difícil">Difícil</button></div></div>`;
  } else if (aviso && aviso.tipo === 'cola') {
    avisoHtml = `<div class="tarjeta"><p>${aviso.n} ${aviso.n === 1 ? 'registro no se ha podido' : 'registros no se han podido'} enviar a la planilla. Quedan guardados en el teléfono.</p><button class="boton claro" type="button" id="reintentar">Reintentar ahora</button></div>`;
  } else if (aviso && aviso.tipo === 'fase') {
    avisoHtml = `<div class="tarjeta"><p>Empieza la fase de ${esc(fase(aviso.semana))}. ${aviso.semana === 5 ? 'Desde esta semana, los jueves son de intervalos.' : 'Los martes suman aceleraciones al final.'}</p><button class="enlace" type="button" id="ok-fase">Entendido</button></div>`;
  }

  raiz.innerHTML = `
    <section class="jardin ${noche ? 'noche' : ''}">
      ${escenaJardin(est, noche)}
      <div class="cabeza">
        <span class="chico ${noche ? '' : 'muted'}">${esc(fechaLarga(ahora))}</span>
        <h1>${p.antesDelPlan ? 'Mañana empieza' : 'Semana ' + p.semana + ' · ' + fase(p.semana)}</h1>
      </div>
      <div class="fila" style="flex-direction:column;align-items:flex-start;gap:8px">
        ${est.tutor ? '<button class="tutor-nota" type="button" id="tutor">Con tutor · toca para ver por qué</button>' : ''}
        <button class="estado" type="button" id="ver-semana">${esc(est.nombre)} · <span class="muted">${est.salud}%</span> ›</button>
      </div>
    </section>
    ${avisoHtml}
    ${avisoPrueba(ahora) ? `<section class="tarjeta"><span class="etiqueta">Semana de pruebas</span><p>${esc(avisoPrueba(ahora).texto)}</p></section>` : ''}
    ${sesionHtml}
    ${estiraHtml}
    ${recosHtml}
    <div class="fila entre">${algoPendiente && !minima ? '<button class="enlace" type="button" id="cuesta">Día cuesta arriba</button>' : '<span></span>'}<button class="enlace" type="button" id="descanso">${est.pausa ? 'Hoy en pausa · quitar' : 'Descanso justificado'}</button></div>
    <div class="fila entre"><span></span><button class="enlace" type="button" id="ajustes">Ajustes</button></div>
    <p class="estado-red" id="estado-red"></p>`;

  raiz.querySelectorAll('[data-noche]').forEach(b => b.onclick = () => {
    encolar({ tipo: 'noche', fecha: hoyIso(), valor: b.dataset.noche });
    app.local.noche = hoyIso(); guardarLocal(); render();
  });
  const on = (id, fn) => { const el = document.getElementById(id); if (el) el.onclick = fn; };
  on('cuesta', hojaCuestaArriba);
  on('ver-semana', hojaSemana);
  on('tutor', hojaSemana);
  on('descanso', hojaDescanso);
  on('ajustes', hojaAjustes);
  on('reintentar', () => { app.cola.forEach(x => x.intentos = 0); enviarCola(); render(); });
  on('ok-fase', () => { app.local.avisoFase = p.semana; guardarLocal(); render(); });
}

// ---------- hojas

function hojaSemana() {
  const e = app.estado;
  const lunes = e ? desdeIso(e.lunes) : lunesDe(new Date());
  const hoy = hoyIso();
  const ambitos = ['Meditación', 'Fuerza', 'Running', 'Movilidad', 'Sueño', 'Alimentación'];
  let filas = '<span></span>' + DIAS_CORTOS.map((d, i) => { const f = new Date(lunes); f.setDate(f.getDate() + i); return `<span class="dia ${isoLocal(f) === hoy ? 'hoy' : ''}">${d}</span>`; }).join('');
  let peor = null;
  ambitos.forEach(a => {
    filas += `<span>${a}</span>`;
    for (let i = 0; i < 7; i++) {
      const f = new Date(lunes); f.setDate(f.getDate() + i);
      const v = estadoDia(a, isoLocal(f));
      filas += `<span class="punto ${v === 'hecho' ? 'hecho' : v === 'minima' ? 'minima' : ''} ${isoLocal(f) === hoy ? 'hoy' : ''}"></span>`;
    }
    const fila = e && (e.ambitos || []).find(x => x.ambito === a);
    if (fila) { const pct = parseInt(fila.semana) || 0; if (!peor || pct < peor.pct) peor = { a, pct }; }
  });
  const est = estadoJardin();
  abrirHoja(`<span class="etiqueta">La semana</span><h2>${esc(est.nombre)} · ${est.salud}%</h2>
    <div class="grilla">${filas}</div>
    ${peor ? `<p class="chico muted">Más atrasado: ${esc(peor.a)}</p>` : ''}
    ${est.tutor ? `<p class="chico">Con tutor: más de 2 versiones mínimas en los últimos 7 días (${app.estado ? app.estado.minimas7dias : ''}).</p>` : ''}
    <button class="boton claro" type="button" onclick="cerrarHoja()">Cerrar</button>`);
}

function hojaCuestaArriba() {
  abrirHoja(`<span class="etiqueta">Día cuesta arriba</span><h2>Hoy, la versión mínima</h2>
    <div class="lista-linea">
      <div><span>Meditación</span><span class="muted">5 min</span></div>
      <div><span>Fuerza</span><span class="muted">bloque A en superserie · ~12 min</span></div>
      <div><span>Running</span><span class="muted">10-15 min suave o 20 caminando</span></div>
      <div><span>Movilidad</span><span class="muted">5 min en 2 zonas</span></div>
      <div><span>Nutrición</span><span class="muted">registrar aunque sea un toque</span></div>
    </div>
    <p class="serif-it muted">Mantiene el jardín, no lo hace crecer.</p>
    <div class="fila"><button class="boton" type="button" id="si-minima">Cambiar a mínima</button><button class="boton claro" type="button" onclick="cerrarHoja()">Volver</button></div>`, h => {
    h.querySelector('#si-minima').onclick = () => { app.local.minima = hoyIso(); guardarLocal(); cerrarHoja(); render(); };
  });
}

function hojaDescanso() {
  const pausa = estadoJardin().pausa;
  const idLocal = app.local.pausa && app.local.pausa.fecha === hoyIso() ? app.local.pausa.id : null;
  if (pausa || idLocal) {
    const id = idLocal || ((app.estado && app.estado.sesionesHoy || []).find(s => s.version === 'Justificado') || {}).id;
    abrirHoja(`<span class="etiqueta">Descanso justificado</span><h2>Hoy está en pausa</h2><p class="muted">¿Quieres quitar la pausa?</p>
      <div class="fila"><button class="boton" type="button" id="quitar">Quitar pausa</button><button class="boton claro" type="button" onclick="cerrarHoja()">Volver</button></div>`, h => {
      h.querySelector('#quitar').onclick = () => {
        if (id) deshacer(id);
        app.local.pausa = null; guardarLocal(); cerrarHoja(); render();
      };
    });
    return;
  }
  abrirHoja(`<span class="etiqueta">Descanso justificado</span><h2>¿Hoy descansas por enfermedad o dolor?</h2><p class="muted">El jardín se pausa y no baja.</p>
    <div class="fila"><button class="boton" type="button" id="pausar">Sí, pausar hoy</button><button class="boton claro" type="button" onclick="cerrarHoja()">Volver</button></div>`, h => {
    h.querySelector('#pausar').onclick = () => {
      const id = encolar({ tipo: 'sesion', fecha: hoyIso(), ambito: 'Descanso', detalle: 'Descanso justificado', version: 'Justificado' });
      app.local.pausa = { fecha: hoyIso(), id }; guardarLocal(); cerrarHoja(); render();
    };
  });
}

/** Molestia que impidió la sesión: queda en Sesiones como "Parcial" (no cuenta como hecha) para la revisión. */
function hojaMolestia(ambito) {
  const pausada = estadoJardin().pausa || (app.local.pausa && app.local.pausa.fecha === hoyIso());
  abrirHoja(`<span class="etiqueta">Molestia · ${esc(ambito)}</span><h2>Hoy no ${ambito === 'Running' ? 'corrí' : 'entrené'} por una molestia</h2>
    <p class="muted chico">Queda anotada para la revisión del domingo, sin marcar la sesión como hecha.</p>
    <input type="text" id="mol-zona" placeholder="¿Dónde? (rodilla derecha, hombro…)">
    <input type="text" id="mol-nota" placeholder="Nota opcional (desde cuándo, cómo se siente)">
    ${pausada ? '' : '<label class="fila" style="gap:10px;align-items:center"><input type="checkbox" id="mol-pausa" style="width:auto"> <span>Pausar el jardín hoy (descanso justificado)</span></label>'}
    <div class="fila"><button class="boton" type="button" id="mol-guardar">Anotar</button><button class="boton claro" type="button" onclick="cerrarHoja()">Volver</button></div>`, h => {
    h.querySelector('#mol-guardar').onclick = () => {
      const zona = h.querySelector('#mol-zona').value.trim();
      if (!zona) { h.querySelector('#mol-zona').focus(); return; }
      const nota = h.querySelector('#mol-nota').value.trim();
      const ids = [encolar({ tipo: 'sesion', fecha: hoyIso(), ambito, detalle: 'Molestia · ' + zona, version: 'Parcial', minutos: '', notas: 'No se hizo por molestia' + (nota ? ': ' + nota : '') })];
      const cp = h.querySelector('#mol-pausa');
      if (cp && cp.checked) {
        const id = encolar({ tipo: 'sesion', fecha: hoyIso(), ambito: 'Descanso', detalle: 'Descanso justificado · molestia', version: 'Justificado' });
        app.local.pausa = { fecha: hoyIso(), id }; ids.push(id); guardarLocal();
      }
      cerrarHoja();
      location.hash = '#/';
      avisoBreve('Molestia anotada', { texto: 'Deshacer', hacer: () => { ids.forEach(deshacer); if (ids.length > 1) { app.local.pausa = null; guardarLocal(); } render(); } });
    };
  });
}

function listaEnlaces(claves) {
  return `<div class="lista-linea">${claves.map(k => `<div><a href="${esc(ENLACES[k].url)}" target="_blank" rel="noopener" style="flex:1;text-decoration:none;color:inherit">${esc(ENLACES[k].nombre)}</a><span class="muted">↗</span></div>`).join('')}</div>`;
}

function hojaMiPlan() {
  abrirHoja(`<span class="etiqueta">Mi plan</span><h2>El plan completo</h2>
    <p class="muted chico">Se abren en Safari, en su versión más reciente.</p>
    ${listaEnlaces(['rutina', 'alimentacion', 'planilla'])}
    <button class="boton claro" type="button" onclick="cerrarHoja()">Cerrar</button>`);
}

/** Vista previa de una carrera o del domingo (solo para mirar; no registra nada). */
function hojaVistaPrevia(iso) {
  const f = desdeIso(iso);
  const p = planDelDia(f);
  const r = app.rutina;
  let cuerpo = '';
  if (p.tipo === 'carrera') {
    const e = r.running.esfuerzo_plan[p.carrera] || r.running.esfuerzo_plan.Suave;
    const textoEsf = ESFUERZO_TEXTO[e.valor] || '';
    cuerpo = `<p class="muted">${esc(p.detalle.replace(/^Hoy no/, 'No'))}</p>
      <div class="lista-linea">
        <div><span>Esfuerzo del plan</span><span class="muted">${e.valor} · ${esc(textoEsf)} (${e.rango[0]}-${e.rango[1]}${e.maximo ? ', máx. ' + e.maximo : ''})</span></div>
        ${p.carrera === 'Larga' ? `<div><span>Tope de duración</span><span class="muted">${(app.estado && app.estado.topeLarga) || 30} min</span></div>` : ''}
        ${p.carrera === 'Prueba 3 km' ? '<div><span>Estructura</span><span class="muted">10 min suaves + 3 km a esfuerzo 8-9 + 5 min de vuelta a la calma</span></div>' : ''}
        <div><span>Versión mínima</span><span class="muted">${esc(r.running.minima)}</span></div>
      </div>
      ${p.carrera === 'Intervalos' ? `<p class="chico">${esc(r.running.intervalos)}</p>` : ''}`;
  } else if (p.tipo === 'domingo') {
    const yin = r.movilidad.domingo.yin[p.yin];
    const act = r.movilidad.domingo.movilidad_activa;
    cuerpo = `<p class="muted">${esc(p.detalle)}</p>
      <span class="etiqueta">Bloque 1 · yin · ${esc(yin.min)} min</span>
      <div class="lista-linea"><div><a href="${esc(yin.video)}" target="_blank" rel="noopener" style="flex:1;text-decoration:none;color:inherit">${esc(yin.nombre)}</a><span class="muted">▶</span></div></div>
      <span class="etiqueta">Bloque 2 · movilidad activa · ${act.min} min</span>
      <div class="lista-linea">${act.ejercicios.map(x => `<div><span>${esc(x.nombre)}<br><span class="chico muted">${esc(x.dosis)}</span></span></div>`).join('')}</div>`;
  }
  const zona = p.zona && p.tipo !== 'domingo' ? `<span class="etiqueta">Estiramiento del día</span><div class="lista-linea"><div><span>${esc(p.zona.nombre)}<br><span class="chico muted">Cierre: ${esc(p.zona.cierre || '')}</span></span></div></div>` : '';
  abrirHoja(`<span class="etiqueta">${esc(fechaLarga(f))} · vista previa</span><h2>${esc(p.titulo)}</h2>${cuerpo}${zona}
    <button class="boton claro" type="button" onclick="cerrarHoja()">Cerrar</button>`);
}

function hojaAjustes() {
  const desc = app.local.descanso || 90;
  abrirHoja(`<span class="etiqueta">Ajustes</span>
    <div class="lista-linea">
      <div><span>Descanso entre series</span><div class="segmento" style="width:150px"><button type="button" data-desc="60" class="${desc === 60 ? 'si' : ''}">60 s</button><button type="button" data-desc="90" class="${desc === 90 ? 'si' : ''}">90 s</button></div></div>
      <div><span>Registros por enviar</span><span class="muted">${app.cola.length}</span></div>
      <div><span>Versión</span><span class="muted">${VERSION}</span></div>
    </div>
    <span class="etiqueta">Mi plan</span>
    ${listaEnlaces(['rutina', 'alimentacion', 'planilla'])}
    <label>Dirección del Apps Script<input type="url" id="aj-url" value="${esc(app.config.url)}"></label>
    <label>Clave<input type="password" id="aj-token" value="${esc(app.config.token)}"></label>
    <div class="fila"><button class="boton" type="button" id="aj-guardar">Guardar</button><button class="boton claro" type="button" onclick="cerrarHoja()">Cerrar</button></div>
    <button class="enlace" type="button" id="aj-recargar">Buscar una versión nueva</button>`, h => {
    h.querySelectorAll('[data-desc]').forEach(b => b.onclick = () => { app.local.descanso = Number(b.dataset.desc); guardarLocal(); hojaAjustes(); });
    h.querySelector('#aj-guardar').onclick = () => {
      app.config = { url: h.querySelector('#aj-url').value.trim(), token: h.querySelector('#aj-token').value.trim() };
      guardado.escribir('config', app.config); cerrarHoja(); cargarEstado(); enviarCola();
    };
    h.querySelector('#aj-recargar').onclick = async () => {
      if ('serviceWorker' in navigator) { const r = await navigator.serviceWorker.getRegistration(); if (r) await r.update(); }
      location.reload();
    };
  });
}

function deshacer(id) {
  const enCola = app.cola.find(x => x.item.id === id);
  if (enCola) {
    app.cola = app.cola.filter(x => x.item.id !== id);
    guardado.escribir('cola', app.cola);
    app.local.hechos = (app.local.hechos || []).filter(h => h.id !== id); guardarLocal();
  } else {
    encolar({ tipo: 'deshacer', objetivo: id });
  }
}

// ---------- Entreno: la semana

function lunaSvg(respuesta) {
  if (respuesta === 'Completa') return '<svg viewBox="0 0 20 20" aria-label="A la cama 21:30"><circle cx="10" cy="10" r="7.5" fill="#4F6B3F"/></svg>';
  if (respuesta === 'Mínima') return '<svg viewBox="0 0 20 20" aria-label="A la cama 22:00"><circle cx="10" cy="10" r="7.5" fill="none" stroke="#4F6B3F" stroke-width="1.5"/><path d="M10 2.5 A7.5 7.5 0 0 1 10 17.5 Z" fill="#4F6B3F"/></svg>';
  if (respuesta === 'No') return '<svg viewBox="0 0 20 20" aria-label="No"><circle cx="10" cy="10" r="7.5" fill="none" stroke="#B9B19C" stroke-width="1.5"/></svg>';
  return '<svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="1.5" fill="#C9C1AC"/></svg>';
}

function pantallaEntreno(raiz) {
  const ahora = new Date();
  const lunes = lunesDe(ahora); // la semana real, aunque el estado de la planilla aún no se actualice
  const hoy = hoyIso();
  const p = planDelDia(ahora);
  const plan = i => { const f = new Date(lunes); f.setDate(f.getDate() + i); return { f, iso: isoLocal(f), p: planDelDia(f) }; };

  let filas = '<span></span>' + DIAS_CORTOS.map((d, i) => `<span class="dia ${plan(i).iso === hoy ? 'hoy' : ''}">${d}</span>`).join('');
  [['Fuerza', x => x.p.tipo === 'fuerza'], ['Running', x => x.p.tipo === 'carrera'], ['Movilidad', () => true]].forEach(([a, toca]) => {
    filas += `<span>${a}</span>`;
    for (let i = 0; i < 7; i++) {
      const x = plan(i);
      const v = estadoDia(a, x.iso);
      const cls = v === 'hecho' ? 'hecho' : v === 'minima' ? 'minima' : toca(x) ? '' : 'nada';
      filas += `<span class="punto ${cls} ${x.iso === hoy ? 'hoy' : ''}"></span>`;
    }
  });
  const sueno = (app.estado && app.estado.suenoSemana) || [];
  filas += '<span class="muted">Sueño</span>';
  let dificiles = 0;
  for (let i = 0; i < 7; i++) {
    const s = sueno[i] || {};
    if (s.dificil) dificiles++;
    filas += `<span class="luna">${lunaSvg(s.respuesta)}${s.dificil ? '<span class="x" aria-label="noche difícil">✕</span>' : ''}</span>`;
  }

  const resto = [];
  for (let i = 0; i < 7; i++) {
    const x = plan(i);
    if (x.iso <= hoy) continue;
    resto.push(x.p.tipo === 'fuerza'
      ? `<div><a href="#/fuerza?ver=${x.p.letra}" style="text-decoration:none;color:inherit;flex:1">${DIAS_NOMBRE[i].slice(0, 3)} · ${esc(x.p.titulo)} <span class="muted chico">· ver</span></a><span class="muted">›</span></div>`
      : `<div style="cursor:pointer" data-previa="${x.iso}"><span style="flex:1">${DIAS_NOMBRE[i].slice(0, 3)} · ${esc(x.p.titulo)} <span class="muted chico">· ver</span></span><span class="muted">›</span></div>`);
  }

  const destino = p.tipo === 'fuerza' ? '#/fuerza' : p.tipo === 'carrera' ? '#/running' : '#/movilidad';
  raiz.innerHTML = `
    <div class="fila entre"><h1>Entreno</h1><button class="enlace" type="button" id="mi-plan">Mi plan</button></div>
    <p class="muted chico">${p.antesDelPlan ? 'El plan parte el lunes 30 de noviembre' : 'Semana ' + p.semana + ' · ' + fase(p.semana)}${!p.antesDelPlan && (p.semana - 1) % 8 === 0 ? ' · semana de pruebas: 3 km el jueves' : ''}</p>
    <section class="tarjeta">
      <div class="grilla" style="row-gap:10px">${filas}</div>
      <p class="chico muted">Noches difíciles esta semana: ${dificiles}</p>
    </section>
    <div class="segmento" role="tablist">
      <button type="button" class="${p.tipo === 'fuerza' ? 'si' : ''}" onclick="location.hash='#/fuerza'">Fuerza</button>
      <button type="button" class="${p.tipo === 'carrera' ? 'si' : ''}" onclick="location.hash='#/running'">Running</button>
      <button type="button" class="${p.tipo === 'domingo' ? 'si' : ''}" onclick="location.hash='#/movilidad'">Movilidad</button>
    </div>
    <section class="tarjeta">
      <span class="etiqueta">Hoy</span>
      <h2>${esc(p.titulo)}</h2><p class="muted chico">${esc(p.detalle)}</p>
      <a class="boton" href="${destino}">${p.tipo === 'carrera' ? 'Registrar carrera' : 'Empezar sesión'}</a>
    </section>
    ${resto.length ? `<section><span class="etiqueta">Resto de la semana</span><div class="lista-linea" style="margin-top:6px">${resto.join('')}</div></section>` : ''}
    <p class="estado-red" id="estado-red"></p>`;
  raiz.querySelectorAll('[data-previa]').forEach(el => el.onclick = () => hojaVistaPrevia(el.dataset.previa));
  const mp = $('#mi-plan'); if (mp) mp.onclick = hojaMiPlan;
}

// ---------- Fuerza: sesión en modo foco

function nivelGuardado(ejId, ej) {
  const niveles = app.local.niveles || {};
  if (niveles[ejId] !== undefined) return Math.min(niveles[ejId], ej.escalera.length - 1);
  const uv = app.estado && app.estado.ultimaVez && app.estado.ultimaVez[ej.nombre];
  if (uv && uv.nivel) {
    const i = ej.escalera.findIndex(n => uv.nivel.startsWith(n.nivel));
    if (i >= 0) return i;
  }
  return 0; // todo parte en el nivel 1
}

function pasosSesion(letra, minima) {
  const r = app.rutina;
  const s = r.sesiones[letra];
  const pasos = [];
  s.bloques.forEach(b => {
    if (minima && b.id !== 'A') return;
    b.ejercicios.forEach((ejId, k) => pasos.push({ ejId, bloque: b.id, tipo: b.tipo, par: b.tipo === 'superserie' ? b.ejercicios[1 - k] : null, circuito: b.tipo === 'circuito' ? b.ejercicios : null, codigo: b.id === 'A0' ? 'A0' : b.id + (k + 1) }));
  });
  pasos.push({ cierre: true });
  return pasos;
}

function ejercicioDe(ejId) { return ejId === 'saltos' ? app.rutina.saltos : app.rutina.ejercicios[ejId]; }

/** Reserva que pide el plan según la semana (se muestra como recordatorio, no se registra). */
function reservaMeta(semana) {
  const r = (app.rutina.reglas && app.rutina.reglas.reserva_RIR) || {};
  if (semana <= 2) return String(r.semanas_1_2 || 3);
  if (semana === 3) return String(r.semana_3 || '2-3');
  return String(r.desde_semana_4 || '1-2');
}

/** Kilos escritos con coma o punto → texto con punto (como la planilla). '' si no es un número. */
function normalizarKg(v) {
  const s = String(v === undefined || v === null ? '' : v).trim().replace(',', '.').replace(/[^\d.]/g, '');
  if (!s) return '';
  const n = parseFloat(s);
  return isNaN(n) || n <= 0 ? '' : String(Math.round(n * 100) / 100);
}

function campoKg(nivel, kg, placeholder) {
  if (!nivel.usa_carga) return '';
  const etiqueta = /saco/i.test(nivel.nivel) ? 'Kg' : 'Kg por mancuerna';
  return `<label>${etiqueta}<input type="text" inputmode="decimal" autocomplete="off" id="kg" value="${esc(String(kg || '').replace('.', ','))}" placeholder="${esc(placeholder || 'p. ej. 7,5')}"></label>`;
}

/** Circuito: la siguiente parada después de marcar la vuelta `vuelta` (0 = primera) de un ejercicio. */
function siguienteEnCircuito(ses, circuito, desde, vuelta) {
  for (let k = desde + 1; k < circuito.length; k++) {
    const e = ses.ej[circuito[k]];
    if (e && vuelta < e.series && !e.hechas[vuelta]) return { ejId: circuito[k], vuelta, descanso: false };
  }
  // Terminó la vuelta: la siguiente parte desde el primero que tenga esa vuelta pendiente.
  for (let v = vuelta + 1; v < 10; v++) {
    const ejId = circuito.find(id => { const e = ses.ej[id]; return e && v < e.series && !e.hechas[v]; });
    if (ejId) return { ejId, vuelta: v, descanso: true };
    if (!circuito.some(id => ses.ej[id] && v < ses.ej[id].series)) break;
  }
  return null; // circuito completo
}

function nuevaSesion(letra, minima) {
  const semana = Math.max(1, semanaDelPlan(new Date()));
  const ses = { fecha: hoyIso(), letra, minima, inicio: Date.now(), paso: 0, semana, ej: {}, movPost: false, molestia: 'No', zona: '', cuando: 'hoy' };
  pasosSesion(letra, minima).forEach(p => {
    if (p.cierre) return;
    const ej = ejercicioDe(p.ejId);
    if (p.ejId === 'saltos') {
      const n = semana <= 2 ? 2 : ej.series;
      ses.ej.saltos = { series: n, hechas: Array(n).fill(false), variante: semana <= 2 ? 'pogo' : 'pogo + salto largo' };
      return;
    }
    const n = seriesSemana(semana, ej.series);
    const nivel = nivelGuardado(p.ejId, ej);
    const uv = app.estado && app.estado.ultimaVez && app.estado.ultimaVez[ej.nombre];
    let reps = Array(n).fill(ej.reps[0]);
    if (uv && uv.reps && uv.nivel && uv.nivel.startsWith(ej.escalera[nivel].nivel)) {
      const prev = uv.reps.split(/[,\s]+/).map(Number).filter(x => !isNaN(x) && x > 0);
      if (prev.length) reps = reps.map((_, i) => prev[Math.min(i, prev.length - 1)]);
    }
    const kg = (app.local.kg || {})[p.ejId] || '';
    ses.ej[p.ejId] = { series: n, reps, hechas: Array(n).fill(false), nivel, kg, check: false };
  });
  app.local.sesion = ses;
  guardarLocal();
  return ses;
}

function subeDeNivel(ejId, ej, nivelDado) {
  // Si la última vez completó todas las series en el tope del rango en este nivel, propone el siguiente.
  const uv = app.estado && app.estado.ultimaVez && app.estado.ultimaVez[ej.nombre];
  const nivel = nivelDado !== undefined ? nivelDado : app.local.sesion.ej[ejId].nivel;
  if (!uv || !uv.reps || nivel >= ej.escalera.length - 1) return false;
  if (!uv.nivel || !uv.nivel.startsWith(ej.escalera[nivel].nivel)) return false;
  const prev = uv.reps.split(/[,\s]+/).map(Number).filter(x => !isNaN(x) && x > 0);
  return prev.length >= (uv.series || prev.length) && prev.every(x => x >= ej.reps[1]);
}

function pantallaFuerza(raiz) {
  const p = planDelDia(new Date());
  let ses = app.local.sesion;
  if (ses && ses.fecha !== hoyIso()) {
    // Quedó un borrador de otro día: no se continúa solo.
    const marcadas = Object.values(ses.ej).some(e => (e.hechas || []).some(Boolean) || e.check);
    if (!marcadas || ses.fecha < ayerIso()) { app.local.sesion = null; guardarLocal(); ses = null; }
    else {
      const f = desdeIso(ses.fecha);
      raiz.innerHTML = `
        <button class="volver" type="button" onclick="location.hash='#/entreno'">‹ Entreno</button>
        <h2>Quedó una sesión sin guardar</h2>
        <p class="muted">${esc(app.rutina.sesiones[ses.letra].nombre)} del ${esc(fechaLarga(f).toLowerCase())}.</p>
        <div class="fila"><button class="boton" type="button" id="b-guardar">Guardarla con esa fecha</button></div>
        <button class="boton claro" type="button" id="b-descartar">Descartarla</button>`;
      $('#b-guardar').onclick = () => { ses.cuando = 'misma'; guardarFuerza(ses, null); };
      $('#b-descartar').onclick = () => { app.local.sesion = null; guardarLocal(); render(); };
      return;
    }
  }

  if (!ses) {
    // Vista previa antes de iniciar (o de otra sesión de la semana, solo para mirar)
    const ver = parametro('ver');
    const soloVer = !!ver && !(p.tipo === 'fuerza' && p.letra === ver);
    const letra = ver || (p.tipo === 'fuerza' ? p.letra : (app.local.letraElegida || 'A'));
    const minima = !soloVer && esMinimaHoy();
    const s = app.rutina.sesiones[letra];
    const lista = pasosSesion(letra, minima).filter(x => !x.cierre).map(x => {
      const ej = ejercicioDe(x.ejId);
      if (x.ejId === 'saltos') return `<div><span>${esc(x.codigo)} · Saltos</span><span class="muted chico">${Math.max(1, p.semana) <= 2 ? 'pogo 2 × 5' : 'pogo + salto largo'}</span></div>`;
      const nivel = nivelGuardado(x.ejId, ej);
      const uv = app.estado && app.estado.ultimaVez && app.estado.ultimaVez[ej.nombre];
      const sube = subeDeNivel(x.ejId, ej, nivel);
      return `<div style="cursor:pointer" data-detalle="${esc(x.ejId)}"><span>${esc(x.codigo)} · ${esc(ej.nombre)}<br><span class="chico muted">Nivel ${nivel + 1} · ${esc(ej.escalera[nivel].nivel)}${uv ? ' · última vez ' + esc(uv.reps) : ''}</span>${sube ? '<br><span class="chico" style="color:var(--verde)">↑ toca subir de nivel</span>' : ''}</span><span class="muted chico">${esc(rango(ej.reps))} ›</span></div>`;
    }).join('');
    const hecho = hechoHoy('Fuerza');
    raiz.innerHTML = `
      <button class="volver" type="button" onclick="location.hash='#/entreno'">‹ Entreno</button>
      <h1>${esc(s.nombre)}${minima ? ' · mínima' : ''}</h1>
      <p class="muted chico">${esc(s.enfoque)} · ${seriesSemana(Math.max(1, p.semana), 3)} series${minima ? ' · solo bloque A' : ''}</p>
      ${soloVer ? '<p class="chico muted">Vista previa: solo para mirar, no registra nada. Toca un ejercicio para ver su video y su escalera.</p>' : ''}
      ${!soloVer && p.tipo !== 'fuerza' ? `<div class="segmento">${['A', 'B', 'C'].map(l => `<button type="button" data-letra="${l}" class="${l === letra ? 'si' : ''}">Fuerza ${l}</button>`).join('')}</div><p class="chico muted">Hoy no toca fuerza: elige la sesión si igual quieres registrarla.</p>` : ''}
      ${hecho ? '<p class="tarjeta">Ya registraste la sesión de hoy ✓</p>' : ''}
      <section class="tarjeta"><div class="lista-linea">${lista}</div></section>
      <p class="chico muted">Calentamiento 5 min: círculos de hombros, muñecas y caderas · 10 sentadillas · 20 s colgado.</p>
      ${soloVer ? '' : `<div class="fila"><button class="boton" type="button" id="iniciar">Iniciar</button>${minima ? '' : '<button class="boton claro" type="button" id="iniciar-min">Versión mínima</button>'}</div>`}
      ${soloVer || hecho ? '' : '<button class="enlace" type="button" id="molestia">Hoy no entreno por una molestia</button>'}
      <p class="estado-red" id="estado-red"></p>`;
    raiz.querySelectorAll('[data-detalle]').forEach(el => el.onclick = () => hojaEjercicio(el.dataset.detalle));
    raiz.querySelectorAll('[data-letra]').forEach(b => b.onclick = () => { app.local.letraElegida = b.dataset.letra; guardarLocal(); render(); });
    const iniciar = min => { prepararSonido(); nuevaSesion(letra, min); mantenerPantalla(true); render(); };
    if (soloVer) return;
    const bm = $('#molestia'); if (bm) bm.onclick = () => hojaMolestia('Fuerza');
    $('#iniciar').onclick = () => iniciar(minima);
    const im = $('#iniciar-min'); if (im) im.onclick = () => iniciar(true);
    return;
  }

  mantenerPantalla(true);
  const pasos = pasosSesion(ses.letra, ses.minima);
  const paso = pasos[Math.min(ses.paso, pasos.length - 1)];
  const transcurrido = () => mmss(segCrono(ses));
  const barra = pasos.filter(x => !x.cierre).map((x, i) => `<span class="${i < ses.paso ? 'lista' : i === ses.paso ? 'actual' : ''}"></span>`).join('');
  const cabeza = `
    <div class="fila entre"><button class="volver" type="button" id="salir">‹ Salir</button><span style="font-weight:600">${esc(app.rutina.sesiones[ses.letra].nombre)}${ses.minima ? ' · mín' : ''} · <span id="crono">${transcurrido()}</span></span><button class="boton chico claro" type="button" id="pausa" style="flex:0 0 auto">${ses.pausadoDesde ? '▶ Seguir' : 'Pausa'}</button></div>
    <div class="barra-sesion">${barra}</div>
    ${ses.pausadoDesde ? '<div class="aviso-nivel"><span>Sesión en pausa: el tiempo no corre.</span><button class="boton chico" type="button" id="seguir">Continuar</button></div>' : ''}`;

  if (paso.cierre) { pantallaCierreFuerza(raiz, ses, cabeza); return; }

  const ej = ejercicioDe(paso.ejId);
  const est = ses.ej[paso.ejId];
  let cuerpo = '';
  if (paso.ejId === 'saltos') {
    const v = ej.variantes[ses.semana <= 2 ? 'pogo' : 'salto_largo'];
    cuerpo = `${bloqueVideo(v.video, v.nombre)}
      <h2>Saltos · ${esc(est.variante)}</h2><p class="muted">${est.series} × ${ses.semana <= 2 ? '5' : '3-5'} · ${esc(ej.indicacion)}</p>
      <div class="chips">${est.hechas.map((h, i) => `<button type="button" class="chip ${h ? 'si' : ''}" data-salto="${i}">Serie ${i + 1}${h ? ' ✓' : ''}</button>`).join('')}</div>`;
  } else {
    const nivel = ej.escalera[est.nivel];
    const uv = app.estado && app.estado.ultimaVez && app.estado.ultimaVez[ej.nombre];
    const ultima = uv ? `Última vez: ${esc(uv.reps)}${uv.nivel && uv.nivel !== nivel.nivel ? ' · ' + esc(uv.nivel) : ''}` : 'Última vez: —';
    const opciones = ej.escalera.map((n, i) => `<option value="${i}" ${i === est.nivel ? 'selected' : ''}>Nivel ${i + 1} · ${esc(n.nivel)}</option>`).join('');
    const unidad = ej.unidad || 'reps';
    const sube = subeDeNivel(paso.ejId, ej);
    if (ej.registro === 'check' && paso.circuito) {
      // Circuito: una serie de cada ejercicio seguido; el descanso va al terminar la vuelta completa.
      const hechas = est.hechas.filter(Boolean).length;
      const vuelta = est.hechas.indexOf(false);
      const otros = paso.circuito.filter(id => id !== paso.ejId).map(id => ejercicioDe(id).nombre.split(':')[0]).join(', ');
      cuerpo = `${bloqueVideo(nivel.video, ej.nombre)}
        <span class="etiqueta">${esc(paso.codigo)} · circuito${vuelta >= 0 ? ' · vuelta ' + (vuelta + 1) + ' de ' + est.series : ''}</span><h2>${esc(ej.nombre)}</h2>
        <select id="nivel" aria-label="Nivel">${opciones}</select>
        <p class="muted">${esc(rango(ej.reps))} ${esc(unidad)} por vuelta${ej.alternativa ? ' · o ' + esc(ej.alternativa.nombre) : ''}</p>
        ${campoKg(nivel, est.kg)}
        <div class="chips">${est.hechas.map((h, i) => `<button type="button" class="chip ${h ? 'si' : ''}" data-vuelta="${i}">Vuelta ${i + 1}${h ? ' ✓' : ''}</button>`).join('')}</div>
        ${vuelta >= 0 ? `<button type="button" class="boton" id="serie-circuito">Serie hecha · vuelta ${vuelta + 1}</button>` : `<p class="chico muted">Hecho ✓ · ${hechas} ${hechas === 1 ? 'vuelta' : 'vueltas'}</p>`}
        <p class="chico muted">Circuito con ${esc(otros)}. El descanso llega al terminar la vuelta.</p>
        ${ej.nota ? `<p class="chico muted">${esc(ej.nota)}</p>` : ''}`;
    } else if (ej.registro === 'check') {
      cuerpo = `${bloqueVideo(nivel.video, ej.nombre)}
        <span class="etiqueta">${esc(paso.codigo)}</span><h2>${esc(ej.nombre)}</h2>
        <select id="nivel" aria-label="Nivel">${opciones}</select>
        <p class="muted">${est.series} × ${esc(rango(ej.reps))} ${esc(unidad)}${ej.alternativa ? ' · o ' + esc(ej.alternativa.nombre) : ''}</p>
        ${campoKg(nivel, est.kg)}
        <button type="button" class="boton ${est.check ? '' : 'claro'}" id="check">${est.check ? 'Hecho ✓' : 'Marcar hecho'}</button>`;
    } else {
      const filas = est.reps.map((r, i) => `<div class="serie"><span class="n">Serie ${i + 1}</span>
        <button type="button" class="redondo" data-menos="${i}" aria-label="Menos">−</button><span class="valor">${r}</span>
        <button type="button" class="redondo" data-mas="${i}" aria-label="Más">+</button>
        <button type="button" class="marcar ${est.hechas[i] ? 'si' : ''}" data-hecha="${i}" aria-label="Serie ${i + 1} hecha">✓</button></div>`).join('');
      const ultimaHecha = est.hechas.every(Boolean);
      cuerpo = `${bloqueVideo(nivel.video, ej.nombre)}
        <span class="etiqueta">${esc(paso.codigo)}${paso.par ? ' · superserie con ' + esc(ejercicioDe(paso.par).nombre) : ''}</span>
        <h2>${esc(ej.nombre)}</h2>
        <select id="nivel" aria-label="Nivel">${opciones}</select>
        <div class="fila entre chico"><span class="muted">${esc(ultima)}</span><span>meta ${esc(rango(ej.reps))} ${esc(unidad)}</span></div>
        <p class="chico muted">Deja ${esc(reservaMeta(ses.semana))} en reserva en cada serie.</p>
        ${campoKg(nivel, est.kg, 'anótalos una vez · p. ej. 7,5')}
        ${sube ? `<div class="aviso-nivel"><span>La vez pasada llegaste al tope. Hoy puedes subir de nivel.</span><button class="boton chico" type="button" id="subir">Subir</button></div>` : ''}
        <div>${filas}</div>
        ${ultimaHecha ? '<p class="chico muted">Series completas ✓</p>' : ''}
        ${ej.nota ? `<p class="chico muted">${esc(ej.nota)}</p>` : ''}`;
    }
  }

  raiz.innerHTML = `${cabeza}${cuerpo}
    <div class="fila"><button class="boton claro" type="button" id="anterior" ${ses.paso === 0 ? 'disabled' : ''}>‹ Anterior</button><button class="boton" type="button" id="siguiente">${ses.paso === pasos.length - 2 ? 'Cerrar sesión' : 'Siguiente ›'}</button></div>`;
  activarVideos(raiz);
  app.timers.push(setInterval(() => { const c = $('#crono'); if (c) c.textContent = transcurrido(); }, 1000));

  const guardar = () => { app.local.sesion = ses; guardarLocal(); };
  const activo = () => seguirCrono(ses); // marcar una serie quita la pausa
  const ir = n => { ses.paso = Math.max(0, Math.min(pasos.length - 1, n)); guardar(); window.scrollTo(0, 0); render(); };
  $('#anterior').onclick = () => ir(ses.paso - 1);
  $('#siguiente').onclick = () => ir(ses.paso + 1);
  activarCabezaFuerza(raiz, ses);

  raiz.querySelectorAll('[data-salto]').forEach(b => b.onclick = () => { const i = +b.dataset.salto; est.hechas[i] = !est.hechas[i]; activo(); guardar(); render(); });
  const nivelSel = $('#nivel');
  if (nivelSel) nivelSel.onchange = () => {
    est.nivel = +nivelSel.value;
    app.local.niveles = Object.assign({}, app.local.niveles, { [paso.ejId]: est.nivel });
    est.reps = est.reps.map(() => ej.reps[0]);
    guardar(); render();
  };
  const kg = $('#kg');
  if (kg) kg.oninput = kg.onchange = () => { est.kg = normalizarKg(kg.value); app.local.kg = Object.assign({}, app.local.kg, { [paso.ejId]: est.kg }); guardar(); };
  const subir = $('#subir');
  if (subir) subir.onclick = () => { est.nivel++; app.local.niveles = Object.assign({}, app.local.niveles, { [paso.ejId]: est.nivel }); est.reps = est.reps.map(() => ej.reps[0]); guardar(); render(); };
  const check = $('#check');
  if (check) check.onclick = () => { est.check = !est.check; activo(); guardar(); if (est.check) ir(ses.paso + 1); else render(); };
  // Una serie hecha tiene al menos 1 repetición; la que no se hizo, simplemente no se marca.
  raiz.querySelectorAll('[data-menos]').forEach(b => b.onclick = () => { const i = +b.dataset.menos; est.reps[i] = Math.max(1, est.reps[i] - 1); guardar(); render(); });
  raiz.querySelectorAll('[data-mas]').forEach(b => b.onclick = () => { const i = +b.dataset.mas; est.reps[i] = est.reps[i] + 1; guardar(); render(); });
  // Circuito: marcar o desmarcar una vuelta a mano (sin saltar de pantalla)
  raiz.querySelectorAll('[data-vuelta]').forEach(b => b.onclick = () => { const i = +b.dataset.vuelta; est.hechas[i] = !est.hechas[i]; est.check = est.hechas.every(Boolean); guardar(); render(); });
  const serieCircuito = $('#serie-circuito');
  if (serieCircuito) serieCircuito.onclick = () => {
    const vuelta = est.hechas.indexOf(false);
    if (vuelta < 0) return;
    est.hechas[vuelta] = true;
    est.check = est.hechas.every(Boolean);
    activo();
    const k = paso.circuito.indexOf(paso.ejId);
    const sig = siguienteEnCircuito(ses, paso.circuito, k, vuelta);
    if (!sig) {
      // Circuito completo: al paso que sigue al último ejercicio del circuito (normalmente el cierre).
      ses.paso = Math.max(...paso.circuito.map(id => pasos.findIndex(x => x.ejId === id))) + 1;
      guardar(); window.scrollTo(0, 0); render(); return;
    }
    ses.paso = pasos.findIndex(x => x.ejId === sig.ejId);
    guardar(); window.scrollTo(0, 0);
    if (sig.descanso) iniciarDescanso('Vuelta ' + (sig.vuelta + 1) + ' · ' + ejercicioDe(sig.ejId).nombre);
    else render();
  };
  raiz.querySelectorAll('[data-hecha]').forEach(b => b.onclick = () => {
    const i = +b.dataset.hecha;
    est.hechas[i] = !est.hechas[i];
    if (est.hechas[i]) activo();
    guardar();
    if (!est.hechas[i]) { render(); return; }
    // Superserie: pasa al par si va atrasado; si ambos van parejos, descanso.
    if (paso.par) {
      const par = ses.ej[paso.par];
      const hechasEste = est.hechas.filter(Boolean).length, hechasPar = par.hechas.filter(Boolean).length;
      const idxPar = pasos.findIndex(x => x.ejId === paso.par);
      if (hechasPar < hechasEste) { ses.paso = idxPar; guardar(); window.scrollTo(0, 0); render(); return; }
      const quedan = hechasEste < est.series;
      if (quedan) { const primero = Math.min(ses.paso, idxPar); ses.paso = primero; guardar(); iniciarDescanso(ejercicioDe(pasos[primero].ejId).nombre + ' · serie ' + (hechasEste + 1)); return; }
      ses.paso = Math.max(ses.paso, idxPar) + 1; guardar(); iniciarDescanso('Siguiente bloque'); return;
    }
    const quedan = est.hechas.filter(Boolean).length < est.series;
    if (quedan) iniciarDescanso(ej.nombre + ' · serie ' + (est.hechas.filter(Boolean).length + 1));
    else render();
  });
}

function hojaEjercicio(ejId) {
  const ej = ejercicioDe(ejId);
  const nivel = nivelGuardado(ejId, ej);
  const uv = app.estado && app.estado.ultimaVez && app.estado.ultimaVez[ej.nombre];
  abrirHoja(`<span class="etiqueta">${esc(ej.nombre)}</span>
    ${bloqueVideo(ej.escalera[nivel].video, ej.nombre)}
    <p>Meta ${esc(rango(ej.reps))} ${esc(ej.unidad || 'reps')}${uv ? ' · última vez ' + esc(uv.reps) + ' (' + esc(uv.nivel) + ')' : ''}</p>
    <div class="lista-linea">${ej.escalera.map((n, i) => `<div><span${i === nivel ? ' style="font-weight:600"' : ' class="muted"'}>${i + 1} · ${esc(n.nivel)}${i === nivel ? ' · actual' : ''}</span></div>`).join('')}</div>
    ${ej.nota ? `<p class="chico muted">${esc(ej.nota)}</p>` : ''}
    <button class="boton claro" type="button" onclick="cerrarHoja()">Cerrar</button>`, h => activarVideos(h));
}

function iniciarDescanso(sigue) {
  const total = app.local.descanso || 90;
  let fin = Date.now() + total * 1000;
  const capa = document.createElement('div');
  capa.className = 'descanso';
  capa.innerHTML = `<span class="etiqueta" style="color:#D9D3C2">Descanso</span><div class="reloj" id="reloj">${mmss(total)}</div><p>Sigue: ${esc(sigue)}</p>
    <div class="fila" style="width:100%;max-width:340px"><button class="boton claro" type="button" id="mas15">+15 s</button><button class="boton claro" type="button" id="saltar">Saltar</button></div>`;
  document.body.appendChild(capa);
  let sonado = false;
  const cerrar = () => { clearInterval(t); capa.remove(); render(); };
  const t = setInterval(() => {
    const quedan = (fin - Date.now()) / 1000; // con la hora real: no se desfasa si la app se pausa
    capa.querySelector('#reloj').textContent = quedan > 0 ? mmss(quedan) : '¡Vamos!';
    if (quedan <= 0 && !sonado) { sonado = true; capa.classList.add('fin'); sonar(); setTimeout(cerrar, 2500); }
  }, 250);
  capa.querySelector('#mas15').onclick = () => { fin += 15000; };
  capa.querySelector('#saltar').onclick = cerrar;
}

function pantallaCierreFuerza(raiz, ses, cabeza) {
  const pasos = pasosSesion(ses.letra, ses.minima).filter(x => !x.cierre);
  const nEj = pasos.filter(x => { const e = ses.ej[x.ejId]; return x.ejId === 'saltos' ? e.hechas.some(Boolean) : (e.check || e.hechas.some(Boolean)); }).length;
  const min = Math.round(segCrono(ses) / 60);
  raiz.innerHTML = `${cabeza}
    <h1>Cierre</h1>
    <section class="tarjeta">
      <div class="fila entre"><span>Movilidad post-sesión · muñecas y torácica · 5 min</span><button type="button" class="marcar ${ses.movPost ? 'si' : ''}" id="movpost" aria-label="Movilidad hecha">✓</button></div>
      ${ses.minima ? '' : `<p class="chico muted">La movilidad del día se completa con este bloque y el estiramiento de ${esc(((planDelDia(desdeIso(ses.fecha)).zona) || { nombre: 'hoy' }).nombre.split(':')[0].toLowerCase())} (5 min).</p>`}
    </section>
    <section class="tarjeta">
      <span>¿Molestia?</span>
      <div class="segmento"><button type="button" data-mol="No" class="${ses.molestia === 'No' ? 'si' : ''}">No</button><button type="button" data-mol="Sí" class="${ses.molestia === 'Sí' ? 'si' : ''}">Sí</button></div>
      ${ses.molestia === 'Sí' ? `<input type="text" id="zona" placeholder="¿Dónde? (rodilla, hombro…)" value="${esc(ses.zona)}">` : ''}
    </section>
    <section class="tarjeta">
      <p>${nEj} de ${pasos.length} ejercicios · ${min} min</p>
      <div class="segmento"><button type="button" data-cuando="hoy" class="${ses.cuando === 'hoy' ? 'si' : ''}">Hoy</button><button type="button" data-cuando="ayer" class="${ses.cuando === 'ayer' ? 'si' : ''}">Ayer</button></div>
      <button class="boton" type="button" id="guardar">Guardar</button>
    </section>
    <button class="volver" type="button" id="volver-ej">‹ Volver a los ejercicios</button>`;
  const g = () => { app.local.sesion = ses; guardarLocal(); };
  $('#movpost').onclick = () => { ses.movPost = !ses.movPost; g(); render(); };
  raiz.querySelectorAll('[data-mol]').forEach(b => b.onclick = () => { ses.molestia = b.dataset.mol; g(); render(); });
  raiz.querySelectorAll('[data-cuando]').forEach(b => b.onclick = () => { ses.cuando = b.dataset.cuando; g(); render(); });
  const zona = $('#zona'); if (zona) zona.onchange = () => { ses.zona = zona.value; g(); };
  $('#volver-ej').onclick = () => { ses.paso = pasos.length - 1; g(); render(); };
  $('#guardar').onclick = () => guardarFuerza(ses, min);
  activarCabezaFuerza(raiz, ses);
}

/** Pausa/continuar y salir, comunes a los ejercicios y al cierre. */
function activarCabezaFuerza(raiz, ses) {
  const g = () => { app.local.sesion = ses; guardarLocal(); };
  const alternar = () => { if (ses.pausadoDesde) seguirCrono(ses); else pausarCrono(ses); g(); render(); };
  const bp = raiz.querySelector('#pausa'); if (bp) bp.onclick = alternar;
  const bs = raiz.querySelector('#seguir'); if (bs) bs.onclick = alternar;
  raiz.querySelector('#salir').onclick = () => {
    abrirHoja(`<h2>¿Salir de la sesión?</h2><p class="muted">Lo marcado queda guardado en el teléfono y el tiempo queda en pausa hasta que vuelvas.</p>
      <div class="fila"><button class="boton" type="button" id="pausar-s">Salir y continuar después</button></div>
      <button class="enlace" type="button" id="descartar">Cancelar la sesión (no se guarda nada)</button>`, h => {
      h.querySelector('#pausar-s').onclick = () => { pausarCrono(ses); g(); cerrarHoja(); mantenerPantalla(false); location.hash = '#/'; };
      h.querySelector('#descartar').onclick = () => { app.local.sesion = null; guardarLocal(); cerrarHoja(); mantenerPantalla(false); location.hash = '#/'; };
    });
  };
}

function guardarFuerza(ses, min) {
  const fecha = ses.cuando === 'ayer' ? ayerIso() : ses.fecha;
  if (min === null || min > 150) min = '';
  const pasos = pasosSesion(ses.letra, ses.minima).filter(x => !x.cierre);
  const ejercicios = [];
  pasos.forEach(x => {
    const e = ses.ej[x.ejId], ej = ejercicioDe(x.ejId);
    if (x.ejId === 'saltos') { const n = e.hechas.filter(Boolean).length; if (n) ejercicios.push({ ejercicio: 'Saltos', nivel: e.variante, series: n, reps: '', notas: '' }); return; }
    const kg = normalizarKg(e.kg);
    const nivel = ej.escalera[e.nivel].nivel + (kg && ej.escalera[e.nivel].usa_carga ? ' · ' + kg + ' kg' : '');
    if (ej.registro === 'check') {
      // En circuito se cuentan las vueltas hechas; un borrador antiguo puede traer solo el check.
      const vueltas = (e.hechas || []).filter(Boolean).length || (e.check ? e.series : 0);
      if (vueltas) ejercicios.push({ ejercicio: ej.nombre, nivel, series: vueltas, reps: rango(ej.reps), rir: '', notas: 'check' });
      return;
    }
    const hechas = e.reps.filter((_, i) => e.hechas[i]);
    // La reserva ya no se registra: el plan la indica en pantalla (columna Reserva queda vacía).
    if (hechas.length) ejercicios.push({ ejercicio: ej.nombre, nivel, series: hechas.length, reps: hechas.join(', '), rir: '' });
  });
  const notas = ses.molestia === 'Sí' ? 'Molestia: ' + (ses.zona || 'sí') : '';
  const ids = [];
  if (ejercicios.length) ids.push(encolar({ tipo: 'fuerza', fecha, sesion: ses.letra, ejercicios }));
  ids.push(encolar({ tipo: 'sesion', fecha, ambito: 'Fuerza', detalle: 'Fuerza ' + ses.letra, version: ses.minima ? 'Mínima' : 'Completa', minutos: min, notas }));
  // El post-sesión es la mitad de la movilidad del día: cuenta como Completa solo si el estiramiento ya está.
  if (ses.movPost && !estadoMovilidad(fecha).post) ids.push(registrarPost(fecha).id);
  app.local.sesion = null; guardarLocal();
  mantenerPantalla(false);
  location.hash = '#/';
  avisoBreve('Sesión guardada', { texto: 'Deshacer', hacer: () => { ids.forEach(deshacer); if (ses.movPost) quitarPost(fecha); render(); } });
}

// ---------- Running

function pantallaRunning(raiz) {
  const ahora = new Date();
  const p = planDelDia(ahora);
  const lunes = app.estado ? desdeIso(app.estado.lunes) : lunesDe(ahora);
  const hoy = hoyIso();
  const carreras = (app.estado && app.estado.carrerasSemana) || [];
  const linea = [1, 3, 5].map(i => {
    const f = new Date(lunes); f.setDate(f.getDate() + i);
    const iso = isoLocal(f), pd = planDelDia(f);
    const c = carreras.find(x => x.fecha === iso);
    const v = estadoDia('Running', iso);
    const marca = v === 'hecho' ? '●' : v === 'minima' ? '◐' : iso === hoy ? '◎' : '○';
    const det = c && c.minutos ? ` · ${c.minutos} min${c.km ? ' · ' + String(c.km).replace('.', ',') + ' km' : ''}` : '';
    const esf = c && c.esfuerzo ? ` · esfuerzo ${c.esfuerzo}` : '';
    return `<div><span>${marca} ${DIAS_NOMBRE[i]} · ${esc(pd.titulo)}${det}${esf}</span></div>`;
  }).join('');

  const r = app.rutina.running.esfuerzo_plan;
  const tipoHoy = p.tipo === 'carrera' ? p.carrera : 'Extra';
  const borr = app.local.carrera && app.local.carrera.fecha === hoy ? app.local.carrera : null;
  const minima = esMinimaHoy();
  const st = borr || { fecha: hoy, version: minima ? 'Mínima' : 'Completa', tipo: tipoHoy, esfuerzo: null, molestia: 'No', zona: '', cuando: 'hoy' };
  const planE = r[st.version === 'Mínima' ? 'Mínima' : st.tipo] || r.Suave;
  if (st.esfuerzo === null) st.esfuerzo = planE.valor;
  const yaHoy = hechoHoy('Running');
  const franjaIzq = ((planE.rango[0] - 1) / 9) * 100, franjaAncho = ((planE.rango[1] - planE.rango[0]) / 9) * 100;

  raiz.innerHTML = `
    <button class="volver" type="button" onclick="location.hash='#/entreno'">‹ Entreno</button>
    <h1>Running</h1>
    <p class="muted chico">Semana ${Math.max(1, p.semana)} · minutos, km y ritmo llegan el domingo desde Nike Run Club</p>
    <section class="tarjeta"><div class="lista-linea">${linea}</div></section>
    <section class="tarjeta">
      <span class="etiqueta">Registrar la carrera${p.tipo === 'carrera' ? ' de hoy · ' + esc(p.carrera) : ''}</span>
      ${yaHoy ? '<p class="chico muted">Ya registraste una carrera hoy. Si fue otra, puedes sumarla.</p>' : ''}
      ${p.carrera === 'Prueba 3 km' ? `<p class="chico">${esc(p.detalle)}</p><label>Tiempo en 3 km (min:seg)<input type="text" inputmode="numeric" id="t3k" placeholder="p. ej. 16:40" value="${esc(st.t3k || '')}"></label>` : ''}
      ${p.tipo !== 'carrera' ? `<div class="segmento">${['Suave', 'Larga', 'Intervalos', 'Extra'].map(t => `<button type="button" data-tipo="${t}" class="${st.tipo === t ? 'si' : ''}">${t}</button>`).join('')}</div>` : ''}
      <div class="segmento"><button type="button" data-ver="Completa" class="${st.version === 'Completa' ? 'si' : ''}">Completa</button><button type="button" data-ver="Mínima" class="${st.version === 'Mínima' ? 'si' : ''}">Mínima</button></div>
      <div class="fila entre"><span>Esfuerzo</span><span class="chico muted">plan: ${planE.valor}</span></div>
      <div class="esfuerzo">
        <div class="franja" style="left:calc((100% - 34px) * ${franjaIzq / 100});width:calc((100% - 34px) * ${franjaAncho / 100} + 34px)"></div>
        <input type="range" min="1" max="10" step="1" value="${st.esfuerzo}" id="esf" aria-label="Esfuerzo de 1 a 10">
        <div class="numeros">${[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(n => `<span>${n}</span>`).join('')}</div>
      </div>
      <p id="esf-txt"><strong>${st.esfuerzo}</strong> · ${esc(ESFUERZO_TEXTO[st.esfuerzo])}</p>
      <span>¿Molestia?</span>
      <div class="segmento"><button type="button" data-mol="No" class="${st.molestia === 'No' ? 'si' : ''}">No</button><button type="button" data-mol="Sí" class="${st.molestia === 'Sí' ? 'si' : ''}">Sí</button></div>
      ${st.molestia === 'Sí' ? `<input type="text" id="zona" placeholder="¿Dónde?" value="${esc(st.zona)}">` : ''}
      <div class="segmento"><button type="button" data-cuando="hoy" class="${st.cuando === 'hoy' ? 'si' : ''}">Hoy</button><button type="button" data-cuando="ayer" class="${st.cuando === 'ayer' ? 'si' : ''}">Ayer</button></div>
      <button class="boton" type="button" id="guardar">Guardar</button>
    </section>
    ${p.tipo === 'carrera' && p.carrera === 'Intervalos' ? `<p class="chico muted">${esc(app.rutina.running.intervalos)}</p>` : ''}
    ${yaHoy ? '' : '<button class="enlace" type="button" id="molestia">Hoy no corrí por una molestia</button>'}
    <p class="estado-red" id="estado-red"></p>`;
  const bm = $('#molestia'); if (bm) bm.onclick = () => hojaMolestia('Running');

  const g = () => { app.local.carrera = st; guardarLocal(); };
  const esf = $('#esf');
  esf.oninput = () => { st.esfuerzo = +esf.value; $('#esf-txt').innerHTML = `<strong>${st.esfuerzo}</strong> · ${esc(ESFUERZO_TEXTO[st.esfuerzo])}`; g(); };
  raiz.querySelectorAll('[data-tipo]').forEach(b => b.onclick = () => { st.tipo = b.dataset.tipo; st.esfuerzo = null; g(); render(); });
  raiz.querySelectorAll('[data-ver]').forEach(b => b.onclick = () => { st.version = b.dataset.ver; st.esfuerzo = null; g(); render(); });
  raiz.querySelectorAll('[data-mol]').forEach(b => b.onclick = () => { st.molestia = b.dataset.mol; g(); render(); });
  raiz.querySelectorAll('[data-cuando]').forEach(b => b.onclick = () => { st.cuando = b.dataset.cuando; g(); render(); });
  const zona = $('#zona'); if (zona) zona.onchange = () => { st.zona = zona.value; g(); };
  const t3k = $('#t3k'); if (t3k) t3k.oninput = () => { st.t3k = t3k.value; g(); };
  $('#guardar').onclick = () => {
    const fecha = st.cuando === 'ayer' ? ayerIso() : hoy;
    // Prueba de 3 km: el tiempo va a la pestaña Pruebas (acepta 16:40, 16.40 o 1640)
    let tiempo = '';
    if (t3k && t3k.value.trim()) {
      const m = t3k.value.trim().replace(/[.,]/, ':').match(/^(\d{1,2}):?(\d{2})$/);
      if (!m || +m[2] > 59) { t3k.focus(); avisoBreve('Escribe el tiempo como min:seg, p. ej. 16:40'); return; }
      tiempo = +m[1] + ':' + m[2];
    }
    const tipo = st.cuando === 'ayer' && p.tipo === 'carrera' ? planDelDia(desdeIso(fecha)).carrera || st.tipo : st.tipo;
    const id = encolar({ tipo: 'carrera_app', fecha, tipo_plan: tipo, version: st.version, esfuerzo: st.esfuerzo, molestia: st.molestia, zona: st.zona });
    if (tiempo) encolar({ tipo: 'prueba', fecha, prueba: 'Tiempo en 3 km', resultado: tiempo, notas: '' });
    app.local.carrera = null; guardarLocal();
    location.hash = '#/';
    avisoBreve('Carrera registrada', { texto: 'Deshacer', hacer: () => { deshacer(id); render(); } });
  };
}

// ---------- Movilidad del día
// En días de fuerza la movilidad cuenta solo con los dos bloques: post-sesión (muñecas y torácica)
// + estiramiento del día (5 min). Los otros días basta el estiramiento. En día de versión mínima,
// basta el estiramiento. Un día de la semana que quedó sin movilidad se puede retomar después.

const META_MOV_SEG = 5 * 60;
const DETALLE_POST = 'muñecas y torácica';
function esPost(detalle) { return /muñeca/i.test(detalle || '') && /tor/i.test(detalle || ''); }

/** Registro local de movilidad por fecha: segundos de estiramiento, bloque corriendo, post-sesión. */
function movDia(fecha) {
  const dias = app.local.movDias = app.local.movDias || {};
  const limite = isoLocal(new Date(Date.now() - 9 * 86400000));
  Object.keys(dias).forEach(f => { if (f < limite) delete dias[f]; });
  if (!dias[fecha]) dias[fecha] = { seg: 0, corriendo: null, post: false, completa: false, zona: '' };
  return dias[fecha];
}

function bloqueCorriendo() {
  const dias = app.local.movDias || {};
  return Object.keys(dias).find(f => dias[f].corriendo) || null;
}

function estadoMovilidad(fecha) {
  const d = movDia(fecha);
  const p = planDelDia(desdeIso(fecha));
  const zona = d.zona || (p.zona && p.zona.zona) || '';
  const filas = ((app.estado && app.estado.movilidadSemana) || []).filter(m => m.fecha === fecha);
  const minPlanilla = filas.filter(m => m.detalle === zona).reduce((s, m) => s + (Number(m.minutos) || 0), 0);
  const seg = Math.max(d.seg + (d.corriendo ? (Date.now() - d.corriendo) / 1000 : 0), minPlanilla * 60);
  const post = d.post || filas.some(m => esPost(m.detalle)) || hechoLocal(fecha, 'Movilidad').some(h => esPost(h.detalle));
  const minima = app.local.minima === fecha;
  const pidePost = p.tipo === 'fuerza' && !minima;
  const hecho = d.completa || estadoDia('Movilidad', fecha) !== '';
  return { d, p, zona, seg, post, pidePost, minima, hecho };
}

/** Cierra el bloque de estiramiento en curso y lo envía (Completa si con él se completa el día). */
function detenerBloque(fecha) {
  const d = movDia(fecha);
  if (!d.corriendo) return false;
  const seg = (Date.now() - d.corriendo) / 1000;
  const antes = estadoMovilidad(fecha).hecho;
  d.seg += seg; d.corriendo = null;
  const st = estadoMovilidad(fecha);
  const llega = !antes && st.seg >= META_MOV_SEG && (!st.pidePost || st.post);
  if (llega) d.completa = true;
  encolar({ tipo: 'sesion', fecha, ambito: 'Movilidad', detalle: st.zona, version: llega ? (st.minima ? 'Mínima' : 'Completa') : 'Parcial', minutos: Math.max(1, Math.round(seg / 60)) });
  guardarLocal();
  return llega;
}

/** Registra el bloque post-sesión de fuerza (5 min). Devuelve { id, llega }. */
function registrarPost(fecha) {
  const st = estadoMovilidad(fecha);
  // En día de mínima, el post-sesión ya son 5 min en 2 zonas: basta para la mínima.
  const llega = !st.hecho && (st.minima || st.seg >= META_MOV_SEG);
  st.d.post = true;
  if (llega) st.d.completa = true;
  const id = encolar({ tipo: 'sesion', fecha, ambito: 'Movilidad', detalle: DETALLE_POST, version: llega ? (st.minima ? 'Mínima' : 'Completa') : 'Parcial', minutos: 5 });
  guardarLocal();
  return { id, llega };
}

function quitarPost(fecha) { const d = movDia(fecha); d.post = false; d.completa = false; guardarLocal(); }

/** Días de esta semana (antes de hoy, lunes a sábado) que quedaron sin movilidad. */
function movilidadPendiente() {
  const hoy = hoyIso();
  const lunes = lunesDe(new Date());
  const out = [];
  for (let i = 0; i < 6; i++) {
    const f = new Date(lunes); f.setDate(f.getDate() + i);
    const iso = isoLocal(f);
    if (iso >= hoy) break;
    if (f < inicioPlan() || hechoLocal(iso, 'Descanso').length) continue;
    const st = estadoMovilidad(iso);
    if (st.hecho) continue;
    const zona = app.rutina.movilidad.zonas_por_dia[DIAS[i]];
    const falta = [st.seg < META_MOV_SEG ? 'estiramiento' : '', st.pidePost && !st.post ? 'post-sesión' : ''].filter(Boolean).join(' y ');
    out.push({ iso, dia: i, nombre: zona.nombre.split(':')[0], falta });
  }
  return out;
}

function listaPendientesMov() {
  const pend = movilidadPendiente();
  if (!pend.length) return '';
  return `<section><span class="etiqueta">Pendiente de esta semana · se puede retomar</span><div class="lista-linea" style="margin-top:6px">${pend.map(x =>
    `<div style="cursor:pointer" data-retomar="${x.iso}"><span>${DIAS_NOMBRE[x.dia].slice(0, 3)} · ${esc(x.nombre)}<br><span class="chico muted">falta ${esc(x.falta)}</span></span><span class="muted">Retomar ›</span></div>`).join('')}</div></section>`;
}

function activarRetomar(raiz) {
  raiz.querySelectorAll('[data-retomar]').forEach(el => el.onclick = () => { location.hash = '#/movilidad?dia=' + el.dataset.retomar; });
}

function minutosPorZona() {
  const zonas = {};
  const mov = (app.estado && app.estado.movilidadSemana) || [];
  const lunes = app.estado ? app.estado.lunes : isoLocal(lunesDe(new Date()));
  const sumar = (detalle, min) => {
    if (esPost(detalle)) { zonas['muñecas'] = (zonas['muñecas'] || 0) + 2; zonas['toracica'] = (zonas['toracica'] || 0) + 3; return; }
    zonas[detalle] = (zonas[detalle] || 0) + (min || 0);
  };
  mov.forEach(m => sumar(m.detalle, m.minutos));
  (app.local.hechos || []).filter(h => h.ambito === 'Movilidad' && h.fecha >= lunes && !mov.some(m => m.fecha === h.fecha && m.detalle === h.detalle && m.minutos === h.minutos)).forEach(h => sumar(h.detalle, h.minutos));
  return zonas;
}

function diaZonaMasAtrasada() {
  const zonas = minutosPorZona();
  const dias = ['lunes', 'martes', 'miercoles', 'jueves', 'viernes', 'sabado'];
  return dias.slice().sort((a, b) => (zonas[app.rutina.movilidad.zonas_por_dia[a].zona] || 0) - (zonas[app.rutina.movilidad.zonas_por_dia[b].zona] || 0))[0];
}

function pantallaMovilidad(raiz) {
  const hoy = hoyIso();
  const pedido = parametro('dia');
  const lunesIso = isoLocal(lunesDe(new Date()));
  const fecha = /^\d{4}-\d{2}-\d{2}$/.test(pedido) && pedido < hoy && pedido >= lunesIso ? pedido : hoy;
  const retoma = fecha !== hoy;
  const p = planDelDia(desdeIso(fecha));
  const vz = !retoma && app.local.verZona && app.local.verZona.fecha === hoy ? app.local.verZona.dia : null;
  if (!retoma && p.tipo === 'domingo' && !vz) { pantallaDomingo(raiz, p); return; }
  const dia = vz || DIAS[p.dia - 1];
  const zona = app.rutina.movilidad.zonas_por_dia[dia === 'domingo' ? 'lunes' : dia];
  const d = movDia(fecha);
  if (!d.corriendo && d.zona !== zona.zona) { d.zona = zona.zona; guardarLocal(); }
  const st = estadoMovilidad(fecha);
  const total = () => estadoMovilidad(fecha).seg;
  const zonas = minutosPorZona();
  const nombres = { hombros: 'Hombros', flexor_cadera: 'Flexor de cadera', aductores: 'Aductores', tobillo: 'Tobillo', toracica: 'Torácica', isquios_cadera: 'Isquios y cadera', 'muñecas': 'Muñecas' };
  const barras = Object.keys(nombres).map(k => {
    const v = zonas[k] || 0;
    return `<div><span style="width:130px">${nombres[k]}</span><span class="barra"><span style="width:${Math.min(100, v * 10)}%"></span></span><span class="muted chico" style="width:44px;text-align:right">${Math.round(v)} min</span></div>`;
  }).join('');
  const atrasadas = Object.keys(nombres).filter(k => k !== 'muñecas').sort((a, b) => (zonas[a] || 0) - (zonas[b] || 0)).slice(0, 2).map(k => nombres[k]);
  const diaTxt = DIAS_NOMBRE[p.dia - 1].toLowerCase() + ' ' + desdeIso(fecha).getDate();
  const etiqueta = retoma ? 'Retomando el ' + diaTxt : p.tipo === 'domingo' ? 'Zona extra' : DIAS_NOMBRE[p.dia - 1] + ' · estiramiento del día';
  const estadoTxt = st.hecho ? '✓ Movilidad del día' : st.pidePost
    ? 'Día de fuerza: cuenta con los dos bloques (post-sesión + estiramiento)'
    : 'Al llegar a 5 min se marca la movilidad del día';

  raiz.innerHTML = `
    <button class="volver" type="button" onclick="location.hash='#/entreno'">‹ Entreno</button>
    <span class="etiqueta">${esc(etiqueta)}</span>
    <h1>${esc(zona.nombre.split(':')[0])}</h1>
    <p class="muted">${esc(zona.nombre.split(':').slice(1).join(':').trim() || zona.nombre)}</p>
    ${bloqueVideo(zona.video, zona.nombre)}
    <section class="tarjeta">
      <span class="etiqueta">Estira y activa</span>
      <p>1 · 60-90 s pasivo</p><p>2 · 2-3 contracciones de 5-10 s empujando en la posición final</p><p>3 · ${esc(zona.cierre || '')}</p>
    </section>
    <section class="tarjeta">
      <div class="fila entre"><span>Estiramiento: <span id="mov-t">${mmss(total())}</span> de ${mmss(META_MOV_SEG)}</span>${st.seg >= META_MOV_SEG ? '<span class="muted">✓</span>' : ''}</div>
      <div class="barra"><span id="mov-b" style="width:${Math.min(100, total() / META_MOV_SEG * 100)}%"></span></div>
      <button class="boton" type="button" id="mov-boton">${d.corriendo ? 'Terminar bloque' : '▶ Iniciar bloque'}</button>
      ${d.corriendo ? '<button class="enlace" type="button" id="mov-cancelar">Cancelar este bloque (no se guarda)</button>' : ''}
      ${st.pidePost ? `<div class="fila entre" style="margin-top:8px"><span>Post-sesión · muñecas y torácica · 5 min</span><button type="button" class="marcar ${st.post ? 'si' : ''}" id="mov-post" aria-label="Post-sesión hecha" ${st.post ? 'disabled' : ''}>✓</button></div>` : ''}
      <p class="chico muted">${esc(estadoTxt)}. Bloques sueltos durante el día.</p>
    </section>
    ${retoma ? '' : listaPendientesMov()}
    <section><span class="etiqueta">Minutos por zona esta semana · meta ~10</span><div class="lista-linea" style="margin-top:6px">${barras}</div></section>
    <p class="chico muted">Mínima: 5 min en tus 2 zonas más atrasadas (${esc(atrasadas.join(' y '))}).</p>
    <p class="estado-red" id="estado-red"></p>`;
  activarVideos(raiz);
  activarRetomar(raiz);

  const aviso = () => avisoBreve(retoma ? 'Movilidad del ' + diaTxt + ' ✓' : 'Movilidad del día ✓');
  $('#mov-boton').onclick = () => {
    if (d.corriendo) {
      if (detenerBloque(fecha)) aviso();
      mantenerPantalla(false);
    } else {
      const otro = bloqueCorriendo();
      if (otro) detenerBloque(otro);
      d.corriendo = Date.now();
      mantenerPantalla(true);
    }
    guardarLocal(); render();
  };
  const bc = $('#mov-cancelar');
  if (bc) bc.onclick = () => { d.corriendo = null; guardarLocal(); mantenerPantalla(false); render(); };
  const bp = $('#mov-post');
  if (bp && !st.post) bp.onclick = () => { if (registrarPost(fecha).llega) aviso(); render(); };
  if (d.corriendo) app.timers.push(setInterval(() => {
    const t = $('#mov-t'), b = $('#mov-b');
    if (t) t.textContent = mmss(total());
    if (b) b.style.width = Math.min(100, total() / META_MOV_SEG * 100) + '%';
  }, 1000));
}

function pantallaDomingo(raiz, p) {
  const hoy = hoyIso();
  let d = app.local.domingo;
  if (!d || d.fecha !== hoy) { d = app.local.domingo = { fecha: hoy, inicio: null, yin: false, activa: false, finActiva: null, activaHecha: false }; guardarLocal(); }
  const yin = app.rutina.movilidad.domingo.yin[p.yin];
  const act = app.rutina.movilidad.domingo.movilidad_activa;
  const crono = () => mmss(segCrono(d));
  const restante = () => d.finActiva ? mmss((d.finActiva - Date.now()) / 1000) : mmss(d.restanteActiva ? d.restanteActiva / 1000 : act.min * 60);
  const botonesTimer = d.finActiva
    ? '<button class="boton chico claro" type="button" id="d-timer-pausa">Pausa</button><button class="boton chico claro" type="button" id="d-timer-stop">Detener</button>'
    : d.restanteActiva
      ? '<button class="boton chico" type="button" id="d-timer-seguir">▶ Seguir</button><button class="boton chico claro" type="button" id="d-timer-stop">Detener</button>'
      : '<button class="boton chico" type="button" id="d-timer">▶ Iniciar 10 min</button>';
  const yaHecha = hechoHoy('Movilidad');

  raiz.innerHTML = `
    <button class="volver" type="button" onclick="location.hash='#/entreno'">‹ Entreno</button>
    <span class="etiqueta">Domingo</span>
    <div class="fila entre"><h1>Yin + movilidad activa</h1><span id="d-crono" style="font-size:18px">${crono()}</span></div>
    ${d.pausadoDesde ? '<div class="aviso-nivel"><span>Sesión en pausa: el tiempo no corre.</span><button class="boton chico" type="button" id="d-seguir">Continuar</button></div>' : ''}
    ${yaHecha ? '<p class="tarjeta">Ya registraste la sesión de hoy ✓</p>' : ''}
    <section class="tarjeta">
      <span class="etiqueta">Bloque 1 · ${esc(yin.min)} min</span>
      <h3>${esc(yin.nombre)}</h3>
      ${bloqueVideo(yin.video, yin.nombre)}
      ${yin.alternativa_es ? `<a class="chico" href="${esc(yin.alternativa_es.video)}" target="_blank" rel="noopener">Alternativa en español: ${esc(yin.alternativa_es.nombre)}</a>` : ''}
      <button type="button" class="boton ${d.yin ? '' : 'claro'}" id="d-yin">${d.yin ? 'Yin hecho ✓' : 'Marcar yin hecho'}</button>
    </section>
    <section class="tarjeta">
      <span class="etiqueta">Bloque 2 · movilidad activa · ${act.min} min</span>
      ${act.ejercicios.map(e => `<div class="fila entre"><span>${esc(e.nombre)}<br><span class="chico muted">${esc(e.dosis)}</span></span><button type="button" class="enlace" data-video-link="${esc(e.video)}">▶</button></div>`).join('')}
      <div class="fila entre"><span id="d-rest" style="font-size:22px;font-family:var(--serif)">${restante()}</span><span class="fila" style="flex:0 0 auto;gap:6px">${botonesTimer}</span></div>
      <button type="button" class="boton ${d.activaHecha ? '' : 'claro'}" id="d-act">${d.activaHecha ? 'Movilidad activa hecha ✓' : 'Marcar movilidad activa'}</button>
    </section>
    <div class="fila"><button class="boton" type="button" id="d-ini">${d.inicio ? 'Guardar sesión' : 'Iniciar sesión'}</button>${d.inicio ? `<button class="boton claro" type="button" id="d-pausa">${d.pausadoDesde ? '▶ Seguir' : 'Pausa'}</button>` : ''}</div>
    ${d.inicio ? '<button class="enlace" type="button" id="d-cancelar">Cancelar la sesión (no se guarda nada)</button>' : ''}
    <button class="enlace" type="button" id="d-min">Cansado: versión mínima (5 min en 2 zonas)</button>
    ${listaPendientesMov()}
    <p class="estado-red" id="estado-red"></p>`;
  activarVideos(raiz);
  activarRetomar(raiz);
  raiz.querySelectorAll('[data-video-link]').forEach(b => b.onclick = () => window.open(b.dataset.videoLink, '_blank'));
  const g = () => { app.local.domingo = d; guardarLocal(); };
  $('#d-yin').onclick = () => { d.yin = !d.yin; if (!d.inicio) d.inicio = Date.now(); g(); render(); };
  $('#d-act').onclick = () => { d.activaHecha = !d.activaHecha; g(); render(); };
  const on = (id, fn) => { const el = document.getElementById(id); if (el) el.onclick = fn; };
  const pausarTimer = () => { if (d.finActiva) { d.restanteActiva = Math.max(1000, d.finActiva - Date.now()); d.finActiva = null; } };
  on('d-timer', () => { prepararSonido(); d.finActiva = Date.now() + act.min * 60000; d.restanteActiva = null; d.sonado = false; if (!d.inicio) d.inicio = Date.now(); seguirCrono(d); mantenerPantalla(true); g(); render(); });
  on('d-timer-pausa', () => { pausarTimer(); g(); render(); });
  on('d-timer-seguir', () => { d.finActiva = Date.now() + d.restanteActiva; d.restanteActiva = null; seguirCrono(d); g(); render(); });
  on('d-timer-stop', () => { d.finActiva = null; d.restanteActiva = null; d.sonado = false; g(); render(); });
  const alternarPausa = () => { if (d.pausadoDesde) seguirCrono(d); else { pausarCrono(d); pausarTimer(); } g(); render(); };
  on('d-pausa', alternarPausa);
  on('d-seguir', alternarPausa);
  on('d-cancelar', () => abrirHoja(`<h2>¿Cancelar la sesión de domingo?</h2><p class="muted">El contador vuelve a cero y no se guarda nada en la planilla.</p>
    <div class="fila"><button class="boton" type="button" id="si-cancelar">Sí, cancelar</button><button class="boton claro" type="button" onclick="cerrarHoja()">Volver</button></div>`, h => {
    h.querySelector('#si-cancelar').onclick = () => { app.local.domingo = null; guardarLocal(); cerrarHoja(); mantenerPantalla(false); render(); };
  }));
  $('#d-min').onclick = () => { app.local.minima = hoyIso(); app.local.verZona = { fecha: hoyIso(), dia: diaZonaMasAtrasada() }; guardarLocal(); render(); };
  $('#d-ini').onclick = () => {
    if (!d.inicio) { d.inicio = Date.now(); prepararSonido(); mantenerPantalla(true); g(); render(); return; }
    const minutos = Math.round(segCrono(d) / 60);
    const completa = d.yin && d.activaHecha;
    const id = encolar({ tipo: 'sesion', fecha: hoy, ambito: 'Movilidad', detalle: 'yin ' + p.yin + ' + movilidad activa', version: completa ? 'Completa' : (d.yin || d.activaHecha ? 'Mínima' : 'Parcial'), minutos, notas: completa ? '' : (d.yin ? 'solo yin' : d.activaHecha ? 'solo movilidad activa' : '') });
    app.local.domingo = null; guardarLocal(); mantenerPantalla(false);
    location.hash = '#/';
    avisoBreve('Sesión de domingo guardada', { texto: 'Deshacer', hacer: () => { deshacer(id); render(); } });
  };
  app.timers.push(setInterval(() => {
    const c = $('#d-crono'); if (c) c.textContent = crono();
    const r = $('#d-rest');
    if (r && d.finActiva) {
      const q = (d.finActiva - Date.now()) / 1000;
      r.textContent = q > 0 ? mmss(q) : 'Listo';
      if (q <= 0 && !d.sonado) { d.sonado = true; g(); sonar(); }
    }
  }, 1000));
}

// ---------- Meditación y Nutrición (v0.2)

function pantallaMeditacion(raiz) {
  const lunes = app.estado ? desdeIso(app.estado.lunes) : lunesDe(new Date());
  const puntos = DIAS_CORTOS.map((d, i) => { const f = new Date(lunes); f.setDate(f.getDate() + i); const v = estadoDia('Meditación', isoLocal(f)); return `<span style="display:flex;flex-direction:column;align-items:center;gap:4px"><span class="punto ${v === 'hecho' ? 'hecho' : v === 'minima' ? 'minima' : ''}"></span><span class="chico muted">${d}</span></span>`; }).join('');
  const m = app.local.medManual && app.local.medManual.fecha === hoyIso() ? app.local.medManual : { fecha: hoyIso(), minutos: 15, cuando: 'hoy' };
  const hoyLocal = (app.local.hechos || []).filter(h => h.ambito === 'Meditación' && h.fecha === hoyIso() && h.manual).reduce((s, h) => s + (h.minutos || 0), 0);
  raiz.innerHTML = `
    <span class="etiqueta" style="margin-top:24px">Meditación</span>
    <p class="serif-it muted" style="font-size:20px;margin-top:40px;text-align:center">Llega sola desde Salud.</p>
    <div class="fila" style="justify-content:space-between;margin-top:40px">${puntos}</div>
    <section class="tarjeta" style="margin-top:32px">
      <span class="etiqueta">Sin el teléfono · registrar a mano</span>
      <div class="chips" style="margin-top:6px">${[5, 10, 15, 20, 30, 45].map(n => `<button type="button" class="chip ${m.minutos === n ? 'si' : ''}" data-min="${n}">${n} min</button>`).join('')}</div>
      <label>Otro<input type="text" inputmode="numeric" id="med-min" value="${[5, 10, 15, 20, 30, 45].includes(m.minutos) ? '' : esc(m.minutos)}" placeholder="minutos"></label>
      <div class="segmento"><button type="button" data-cuando="hoy" class="${m.cuando === 'hoy' ? 'si' : ''}">Hoy</button><button type="button" data-cuando="ayer" class="${m.cuando === 'ayer' ? 'si' : ''}">Ayer</button></div>
      <button class="boton" type="button" id="med-guardar">Guardar ${m.minutos} min</button>
      ${hoyLocal ? `<p class="chico muted">Hoy registraste a mano ${hoyLocal} min.</p>` : ''}
    </section>
    <p class="chico muted" style="text-align:center;margin-top:24px">La ilustración con una flor por día llega en la v0.2.</p>
    <p class="estado-red" id="estado-red"></p>`;
  const g = () => { app.local.medManual = m; guardarLocal(); };
  raiz.querySelectorAll('[data-min]').forEach(b => b.onclick = () => { m.minutos = +b.dataset.min; g(); render(); });
  raiz.querySelectorAll('[data-cuando]').forEach(b => b.onclick = () => { m.cuando = b.dataset.cuando; g(); render(); });
  const otro = $('#med-min');
  otro.oninput = () => { const n = parseInt(otro.value, 10); if (n > 0 && n < 300) { m.minutos = n; g(); $('#med-guardar').textContent = 'Guardar ' + n + ' min'; } };
  $('#med-guardar').onclick = () => {
    if (!(m.minutos > 0)) return;
    const fecha = m.cuando === 'ayer' ? ayerIso() : hoyIso();
    // La hora distingue dos registros manuales iguales del mismo día (el script no duplica misma fecha, hora y minutos).
    encolar({ tipo: 'meditacion', fecha, minutos: m.minutos, hora: horaAhora(), fuente: 'Manual' });
    app.local.medManual = null; guardarLocal();
    avisoBreve('Meditación guardada · ' + m.minutos + ' min');
    render();
  };
}

// ---------- Nutrición (v0.2.0)
// Las claves coinciden con el Apps Script (GRUPOS_COMIDA y CHEQUEOS_COMIDA). La columna
// "comidas_proteina" de la planilla pasó a guardar la proteína estimada del día, en gramos.
const PROTEINA_META = 130; // g al día (1,6 g/kg con 80 kg; el plan dice 130-145)
const GRUPOS = [
  { k: 'legumbres', nombre: 'Legumbres, soya y seitán', corto: 'Legumbres y soya', meta: [4, 4], prot: 20,
    eq: 'Porción grande: 1¼ taza de legumbres cocidas, 150 g de tofu, 100 g de tempeh o seitán, o 40 g de soya texturizada en seco.' },
  { k: 'cereales', nombre: 'Cereales y tubérculos', corto: 'Cereales y tubérculos', meta: [4, 6], prot: 4,
    eq: '1 rebanada de pan integral, ½ taza de arroz, quinoa o fideos cocidos, ½ taza de avena en seco, 1 papa mediana o ½ choclo.' },
  { k: 'verduras', nombre: 'Verduras', corto: 'Verduras', meta: [3, 3], mas: true, prot: 2,
    eq: '1 taza cruda o ½ taza cocida (una ensalada de plato chico).' },
  { k: 'frutas', nombre: 'Frutas', corto: 'Frutas', meta: [2, 3], prot: 1,
    eq: '1 fruta mediana o 1 taza de fruta picada.' },
  { k: 'frutos_secos', nombre: 'Frutos secos y semillas', corto: 'Frutos secos y semillas', meta: [2, 3], prot: 6,
    eq: '30 g (un puñado), 2 cucharadas de mantequilla de maní o tahini, o 2 cucharadas de semillas.' },
  { k: 'grasas', nombre: 'Grasas añadidas', corto: 'Grasas añadidas', meta: [1, 2], prot: 0,
    eq: '1 cucharada de aceite de oliva o canola, o ⅓ de palta.' },
];
const CHEQUEOS = [
  { k: 'tofu_calcio', nombre: 'Tofu con calcio', ej: 'Tofu cuajado con sulfato de calcio (E516), ~150 g. Si no hay: 2 o 3 del plan B (kale cocido, chía, soya en grano, porotos blancos, tahini, higos secos, almendras).' },
  { k: 'linaza_nueces', nombre: 'Linaza, chía o nueces', ej: 'Omega-3: 2 cucharadas de linaza molida cruda, 6 nueces, 1 cucharada de chía o 1 cucharadita de aceite de linaza.' },
  { k: 'vit_c_legumbres', nombre: 'Vitamina C con legumbres', ej: 'Hierro: pimentón rojo, cítricos, kiwi, piña o tomate crudos en la misma comida que las legumbres. Té y café lejos de las comidas.' },
  { k: 'vitamina_d', nombre: 'Vitamina D', ej: 'Suplemento diario (1.000-2.000 UI de mantención, según examen y médico).' },
  { k: 'b12', nombre: 'B12', ej: 'Suplemento diario de cianocobalamina (25-100 µg al día).' },
  { k: 'ajo_cebolla', nombre: 'Ajo y cebolla', ej: 'Ajo, cebolla, cebollín, puerro, chalota. Ayudan a absorber hierro y zinc de cereales y legumbres. Meta: 5 de 7 días.' },
  { k: 'cruciferas', nombre: 'Crucíferas', ej: 'Brócoli, repollo, coliflor, kale, bok choy, repollitos de Bruselas, rúcula. Espinaca y acelga no cuentan. Meta: 5 de 7 días.' },
  { k: 'zinc', nombre: 'Zinc', ej: 'Fermentado, germinado, pepitas o masa madre: tempeh, miso, lentejas germinadas, pepitas de zapallo, pan de masa madre. Meta: 5 de 7 días.' },
];

function comidaVacia(fecha) {
  const grupos = {}, chequeos = {};
  GRUPOS.forEach(g => grupos[g.k] = 0);
  CHEQUEOS.forEach(c => chequeos[c.k] = false);
  return { fecha, grupos, chequeos, notas: '', tocado: false };
}

/** La comida de hoy: lo local manda; si no hay, parte desde lo que la planilla tiene de hoy. */
function comidaDeHoy() {
  const hoy = hoyIso();
  // Lo local manda solo si ya se tocó hoy; si no, se arma de nuevo con el estado más reciente.
  if (app.local.comida && app.local.comida.fecha === hoy && app.local.comida.tocado) return app.local.comida;
  const c = comidaVacia(hoy);
  const e = app.estado;
  if (e && e.hoy === hoy && e.comidaHoy) {
    GRUPOS.forEach(g => c.grupos[g.k] = Number((e.comidaHoy.grupos || {})[g.k]) || 0);
    CHEQUEOS.forEach(k => c.chequeos[k.k] = !!(e.comidaHoy.chequeos || {})[k.k]);
    c.notas = e.comidaHoy.notas || '';
    c.tocado = GRUPOS.some(g => c.grupos[g.k] > 0) || CHEQUEOS.some(k => c.chequeos[k.k]);
  }
  return c;
}

function proteinaEstimada(c) { return GRUPOS.reduce((s, g) => s + (c.grupos[g.k] || 0) * g.prot, 0); }

function metaGrupo(g, plan) {
  const alta = plan && (plan.carrera === 'Larga' || plan.carrera === 'Intervalos');
  if (g.k === 'cereales') return alta ? [6, 6] : [4, 6];
  return g.meta;
}

let envioComidaTimer = null;
/** Cada toque guarda el día completo (reemplaza la fila de hoy). Se agrupan los toques seguidos. */
function guardarComida(c) {
  c.tocado = true;
  app.local.comida = c;
  guardarLocal();
  clearTimeout(envioComidaTimer);
  envioComidaTimer = setTimeout(() => {
    const grupos = Object.assign({}, c.grupos, { comidas_proteina: proteinaEstimada(c) });
    // Un solo envío pendiente de comida por día: el nuevo reemplaza al anterior en la cola.
    app.cola = app.cola.filter(x => !(x.item.tipo === 'comida' && x.item.fecha === c.fecha));
    encolar({ tipo: 'comida', fecha: c.fecha, grupos, chequeos: Object.assign({}, c.chequeos), notas: c.notas || '' });
  }, 1200);
}

function hojaProteina() {
  const c = comidaDeHoy();
  const filas = GRUPOS.map(g => `<div><span>${esc(g.nombre)}</span><span class="muted">${g.prot ? '~' + g.prot + ' g' : '—'}${c.grupos[g.k] ? ' · hoy ' + c.grupos[g.k] * g.prot + ' g' : ''}</span></div>`).join('');
  abrirHoja(`<span class="etiqueta">Proteína por porción</span><h2>≈ ${proteinaEstimada(c)} de ${PROTEINA_META} g hoy</h2>
    <div class="lista-linea">${filas}</div>
    <p class="chico muted">Es una estimación a partir de tus porciones (±15 %). Meta: 130-145 g al día, en 3-4 comidas de 25-40 g. Si quedas corto, 100 g de tofu o tempeh en la cena resuelve.</p>
    <button class="boton claro" type="button" onclick="cerrarHoja()">Cerrar</button>`);
}

function hojaInfo(titulo, texto) {
  abrirHoja(`<span class="etiqueta">${esc(titulo)}</span><p>${esc(texto)}</p>
    <button class="boton claro" type="button" onclick="cerrarHoja()">Cerrar</button>`);
}

function hojaPlanNutricion() {
  const porciones = GRUPOS.map(g => `<div style="flex-direction:column;align-items:flex-start;gap:2px;padding:8px 0"><span>${esc(g.nombre)} · <span class="muted">${rango(g.meta)}${g.mas ? '+' : ''} al día · ${g.prot ? '~' + g.prot + ' g de proteína' : 'sin proteína'}</span></span><span class="chico muted">${esc(g.eq)}</span></div>`).join('');
  const chequeos = CHEQUEOS.map(k => `<div style="flex-direction:column;align-items:flex-start;gap:2px;padding:8px 0"><span>${esc(k.nombre)}</span><span class="chico muted">${esc(k.ej)}</span></div>`).join('');
  abrirHoja(`<span class="etiqueta">Mi plan</span><h2>Alimentación</h2>
    <p class="chico muted">Proteína: 130-145 g al día. Cereales hasta 6 en días de carrera larga o intervalos. En días de fuerza, una comida con 25-40 g de proteína a 2-3 h de la sesión.</p>
    <span class="etiqueta">Porciones</span><div class="lista-linea">${porciones}</div>
    <span class="etiqueta">Chequeos diarios</span><div class="lista-linea">${chequeos}</div>
    <p class="chico muted">Sal yodada en la cocina. Exámenes una vez al año: hemograma, ferritina, B12, vitamina D y TSH.</p>
    ${listaEnlaces(['alimentacion'])}
    <button class="boton claro" type="button" onclick="cerrarHoja()">Cerrar</button>`);
}

function pantallaNutricion(raiz) {
  const hoy = new Date();
  const plan = planDelDia(hoy);
  const c = comidaDeHoy();
  const lunes = app.estado ? desdeIso(app.estado.lunes) : lunesDe(hoy);
  let dias = 0;
  const puntos = DIAS_CORTOS.map((d, i) => {
    const f = new Date(lunes); f.setDate(f.getDate() + i);
    const iso = isoLocal(f);
    let v = estadoDia('Alimentación', iso);
    if (iso === hoyIso() && c.tocado) v = 'hecho';
    if (v === 'hecho' || v === 'minima') dias++;
    return `<span style="display:flex;flex-direction:column;align-items:center;gap:4px"><span class="punto ${v === 'hecho' ? 'hecho' : v === 'minima' ? 'minima' : ''} ${iso === hoyIso() ? 'hoy' : ''}"></span><span class="chico muted">${d}</span></span>`;
  }).join('');
  const aviso = app.estado && app.estado.avisoFamilias ? String(app.estado.avisoFamilias) : '';
  const prot = proteinaEstimada(c);
  const pct = Math.min(100, Math.round(prot / PROTEINA_META * 100));
  const contadores = GRUPOS.map(g => {
    const n = c.grupos[g.k] || 0, m = metaGrupo(g, plan);
    const quedan = m[0] - n;
    const txt = n + ' de ' + rango(m) + (g.mas ? '+' : '') + (quedan > 0 ? ' · quedan ' + quedan : ' · listo');
    return `<div class="contador ${quedan <= 0 ? 'cumplido' : ''}">
      <button type="button" class="nombre" data-eq="${g.k}"><span>${esc(g.corto)}</span><span class="chico muted">${txt}</span></button>
      <button type="button" class="redondo" data-menos="${g.k}" aria-label="Quitar una porción de ${esc(g.nombre)}">−</button>
      <span class="valor">${n}</span>
      <button type="button" class="redondo" data-mas="${g.k}" aria-label="Sumar una porción de ${esc(g.nombre)}">+</button>
    </div>`;
  }).join('');
  const chequeos = CHEQUEOS.map(k => `<div class="chequeo ${c.chequeos[k.k] ? 'si' : ''}">
      <button type="button" class="marca-chequeo" data-chk="${k.k}" aria-pressed="${c.chequeos[k.k]}"><span class="caja">${c.chequeos[k.k] ? '✓' : ''}</span><span>${esc(k.nombre)}</span></button>
      <button type="button" class="info" data-ej="${k.k}" aria-label="Ejemplos de ${esc(k.nombre)}">i</button>
    </div>`).join('');

  raiz.innerHTML = `
    <div class="fila entre" style="margin-top:12px"><h1>Nutrición</h1><span class="muted">${dias}/7</span></div>
    <div class="fila" style="justify-content:space-between">${puntos}</div>
    ${aviso ? `<p class="aviso-nivel">${esc(aviso)}</p>` : ''}
    ${plan.nutri ? `<p class="serif-it muted">${esc(plan.nutri)}</p>` : ''}
    <button type="button" class="tarjeta proteina" id="n-prot">
      <span class="fila entre"><span class="etiqueta">Proteína estimada</span><span class="chico muted">ver tabla ›</span></span>
      <span class="fila"><span class="cifra">≈ ${prot}</span><span class="muted">de ${PROTEINA_META} g</span></span>
      <span class="barra"><span style="width:${pct}%"></span></span>
    </button>
    <section class="tarjeta"><span class="etiqueta">Porciones de hoy</span>${contadores}</section>
    <section class="tarjeta"><span class="etiqueta">Chequeos de hoy</span><div class="chequeos">${chequeos}</div></section>
    <button class="boton claro" type="button" id="n-plan">Mi plan</button>
    <p class="estado-red" id="estado-red"></p>`;

  $('#n-prot').onclick = hojaProteina;
  $('#n-plan').onclick = hojaPlanNutricion;
  raiz.querySelectorAll('[data-mas]').forEach(b => b.onclick = () => { c.grupos[b.dataset.mas] = Math.min(20, (c.grupos[b.dataset.mas] || 0) + 1); guardarComida(c); render(); });
  raiz.querySelectorAll('[data-menos]').forEach(b => b.onclick = () => { const k = b.dataset.menos; if (!c.grupos[k]) return; c.grupos[k]--; guardarComida(c); render(); });
  raiz.querySelectorAll('[data-chk]').forEach(b => b.onclick = () => { const k = b.dataset.chk; c.chequeos[k] = !c.chequeos[k]; guardarComida(c); render(); });
  raiz.querySelectorAll('[data-eq]').forEach(b => b.onclick = () => { const g = GRUPOS.find(x => x.k === b.dataset.eq); hojaInfo(g.nombre + ' · 1 porción ≈ ' + g.prot + ' g de proteína', g.eq); });
  raiz.querySelectorAll('[data-ej]').forEach(b => b.onclick = () => { const k = CHEQUEOS.find(x => x.k === b.dataset.ej); hojaInfo(k.nombre, k.ej); });
}

// ------------------------------------------------------------ arranque

async function arrancar() {
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
  // v0.1.2: el timer de movilidad de hoy pasa al registro por fecha (movDias)
  const viejo = app.local.movilidad;
  if (viejo && viejo.fecha) {
    app.local.movDias = app.local.movDias || {};
    if (!app.local.movDias[viejo.fecha]) app.local.movDias[viejo.fecha] = { seg: viejo.segundos || 0, corriendo: viejo.corriendo || null, post: false, completa: !!viejo.completa, zona: '' };
    delete app.local.movilidad;
    guardarLocal();
  }
  try {
    const r = await fetch('data/rutina.json', { cache: 'no-cache' });
    app.rutina = await r.json();
  } catch (e) {
    document.getElementById('app').innerHTML = '<p>No pude cargar la rutina. Revisa la conexión y vuelve a abrir.</p>';
    return;
  }
  render();
  cargarEstado();
  enviarCola();
  window.addEventListener('online', () => { app.red = 'ok'; enviarCola(); cargarEstado(); });
  window.addEventListener('offline', () => { app.red = 'sin-conexion'; pintarRed(); });
  setInterval(() => { if (app.cola.length) enviarCola(); }, 60000);
}

arrancar();
