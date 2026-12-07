// App shell: mode toggle, shared file drop zone, status line. Modes do the real work.
import { MODES } from './modes/registry.js';
import { h, segmented } from './lib/ui.js';

const nav = document.getElementById('modes');
const main = document.getElementById('main');
const drop = document.getElementById('drop');
const input = document.getElementById('file');
const statusEl = document.getElementById('status');
const hint = document.getElementById('drop-hint');
const aboutEl = document.getElementById('about');

const mounted = new Map();     // id -> { mode, panel, api }
let active = null;

function status(msg, kind = 'info') {
  statusEl.textContent = msg;
  statusEl.dataset.kind = kind;
}

function mount(mode) {
  if (!mounted.has(mode.id)) {
    const panel = h('div.panel', { 'data-mode': mode.id });
    main.append(panel);
    mounted.set(mode.id, { mode, panel, api: mode.mount(panel, { status }) });
  }
  return mounted.get(mode.id);
}

function activate(id, { updateHash = true } = {}) {
  const mode = MODES.find((m) => m.id === id) ?? MODES[0];
  active = mount(mode);
  for (const { panel, mode: m } of mounted.values()) panel.hidden = m.id !== mode.id;
  toggle.set(mode.id);
  hint.textContent = mode.dropHint ?? `Drop ${mode.accept.join(', ')} files`;
  aboutEl.textContent = mode.about ?? '';
  input.accept = mode.accept.join(',');
  input.multiple = mode.multiple !== false;
  document.title = `${mode.title ?? mode.label} · Lab Data Tools`;
  if (updateHash && location.hash.slice(1) !== mode.id) history.replaceState(null, '', '#' + mode.id);
}

const ext = (name) => (name.match(/\.[^.]+$/)?.[0] ?? '').toLowerCase();

async function handle(fileList) {
  const files = [...fileList];
  if (!files.length) return;
  // Route each file to the mode that accepts its extension; switch to it if needed.
  const groups = new Map();
  for (const f of files) {
    const m = active.mode.accept.includes(ext(f.name)) ? active.mode : MODES.find((md) => md.accept.includes(ext(f.name)));
    if (!m) { status(`${f.name}: no mode reads "${ext(f.name) || 'this file type'}" files`, 'error'); continue; }
    if (!groups.has(m)) groups.set(m, []);
    groups.get(m).push(f);
  }
  for (const [m, fs] of groups) {
    if (m !== active.mode) activate(m.id);
    status(`Reading ${fs.length} file${fs.length > 1 ? 's' : ''}…`);
    await mount(m).api.handleFiles(fs, status);
  }
}

const toggle = segmented(MODES.map((m) => ({ value: m.id, label: m.label, title: m.title })), MODES[0].id, (id) => activate(id), 'modes');
nav.append(toggle);

drop.addEventListener('click', () => input.click());
drop.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); input.click(); } });
input.addEventListener('change', () => { handle(input.files); input.value = ''; });
for (const t of ['dragenter', 'dragover']) window.addEventListener(t, (e) => { e.preventDefault(); drop.classList.add('over'); });
for (const t of ['dragleave', 'drop']) window.addEventListener(t, (e) => { e.preventDefault(); if (t === 'drop' || e.target === document.documentElement) drop.classList.remove('over'); });
window.addEventListener('drop', (e) => { drop.classList.remove('over'); handle(e.dataTransfer.files); });
window.addEventListener('hashchange', () => activate(location.hash.slice(1), { updateHash: false }));

activate(location.hash.slice(1) || MODES[0].id);
