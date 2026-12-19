// WorkoutLog: tap a workout to start the clock, tap STOP when done.
// Everything is kept in this browser (localStorage); "Save backup" writes a JSON file to Download,
// which the health-data dashboard pulls and uses to mark workout windows in the strap's heart rate.

export const TYPES = [
  { key: 'lifting', label: 'Lifting', icon: '🏋️' },
  { key: 'elliptical', label: 'Elliptical', icon: '🚴' },
  { key: 'treadmill', label: 'Treadmill', icon: '🏃' },
  { key: 'walk', label: 'Walk outdoors', icon: '🚶' },
];
const TYPE = Object.fromEntries(TYPES.map((t) => [t.key, t]));

const KEY = 'workoutlog-v1';
const MIN_MS = 60 * 1000;          // shorter than this = a mis-tap, not saved
const LONG_MS = 3 * 3600 * 1000;   // longer than this = probably forgot to stop
const SHOWN = 40;

// ---------- state ----------
function load() {
  const empty = { sessions: [], active: null, autoBackup: true, lastBackup: null, dirty: false };
  const raw = localStorage.getItem(KEY);
  if (raw == null) return empty;
  // A stored value that won't parse is an error, never "empty": saving over it would lose the log.
  const s = JSON.parse(raw);
  return { ...empty, ...s };
}
let state;
try {
  state = load();
} catch (e) {
  document.querySelector('main').innerHTML = '<p class="error">The saved workout log could not be read, so nothing was changed. Tell Claude: "WorkoutLog storage will not parse".</p>';
  throw e;
}
const save = () => localStorage.setItem(KEY, JSON.stringify(state));

// ---------- helpers ----------
const $ = (id) => document.getElementById(id);
const pad = (n) => String(n).padStart(2, '0');
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const ymd = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const hm = (ms) => { const d = new Date(ms); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const clock12 = (ms) => new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
const dayLabel = (ms) => {
  const today = ymd(Date.now());
  const yest = ymd(Date.now() - 864e5);
  const k = ymd(ms);
  if (k === today) return 'Today';
  if (k === yest) return 'Yesterday';
  return new Date(ms).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });
};
function elapsed(ms) {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  return `${h ? h + ':' : ''}${h ? pad(Math.floor(s / 60) % 60) : Math.floor(s / 60)}:${pad(s % 60)}`;
}
function duration(ms) {
  const m = Math.round(ms / 60000);
  return m >= 60 ? `${Math.floor(m / 60)} h ${pad(m % 60)} min` : `${m} min`;
}
let toastTimer;
function toast(msg) {
  const t = $('toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 3200);
}

// ---------- start / stop ----------
function start(type) {
  if (state.active) return;
  state.active = { type, start: Date.now() };
  save();
  render();
}
function finish(end, { backup = true } = {}) {
  const a = state.active;
  if (!a) return null;
  state.active = null;
  if (end - a.start < MIN_MS) {
    save();
    toast('Under a minute, not saved');
    return null;
  }
  const s = { id: `${a.start}-${Math.random().toString(36).slice(2, 8)}`, type: a.type, start: a.start, end };
  state.sessions.push(s);
  state.dirty = true;
  save();
  if (backup && state.autoBackup) downloadBackup(true);
  return s;
}
function stop() {
  const now = Date.now();
  const long = state.active && now - state.active.start > LONG_MS;
  const s = finish(now, { backup: !long });
  render();
  if (!s) return;
  if (long) {
    // Left running for hours: let him put in the real end time before it is backed up.
    openEdit(s, 'That ran over 3 hours. Fix the end time if you forgot to stop.');
  } else {
    toast(`${TYPE[s.type].label} saved: ${duration(s.end - s.start)}`);
  }
}
function switchTo(type) {
  const now = Date.now();
  finish(now, { backup: false });
  state.active = { type, start: now };
  save();
  render();
}
function cancel() {
  if (!state.active) return;
  if (!confirm('Throw away this workout? Nothing will be saved.')) return;
  state.active = null;
  save();
  render();
}

// ---------- backup ----------
export function backupObject(st, now = Date.now()) {
  const iso = (ms) => new Date(ms).toISOString();
  const local = (ms) => `${ymd(ms)} ${hm(ms)}`;
  return {
    app: 'workoutlog',
    version: 1,
    exportedAt: iso(now),
    sessions: [...st.sessions].sort((a, b) => a.start - b.start).map((s) => ({
      id: s.id,
      type: s.type,
      label: TYPE[s.type] ? TYPE[s.type].label : s.type,
      start: iso(s.start),
      end: iso(s.end),
      startLocal: local(s.start),
      endLocal: local(s.end),
      minutes: Math.round((s.end - s.start) / 60000),
      ...(s.edited ? { edited: true } : {}),
    })),
    active: st.active ? { type: st.active.type, start: iso(st.active.start) } : null,
  };
}
function downloadBackup(quiet) {
  const now = Date.now();
  const blob = new Blob([JSON.stringify(backupObject(state, now), null, 1)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `workoutlog-backup-${ymd(now)}.json`;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  state.lastBackup = now;
  state.dirty = false;
  save();
  renderBackup();
  if (!quiet) toast('Backup saved to Downloads');
}

// ---------- edit / add ----------
let editing = null; // session being edited, or null when adding
function openEdit(s, note) {
  editing = s;
  $('edit-title').textContent = s ? 'Edit workout' : 'Add a missed workout';
  $('e-type').innerHTML = TYPES.map((t) => `<option value="${t.key}">${esc(t.label)}</option>`).join('');
  const now = Date.now();
  const st = s ? s.start : now - 45 * 60000;
  const en = s ? s.end : now;
  $('e-type').value = s ? s.type : TYPES[0].key;
  $('e-date').value = ymd(st);
  $('e-date').max = ymd(now);
  $('e-start').value = hm(st);
  $('e-end').value = hm(en);
  $('e-delete').hidden = !s;
  const err = $('e-error');
  err.hidden = !note;
  err.textContent = note || '';
  $('edit').showModal();
}
function saveEdit(ev) {
  ev.preventDefault();
  const at = (t) => new Date(`${$('e-date').value}T${t}:00`).getTime();
  const st = at($('e-start').value);
  let en = at($('e-end').value);
  if (en <= st) en += 864e5; // ended after midnight
  const err = $('e-error');
  const fail = (m) => { err.textContent = m; err.hidden = false; };
  if (!Number.isFinite(st) || !Number.isFinite(en)) return fail('Fill in the date and both times.');
  if (en - st > 12 * 3600 * 1000) return fail('That is over 12 hours. Check the start and end times.');
  if (en > Date.now() + 60000) return fail('The end time is in the future.');
  if (editing) {
    Object.assign(editing, { type: $('e-type').value, start: st, end: en, edited: true });
  } else {
    state.sessions.push({ id: `${st}-${Math.random().toString(36).slice(2, 8)}`, type: $('e-type').value, start: st, end: en, edited: true });
  }
  state.dirty = true;
  save();
  $('edit').close();
  render();
  if (state.autoBackup) downloadBackup(true);
  toast('Saved');
}
function deleteEdit() {
  if (!editing || !confirm('Delete this workout?')) return;
  state.sessions = state.sessions.filter((x) => x !== editing);
  state.dirty = true;
  save();
  $('edit').close();
  render();
}

// ---------- render ----------
let tick;
function renderNow() {
  const el = $('now');
  clearInterval(tick);
  const a = state.active;
  if (!a) {
    el.innerHTML = `<p class="muted hint">Tap what you're starting.</p><div class="starts">${TYPES.map((t) =>
      `<button class="start" type="button" data-start="${t.key}"><span class="icon" aria-hidden="true">${t.icon}</span>${esc(t.label)}</button>`).join('')}</div>`;
    return;
  }
  const t = TYPE[a.type] || { label: a.type, icon: '' };
  el.innerHTML = `<div class="card running">
      <div class="what"><span aria-hidden="true">${t.icon}</span> ${esc(t.label)}</div>
      <div class="clock" id="clock"></div>
      <div class="muted">started ${esc(dayLabel(a.start) === 'Today' ? '' : dayLabel(a.start) + ' ')}${esc(clock12(a.start))}</div>
      <p class="warn small" id="long" hidden>Still running after 3 hours. If you forgot to stop, tap STOP and fix the end time.</p>
      <button class="stop" type="button" id="stop">STOP</button>
      <p class="muted small" style="margin:16px 0 0">Or stop this and go straight to:</p>
      <div class="switch">${TYPES.filter((x) => x.key !== a.type).map((x) =>
        `<button type="button" data-switch="${x.key}"><span aria-hidden="true">${x.icon}</span>${esc(x.label)}</button>`).join('')}</div>
      <button class="ghost cancel small" type="button" id="cancel">Started by mistake</button>
    </div>`;
  const upd = () => {
    const ms = Date.now() - a.start;
    $('clock').textContent = elapsed(ms);
    $('long').hidden = ms < LONG_MS;
  };
  upd();
  tick = setInterval(upd, 1000);
}
function renderHistory() {
  const list = [...state.sessions].sort((a, b) => b.start - a.start).slice(0, SHOWN);
  if (!list.length) {
    $('history').innerHTML = '<p class="muted small">Nothing logged yet.</p>';
    return;
  }
  let day = null;
  let html = '';
  for (const s of list) {
    const d = dayLabel(s.start);
    if (d !== day) { html += `<div class="day">${esc(d)}</div>`; day = d; }
    const t = TYPE[s.type] || { label: s.type, icon: '' };
    html += `<button class="item" type="button" data-edit="${esc(s.id)}">
      <span><span class="name"><span aria-hidden="true">${t.icon}</span> ${esc(t.label)}</span>
      <span class="times">${esc(clock12(s.start))} – ${esc(clock12(s.end))}</span></span>
      <span class="dur">${esc(duration(s.end - s.start))}</span></button>`;
  }
  if (state.sessions.length > SHOWN) html += `<p class="muted small">Showing the latest ${SHOWN} of ${state.sessions.length}. The backup holds all of them.</p>`;
  $('history').innerHTML = html;
}
function renderBackup() {
  const n = state.sessions.length;
  const last = state.lastBackup ? `Last backup ${dayLabel(state.lastBackup).toLowerCase()} at ${clock12(state.lastBackup)}.` : 'No backup saved yet.';
  $('backup-status').textContent = `${n} workout${n === 1 ? '' : 's'} logged. ${last}${state.dirty && state.lastBackup ? ' Changes since then are not backed up.' : ''}`;
  $('auto-backup').checked = !!state.autoBackup;
}
function render() {
  $('today').textContent = new Date().toLocaleDateString([], { weekday: 'long', month: 'short', day: 'numeric' });
  renderNow();
  renderHistory();
  renderBackup();
}

// ---------- events ----------
if (typeof document !== 'undefined' && $('now')) {
  $('now').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.start) start(b.dataset.start);
    else if (b.dataset.switch) switchTo(b.dataset.switch);
    else if (b.id === 'stop') stop();
    else if (b.id === 'cancel') cancel();
  });
  $('history').addEventListener('click', (e) => {
    const b = e.target.closest('[data-edit]');
    if (!b) return;
    const s = state.sessions.find((x) => x.id === b.dataset.edit);
    if (s) openEdit(s);
  });
  $('add').addEventListener('click', () => openEdit(null));
  $('edit-form').addEventListener('submit', saveEdit);
  $('e-cancel').addEventListener('click', () => $('edit').close());
  $('e-delete').addEventListener('click', deleteEdit);
  $('backup').addEventListener('click', () => downloadBackup(false));
  $('auto-backup').addEventListener('change', (e) => { state.autoBackup = e.target.checked; save(); });
  // Another tab or a re-opened app: pick up what it saved rather than overwrite it.
  window.addEventListener('storage', (e) => { if (e.key === KEY) { state = load(); render(); } });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) render(); });
  render();
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
}
