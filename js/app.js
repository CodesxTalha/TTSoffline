import { MODELS, getModel, createEngine, fmtBytes, IS_MOBILE } from "./engines.js";
const tooBig = (m) => !!(m.desktopOnly && IS_MOBILE);

/* ───────────────────────── tiny helpers ───────────────────────── */
window.__vsReady = true;
document.getElementById("boot-error")?.classList.remove("show");
const $ = (id) => document.getElementById(id);
const cssCache = new Map();
const store = {
  get: (k, d) => { try { const v = localStorage.getItem("vs." + k); return v === null ? d : JSON.parse(v); } catch { return d; } },
  set: (k, v) => { try { localStorage.setItem("vs." + k, JSON.stringify(v)); } catch { /* private mode */ } },
};
/* If the browser kills the tab while a model is loading or generating (iOS does this when memory runs out),
   the marker survives the reload and tells us which model to blame. */
const inflight = {
  set: (id) => { try { sessionStorage.setItem("vs.inflight", id); } catch { /* ignore */ } },
  clear: () => { try { sessionStorage.removeItem("vs.inflight"); } catch { /* ignore */ } },
  get: () => { try { return sessionStorage.getItem("vs.inflight"); } catch { return null; } },
};
addEventListener("pagehide", (e) => { if (!e.persisted) inflight.clear(); });

function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v == null) continue;
    if (v === false && !k.startsWith("aria-")) continue;
    if (k === "class") el.className = v;
    else if (k === "html") el.innerHTML = v;
    else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? (k.startsWith("aria-") ? "true" : "") : v);
  }
  for (const kid of kids.flat()) if (kid != null && kid !== false) el.append(kid.nodeType ? kid : document.createTextNode(kid));
  return el;
}
const ICONS = {
  play: '<svg viewBox="0 0 24 24"><path d="M8 5.1v13.8a1 1 0 001.5.86l11-6.9a1 1 0 000-1.72l-11-6.9A1 1 0 008 5.1z"/></svg>',
  pause: '<svg viewBox="0 0 24 24"><rect x="6.5" y="5" width="3.8" height="14" rx="1.6"/><rect x="13.7" y="5" width="3.8" height="14" rx="1.6"/></svg>',
  download: '<svg class="icon" viewBox="0 0 24 24"><path d="M12 4v11M7.5 10.5L12 15l4.5-4.5M5 20h14"/></svg>',
  redo: '<svg class="icon" viewBox="0 0 24 24"><path d="M20 12a8 8 0 11-2.5-5.8"/><path d="M20 4v5h-5"/></svg>',
  trash: '<svg class="icon" viewBox="0 0 24 24"><path d="M4 7h16"/><path d="M9 7V5a1 1 0 011-1h4a1 1 0 011 1v2"/><path d="M6 7l1 12a2 2 0 002 2h6a2 2 0 002-2l1-12"/><path d="M10 11v6M14 11v6"/></svg>',
  copy: '<svg class="icon" viewBox="0 0 24 24"><rect x="9" y="9" width="11" height="11" rx="3"/><path d="M5 15V7a3 3 0 013-3h8"/></svg>',
  user: '<svg class="icon" viewBox="0 0 24 24"><circle cx="12" cy="8" r="4"/><path d="M4.5 20a7.5 7.5 0 0115 0"/></svg>',
  gear: '<svg class="icon" viewBox="0 0 24 24"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 00.33 1.82l.06.06a2 2 0 010 2.83 2 2 0 01-2.83 0l-.06-.06a1.65 1.65 0 00-1.82-.33 1.65 1.65 0 00-1 1.51V21a2 2 0 01-2 2 2 2 0 01-2-2v-.09A1.65 1.65 0 009 19.4a1.65 1.65 0 00-1.82.33l-.06.06a2 2 0 01-2.83 0 2 2 0 010-2.83l.06-.06a1.65 1.65 0 00.33-1.82 1.65 1.65 0 00-1.51-1H3a2 2 0 01-2-2 2 2 0 012-2h.09A1.65 1.65 0 004.6 9a1.65 1.65 0 00-.33-1.82l-.06-.06a2 2 0 010-2.83 2 2 0 012.83 0l.06.06a1.65 1.65 0 001.82.33H9a1.65 1.65 0 001-1.51V3a2 2 0 012-2 2 2 0 012 2v.09a1.65 1.65 0 001 1.51 1.65 1.65 0 001.82-.33l.06-.06a2 2 0 012.83 0 2 2 0 010 2.83l-.06.06a1.65 1.65 0 00-.33 1.82V9a1.65 1.65 0 001.51 1H21a2 2 0 012 2 2 2 0 01-2 2h-.09a1.65 1.65 0 00-1.51 1z"/></svg>',
  wave: '<svg class="icon" viewBox="0 0 24 24"><path d="M4 11v2M8 7v10M12 4v16M16 8v8M20 11v2"/></svg>',
  data: '<svg class="icon" viewBox="0 0 24 24"><ellipse cx="12" cy="6" rx="7.5" ry="3"/><path d="M4.5 6v6c0 1.7 3.4 3 7.5 3s7.5-1.3 7.5-3V6M4.5 12v6c0 1.7 3.4 3 7.5 3s7.5-1.3 7.5-3v-6"/></svg>',
  info: '<svg class="icon" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 11v5.5M12 7.6v.1"/></svg>',
  close: '<svg class="icon" viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg>',
  more: '<svg class="icon" viewBox="0 0 24 24"><circle cx="5.5" cy="12" r="1.3"/><circle cx="12" cy="12" r="1.3"/><circle cx="18.5" cy="12" r="1.3"/></svg>',
  edit: '<svg class="icon" viewBox="0 0 24 24"><path d="M4 20h4L19.5 8.5a2.8 2.8 0 00-4-4L4 16z"/><path d="M14 6l4 4"/></svg>',
};

let toastTimer;
function toast(msg, ms = 3200) {
  const t = $("toast");
  t.textContent = msg;
  t.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove("show"), ms);
}

/** Two-tap confirmation (no blocking browser dialogs). */
function confirmTap(btn, label, action) {
  if (btn.dataset.armed) { action(); return; }
  const orig = btn.innerHTML, cls = btn.className;
  btn.dataset.armed = "1";
  btn.classList.add("confirm");
  btn.textContent = label;
  setTimeout(() => {
    if (!btn.dataset.armed) return;
    delete btn.dataset.armed;
    btn.className = cls;
    btn.innerHTML = orig;
  }, 3000);
}

const fmtTime = (s) => (!isFinite(s) || s < 0 ? "0:00" : `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`);
const fmtEta = (s) => (s == null ? "" : s < 60 ? `${Math.ceil(s)}s left` : `${Math.ceil(s / 60)} min left`);

/** The app's own mark. Model logos only appear where a specific model is meant (picker, downloads, settings). */
function brandEl(size = 32) {
  const el = document.createElement("span");
  el.style.cssText = `display:inline-flex;--s:${size}px`;
  el.innerHTML = `<svg class="brand" viewBox="262 180 500 664" aria-hidden="true"><defs><mask id="bmask"><rect x="262" y="180" width="500" height="664" fill="#fff"/><rect x="380" y="338" width="264" height="30" fill="#000"/><rect x="380" y="414" width="264" height="30" fill="#000"/></mask></defs><rect class="d" x="392" y="190" width="240" height="370" rx="120" mask="url(#bmask)"/><g class="p" fill="none" stroke-width="56" stroke-linecap="round" stroke-linejoin="round"><path d="M300 436V462A212 212 0 0 0 724 462V436"/><path d="M512 674V790"/><path d="M404 806H620"/></g></svg>`;
  return el;
}

function logoEl(model, size = 32, dot = null) {
  const el = h("span", { class: "logo", style: `--s:${size}px;${model?.logoBg ? `background:${model.logoBg}` : ""}` });
  if (model?.logo) el.append(h("img", { src: model.logo, alt: "", draggable: "false" }));
  return el;
}

/* ───────────────────────── state ───────────────────────── */
const state = {
  modelId: null,
  engines: new Map(),
  installed: new Map(),         // modelId -> bool
  voices: [],
  voice: null,
  speed: store.get("speed", 1),
  status: { kind: "none" },     // none | downloading | loading | ready | error
  busy: false,                  // generating
  abort: null,
  loadToken: 0,
  history: [],
  chats: [],                    // {id, title, created, updated}
  chatId: null,                 // null = a new chat that is saved on its first clip
  items: new Map(),             // id -> {userEl, aiEl}
};
const engine = () => state.engines.get(state.modelId);
const model = () => getModel(state.modelId);
const extraValue = (m, ex) => store.get(`extra.${m.id}.${ex.id}`, ex.default);
const isDownloading = () => state.status.kind === "downloading";

const SAMPLES = [
  ["Say hello", "Hello! It's wonderful to meet you. I'm a voice that lives entirely inside your browser."],
  ["Tell a story", "Once upon a time, in a quiet village beside the sea, a little lighthouse learned how to sing."],
  ["Read the news", "Good evening. Here are tonight's top stories, brought to you without a single byte leaving your device."],
  ["Try numbers", "The meeting moved to 3:30 pm on March 14th, so we have about 45 minutes left."],
];

/* ───────────────────────── theme ───────────────────────── */
function applyTheme() {
  const pref = store.get("theme", "auto");
  const dark = pref === "dark" || (pref === "auto" && matchMedia("(prefers-color-scheme: dark)").matches);
  document.documentElement.dataset.theme = dark ? "dark" : "light";
  // Tell the browser exactly which scheme this page is in. "light dark" let iOS mix its own dark rendering into a light page.
  const scheme = pref === "auto" ? "light dark" : pref;
  document.documentElement.style.colorScheme = dark ? "dark" : "light";
  document.querySelector('meta[name="color-scheme"]').content = scheme;
  cssCache.clear();
  document.querySelector('meta[name="theme-color"]').content = dark ? "#141312" : "#fbfaf8";
  requestAnimationFrame(() => redrawers.forEach((f) => f()));
}
matchMedia("(prefers-color-scheme: dark)").addEventListener("change", applyTheme);
addEventListener("pageshow", applyTheme);
document.addEventListener("visibilitychange", () => { if (!document.hidden) applyTheme(); });
applyTheme();

/* ───────────────────────── popovers ───────────────────────── */
let openMenu = null, scrimLook = "";
function setMenu(name, anchor = null) {
  openMenu = name;
  const dlOpen = name === "dl", models = name === "models", settings = name === "settings", voiceOpen = name === "voice", storageOpen = name === "storage";
  $("model-menu").classList.toggle("open", models);
  $("settings-sheet").classList.toggle("open", settings);
  $("storage-sheet").classList.toggle("open", storageOpen);
  $("voice-pop").classList.toggle("open", voiceOpen);
  $("dl-pop").classList.toggle("open", dlOpen);
  $("dl-btn").setAttribute("aria-expanded", dlOpen);
  $("voice-chip").setAttribute("aria-expanded", voiceOpen);
  $("storage-btn").setAttribute("aria-expanded", storageOpen);
  $("model-btn").setAttribute("aria-expanded", models);
  $("settings-btn").setAttribute("aria-expanded", settings);
  if (name) scrimLook = settings ? " blur" : storageOpen ? " dim-mobile" : "";
  $("scrim").className = "scrim" + scrimLook + (name ? " on" : "");   // fades in and out (keeps its look while fading out)
  if (models) { openFamily = null; renderModelMenu(); }
  if (settings) renderSettings();
  if (storageOpen) { renderStorage(); refreshStorage(); calcShell(); }
  if (voiceOpen) renderVoicePop();
  if (dlOpen) renderDlPop();
}
$("storage-btn").onclick = () => setMenu(openMenu === "storage" ? null : "storage");
$("model-btn").onclick = () => setMenu(openMenu === "models" ? null : "models");
$("settings-btn").onclick = () => setMenu(openMenu === "settings" ? null : "settings");
$("voice-chip").onclick = () => setMenu(openMenu === "voice" ? null : "voice");
$("scrim").onclick = () => setMenu(null);
document.addEventListener("keydown", (e) => { if (e.key !== "Escape") return; if (openMenu) setMenu(null); else if (mobileNav.matches && $("shell").classList.contains("side-open")) setSide(false, { save: false }); });

/* ───────────────────────── download queue ───────────────────────── */
/* Models download one after another. Tapping Download on several models just queues them. */
const dl = { queue: [], active: null, abort: null, p: new Map(), done: 0, batch: 0 };
const RING = 2 * Math.PI * 14;

function dlOverall() {
  const cur = dl.p.get(dl.active);
  const part = cur ? Math.min(1, (cur.pct || 0) / 100) * getModel(dl.active).size : 0;
  return dl.batch ? Math.min(100, ((dl.done + part) / dl.batch) * 100) : 0;
}

function paintDl({ full = false } = {}) {
  const busy = !!dl.active;
  paintWelcome();
  const btn = $("dl-btn");
  btn.hidden = !busy;
  if (busy) {
    const pct = dlOverall();
    $("dl-arc").style.strokeDashoffset = 53.41 * (1 - pct / 100);
    const more = dl.queue.length ? ` · ${dl.queue.length} more queued` : "";
    btn.title = `Downloading ${getModel(dl.active).short} · ${Math.floor(dl.p.get(dl.active)?.pct || 0)}%${more}`;
  }
  if (openMenu === "dl" && !busy) setMenu(null);
  if (full) { updateChips(); if (openMenu === "models") renderModelMenu(); if (openMenu === "dl") renderDlPop(); return; }
  if (openMenu === "dl") patchDlPop();
  const cur = dl.p.get(dl.active);
  document.querySelectorAll(".dl-ring").forEach((r) => {
    if (r.dataset.id === dl.active && cur) r.querySelector(".arc").style.strokeDashoffset = RING * (1 - (cur.pct || 0) / 100);
  });
  const lbl = document.querySelector(`.model-row[data-id="${dl.active}"] .m`);
  if (lbl && cur) lbl.textContent = `${Math.floor(cur.pct || 0)}% · ${fmtBytes(cur.loaded || 0)} of ${fmtBytes(cur.total || getModel(dl.active).size)}${cur.speed > 1000 ? ` · ${fmtBytes(cur.speed)}/s` : ""}`;
}

function enqueueDownload(id) {
  if (tooBig(getModel(id))) return toast(`${getModel(id).short} needs about 1 GB of memory, more than a phone tab gets. Use it on a laptop or desktop.`, 6000);
  if (state.installed.get(id) || dl.active === id || dl.queue.includes(id)) return;
  dl.queue.push(id);
  dl.batch += getModel(id).size;
  paintDl({ full: true });
  runQueue();
}

async function runQueue() {
  if (dl.active) return;
  while (dl.queue.length) {
    const id = dl.queue.shift(), m = getModel(id);
    await refreshStorage();
    if (storage.known && m.size * 1.1 > storage.free) {
      dl.batch -= m.size;
      toast(`Not enough space for ${m.short}: it needs about ${fmtBytes(m.size)} and only ${fmtBytes(storage.free)} is free.`, 6000);
      paintDl({ full: true });
      continue;
    }
    dl.active = id;
    dl.abort = new AbortController();
    dl.p.set(id, { pct: 0, loaded: 0, total: m.size });
    paintDl({ full: true });
    try {
      await getEngine(id).install((p) => { dl.p.set(id, p); paintDl(); }, dl.abort.signal);
      state.installed.set(id, true);
      dl.done += m.size;
      if (!state.modelId) { dl.active = null; await selectModel(id, { initial: true }); }
      else toast(`${m.short} is ready. Pick it from the model list to use it.`);
    } catch (err) {
      dl.batch -= m.size;
      if (err?.name === "AbortError") toast(`Cancelled ${m.short}.`);
      else { console.error(err); toast(`${m.short}: ${friendly(err)}`, 6000); }
    }
    dl.active = null; dl.abort = null; dl.p.delete(id);
    refreshStorage();
    paintDl({ full: true });
  }
  dl.done = 0; dl.batch = 0;
  paintDl({ full: true });
}

function cancelDownload(id = dl.active) {
  if (id === dl.active) dl.abort?.abort();
  else { const i = dl.queue.indexOf(id); if (i >= 0) { dl.queue.splice(i, 1); dl.batch -= getModel(id).size; paintDl({ full: true }); } }
}
$("dl-btn").onclick = () => setMenu(openMenu === "dl" ? null : "dl");

function renderDlPop() {
  const pop = $("dl-pop");
  pop.replaceChildren();
  const id = dl.active;
  if (!id) return;
  const m = getModel(id), p = dl.p.get(id) || {};
  pop.append(
    h("div", { class: "dlp-top" }, logoEl(m, 36),
      h("div", { class: "txt" }, h("div", { class: "h" }, m.title), h("div", { class: "s", id: "dlp-file" }, p.label || "Connecting…")),
      h("div", { class: "dlp-pct", id: "dlp-pct" }, `${Math.floor(p.pct || 0)}%`)),
    h("div", { class: "bar" }, h("div", { id: "dlp-fill", style: `width:${p.pct || 0}%` })),
    h("div", { class: "dlp-stats" }, h("span", { id: "dlp-bytes" }), h("span", { id: "dlp-eta" })),
    h("div", { class: "dlp-actions" }, h("button", { class: "btn ghost", onclick: () => cancelDownload(id) }, "Cancel")));
  if (dl.queue.length) {
    pop.append(h("div", { class: "dlp-q" }, h("div", {}, `Up next · ${dl.queue.length}`),
      dl.queue.map((q) => h("div", {}, h("span", {}, getModel(q).title), h("button", { onclick: () => cancelDownload(q), "aria-label": `Remove ${getModel(q).short} from queue` }, "Remove")))));
  }
  patchDlPop();
}
function patchDlPop() {
  const p = dl.p.get(dl.active);
  if (!p || !$("dlp-fill")) return;
  $("dlp-fill").style.width = `${p.pct || 0}%`;
  $("dlp-pct").textContent = `${Math.floor(p.pct || 0)}%`;
  $("dlp-bytes").textContent = `${fmtBytes(p.loaded || 0)} of ${fmtBytes(p.total || getModel(dl.active).size)}`;
  $("dlp-eta").textContent = [p.speed > 1000 ? `${fmtBytes(p.speed)}/s` : "", fmtEta(p.eta)].filter(Boolean).join("  ·  ");
  if (p.label) $("dlp-file").textContent = p.label;
}

function trail(m) {
  if (dl.active === m.id) {
    const el = h("button", { class: "dl-ring", "data-id": m.id, title: "Cancel download", "aria-label": `Cancel downloading ${m.short}`,
      onclick: (e) => { e.stopPropagation(); cancelDownload(m.id); } });
    const pct = dl.p.get(m.id)?.pct || 0;
    el.innerHTML = `<svg viewBox="0 0 36 36" aria-hidden="true"><circle class="trk" cx="18" cy="18" r="14"/><circle class="arc" cx="18" cy="18" r="14" stroke-dasharray="${RING}" stroke-dashoffset="${RING * (1 - pct / 100)}"/><rect x="14" y="14" width="8" height="8" rx="2"/></svg>`;
    return el;
  }
  if (dl.queue.includes(m.id)) return h("button", { class: "dl-q", title: "Remove from queue", onclick: (e) => { e.stopPropagation(); cancelDownload(m.id); } }, "Queued");
  if (tooBig(m)) return h("span", { class: "state", title: "Needs a laptop or desktop" }, "Desktop only");
  if (!state.installed.get(m.id)) return h("button", { class: "dl-btn", title: `Download ${m.short} (${fmtBytes(m.size)})`, "aria-label": `Download ${m.short}`, html: ICONS.download,
    onclick: (e) => { e.stopPropagation(); enqueueDownload(m.id); } });
  return stateBadge(m);
}

/* ───────────────────────── model menu ───────────────────────── */
function stateBadge(m) {
  const active = m.id === state.modelId;
  if (active && state.status.kind === "downloading") return h("span", { class: "state busy" }, `${Math.floor(state.status.pct || 0)}%`);
  if (active && state.status.kind === "loading") return h("span", { class: "state busy" }, "Loading…");
  if (active && state.installed.get(m.id)) return h("span", { class: "state sel" }, "✓ Selected");
  if (state.installed.get(m.id)) return h("span", { class: "state ready" }, "On device");
  return h("span", { class: "state" }, fmtBytes(m.size));
}

const FAMILIES = { kitten: { title: "Kitten TTS", blurb: "Tiny, fast voices in three sizes: Nano, Micro and Mini.", tag: "3 sizes" } };
let openFamily = null;

function modelRow(m, { sub = false } = {}) {
  const active = m.id === state.modelId;
  const dot = active ? (state.status.kind === "ready" ? "ready" : state.status.kind === "none" ? null : "busy") : null;
  const have = !!state.installed.get(m.id);
  const pick = () => { if (have) { setMenu(null); selectModel(m.id); } else enqueueDownload(m.id); };
  const key = (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); pick(); } };
  const busy = dl.active === m.id;
  const mline = busy ? `${Math.floor(dl.p.get(m.id)?.pct || 0)}% · ${fmtBytes(dl.p.get(m.id)?.loaded || 0)} of ${fmtBytes(m.size)}` : null;
  if (sub) {
    return h("div", { class: "model-row sub" + (active ? " active" : ""), role: "option", tabindex: "0", "data-id": m.id, "aria-selected": active, onclick: pick, onkeydown: key },
      h("span", { class: "info" },
        h("span", { class: "t" }, m.title.replace(/^Kitten TTS /, ""), h("span", { class: "chip-tag" }, m.tag)),
        h("span", { class: "m" }, mline || `${m.params} params · ${fmtBytes(m.size)}`)),
      trail(m));
  }
  return h("div", { class: "model-row" + (active ? " active" : ""), role: "option", tabindex: "0", "data-id": m.id, "aria-selected": active, onclick: pick, onkeydown: key },
    logoEl(m, 38, dot),
    h("span", { class: "info" },
      h("span", { class: "t" }, m.title, h("span", { class: "chip-tag" }, m.tag)),
      h("span", { class: "d" }, m.blurb),
      h("span", { class: "m" }, mline || `${m.params} params · ${fmtBytes(m.size)} · ${m.by}`)),
    trail(m));
}

function renderModelMenu() {
  const menu = $("model-menu");
  menu.innerHTML = "";
  menu.append(h("h3", {}, MODELS.some((m) => state.installed.get(m.id)) ? "Choose a voice model · all run on your device" : "Download a voice model to get started · runs on your device"));
  const seen = new Set();
  for (const m of MODELS) {
    if (!m.family) { menu.append(modelRow(m)); continue; }
    if (seen.has(m.family)) continue;
    seen.add(m.family);
    const fam = FAMILIES[m.family];
    const kids = MODELS.filter((x) => x.family === m.family).sort((a, b) => a.size - b.size);
    const activeKid = kids.find((k) => k.id === state.modelId);
    const expanded = openFamily === m.family || (openFamily === null && !!activeKid);
    const lo = kids[0], hi = kids[kids.length - 1];
    const dot = activeKid ? (state.status.kind === "ready" ? "ready" : state.status.kind === "none" ? null : "busy") : null;
    const list = h("div", { class: "family-list" + (expanded ? " open" : "") }, kids.map((k) => modelRow(k, { sub: true })));
    const head = h("button", { class: "model-row", "aria-expanded": expanded, "aria-haspopup": "listbox",
      onclick: () => { openFamily = expanded ? "" : m.family; renderModelMenu(); } },
      logoEl(m, 38, dot),
      h("span", { class: "info" },
        h("span", { class: "t" }, fam.title, h("span", { class: "chip-tag" }, activeKid ? `${activeKid.title.replace(/^Kitten TTS /, "")} selected` : fam.tag)),
        h("span", { class: "d" }, fam.blurb),
        h("span", { class: "m" }, `${lo.params}–${hi.params} params · ${fmtBytes(lo.size)}–${fmtBytes(hi.size)} · ${m.by}`)),
      h("span", { class: "family-chev", html: '<svg class="icon" viewBox="0 0 24 24"><path d="M6.5 9.5L12 15l5.5-5.5"/></svg>' }));
    menu.append(head, list);
  }
}

/* ───────────────────────── settings ───────────────────────── */
function renderVoicePop() {
  const pop = $("voice-pop"), m = model();
  pop.replaceChildren();
  const chip = $("voice-chip").getBoundingClientRect();
  const cols = Math.min(2, (state.voices.length > 1) + m.extras.filter((e) => e.type !== "range").length);
  const w = Math.min(cols > 1 ? 420 : 280, innerWidth - 16);
  pop.style.width = `${w}px`;
  pop.style.left = `${Math.max(8, Math.min(chip.left, innerWidth - w - 8))}px`;
  const box = document.querySelector(".composer").getBoundingClientRect();
  pop.style.bottom = `${innerHeight - box.top + 8}px`;
  pop.style.top = "auto";
  const controls = modelControls(m);
  pop.append(controls.length ? h("div", { class: "vp-foot" }, controls) : h("div", { class: "vp-empty" }, "This voice has no settings."));
}

/** An always-open option list (a column): the current choice is highlighted, one tap changes it. */
function listEl(label, options, value, onchange) {
  const list = h("div", { class: "ol", role: "listbox", "aria-label": label });
  let lastGroup;
  for (const o of options) {
    if (o.g && o.g !== lastGroup) list.append(h("div", { class: "vp-group" }, o.g));
    lastGroup = o.g;
    const row = h("button", { class: "vp-row", role: "option", "aria-selected": o.v === value }, h("span", {}, o.l));
    row.insertAdjacentHTML("beforeend", '<svg class="icon ck" viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>');
    row.onclick = () => {
      for (const r of list.querySelectorAll(".vp-row")) r.setAttribute("aria-selected", r === row);
      onchange(o.v);
    };
    list.append(row);
  }
  requestAnimationFrame(() => {
    const sel = list.querySelector('[aria-selected="true"]');
    if (sel) list.scrollTop = Math.max(0, sel.offsetTop - list.clientHeight / 2 + sel.offsetHeight / 2);
  });
  return h("div", { class: "col" }, h("div", { class: "set-label" }, h("span", {}, label)), list);
}

/** Speed plus the model's own options (language, quality…): shared by the chat-bar popup and Settings. */
function modelControls(m) {
  const picks = [], sliders = [];
  if (state.voices.length > 1) {
    const grouped = new Set(state.voices.map((x) => x.group)).size > 1;
    picks.push(listEl("Voice", state.voices.map((v) => ({ v: v.id, l: v.name, g: grouped ? v.group : null })), state.voice,
      (id) => { state.voice = id; store.set(`voice.${m.id}`, id); updateChips(); }));
  }
  for (const ex of m.extras) {
    const cur = extraValue(m, ex);
    if (ex.type === "range") sliders.push(sliderBlock(ex.label, ex.min, ex.max, ex.step, cur, ex.fmt || String, ex.hint, ex.ends, (v) => store.set(`extra.${m.id}.${ex.id}`, v)));
    else picks.push(listEl(ex.label, ex.options, cur, (v) => { store.set(`extra.${m.id}.${ex.id}`, v); updateChips(); }));
  }
  if (!m.noSpeed) sliders.unshift(sliderBlock("Speed", 0.5, 2, 0.05, state.speed, (v) => `${(+v).toFixed(2)}×`, null, null, (v) => { state.speed = v; store.set("speed", v); updateChips(); }));
  return [...(picks.length ? [h("div", { class: "cols n" + picks.length }, picks)] : []), ...sliders];
}

function speedPills(after) {
  const wrap = h("div", { class: "pills" });
  for (const v of [0.75, 1, 1.25, 1.5]) {
    wrap.append(h("button", { "aria-pressed": Math.abs(state.speed - v) < 0.005, onclick: () => { state.speed = v; store.set("speed", v); updateChips(); after(); } }, `${v}×`));
  }
  return wrap;
}

/* ───────────────────────── settings (modal with sections) ───────────────────────── */
let setTab = "general";
const SET_TABS = [["profile", "Profile", "user"], ["general", "General", "gear"], ["voice", "Voice", "wave"], ["data", "Data", "data"], ["about", "About", "info"]];

function setRow(title, hint, control) {
  return h("div", { class: "set-row" }, h("div", { class: "rt" }, h("div", { class: "h" }, title), hint && h("div", { class: "s" }, hint)), control);
}
const setGroup = (...rows) => h("div", { class: "sg" }, rows.flat());
function switchEl(on, onchange) {
  const b = h("button", { class: "switch", role: "switch", "aria-checked": !!on });
  b.onclick = () => { const v = b.getAttribute("aria-checked") !== "true"; b.setAttribute("aria-checked", v); onchange(v); };
  return b;
}
function themeSeg() {
  const cur = store.get("theme", "auto");
  const seg = h("div", { class: "seg", role: "group", "aria-label": "Theme" });
  for (const [k, l] of [["auto", "Auto"], ["light", "Light"], ["dark", "Dark"]]) {
    seg.append(h("button", { "aria-pressed": cur === k, onclick: () => { store.set("theme", k); applyTheme(); renderSettings(); } }, l));
  }
  return seg;
}
function sliderBlock(label, min, max, step, value, fmt, hint, ends, onset, extra) {
  const val = h("span", { class: "val" }, fmt(value));
  const input = h("input", { type: "range", min, max, step, value, "aria-label": label });
  input.oninput = () => { val.textContent = fmt(input.value); onset(+input.value); };
  return h("div", { class: "sl" }, h("div", { class: "set-label" }, h("span", {}, label), val), input,
    ends && h("div", { class: "set-ends" }, h("span", {}, ends[0]), h("span", {}, ends[1])), extra, hint && h("div", { class: "set-hint" }, hint));
}

function profileSection() {
  const name = store.get("name", "");
  const initial = h("div", { class: "avatar" }, (name.trim()[0] || "").toUpperCase());
  if (!name.trim()) initial.innerHTML = ICONS.user;
  const field = h("input", { class: "field", type: "text", maxlength: "30", value: name, placeholder: "Your name", "aria-label": "Your name", autocomplete: "off" });
  field.oninput = () => {
    store.set("name", field.value.trim());
    const n = field.value.trim();
    initial.innerHTML = ""; if (n) initial.textContent = n[0].toUpperCase(); else initial.innerHTML = ICONS.user;
    $("profile-name").textContent = n || "Guest";
    setGreeting();
  };
  return [
    h("div", { class: "profile-top" }, initial, h("div", {}, h("div", { class: "pn", id: "profile-name" }, name.trim() || "Guest"), h("div", { class: "s" }, "Stored on this device only. There are no accounts."))),
    setGroup(setRow("Name", "Used in the greeting on the home screen.", field)),
  ];
}

function generalSection() {
  return [
    setGroup(
      setRow("Appearance", "Match your system or pick a theme.", themeSeg()),
      setRow("Play new clips automatically", "Start playback as soon as a clip is ready.", switchEl(store.get("autoplay", true), (v) => store.set("autoplay", v)))),
  ];
}

function voiceSection() {
  const m = model();
  if (!m) return [setGroup(setRow("No voice model yet", "Download one from the model list (top left) to see its voice controls.", null))];
  const installed = state.installed.get(m.id);
  const out = [h("div", { class: "set-head", style: "padding:0 0 4px" }, logoEl(m, 36), h("div", {}, h("div", { class: "t" }, m.title), h("div", { class: "s" }, `${m.params} params · ${m.by}`)))];
  const controls = modelControls(m);
  out.push(controls.length ? h("div", { class: "sg sg-pad" }, controls) : setGroup(setRow("Fixed voice", "This model has a single voice and no tunable settings.", null)));
  const rm = h("button", { class: "btn danger" }, `Remove`);
  rm.onclick = () => confirmTap(rm, "Tap again", () => { setMenu(null); removeModel(m.id); });
  out.push(setGroup(setRow(installed ? "Saved on this device" : "Not downloaded", installed ? `${fmtBytes(m.size)} · works offline` : `${fmtBytes(m.size)} one-time download`,
    installed && !state.busy && !isDownloading() ? rm : null)));
  return out;
}

/* A tiny uncompressed .zip writer, so one click exports everything without a library. */
const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc32 = (u8) => { let c = ~0; for (let i = 0; i < u8.length; i++) c = CRC[(c ^ u8[i]) & 255] ^ (c >>> 8); return ~c >>> 0; };
async function makeZip(files) {
  const enc = new TextEncoder(), parts = [], central = [];
  let offset = 0;
  const d = new Date();
  const time = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1);
  const date = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
  for (const f of files) {
    const name = enc.encode(f.name), data = f.data, crc = crc32(data);
    const lh = new DataView(new ArrayBuffer(30));
    lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 20, true); lh.setUint16(6, 0x0800, true); lh.setUint16(8, 0, true);
    lh.setUint16(10, time, true); lh.setUint16(12, date, true); lh.setUint32(14, crc, true);
    lh.setUint32(18, data.length, true); lh.setUint32(22, data.length, true); lh.setUint16(26, name.length, true); lh.setUint16(28, 0, true);
    parts.push(lh.buffer, name, data);
    const ch = new DataView(new ArrayBuffer(46));
    ch.setUint32(0, 0x02014b50, true); ch.setUint16(4, 20, true); ch.setUint16(6, 20, true); ch.setUint16(8, 0x0800, true); ch.setUint16(10, 0, true);
    ch.setUint16(12, time, true); ch.setUint16(14, date, true); ch.setUint32(16, crc, true);
    ch.setUint32(20, data.length, true); ch.setUint32(24, data.length, true); ch.setUint16(28, name.length, true);
    ch.setUint32(42, offset, true);
    central.push(ch.buffer, name);
    offset += 30 + name.length + data.length;
  }
  const csize = central.reduce((n, p) => n + (p.byteLength ?? p.length), 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true);
  end.setUint32(12, csize, true); end.setUint32(16, offset, true);
  return new Blob([...parts, ...central, end.buffer], { type: "application/zip" });
}

async function exportAll(btn) {
  const label = btn.textContent;
  btn.disabled = true; btn.textContent = "Preparing…";
  try {
    const enc = new TextEncoder(), files = [], chats = [];
    const slug = (t) => t.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 30) || "chat";
    for (const c of [...state.chats].sort((a, b) => a.created - b.created)) {
      const clips = [];
      let n = 0;
      for (const it of state.history.filter((i) => i.chatId === c.id).sort((a, b) => a.timestamp - b.timestamp)) {
        let audio = null;
        if (it.audioBlob) {
          audio = `audio/${slug(c.title)}-${c.id}/${String(++n).padStart(3, "0")}.wav`;
          files.push({ name: audio, data: new Uint8Array(await it.audioBlob.arrayBuffer()) });
        }
        clips.push({ text: it.text, model: it.modelName, voice: it.voice, speed: it.speed, created: new Date(it.timestamp).toISOString(), seconds: it.duration ? +it.duration.toFixed(2) : null, audio });
      }
      chats.push({ title: c.title, created: new Date(c.created).toISOString(), updated: new Date(c.updated).toISOString(), clips });
    }
    const info = { app: "Ecco", exportedAt: new Date().toISOString(), profile: { name: store.get("name", "") || null }, settings: { theme: store.get("theme", "auto"), speed: state.speed }, chats };
    files.unshift({ name: "ecco-data.json", data: enc.encode(JSON.stringify(info, null, 2)) });
    const blob = await makeZip(files);
    const name = `ecco-export-${new Date().toISOString().slice(0, 10)}.zip`;
    // Phones: hand the file to the system share sheet ("Save to Files"). A plain download link made iOS Safari re-render the page in forced dark colours afterwards.
    const file = new File([blob], name, { type: "application/zip" });
    if (matchMedia("(pointer: coarse)").matches && navigator.canShare?.({ files: [file] })) {
      try { await navigator.share({ files: [file], title: "Ecco export" }); }
      catch (err) { if (err?.name !== "AbortError") throw err; btn.disabled = false; btn.textContent = label; return; }
    } else {
      const a = h("a", { href: URL.createObjectURL(blob), download: name });
      document.body.append(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    }
    toast(`Exported ${chats.length} chat${chats.length === 1 ? "" : "s"} and ${files.length - 1} audio file${files.length === 2 ? "" : "s"}.`);
  } catch (err) {
    console.error(err);
    toast("Couldn't create the export. Try again.");
  }
  btn.disabled = false; btn.textContent = label;
}

function dataSection() {
  const used = storage.known ? `${fmtBytes(storage.usage)} used · ${storage.locked ? "full" : `${fmtBytes(storage.free)} free`}` : "Your browser doesn't report storage.";
  const manage = h("button", { class: "btn tonal", onclick: () => setMenu("storage") }, "Manage");
  const exp = h("button", { class: "btn" }, "Export");
  exp.onclick = () => exportAll(exp);
  if (!state.chats.length) { exp.disabled = true; exp.title = "Nothing to export yet"; }
  const del = h("button", { class: "btn danger" }, "Delete all");
  del.onclick = () => confirmTap(del, "Tap again", async () => {
    if (state.busy) return toast("Please wait for the current speech to finish.");
    for (const c of [...state.chats]) await deleteChat(c.id);
    toast("All chats deleted.");
    renderSettings();
  });
  if (!state.chats.length) del.disabled = true;
  return [
    setGroup(setRow("Storage", used, manage)),
    setGroup(
      setRow("Export all data", "Every chat, its text and audio clips, as one .zip file you keep.", exp),
      setRow("Delete all chats", "Removes every chat and clip. Downloaded models stay.", del)),
  ];
}

function aboutSection() {
  const link = (href, text) => h("a", { href, target: "_blank", rel: "noopener noreferrer" }, text);
  return [
    setGroup(setRow("Ecco", "Text to speech that runs entirely on your device. Nothing you type is uploaded.", null),
      setRow("Source code", null, link("https://github.com/CodesxTalha/ecco", "GitHub"))),
    h("div", { class: "sg-title" }, "Voice models"),
    setGroup(MODELS.map((m) => setRow(m.title, `${m.by} · ${m.license}`, link(m.link, "Model page")))),
  ];
}

function renderSettings() {
  const sheet = $("settings-sheet");
  const body = h("section", { class: "set-body" });
  const nav = h("nav", { class: "set-nav", role: "tablist", "aria-label": "Settings sections" }, h("div", { class: "set-title" }, "Settings"));
  for (const [id, label, icon] of SET_TABS) {
    const b = h("button", { class: "set-tab", role: "tab", "aria-selected": setTab === id, onclick: () => { setTab = id; renderSettings(); } });
    b.innerHTML = ICONS[icon];
    b.append(h("span", {}, label));
    nav.append(b);
  }
  const close = h("button", { class: "icon-btn set-x", "aria-label": "Close settings", title: "Close", onclick: () => setMenu(null) });
  close.innerHTML = ICONS.close;
  const content = { profile: profileSection, general: generalSection, voice: voiceSection, data: dataSection, about: aboutSection }[setTab]();
  body.append(h("div", { class: "set-top" }, h("h2", {}, SET_TABS.find((t) => t[0] === setTab)[1]), close), ...content);
  sheet.replaceChildren(h("div", { class: "set-modal" }, nav, body));
}

/* ───────────────────────── top bar / composer chips ───────────────────────── */
/* ───────────────────────── storage meter ───────────────────────── */
const RESERVE = 30_000_000;   // below this much free space we stop generating
const storage = { usage: 0, quota: 0, free: 0, clips: 0, known: false, locked: false };

async function refreshStorage() {
  if (!navigator.storage?.estimate) return;
  try {
    const { usage = 0, quota = 0 } = await navigator.storage.estimate();
    storage.usage = usage; storage.quota = quota; storage.free = Math.max(0, quota - usage);
    storage.clips = state.history.reduce((n, it) => n + (it.audioBlob?.size || 0), 0);
    storage.known = quota > 0;
    storage.locked = storage.known && storage.free < RESERVE;
  } catch { return; }
  const btn = $("storage-btn");
  if (!storage.known) return;
  btn.hidden = false;
  const frac = storage.locked ? 1 : Math.min(1, storage.usage / storage.quota);
  $("storage-arc").style.strokeDashoffset = String(53.41 * (1 - frac));
  btn.classList.toggle("full", storage.locked);
  btn.classList.toggle("warn", !storage.locked && frac >= 0.85);
  btn.title = storage.locked ? "Storage full" : `${fmtBytes(storage.free)} free`;
  updateChips();
  if (openMenu === "storage") renderStorage();
}

const stOpen = new Set();
let shellBytes = 0;
async function calcShell() {
  try {
    let n = 0;
    for (const name of ["vs-shell", "vs-runtime"]) {
      const c = await caches.open(name);
      for (const r of await c.keys()) { const res = await c.match(r); if (res) n += (await res.blob()).size; }
    }
    shellBytes = n;
  } catch { shellBytes = 0; }
  if (openMenu === "storage") renderStorage();
}

function renderStorage() {
  const sheet = $("storage-sheet");
  const top = sheet.scrollTop;
  sheet.replaceChildren();
  if (!storage.known) { sheet.append(h("h3", {}, "Storage"), h("div", { class: "st-sub", style: "padding:6px 14px 12px" }, "This browser doesn't report storage.")); return; }
  const models = MODELS.filter((m) => state.installed.get(m.id));
  const modelBytes = models.reduce((n, m) => n + m.size, 0);
  const clips = [...state.history].filter((it) => it.audioBlob).sort((a, b) => b.timestamp - a.timestamp);
  const other = Math.max(0, storage.usage - modelBytes - storage.clips - shellBytes);
  const pct = (n) => `${Math.min(100, (n / storage.quota) * 100)}%`;
  sheet.append(
    h("h3", {}, "Storage on this device"),
    h("div", { class: "st-head" },
      h("div", { class: "st-big" }, storage.locked ? "Storage full" : `${fmtBytes(storage.free)} free`),
      h("div", { class: "st-sub" }, `${fmtBytes(storage.usage)} used of ${fmtBytes(storage.quota)} the browser allows`)),
    h("div", { class: "st-bar" },
      h("i", { style: `width:${pct(modelBytes)};background:var(--accent)` }),
      h("i", { style: `width:${pct(storage.clips)};background:var(--ok)` }),
      h("i", { style: `width:${pct(shellBytes)};background:var(--warn)` }),
      h("i", { style: `width:${pct(other)};background:var(--surface-3)` })));
  if (storage.locked) sheet.append(h("div", { class: "st-note" }, `Not enough space left to generate. Delete something below (at least ${fmtBytes(RESERVE)} must be free).`));

  const section = (key, color, label, bytes, count, bodyFn) => {
    const open = stOpen.has(key);
    const head = h("button", { class: "st-sec", "aria-expanded": open, onclick: () => { open ? stOpen.delete(key) : stOpen.add(key); renderStorage(); } },
      h("span", { class: "dotc", style: `background:${color}` }), h("span", { class: "lbl" }, label),
      h("span", { class: "v" }, count == null ? fmtBytes(bytes) : `${count} · ${fmtBytes(bytes)}`));
    head.insertAdjacentHTML("beforeend", '<svg class="icon chev" viewBox="0 0 24 24"><path d="M6.5 9.5L12 15l5.5-5.5"/></svg>');
    sheet.append(head);
    if (open) sheet.append(h("div", { class: "st-list" }, bodyFn()));
  };
  const item = (title, sub, onDelete, label = "Delete") => {
    const del = h("button", { class: "st-del", "aria-label": label }, "Delete");
    del.onclick = () => confirmTap(del, "Sure?", async () => { await onDelete(); await refreshStorage(); });
    return h("div", { class: "st-item" }, h("div", { class: "txt" }, h("div", { class: "t" }, title), h("div", { class: "s" }, sub)), del);
  };

  section("models", "var(--accent)", "Voice models", modelBytes, models.length || "none", () =>
    models.length ? models.map((m) => item(m.title, `${fmtBytes(m.size)} · works offline`, () => removeModel(m.id))) : [h("div", { class: "st-empty" }, "No models downloaded.")]);
  section("clips", "var(--ok)", "Generated clips", storage.clips, clips.length || "none", () =>
    clips.length ? clips.map((it) => item(it.text.length > 44 ? `${it.text.slice(0, 44)}…` : it.text, `${it.modelName || ""} · ${fmtBytes(it.audioBlob.size)}`, () => removeItem(it.id))) : [h("div", { class: "st-empty" }, "No saved clips.")]);
  section("page", "var(--warn)", "Offline page copy", shellBytes, null, () => [
    h("div", { class: "st-empty" }, "The saved copy of this app that lets it open without internet. Deleting it won't remove your models or clips. It is saved again the next time you reload the page."),
    item("Saved page and runtimes", fmtBytes(shellBytes), deleteShell)]);
  sheet.scrollTop = top;
}
async function deleteShell() {
  navigator.serviceWorker?.controller?.postMessage({ type: "pause" });
  try { await caches.delete("vs-shell"); await caches.delete("vs-runtime"); } catch { /* ignore */ }
  shellBytes = 0;
  toast("Saved page deleted. It will be saved again on your next reload.", 5000);
}
try { navigator.storage?.persist?.(); } catch { /* ignore */ }

const CHEV = '<svg class="icon chev" viewBox="0 0 24 24"><path d="M6.5 9.5L12 15l5.5-5.5"/></svg>';

/** The chat-bar voice selector reflects what's going on: loading, ready, generating, current voice and tweaks. */
function renderVoiceChip() {
  const m = model(), chip = $("voice-chip");
  chip.hidden = !m || !!state.quiet;
  if (!m) return;
  const v = state.voices.find((x) => x.id === state.voice);
  const ready = state.status.kind === "ready";
  const many = state.voices.length > 1;
  const extra = [];
  if (!m.noSpeed && Math.abs(state.speed - 1) > 0.001) extra.push(`${+state.speed.toFixed(2)}×`);
  const lang = m.extras.find((e) => e.id === "lang");
  if (lang) {
    const cur = extraValue(m, lang), o = lang.options?.find((x) => x.v === cur);
    extra.push(o ? o.l.replace(/\s*\(.*\)$/, "") : String(cur).toUpperCase());
  }
  chip.replaceChildren(h("span", { class: "nm" }, v ? v.name : "Voice"));
  if (extra.length) chip.append(h("span", { class: "x" }, `· ${extra.join(" · ")}`));
  chip.insertAdjacentHTML("beforeend", CHEV);
  chip.classList.toggle("idle", !ready);
  chip.title = many ? "Choose a voice" : "Voice settings";
}

function updateChips() {
  const m = model();
  const pill = $("model-btn");
  pill.classList.toggle("cta", !m);
  pill.querySelector(".dl-ico")?.remove();
  if (!m) pill.querySelector(".pp-stack").insertAdjacentHTML("beforebegin", ICONS.download.replace('class="icon"', 'class="icon dl-ico"'));
  $("pill-name").textContent = m ? m.short : (dl.active ? "Downloading…" : "Get a voice model");
  pill.title = m ? "Choose a model" : "Download a voice model";
  document.title = m ? `Ecco · ${m.short}` : "Ecco · On-device text to speech";

  renderVoiceChip();
  setHero();

  $("hero-logo").replaceChildren(brandEl(56));
  $("side-logo").replaceChildren(brandEl(26));
  $("send").disabled = !(state.status.kind === "ready" && !state.busy && !storage.locked && $("input").value.trim());
  $("input").placeholder = !m ? "Download a model to start" : state.status.kind === "ready" ? "Type something to say…" : isDownloading() ? "Type something to say…" : state.status.kind === "loading" ? "Type something to say…" : state.status.kind === "paused" ? `Tap Start to load ${m.short}` : `Download ${m.short} to start`;
}

function setGreeting() {
  const hour = new Date().getHours(), name = store.get("name", "");
  const base = hour < 5 ? (name ? "Hello" : "Hello, night owl") : hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";
  $("hero-hi").textContent = name ? `${base}, ${name}` : base;
}

function buildSuggestions() {
  const box = $("suggest");
  box.innerHTML = "";
  for (const [k, text] of SAMPLES) {
    box.append(h("button", { onclick: () => { const i = $("input"); i.value = text; autosize(); i.focus(); updateChips(); } },
      h("span", { class: "k" }, k), text.length > 70 ? text.slice(0, 68) + "…" : text));
  }
}

/* ───────────────────────── status card ───────────────────────── */
/** Loading is shown quietly inside the input box (a thin line plus a small note) so typing stays possible. */
function loadUI(on, text, pct) {
  state.quiet = on;
  $("load-note").hidden = !on;
  $("voice-chip").hidden = on || !model();   // the loader takes the chip's place until the model is ready
  if (!on) return;
  $("load-text").textContent = text;
}

function renderStatus() {
  const card = $("status-card");
  const s = state.status, m = model();
  const quiet = m && (s.kind === "loading" || s.kind === "downloading");
  loadUI(quiet, s.kind === "downloading" ? `Downloading ${Math.floor(s.pct || 0)}%` : "Starting engine", s.kind === "downloading" && s.total ? s.pct || 0 : null);
  if (quiet) { card.hidden = true; card.innerHTML = ""; return; }
  if (s.kind === "ready") { card.hidden = true; card.innerHTML = ""; return; }
  card.hidden = false;
  card.innerHTML = "";

  if (!m) { card.hidden = true; return; }   // nothing selected: the top-left pill is the only prompt

  if (s.kind === "none") {
    card.append(h("div", { class: "status-top" }, logoEl(m, 40),
      h("div", { class: "txt" }, h("div", { class: "h" }, `Download ${m.title}`),
        h("div", { class: "s" }, `One-time ${fmtBytes(m.size)} download · saved in your browser so it works offline afterwards`)),
      h("button", { class: "btn", onclick: () => enqueueDownload(m.id) }, "Download")));
    if (m.heavy) card.append(h("div", { class: "s", style: "font-size:12.5px;color:var(--warn)" }, "Large model: needs roughly 1 GB of free memory. Best on a desktop or laptop."));
  } else if (s.kind === "downloading") {
    const ind = s.pct == null || !s.total;
    const bar = h("div", { class: "bar" + (ind ? " ind" : "") }, h("div", { style: `width:${s.pct || 0}%` }));
    card.append(
      h("div", { class: "status-top" }, logoEl(m, 40),
        h("div", { class: "txt" }, h("div", { class: "h" }, s.starting ? `Starting ${m.title}…` : `Downloading ${m.title}`), h("div", { class: "s pfile" }, s.label || "Connecting…")),
        h("button", { class: "btn ghost", onclick: () => cancelDownload() }, "Cancel")),
      h("div", { class: "progress" }, bar,
        h("div", { class: "pstats" },
          h("span", {}, h("b", {}, `${Math.floor(s.pct || 0)}%`), `  ·  ${fmtBytes(s.loaded || 0)} of ${fmtBytes(s.total || m.size)}`),
          h("span", {}, [s.speed > 1000 ? `${fmtBytes(s.speed)}/s` : "", fmtEta(s.eta)].filter(Boolean).join("  ·  ")))));
  } else if (s.kind === "loading") {
    card.append(h("div", { class: "status-top" }, h("span", { class: "spin" }),
      h("div", { class: "txt" }, h("div", { class: "h" }, `Starting ${m.short}`), h("div", { class: "s" }, s.message || "Loading the engine…"))),
      h("div", { class: "bar ind" }, h("div")));
  } else if (s.kind === "paused") {
    const n = store.get(`crashes.${m.id}`, 0) || 0;
    card.append(h("div", { class: "status-top" }, logoEl(m, 40),
      h("div", { class: "txt" }, h("div", { class: "h" }, `${m.short} stopped the page last time`),
        h("div", { class: "s" }, `The phone most likely ran out of memory (RAM) while starting it. That's separate from storage, which is fine.${n >= 2 ? " Kitten Nano uses far less memory if this keeps happening." : " Close other tabs, then try again."}`)),
      h("button", { class: "btn", onclick: () => { state.holdAutoload = null; loadCurrent(); } }, "Start")));
  } else if (s.kind === "error") {
    card.append(h("div", { class: "status-top" }, logoEl(m, 40),
      h("div", { class: "txt" }, h("div", { class: "h" }, "Something went wrong"), h("div", { class: "s" }, s.message)),
      h("button", { class: "btn tonal", onclick: () => (state.installed.get(m.id) ? loadCurrent() : enqueueDownload(m.id)) }, "Try again")));
  }
}

/** Update the progress UI cheaply (no full re-render each tick). */
function patchProgress(p) {
  Object.assign(state.status, { pct: p.pct, loaded: p.loaded, total: p.total, speed: p.speed, eta: p.eta, label: p.label });
  const card = $("status-card");
  const fill = card.querySelector(".bar > div");
  if (!fill || !card.querySelector(".pstats")) { renderStatus(); return; }
  card.querySelector(".bar").classList.remove("ind");
  fill.style.width = `${p.pct}%`;
  const [a, b] = card.querySelectorAll(".pstats > span");
  a.innerHTML = "";
  a.append(h("b", {}, `${Math.floor(p.pct)}%`), `  ·  ${fmtBytes(p.loaded)} of ${fmtBytes(p.total)}`);
  b.textContent = [p.speed > 1000 ? `${fmtBytes(p.speed)}/s` : "", fmtEta(p.eta)].filter(Boolean).join("  ·  ");
  const f = card.querySelector(".pfile");
  if (f && p.label) f.textContent = p.label;
  const badge = document.querySelector("#model-menu .model-row.active .state");
  if (badge) badge.textContent = `${Math.floor(p.pct)}%`;
}

function setStatus(s) {
  state.status = s;
  renderStatus();
  updateChips();
  if (openMenu === "models") renderModelMenu();
}

/* ───────────────────────── model lifecycle ───────────────────────── */
function getEngine(id) {
  if (!state.engines.has(id)) state.engines.set(id, createEngine(getModel(id)));
  return state.engines.get(id);
}

async function selectModel(id, { initial = false } = {}) {
  if (!initial) {
    if (state.busy) return toast("Please wait for the current speech to finish.");
    if (isDownloading() && id !== state.modelId) return toast("A download is in progress — cancel it first to switch models.");
    if (id === state.modelId) return;
  }
  const prev = state.modelId && state.modelId !== id ? state.engines.get(state.modelId) : null;
  prev?.dispose();
  state.modelId = id;
  state.voices = [];
  state.voice = null;
  store.set("model", id);
  const m = getModel(id);
  const eng = getEngine(id);
  const installed = await eng.isInstalled();
  if (state.modelId !== id) return;
  state.installed.set(id, installed);
  if (installed) {   // show last time's voices at once, while the engine is still starting
    const cached = store.get(`voicelist.${id}`, null);
    if (Array.isArray(cached) && cached.length) {
      state.voices = cached;
      const sv = store.get(`voice.${id}`, null);
      state.voice = cached.find((v) => v.id === sv)?.id || cached.find((v) => v.id === m.defaults.voice)?.id || cached[0].id;
    }
  }
  updateChips();
  if (installed && initial && state.holdAutoload === id) setStatus({ kind: "paused" });
  else if (installed) await loadCurrent();
  else { state.modelId = null; setStatus({ kind: "nomodel" }); }
}

async function loadCurrent() {
  const id = state.modelId, m = model(), eng = engine();
  const token = ++state.loadToken;
  setStatus({ kind: "loading", message: "Preparing…" });
  inflight.set(id);
  try {
    const voices = await eng.load(
      (message) => { if (token === state.loadToken && state.status.kind === "loading") { state.status.message = message; $("load-text").textContent = message.length > 22 ? "Starting engine" : message.replace(/…$/, ""); } },
      (p) => { if (token === state.loadToken) { state.status = { kind: "downloading", ...p }; patchProgress(p); } });
    if (token !== state.loadToken || id !== state.modelId) return;
    state.voices = voices.length ? voices : m.voiceList ? m.voiceList([]) : [];
    const saved = store.get(`voice.${id}`, null);
    state.voice = state.voices.find((v) => v.id === saved)?.id || state.voices.find((v) => v.id === m.defaults.voice)?.id || state.voices[0]?.id || null;
    state.installed.set(id, true);
    store.set(`voicelist.${id}`, state.voices);
    inflight.clear();
    store.set(`crashes.${id}`, 0);
    setStatus({ kind: "ready" });
  } catch (err) {
    inflight.clear();
    if (token !== state.loadToken) return;
    console.error(err);
    setStatus({ kind: "error", message: friendly(err) });
  }
}

async function removeModel(id) {
  const eng = getEngine(id);
  await eng.uninstall();
  state.installed.set(id, false);
  if (id === state.modelId) {
    state.engines.get(id)?.dispose();
    state.modelId = null; state.voices = []; state.voice = null; ++state.loadToken;
    const alt = MODELS.find((x) => x.id !== id && state.installed.get(x.id));
    if (alt) await selectModel(alt.id); else { store.set("model", null); setStatus({ kind: "nomodel" }); }
  }
  toast(`${getModel(id).short} removed from this device.`);
  refreshStorage();
}

function friendly(err) {
  const msg = (err && err.message) || String(err);
  if (/memory|alloc|OOM/i.test(msg)) return "Ran out of memory. Close other tabs or try a smaller model.";
  if (/fetch|network|Failed to load/i.test(msg)) return `${msg} Check your connection.`;
  return msg;
}

/* ───────────────────────── audio utils ───────────────────────── */
function encodeWav(samples, sr) {
  const buf = new ArrayBuffer(44 + samples.length * 2);
  const v = new DataView(buf);
  const w = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  w(0, "RIFF"); v.setUint32(4, 36 + samples.length * 2, true); w(8, "WAVE"); w(12, "fmt ");
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, sr, true);
  v.setUint32(28, sr * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); w(36, "data"); v.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i] || 0));
    v.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return new Blob([buf], { type: "audio/wav" });
}
/** Trim long leading/trailing silence, keeping a short natural pad. */
function trimSilence(a, sr, thr = 0.006, pad = 0.12) {
  let s = 0, e = a.length - 1;
  while (s < e && Math.abs(a[s]) < thr) s++;
  while (e > s && Math.abs(a[e]) < thr) e--;
  const p = Math.round(pad * sr);
  return a.subarray(Math.max(0, s - p), Math.min(a.length, e + p + 1));
}
const BARS = 120;
const PEAKS_V = 2;   // bump when the bar scaling changes, so saved waveforms are redrawn once
function peaksOf(getAbs, n) {
  const avg = [], step = Math.max(1, Math.floor(n / BARS));
  for (let b = 0; b < BARS; b++) {
    let sum = 0, c = 0;
    for (let i = b * step; i < Math.min(n, (b + 1) * step); i++) { sum += getAbs(i); c++; }
    avg.push(sum / (c || 1));
  }
  const max = Math.max(...avg, 1e-6);
  return avg.map((v) => Math.max(0.12, Math.min(1, Math.pow(v / max, 0.65))));
}
const peaksFromFloat = (f) => peaksOf((i) => Math.abs(f[i]), f.length);
async function peaksFromWav(blob) {
  try {
    const dv = new DataView(await blob.arrayBuffer());
    const n = (dv.byteLength - 44) >> 1;
    return { peaks: peaksOf((i) => Math.abs(dv.getInt16(44 + i * 2, true)) / 32768, n), duration: n / dv.getUint32(24, true) };
  } catch { return { peaks: Array(BARS).fill(0.3), duration: 0 }; }
}

/* ───────────────────────── waveform + player ───────────────────────── */
// Cached per theme: reading computed style on every animation frame is what made playback stutter on phones.
const cssVar = (n) => { let v = cssCache.get(n); if (v === undefined) { v = getComputedStyle(document.documentElement).getPropertyValue(n).trim(); cssCache.set(n, v); } return v; };
const redrawers = new Set();

function fitCanvas(canvas) {
  const dpr = window.devicePixelRatio || 1, w = canvas.clientWidth, h = canvas.clientHeight;
  if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
    canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
  }
  const ctx = canvas.getContext("2d");
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  return { ctx, w, h };
}
function bar(ctx, x, y, w, h) {
  ctx.beginPath();
  if (ctx.roundRect) ctx.roundRect(x, y, w, h, w / 2); else ctx.rect(x, y, w, h);
  ctx.fill();
}

/** Draw the recorded envelope. Bars before the playhead are accent-coloured; bars at the playhead swell with the live level. */
function drawWave(canvas, peaks, progress, level) {
  const { ctx, w, h } = fitCanvas(canvas);
  const bw = 3, n = Math.max(12, Math.floor((w + 3) / (bw + 3)));
  const gap = n > 1 ? (w - n * bw) / (n - 1) : 0;
  const base = cssVar("--faint"), act = cssVar("--accent");
  for (let i = 0; i < n; i++) {
    const from = Math.floor((i / n) * peaks.length), to = Math.max(from + 1, Math.floor(((i + 1) / n) * peaks.length));
    let v = 0; for (let k = from; k < to; k++) v = Math.max(v, peaks[k] ?? 0);
    const frac = (i + 0.5) / n;
    const near = Math.max(0, 1 - Math.abs(frac - progress) * 9);
    const bh = Math.max(4, Math.min(h, (v + level * near * 0.55) * h * 0.9));
    ctx.fillStyle = frac <= progress ? act : base;
    ctx.globalAlpha = frac <= progress ? 1 : 0.5;
    bar(ctx, i * (bw + gap), (h - bh) / 2, bw, bh);
  }
  ctx.globalAlpha = 1;
}

/** Flowing wave shown while a clip is being generated. Stops by itself once removed from the page. */
function liveWave(canvas) {
  let seen = false;
  const tick = (t) => {
    if (canvas.isConnected) seen = true; else if (seen) return;
    const { ctx, w, h } = fitCanvas(canvas);
    const bw = 3, n = Math.max(12, Math.floor((w + 3) / (bw + 3)));
    const gap = n > 1 ? (w - n * bw) / (n - 1) : 0;
    ctx.fillStyle = cssVar("--accent");
    for (let i = 0; i < n; i++) {
      const wave = Math.sin(t / 380 + i * 0.32) * 0.5 + 0.5;
      const wave2 = Math.sin(t / 900 - i * 0.13) * 0.5 + 0.5;
      const v = 0.14 + 0.86 * (wave * 0.65 + wave2 * 0.35) * (0.55 + 0.45 * Math.sin(i / n * Math.PI));
      ctx.globalAlpha = 0.28 + 0.72 * wave;
      bar(ctx, i * (bw + gap), (h - v * h * 0.9) / 2, bw, Math.max(4, v * h * 0.9));
    }
    ctx.globalAlpha = 1;
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

let activeAudio = null;
function buildPlayer(url, peaks, duration) {
  const audio = new Audio(url);
  audio.preload = "auto";
  const canvas = h("canvas");
  const wave = h("div", { class: "wave", role: "slider", "aria-label": "Seek", tabindex: "0" }, canvas);
  const btn = h("button", { class: "play-btn", "aria-label": "Play" });
  btn.innerHTML = ICONS.play;
  const time = h("span", { class: "time" }, fmtTime(duration));
  let raf = 0, level = 0;
  const dur = () => (isFinite(audio.duration) && audio.duration > 0 ? audio.duration : duration || 1);
  const draw = () => drawWave(canvas, peaks, Math.min(1, audio.currentTime / dur()), level);
  const frame = () => {
    // Level comes from the clip's own envelope at the playhead. Routing the <audio> through Web Audio made iOS Safari
    // glitch (start from the middle, then restart), so playback now goes straight to the element.
    const i = Math.floor((audio.currentTime / dur()) * peaks.length);
    const target = Math.max(peaks[i - 1] || 0, peaks[i] || 0, peaks[i + 1] || 0);
    level += (target - level) * 0.3;
    draw();
    time.textContent = fmtTime(dur() - audio.currentTime);
    if (!audio.paused) raf = requestAnimationFrame(frame);
  };
  const settle = () => { level = 0; draw(); time.textContent = fmtTime(audio.currentTime ? dur() - audio.currentTime : dur()); };

  btn.onclick = () => { if (audio.paused) audio.play().catch(() => toast("Couldn't play audio.")); else audio.pause(); };
  audio.onplay = () => {
    if (activeAudio && activeAudio !== audio) activeAudio.pause();
    activeAudio = audio;
    btn.innerHTML = ICONS.pause; btn.setAttribute("aria-label", "Pause");
    cancelAnimationFrame(raf); raf = requestAnimationFrame(frame);
  };
  audio.onpause = () => { btn.innerHTML = ICONS.play; btn.setAttribute("aria-label", "Play"); cancelAnimationFrame(raf); settle(); };
  // Rewind by reloading the source instead of seeking: on iOS a seek issued right as the clip ends is unreliable,
  // and the next play started mid-clip, stalled, then wrapped around.
  audio.onended = () => { cancelAnimationFrame(raf); audio.load(); level = 0; draw(); time.textContent = fmtTime(dur()); };
  audio.onloadedmetadata = settle;
  const seek = (e) => { const r = wave.getBoundingClientRect(); audio.currentTime = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * dur(); if (audio.paused) settle(); };
  let dragging = false;
  wave.onpointerdown = (e) => { dragging = true; wave.setPointerCapture(e.pointerId); seek(e); };
  wave.onpointermove = (e) => { if (dragging) seek(e); };
  wave.onpointerup = () => { dragging = false; };
  wave.onkeydown = (e) => { if (e.key === "ArrowRight") audio.currentTime += 2; else if (e.key === "ArrowLeft") audio.currentTime -= 2; else if (e.key === " ") { e.preventDefault(); btn.click(); } if (audio.paused) settle(); };

  const el = h("div", { class: "player" }, btn, wave, time);
  new ResizeObserver(() => { if (audio.paused) draw(); }).observe(canvas);
  redrawers.add(() => { if (canvas.isConnected && audio.paused) draw(); });
  return { el, audio };
}

/* ───────────────────────── history (IndexedDB) ───────────────────────── */
let dbp;
const db = () => (dbp = dbp || new Promise((res, rej) => {
  const r = indexedDB.open("voice_studio_history_db", 2);
  r.onupgradeneeded = () => {
    const d = r.result;
    if (!d.objectStoreNames.contains("history")) d.createObjectStore("history", { keyPath: "id" });
    if (!d.objectStoreNames.contains("chats")) d.createObjectStore("chats", { keyPath: "id" });
  };
  r.onsuccess = () => res(r.result);
  r.onerror = () => rej(r.error);
}));
const tx = async (mode, fn, store = "history") => { const d = await db(); return new Promise((res, rej) => { const t = d.transaction(store, mode); const out = fn(t.objectStore(store)); t.oncomplete = () => res(out?.result); t.onerror = () => rej(t.error); }); };
const dbPut = (item) => tx("readwrite", (s) => s.put(item)).catch((e) => console.warn("history save failed", e));
const dbDel = (id) => tx("readwrite", (s) => s.delete(id)).catch(() => {});
const dbClear = () => tx("readwrite", (s) => s.clear()).catch(() => {});
const chatPut = (c) => tx("readwrite", (s) => s.put(c), "chats").catch(() => {});
const chatDel = (id) => tx("readwrite", (s) => s.delete(id), "chats").catch(() => {});
const chatAll = () => tx("readonly", (s) => s.getAll(), "chats").then((r) => r || []).catch(() => []);
const dbAll = () => tx("readonly", (s) => s.getAll()).then((r) => r || []).catch(() => []);
const KEEP_AUDIO = 8;

/* ───────────────────────── thread rendering ───────────────────────── */
const inner = () => $("thread-inner");
function scrollDown() {
  requestAnimationFrame(() => {
    const t = $("thread"); t.scrollTo({ top: t.scrollHeight });
  });
}
let welcomeSkipped = false;
function setHero() {
  const welcome = !model() && !state.items.size && !welcomeSkipped;   // not remembered: a reload with no model shows the shelf again
  document.body.classList.toggle("welcoming", welcome);
  $("hero").hidden = state.items.size > 0 || welcome;
  $("welcome").hidden = !welcome;
  if (welcome) renderWelcome();
  // No model (and the shelf skipped): don't pretend we can speak yet. Point at the one thing to do.
  const none = !model();
  if (none) $("hero-hi").textContent = "No voice yet"; else setGreeting();
  $("hero-h2").textContent = none ? "Let's add one." : "What should I say?";
  $("hero-sub").textContent = none ? "Download a model to turn text into speech. It runs and stays on your device." : "Type anything below and hear it spoken. Everything runs privately on your device.";
  $("suggest").hidden = none;
  $("hero-cta").hidden = !none;
}
$("hero-cta").onclick = () => setMenu("models");

/** First visit (no model on the device yet): a short, self-scrolling shelf of models to pick from. The normal home screen takes over once one is ready. */
const STARTERS = ["tiny-voca", "kitten-nano", "kokoro", "phonon", "kitten-mini"];
let welcomeTimer = 0;
function renderWelcome() {
  const box = $("welcome");
  if (box.dataset.built) return paintWelcome();
  box.dataset.built = "1";
  const logo = h("div", {});
  logo.replaceChildren(brandEl(56));
  const shelf = h("div", { class: "shelf", id: "shelf" });
  for (const id of STARTERS) {
    const m = getModel(id);
    if (tooBig(m)) continue;
    shelf.append(h("div", { class: "pick-card", "data-id": id },
      h("div", { class: "pc-top" }, logoEl(m, 40), h("span", { class: "chip-tag" }, id === STARTERS[0] ? "Recommended" : m.tag || "")),
      h("div", { class: "pc-name" }, m.title),
      h("div", { class: "pc-desc" }, m.blurb),
      h("div", { class: "pc-foot" }, h("span", { class: "pc-size" }, fmtBytes(m.size)), h("button", { class: "btn", onclick: () => enqueueDownload(id) }, "Download"))));
  }
  box.append(logo, h("h1", {}, "Welcome to Ecco"), h("h2", {}, "Pick a model."),
    h("p", {}, "Ecco reads text out loud, entirely on your device. Download one voice to begin. You can add more later."),
    shelf,
    h("button", { class: "welcome-skip", onclick: () => { welcomeSkipped = true; setHero(); updateChips(); } }, "I'll do it myself"));
  let hold = false;
  for (const ev of ["pointerenter", "pointerdown", "focusin"]) shelf.addEventListener(ev, () => { hold = true; });
  for (const ev of ["pointerleave", "focusout"]) shelf.addEventListener(ev, () => { hold = false; });
  clearInterval(welcomeTimer);
  welcomeTimer = setInterval(() => {
    if (hold || $("welcome").hidden || dl.active) return;
    const cards = [...shelf.children], step = cards[1] ? cards[1].offsetLeft - cards[0].offsetLeft : shelf.clientWidth;
    const atEnd = shelf.scrollLeft + shelf.clientWidth >= shelf.scrollWidth - 4;
    shelf.scrollTo({ left: atEnd ? 0 : shelf.scrollLeft + step, behavior: "smooth" });
  }, 2500);
  paintWelcome();
}
function paintWelcome() {
  for (const card of document.querySelectorAll(".pick-card")) {
    const id = card.dataset.id, btn = card.querySelector(".btn");
    const active = dl.active === id, queued = dl.queue.includes(id), busy = !!dl.active || dl.queue.length > 0;
    btn.disabled = active || queued || (busy && !active);
    btn.textContent = active ? `${Math.floor(dl.p.get(id)?.pct || 0)}%` : queued ? "Queued" : "Download";
  }
}

function userBubble(text) { return h("div", { class: "msg-user" }, text); }

function aiShell(m, body) { return h("div", { class: "msg-ai" }, h("div", { class: "body" }, h("div", { class: "who" }, m.short || m.title), body)); }

function pendingBubble(m) {
  const lbl = h("span", {}, "Synthesizing…");
  const bar = h("div", { class: "thin-bar", hidden: true }, h("div"));
  const canvas = h("canvas");
  const el = aiShell(m, h("div", { class: "gen" }, h("div", { class: "lbl" }, lbl), canvas, bar));
  liveWave(canvas);
  el.update = ({ label, step, total }) => {
    if (label) lbl.textContent = label;
    if (total > 1) { bar.hidden = false; bar.firstChild.style.width = `${Math.min(100, ((step || 0) / total) * 100)}%`; }
  };
  return el;
}

function resultBubble(item) {
  const m = getModel(item.modelId) || MODELS.find((x) => x.short === item.modelName) || { short: item.modelName || "TTS" };
  const body = h("div");
  const meta = h("div", { class: "msg-meta" });
  const info = [item.voice, item.speed && item.speed !== "1.00" && item.speed !== "1" ? `${item.speed}×` : null, item.genMs ? `${(item.genMs / 1000).toFixed(1)}s to generate` : null].filter(Boolean).join(" · ");
  meta.append(h("span", { class: "info" }, info));
  const url = item.audioBlob ? URL.createObjectURL(item.audioBlob) : null;
  const el = aiShell(m, body);

  if (url) {
    const player = buildPlayer(url, item.peaks || Array(BARS).fill(0.3), item.duration || 0);
    el.player = player;
    body.append(player.el);
    // Older clips get their waveform worked out once, then saved with the clip so later reloads draw it at once.
    if (!item.peaks) peaksFromWav(item.audioBlob).then(({ peaks, duration }) => { item.peaks = peaks; item.duration = duration; item.peaksV = PEAKS_V; if (item.id !== "pending") dbPut(item); const np = buildPlayer(url, peaks, duration); player.el.replaceWith(np.el); el.player = np; });
    const dl = h("a", { class: "act", href: url, download: `voice-${item.id}.wav`, title: "Download WAV", "aria-label": "Download" });
    dl.innerHTML = ICONS.download;
    meta.append(dl);
  } else {
    body.append(h("div", { class: "note" }, "This clip's audio was cleared to save space. You can regenerate it."));
  }
  const act = (icon, title, fn) => { const b = h("button", { class: "act", title, "aria-label": title, onclick: (e) => fn(e.currentTarget) }); b.innerHTML = icon; return b; };
  meta.append(
    act(ICONS.redo, "Generate again", () => synthesize(item.text)),
    act(ICONS.copy, "Copy text", () => navigator.clipboard?.writeText(item.text).then(() => toast("Text copied")).catch(() => {})),
    act(ICONS.trash, "Delete", (b) => confirmTap(b, "Delete?", () => removeItem(item.id))));
  body.append(meta);
  return el;
}

async function removeItem(id) {
  const it = state.items.get(id);
  it?.aiEl.player?.audio.pause();
  it?.userEl.remove(); it?.aiEl.remove();
  state.items.delete(id);
  state.history = state.history.filter((x) => x.id !== id);
  await dbDel(id);
  setHero();
}

function pruneOld() {
  const sorted = [...state.history].sort((a, b) => b.timestamp - a.timestamp);
  sorted.slice(KEEP_AUDIO).forEach((it) => {
    if (!it.audioBlob) return;
    it.audioBlob = null; it.audioPurged = true;
    dbPut(it);
    const ui = state.items.get(it.id);
    if (ui) { const nb = resultBubble(it); ui.aiEl.replaceWith(nb); ui.aiEl = nb; }
  });
}

/* ───────────────────────── chats + sidebar ───────────────────────── */
const mobileNav = matchMedia("(max-width: 720px)");
function setSide(open, { save = true } = {}) {
  $("shell").classList.toggle("side-open", open);
  $("sidebar").inert = mobileNav.matches && !open;   // on desktop the collapsed rail stays usable
  $("side-btn").setAttribute("aria-expanded", open);
  if (save && !mobileNav.matches) store.set("side", open);
}
const closeSideOnPhone = () => { if (mobileNav.matches) setSide(false, { save: false }); };
const initSide = () => {
  const sb = $("sidebar");
  sb.style.transition = "none";   // no slide animation on first paint
  setSide(mobileNav.matches ? false : store.get("side", true), { save: false });
  requestAnimationFrame(() => requestAnimationFrame(() => { sb.style.transition = ""; }));
};
mobileNav.addEventListener("change", initSide);
$("side-btn").onclick = () => setSide(!$("shell").classList.contains("side-open"));
$("side-close").onclick = () => setSide(false);
$("rail-logo").onclick = () => setSide(true);
$("rail-chats").onclick = () => setSide(true);
$("side-settings").onclick = () => { closeSideOnPhone(); setMenu("settings"); };
$("side-scrim").onclick = () => setSide(false, { save: false });

const chatItems = () => state.history.filter((i) => i.chatId === state.chatId).sort((a, b) => a.timestamp - b.timestamp);

function renderThread() {
  for (const it of state.items.values()) it.aiEl?.player?.audio.pause();
  inner().querySelectorAll(".msg-user, .msg-ai").forEach((e) => e.remove());
  state.items.clear();
  if (state.chatId) {
    for (const it of chatItems()) {
      const userEl = userBubble(it.text), aiEl = resultBubble(it);
      // Saved messages appear as they are: no fade-in. Safari can leave a fade that starts while the page is still hidden stuck at invisible.
      userEl.style.animation = aiEl.style.animation = "none";
      inner().append(userEl, aiEl);
      state.items.set(it.id, { userEl, aiEl });
    }
  }
  setHero();
  $("thread").scrollTop = 0;
  if (state.items.size) scrollDown();
}

function renderSidebar() {
  const list = $("chat-list");
  list.replaceChildren();
  const chats = [...state.chats].sort((a, b) => b.updated - a.updated);
  if (!chats.length) { list.append(h("div", { class: "chat-empty" }, "Your chats will show up here. Each one keeps its own clips.")); return; }
  for (const c of chats) {
    const more = h("button", { class: "more", title: "Chat options", "aria-label": `Options for ${c.title}`, "aria-haspopup": "menu" });
    more.innerHTML = ICONS.more;
    more.onclick = (e) => { e.stopPropagation(); chatMenu(c, row, more); };
    const row = h("div", { class: "chat-row" + (c.id === state.chatId ? " active" : ""), role: "button", tabindex: "0", "aria-current": c.id === state.chatId ? "true" : null,
      onclick: () => { if (Date.now() - held < 700) return; openChat(c.id); }, ondblclick: () => renameChat(c.id, row),
      oncontextmenu: (e) => { e.preventDefault(); chatMenu(c, row, row, e); },
      onkeydown: (e) => { if (e.target !== row) return; if (e.key === "Enter" || e.key === " ") { e.preventDefault(); openChat(c.id); } else if (e.key === "F2") renameChat(c.id, row); else if (e.key === "ContextMenu") { e.preventDefault(); chatMenu(c, row, more); } } },
      h("span", { class: "t" }, c.title), more);
    // Press and hold (touch) opens the same options menu as right-click.
    let timer = 0, sx = 0, sy = 0;
    const cancel = () => { clearTimeout(timer); timer = 0; };
    row.addEventListener("touchstart", (e) => { const t = e.touches[0]; sx = t.clientX; sy = t.clientY; cancel(); timer = setTimeout(() => { held = Date.now(); navigator.vibrate?.(8); chatMenu(c, row, row, t); }, 450); }, { passive: true });
    row.addEventListener("touchmove", (e) => { const t = e.touches[0]; if (Math.hypot(t.clientX - sx, t.clientY - sy) > 8) cancel(); }, { passive: true });
    row.addEventListener("touchend", cancel); row.addEventListener("touchcancel", cancel);
    list.append(row);
  }
}

let held = 0;
/** Small options menu for a chat (Rename, Delete), opened by press-and-hold, right-click or the ⋯ button. */
function chatMenu(c, row, anchor, pt) {
  document.querySelector(".chat-menu")?.remove();
  const menu = h("div", { class: "chat-menu", role: "menu" });
  const close = () => { menu.remove(); document.removeEventListener("pointerdown", away, true); document.removeEventListener("keydown", esc, true); };
  const away = (e) => { if (!menu.contains(e.target)) close(); };
  const esc = (e) => { if (e.key === "Escape") close(); };
  const ren = h("button", { role: "menuitem", onclick: () => { close(); renameChat(c.id, row); } }); ren.innerHTML = ICONS.edit; ren.append(h("span", {}, "Rename"));
  const del = h("button", { role: "menuitem", class: "danger" }); del.innerHTML = ICONS.trash; del.append(h("span", {}, "Delete"));
  del.onclick = () => confirmTap(del, "Tap again to delete", async () => { close(); await deleteChat(c.id); });
  menu.append(ren, del);
  document.body.append(menu);
  const r = anchor.getBoundingClientRect(), w = menu.offsetWidth, hgt = menu.offsetHeight;
  const x = pt ? pt.clientX : r.right - w, y = pt ? pt.clientY + 6 : r.bottom + 4;
  menu.style.left = `${Math.max(8, Math.min(x, innerWidth - w - 8))}px`;
  menu.style.top = `${Math.max(8, Math.min(y, innerHeight - hgt - 8))}px`;
  setTimeout(() => { document.addEventListener("pointerdown", away, true); document.addEventListener("keydown", esc, true); }, 0);
  ren.focus();
}

/** Rename in place: Enter or clicking away saves, Escape cancels. */
function renameChat(id, row) {
  const c = state.chats.find((x) => x.id === id);
  if (!c || row.querySelector(".chat-edit")) return;
  const field = h("input", { class: "chat-edit", type: "text", maxlength: "60", value: c.title, "aria-label": "Chat name" });
  let done = false;
  const finish = (save) => {
    if (done) return; done = true;
    const name = field.value.trim();
    if (save && name && name !== c.title) { c.title = name; chatPut(c); }
    renderSidebar();
  };
  field.onclick = (e) => e.stopPropagation();
  field.ondblclick = (e) => e.stopPropagation();
  field.onkeydown = (e) => { e.stopPropagation(); if (e.key === "Enter") finish(true); else if (e.key === "Escape") finish(false); };
  field.onblur = () => finish(true);
  row.querySelector(".t").replaceWith(field);
  field.focus(); field.select();
}

function openChat(id) {
  if (state.busy) return toast("Please wait for the current speech to finish.");
  if (id !== state.chatId) { state.chatId = id; store.set("chat", id); renderThread(); renderSidebar(); }
  closeSideOnPhone();
}

function newChat() {
  if (state.busy) return toast("Please wait for the current speech to finish.");
  if (state.chatId !== null) { state.chatId = null; store.set("chat", null); renderThread(); renderSidebar(); }
  closeSideOnPhone();
  if (!mobileNav.matches) $("input").focus();
}
$("new-chat").onclick = newChat;

async function deleteChat(id) {
  if (state.busy && id === state.chatId) return toast("Please wait for the current speech to finish.");
  const gone = state.history.filter((i) => i.chatId === id);
  state.history = state.history.filter((i) => i.chatId !== id);
  state.chats = state.chats.filter((c) => c.id !== id);
  if (id === state.chatId) { state.chatId = null; store.set("chat", null); renderThread(); }
  renderSidebar();
  await Promise.all([chatDel(id), ...gone.map((i) => dbDel(i.id))]);
  refreshStorage();
}

/* ───────────────────────── synthesis ───────────────────────── */
async function synthesize(rawText) {
  const text = (rawText ?? $("input").value).trim();
  if (!text || state.busy) return;
  if (state.status.kind !== "ready") return toast(model() ? "Wait for the model to finish starting." : "Download a voice model first (top left).");
  await refreshStorage();
  if (storage.locked) return toast("Storage is full. Free some space (tap the ring at the top) to keep generating.", 5000);
  const m = model(), eng = engine();
  // A brand-new chat only exists once its first clip succeeds, so failed attempts leave no empty chats behind.
  let chat = state.chats.find((c) => c.id === state.chatId);
  const fresh = !chat;
  if (fresh) chat = { id: Date.now().toString(36), title: text.length > 38 ? `${text.slice(0, 38).trim()}…` : text, created: Date.now(), updated: Date.now() };
  state.busy = true;
  inflight.set(m.id);
  updateChips();

  const userEl = userBubble(text);
  const pending = pendingBubble(m);
  inner().append(userEl, pending);
  state.items.set("pending", { userEl, aiEl: pending });
  setHero();
  if (rawText == null) { $("input").value = ""; autosize(); }
  scrollDown();

  const t0 = performance.now();
  try {
    const extras = {};
    for (const ex of m.extras) extras[ex.id] = extraValue(m, ex);
    const spoken = await eng.speak(text, { voice: state.voice, speed: state.speed, extras }, (p) => pending.update(p));
    const sampleRate = spoken.sampleRate;
    const samples = trimSilence(spoken.samples, sampleRate);
    if (!samples.length) throw new Error("The model returned silence for that text.");
    let peak = 0;
    for (let i = 0; i < samples.length; i += 17) peak = Math.max(peak, Math.abs(samples[i]));
    if (!(peak > 0.0005)) throw new Error("The model produced silence for that text. Try different wording.");

    const id = Date.now().toString();
    const voiceName = state.voices.find((v) => v.id === state.voice)?.name || "";
    const item = {
      id, chatId: chat.id, text, modelId: m.id, modelName: m.short, voice: voiceName, speed: state.speed.toFixed(2), timestamp: Date.now(),
      audioBlob: encodeWav(samples, sampleRate), peaks: peaksFromFloat(samples), peaksV: PEAKS_V, duration: samples.length / sampleRate,
      genMs: Math.round(performance.now() - t0), sampleRate,
    };
    const bubble = resultBubble(item);
    state.items.delete("pending");
    pending.replaceWith(bubble);
    state.items.set(id, { userEl, aiEl: bubble });
    state.history.push(item);
    chat.updated = Date.now();
    if (fresh) { state.chats.push(chat); state.chatId = chat.id; store.set("chat", chat.id); }
    renderSidebar();
    chatPut(chat);
    await dbPut(item);
    pruneOld();
    scrollDown();
    if (store.get("autoplay", true)) bubble.player?.audio.play().catch(() => {});
  } catch (err) {
    console.error(err);
    state.items.delete("pending");
    pending.replaceWith(aiShell(m, h("div", { class: "note err" }, friendly(err))));
    userEl.dataset.failed = "1";
    if (rawText == null && !$("input").value) { $("input").value = text; autosize(); }
    scrollDown();
  } finally {
    inflight.clear();
    state.busy = false;
    refreshStorage();
    updateChips();
  }
}


/* ───────────────────────── composer ───────────────────────── */
const input = $("input");
function autosize() {
  input.style.height = "auto";
  input.style.height = Math.min(200, input.scrollHeight) + "px";
  const n = input.value.length;
  $("counter").textContent = n > 0 ? `${n} / 2000` : "";
}
input.addEventListener("input", () => { autosize(); updateChips(); });
input.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey && !e.isComposing && !matchMedia("(pointer: coarse)").matches) { e.preventDefault(); synthesize(); }
});
$("send").onclick = () => synthesize();

/* ───────────────────────── boot ───────────────────────── */
async function boot() {
  const hour = new Date().getHours();
  setGreeting();
  buildSuggestions();

  // Which models are already on this device?
  const saved$ = Promise.all([dbAll(), chatAll()]);   // read the saved chats while the installed-model checks run
  await Promise.all(MODELS.map(async (m) => state.installed.set(m.id, await getEngine(m.id).isInstalled().catch(() => false))));

  // Phones can't run the desktop-only models; drop any half-downloaded files an earlier build left behind.
  for (const m of MODELS) if (tooBig(m)) getEngine(m.id).uninstall().catch(() => {});
  let saved = store.get("model", null);
  const crashed = inflight.get();
  if (crashed && getModel(crashed)) {
    inflight.clear();
    const n = (store.get(`crashes.${crashed}`, 0) || 0) + 1;
    store.set(`crashes.${crashed}`, n);
    // Only fall back to a lighter model the user already has; never push them into a fresh download.
    const alt = ["kitten-nano", "kitten-micro", "kitten-mini", "kokoro"].find((id) => id !== crashed && state.installed.get(id));
    if (alt) {
      saved = alt;
      store.set("model", alt);
      setTimeout(() => toast(`The page restarted while ${getModel(crashed).short} was starting, likely out of memory. Switched to ${getModel(alt).short}.`, 7000), 800);
    } else {
      state.holdAutoload = crashed;   // don't start it again by itself: that is what caused the restart loop
    }
  }
  const first = state.installed.get(saved) ? saved : MODELS.find((m) => state.installed.get(m.id))?.id || null;
  // Start the model in the background: showing the saved conversation must never wait for (or fail with) the engine.
  let starting = null;
  if (first) starting = selectModel(first, { initial: true }).catch((err) => console.error("Model start failed:", err));
  else { state.modelId = null; setStatus({ kind: "nomodel" }); }

  const [all, chats] = await saved$;
  const hist = all.sort((a, b) => a.timestamp - b.timestamp);
  state.history = hist;
  state.chats = chats;
  // Clips saved before chats existed move into one chat so nothing is lost.
  const orphans = hist.filter((it) => !it.chatId || !state.chats.some((c) => c.id === it.chatId));
  if (orphans.length) {
    const legacy = { id: "earlier", title: "Earlier clips", created: orphans[0].timestamp, updated: orphans[orphans.length - 1].timestamp };
    if (!state.chats.some((c) => c.id === legacy.id)) { state.chats.push(legacy); chatPut(legacy); }
    for (const it of orphans) { it.chatId = legacy.id; dbPut(it); }
  }
  for (const it of hist) if (it.peaksV !== PEAKS_V) delete it.peaks;   // only clips saved with an older bar scaling are redrawn (once)
  const lastChat = store.get("chat", null);
  state.chatId = state.chats.some((c) => c.id === lastChat) ? lastChat : null;
  initSide();
  renderSidebar();
  renderThread();
  autosize();
  refreshStorage();
  document.body.classList.add("ready");
  await starting;
}

setTimeout(() => document.body.classList.add("ready"), 4000);   // never leave the page blank if boot stalls
window.addEventListener("unhandledrejection", (e) => console.error("Unhandled:", e.reason));
boot();

/* Offline shell: the service worker keeps the last good copy of the app and refreshes it whenever we're online. */
if ("serviceWorker" in navigator && location.protocol !== "file:") {
  navigator.serviceWorker.register("sw.js").then(async () => {
    const reg = await navigator.serviceWorker.ready;
    const sendPrune = () => {
      if (!navigator.onLine || !reg.active) return;
      const urls = performance.getEntriesByType("resource").map((r) => r.name).concat(location.href);
      reg.active.postMessage({ type: "prune", urls });
    };
    if (document.readyState === "complete") setTimeout(sendPrune, 3000);
    else addEventListener("load", () => setTimeout(sendPrune, 3000));
  }).catch(() => {});
}

/* Connection state as a quiet icon in the top bar (Wi-Fi with a tick, or with a cross), instead of pop-ups. */
const NET_ON = "M2.01 9.51A12 12 0 0 1 18.99 9.51M4.84 12.34A8 8 0 0 1 16.16 12.34M7.67 15.17A4 4 0 0 1 13.33 15.17M10.5 18h.01M15.6 17.4l2.1 2.1 4.3-4.3";
const NET_OFF = "M2.01 9.51A12 12 0 0 1 18.99 9.51M4.84 12.34A8 8 0 0 1 16.16 12.34M7.67 15.17A4 4 0 0 1 13.33 15.17M10.5 18h.01M17.1 15.4l4 4M21.1 15.4l-4 4";
function paintNet() {
  const on = navigator.onLine, label = on ? "Connected to the internet" : "No internet connection. Downloaded models still work.";
  $("net-path").setAttribute("d", on ? NET_ON : NET_OFF);
  $("net").title = label;
  $("net").setAttribute("aria-label", label);
}
addEventListener("online", paintNet);
addEventListener("offline", paintNet);
paintNet();
