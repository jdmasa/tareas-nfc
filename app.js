"use strict";

const SETTINGS_KEY = "tareas-nfc.settings.v1";
const DEMO_CARD_KEY = "tareas-nfc.demo-card.v1";
// Marca de un solo uso (sessionStorage) que deja el botón «Forzar
// actualización»: al recargar, el catálogo de tareas.json se sincroniza con
// el guardado en este móvil conservando por delante los items personalizados
// que no estén en el catálogo (y el PIN), en vez de ignorarlo.
const FORCE_CATALOG_KEY = "tareas-nfc.force-catalog.v1";
const HISTORY_LIMIT = 5;

const DEFAULT_SETTINGS = {
  pinHash: null, // null = PIN inicial 1234
  tasks: [
    { id: "t1", icon: "🗑️", name: "Tirar la basura", points: 5 },
    { id: "t2", icon: "🧽", name: "Limpiar el polvo", points: 5 },
    { id: "t3", icon: "🧹", name: "Barrer", points: 5 },
    { id: "t4", icon: "🏠", name: "Casa ordenada", points: 5 },
    { id: "t5", icon: "👚", name: "Ropa doblada", points: 5 },
    { id: "t6", icon: "🛏️", name: "Hacer la cama", points: 1 },
  ],
  penalties: [
    { id: "p1", icon: "😠", name: "Mala educación", points: -1 },
  ],
  rewards: [
    { id: "r1", icon: "🎁", name: "Juguete caro", points: 400 },
  ],
};

const ACHIEVEMENTS = [
  { icon: "🌱", label: "Primera tarea", done: (s) => s.tasks >= 1 },
  { icon: "⭐", label: "50 puntos totales", done: (s) => s.total >= 50 },
  { icon: "🔥", label: "10 tareas", done: (s) => s.tasks >= 10 },
  { icon: "💯", label: "100 puntos totales", done: (s) => s.total >= 100 },
  { icon: "🎁", label: "Primer premio", done: (s) => s.rewards >= 1 },
  { icon: "🏆", label: "250 puntos totales", done: (s) => s.total >= 250 },
  { icon: "👑", label: "25 tareas", done: (s) => s.tasks >= 25 },
  { icon: "💎", label: "500 puntos totales", done: (s) => s.total >= 500 },
];

const NFC_SUPPORTED = "NDEFReader" in window && window.isSecureContext;
const $ = (id) => document.getElementById(id);
const clone = (obj) => JSON.parse(JSON.stringify(obj));
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

let settings = loadSettings();
const HAD_SAVED_SETTINGS = (() => {
  try { return !!localStorage.getItem(SETTINGS_KEY); } catch { return false; }
})();
// Catálogo (tareas/premios) por defecto: primero el del código; si hay un
// tareas.json en el servidor, ese pasa a ser la base (ver loadExternalCatalog).
let catalogDefaults = { tasks: clone(DEFAULT_SETTINGS.tasks), penalties: clone(DEFAULT_SETTINGS.penalties), rewards: clone(DEFAULT_SETTINGS.rewards) };
let currentCard = null;
let cardSignature = null; // firma (base64url) del token leído de la tarjeta actual
let cardSigningInput = null; // "v1.cabecera.payload" sobre el que se calculó la firma
let cardVerifiedStatus = null; // valid | invalid | unverified | legacy
let signingKey = null; // CryptoKey HMAC derivada del PIN al desbloquear (solo en memoria)
let unlocked = false;
let busy = false;
let toastTimer = null;

function loadSettings() {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return clone(DEFAULT_SETTINGS);
    const parsed = JSON.parse(raw);
    return {
      pinHash: parsed.pinHash ?? null,
      tasks: Array.isArray(parsed.tasks) && parsed.tasks.length ? parsed.tasks : clone(DEFAULT_SETTINGS.tasks),
      penalties: Array.isArray(parsed.penalties) ? parsed.penalties : clone(DEFAULT_SETTINGS.penalties),
      rewards: Array.isArray(parsed.rewards) && parsed.rewards.length ? parsed.rewards : clone(DEFAULT_SETTINGS.rewards),
    };
  } catch {
    return clone(DEFAULT_SETTINGS);
  }
}

function saveSettings() {
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
}

function sanitizeCatalog(data) {
  const src = (data && data.settings) || data;
  if (!src || !Array.isArray(src.tasks) || !Array.isArray(src.rewards)) return null;
  const clean = (items, negative = false) => items.map((item) => {
    const raw = Math.floor(Number(item?.points) || 0);
    return {
      id: String(item?.id || uid()),
      icon: String(item?.icon || "⭐").slice(0, 8),
      name: String(item?.name || "").trim().slice(0, 40),
      // Las penalizaciones se guardan siempre negativas (se admite dar el valor en positivo).
      points: negative ? -Math.abs(raw) : raw,
    };
  }).filter((item) => item.name && (negative
    ? item.points < 0 && item.points >= -9999
    : item.points > 0 && item.points <= 9999));
  const tasks = clean(src.tasks);
  const rewards = clean(src.rewards);
  const penalties = Array.isArray(src.penalties) ? clean(src.penalties, true) : clone(DEFAULT_SETTINGS.penalties);
  return tasks.length && rewards.length ? { tasks, penalties, rewards } : null;
}

// Items personalizados de este móvil sobre el catálogo nuevo: los que tenía
// guardados y cuyo nombre no está en el catálogo (se comparan sin distinción
// de mayúsculas; un item del catálogo retocado a mano conserva su nombre, así
// que manda la versión del archivo). Van por delante, en su orden guardado y
// sin duplicados por nombre.
function mergedWithCustoms(savedItems, catalogItems) {
  const catalogNames = new Set(catalogItems.map((item) => item.name.trim().toLowerCase()));
  const seen = new Set();
  const customs = [];
  for (const item of Array.isArray(savedItems) ? savedItems : []) {
    const key = String(item?.name || "").trim().toLowerCase();
    if (!key || catalogNames.has(key) || seen.has(key)) continue;
    seen.add(key);
    customs.push(clone(item));
  }
  return [...customs, ...clone(catalogItems)];
}

// Lee tareas.json (raíz del repo, editable a mano o desde GitHub).
// Precedencia: si este móvil ya guardó ajustes a mano, mandan esos; si no,
// el catálogo del archivo. Excepción: tras «Forzar actualización» (marca en
// sessionStorage) el catálogo del archivo se sincroniza con el guardado
// conservando por delante los items personalizados (ver mergedWithCustoms) y
// el resultado queda guardado. Sin conexión/red, quedan los valores del código.
async function loadExternalCatalog() {
  let forceCatalog = false;
  try { forceCatalog = sessionStorage.getItem(FORCE_CATALOG_KEY) === "1"; } catch { /* sin sessionStorage no hay forzado */ }
  try {
    const res = await fetch("./tareas.json", { cache: "no-store" });
    if (!res.ok) return;
    const catalog = sanitizeCatalog(await res.json());
    if (!catalog) return;
    catalogDefaults = catalog;
    if (forceCatalog) {
      settings.tasks = HAD_SAVED_SETTINGS ? mergedWithCustoms(settings.tasks, catalog.tasks) : clone(catalog.tasks);
      settings.penalties = HAD_SAVED_SETTINGS ? mergedWithCustoms(settings.penalties, catalog.penalties) : clone(catalog.penalties);
      settings.rewards = HAD_SAVED_SETTINGS ? mergedWithCustoms(settings.rewards, catalog.rewards) : clone(catalog.rewards);
      // Se guarda el resultado (el PIN de settings se conserva) y se consume
      // la marca; si la descarga falla, la marca queda para reintentar tras recargar.
      saveSettings();
      try { sessionStorage.removeItem(FORCE_CATALOG_KEY); } catch { /* nada */ }
    } else if (!HAD_SAVED_SETTINGS) {
      settings.tasks = clone(catalog.tasks);
      settings.penalties = clone(catalog.penalties);
      settings.rewards = clone(catalog.rewards);
    }
  } catch {
    /* sin archivo o sin red: se usan los valores por defecto del código */
  }
}

function hashPin(pin) {
  const s = "tareas-nfc:" + pin;
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) >>> 0;
  return h.toString(16);
}

function pinIsCorrect(pin) {
  return hashPin(pin) === (settings.pinHash ?? hashPin("1234"));
}

function toast(message, isError = false) {
  const el = $("toast");
  el.textContent = message;
  el.classList.toggle("error", isError);
  el.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove("show"), 3800);
}

function celebrate() {
  const el = $("celebration");
  el.textContent = "🎉⭐🎊";
  el.classList.remove("go");
  void el.offsetWidth;
  el.classList.add("go");
  setTimeout(() => el.classList.remove("go"), 1000);
}

function requireUnlocked() {
  if (unlocked) return true;
  toast("🔐 Desbloquea el control parental primero (PIN inicial: 1234).", true);
  $("pinInput").focus();
  $("pinInput").scrollIntoView({ behavior: "smooth", block: "center" });
  return false;
}

function normalizeCard(raw) {
  if (!raw || raw.app !== "tareas-nfc") throw new Error("Esta tarjeta no es de Tareas NFC.");
  return {
    app: "tareas-nfc",
    v: 1,
    name: String(raw.name || "Sin nombre").slice(0, 24),
    avatar: String(raw.avatar || "⭐"),
    points: Math.max(0, Math.floor(Number(raw.points) || 0)),
    total: Math.max(0, Math.floor(Number(raw.total) || 0)),
    tasks: Math.max(0, Math.floor(Number(raw.tasks) || 0)),
    rewards: Math.max(0, Math.floor(Number(raw.rewards) || 0)),
    seq: Math.max(0, Math.floor(Number(raw.seq) || 0)),
    history: Array.isArray(raw.history) ? raw.history.slice(-HISTORY_LIMIT) : [],
  };
}

function newCardState(name, avatar) {
  return normalizeCard({ app: "tareas-nfc", v: 1, name, avatar, points: 0, total: 0, tasks: 0, rewards: 0, seq: 0, history: [] });
}

function payloadBytes(state) {
  return new TextEncoder().encode(JSON.stringify(state)).length;
}

// URL de la propia app que se escribe como primer registro NDEF (URI).
// Al pasar la tarjeta con la web cerrada, Android abre esta dirección en vez de
// mostrar el JSON. El JSON de puntos sigue viajando en el segundo registro (texto).
function appCardUrl() {
  try {
    const u = new URL("./index.html", window.location.href);
    u.searchParams.set("origen", "tarjeta");
    return u.href;
  } catch {
    return window.location.href;
  }
}

function cardDataBytes(state) {
  // Aproximación: token firmado (payload en base64url ≈ +33 % + firma/cabecera)
  // + URL sin comprimir + cabeceras NDEF.
  return Math.ceil(payloadBytes(state) * 4 / 3) + 90 + appCardUrl().length + 16;
}

// ---------- Token firmado de la tarjeta (formato tipo JWT) ----------
// v1.<cabecera>.<payload>.<firma> — HMAC-SHA256 con clave derivada del PIN
// (PBKDF2). El payload sigue siendo el JSON del estado: esto da integridad
// frente a ediciones casuales con otra app NFC, no confidencialidad. Con un
// PIN corto un atacante paciente podría fuerza-brutarlo: compromiso aceptado.

function b64urlEncode(bytes) {
  let bin = "";
  bytes.forEach((b) => { bin += String.fromCharCode(b); });
  return btoa(bin).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

function b64urlDecode(str) {
  const b64 = str.replaceAll("-", "+").replaceAll("_", "/");
  const padded = b64 + "=".repeat((4 - (b64.length % 4)) % 4);
  const bin = atob(padded);
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

async function deriveSigningKey(pin) {
  if (!crypto?.subtle) return null;
  const enc = new TextEncoder();
  const base = await crypto.subtle.importKey("raw", enc.encode(pin), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", salt: enc.encode("tareas-nfc:puntos:v1"), iterations: 100000, hash: "SHA-256" },
    base, { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
}

async function signCardState(state) {
  const enc = new TextEncoder();
  const header = b64urlEncode(enc.encode(JSON.stringify({ alg: "HS256", typ: "TC1" })));
  const payload = b64urlEncode(enc.encode(JSON.stringify(state)));
  const signingInput = "v1." + header + "." + payload;
  const sig = await crypto.subtle.sign("HMAC", signingKey, enc.encode(signingInput));
  return { token: signingInput + "." + b64urlEncode(new Uint8Array(sig)), signature: b64urlEncode(new Uint8Array(sig)), signingInput };
}

function parseCardText(text) {
  const t = String(text).trim();
  if (t.startsWith("v1.")) {
    const parts = t.split(".");
    if (parts.length !== 4) throw new Error("Token de tarjeta no válido.");
    const state = normalizeCard(JSON.parse(new TextDecoder().decode(b64urlDecode(parts[2]))));
    return { state, signature: parts[3], signingInput: parts.slice(0, 3).join(".") };
  }
  const start = t.indexOf("{");
  if (start < 0) throw new Error("No he encontrado los datos de Tareas NFC en esta tarjeta.");
  return { state: normalizeCard(JSON.parse(t.slice(start))), signature: null, signingInput: null };
}

async function verifyCurrentCard() {
  if (!currentCard) { cardVerifiedStatus = null; return; }
  if (!cardSignature) { cardVerifiedStatus = "legacy"; renderCard(); return; }
  if (!signingKey) { cardVerifiedStatus = "unverified"; renderCard(); return; }
  try {
    const valid = await crypto.subtle.verify(
      "HMAC", signingKey, b64urlDecode(cardSignature), new TextEncoder().encode(cardSigningInput));
    cardVerifiedStatus = valid ? "valid" : "invalid";
  } catch {
    cardVerifiedStatus = "invalid";
  }
  renderCard();
}

function setCardSignature(signed) {
  if (signed) {
    cardSignature = signed.signature;
    cardSigningInput = signed.signingInput;
    cardVerifiedStatus = "valid";
  } else {
    cardSignature = null;
    cardSigningInput = null;
    cardVerifiedStatus = "legacy";
  }
}

// ---------- Lectura / escritura NFC (con modo demo si no hay Web NFC) ----------

function parseCardFromEvent(event) {
  const records = event.message?.records || [];
  for (const record of records) {
    try {
      const text = new TextDecoder().decode(record.data);
      if (text.includes("v1.") || text.includes("{")) return parseCardText(text);
    } catch {
      /* probar el siguiente registro */
    }
  }
  throw new Error("No he encontrado los datos de Tareas NFC en esta tarjeta.");
}

async function readCard() {
  if (!NFC_SUPPORTED) {
    const raw = localStorage.getItem(DEMO_CARD_KEY);
    if (!raw) throw new Error("Modo demo: primero crea una tarjeta demo abajo.");
    return parseCardText(raw);
  }
  const ndef = new NDEFReader();
  const controller = new AbortController();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      controller.abort();
      reject(new Error("Tiempo agotado sin leer ninguna tarjeta. Inténtalo otra vez."));
    }, 60000);
    ndef.addEventListener("reading", (event) => {
      clearTimeout(timer);
      controller.abort();
      try { resolve(parseCardFromEvent(event)); } catch (e) { reject(e); }
    }, { once: true });
    ndef.addEventListener("readingerror", () => {
      clearTimeout(timer);
      reject(new Error("No he podido leer la tarjeta. Acerca bien el móvil a la tarjeta."));
    }, { once: true });
    ndef.scan({ signal: controller.signal }).catch((e) => { clearTimeout(timer); reject(e); });
  });
}

async function writeCard(state) {
  const bytes = cardDataBytes(state);
  if (bytes > 640) throw new Error("Los datos ocupan " + bytes + " bytes: demasiados para la tarjeta. Reduce el historial.");
  if (!NFC_SUPPORTED) {
    // Modo demo (sin NFC): se guarda el JSON tal cual en el navegador.
    localStorage.setItem(DEMO_CARD_KEY, JSON.stringify(state));
    return null;
  }
  if (!signingKey) throw new Error("Desbloquea el control parental para firmar la tarjeta.");
  const signed = await signCardState(state);
  const ndef = new NDEFReader();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 60000);
  try {
    await ndef.write({
      records: [
        { recordType: "url", data: appCardUrl() },
        { recordType: "text", data: signed.token },
      ],
    }, { signal: controller.signal });
    return signed;
  } catch (e) {
    if (e.name === "AbortError") throw new Error("Tiempo agotado esperando la tarjeta. No se ha guardado nada.");
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

// ---------- Lógica de movimientos ----------

function applyAction(state, action) {
  const next = clone(state);
  if (action.type === "task") {
    next.points += action.points;
    next.total += action.points;
    next.tasks += 1;
    next.history.push({ d: action.points, r: action.name, k: "task" });
  } else if (action.type === "reward") {
    if (next.points < action.points) throw new Error("No hay puntos suficientes para ese premio.");
    next.points -= action.points;
    next.rewards += 1;
    next.history.push({ d: -action.points, r: action.name, k: "reward" });
  } else if (action.type === "penalty") {
    // Resta hasta dejar el saldo en 0 (nunca negativo); en el historial va lo realmente restado,
    // para que «Deshacer» reponga exactamente eso.
    const deduction = Math.min(next.points, Math.abs(Math.floor(Number(action.points) || 0)));
    if (!deduction) throw new Error("No hay puntos que restar.");
    next.points -= deduction;
    next.history.push({ d: -deduction, r: action.name, k: "penalty" });
  } else if (action.type === "manual") {
    if (action.delta < 0 && next.points < -action.delta) throw new Error("No hay puntos suficientes para restar eso.");
    next.points += action.delta;
    next.history.push({ d: action.delta, r: action.name || "Ajuste", k: "manual" });
  } else if (action.type === "undo") {
    const last = next.history[next.history.length - 1];
    if (!last) throw new Error("No hay movimientos que deshacer.");
    next.points -= last.d;
    if (last.k === "task") {
      next.total = Math.max(0, next.total - last.d);
      next.tasks = Math.max(0, next.tasks - 1);
    } else if (last.k === "reward") {
      next.rewards = Math.max(0, next.rewards - 1);
    }
    next.points = Math.max(0, next.points);
    next.history.pop();
  }
  next.seq += 1;
  next.history = next.history.slice(-HISTORY_LIMIT);
  return next;
}

async function performAction(action, prompt) {
  if (!currentCard) { toast("📶 Primero lee una tarjeta.", true); return; }
  if (!requireUnlocked()) return;
  if (cardVerifiedStatus === "invalid") {
    toast("🚨 La firma de esta tarjeta no coincide: parece manipulada. No sigo escribiendo en ella.", true);
    return;
  }
  if (busy) return;
  let next;
  try {
    next = applyAction(currentCard, action);
  } catch (e) {
    toast(e.message, true);
    return;
  }
  busy = true;
  renderActions();
  toast(prompt || "📶 Acerca la tarjeta otra vez para guardar…");
  try {
    const signed = await writeCard(next);
    const gained = next.points > currentCard.points;
    currentCard = next;
    setCardSignature(signed);
    renderCard();
    toast("✅ Guardado en la tarjeta: " + next.points + " puntos.");
    if (gained) celebrate();
  } catch (e) {
    toast("❌ No se ha guardado nada: " + e.message, true);
  } finally {
    busy = false;
    renderActions();
  }
}

// ---------- Render ----------

function renderCard() {
  const hasCard = !!currentCard;
  $("cardEmpty").hidden = hasCard;
  $("cardView").hidden = !hasCard;
  // Toggle: sin tarjeta se muestra «Leer tarjeta»; con tarjeta, una ✕ para cerrarla.
  $("readBtn").hidden = hasCard;
  $("closeCardBtn").hidden = !hasCard;
  if (!hasCard) return;
  $("childAvatar").textContent = currentCard.avatar;
  $("childName").textContent = currentCard.name;
  $("childMeta").textContent =
    currentCard.tasks + " tareas · " + currentCard.total + " puntos ganados · " + currentCard.rewards + " premios";
  $("pointsValue").textContent = currentCard.points;

  $("achievements").innerHTML = ACHIEVEMENTS.map((a) => {
    const done = a.done(currentCard);
    return '<span class="badge' + (done ? "" : " locked") + '">' + (done ? a.icon : "🔒") + " " + a.label + "</span>";
  }).join("");

  const nextGoal = ACHIEVEMENTS.find((a) => !a.done(currentCard));
  $("nextGoal").textContent = nextGoal
    ? "🎯 Siguiente logro: " + nextGoal.icon + " " + nextGoal.label
    : "🏆 ¡Todos los logros conseguidos!";

  const sigEl = $("signatureStatus");
  const sigInfo = {
    valid: ["🛡️ Tarjeta verificada", "ok"],
    invalid: ["🚨 Firma no válida — tarjeta no fiable", "bad"],
    unverified: ["🔐 Tarjeta firmada sin verificar", "warn"],
    legacy: ["Tarjeta antigua sin firma", "warn"],
  }[cardVerifiedStatus];
  if (sigInfo) {
    sigEl.textContent = sigInfo[0];
    sigEl.className = "signature-status " + sigInfo[1];
    sigEl.hidden = false;
  } else {
    sigEl.hidden = true;
  }

  const list = $("historyList");
  if (!currentCard.history.length) {
    list.innerHTML = '<li><span>Sin movimientos todavía</span><span>—</span></li>';
  } else {
    list.innerHTML = clone(currentCard.history).reverse().map((h) => {
      const cls = h.d >= 0 ? "plus" : "minus";
      const sign = h.d >= 0 ? "+" : "−";
      return "<li><span>" + escapeHtml(h.r) + '</span><span class="' + cls + '">' + sign + Math.abs(h.d) + " ⭐</span></li>";
    }).join("");
  }
  $("payloadInfo").textContent = "Datos en la tarjeta: " + cardDataBytes(currentCard) + " bytes · secuencia " + currentCard.seq;
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

function renderActions() {
  const taskGrid = $("taskGrid");
  taskGrid.innerHTML = "";
  for (const task of settings.tasks) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "action-btn";
    btn.disabled = busy || !currentCard;
    btn.innerHTML = '<span class="icon">' + escapeHtml(task.icon) + "</span><span>" + escapeHtml(task.name) + '</span><span class="cost">+' + task.points + " ⭐</span>";
    btn.addEventListener("click", () =>
      performAction({ type: "task", name: task.name, points: task.points }, "📶 Acerca la tarjeta para guardar +" + task.points + " ⭐…"));
    taskGrid.appendChild(btn);
  }

  const penaltyGrid = $("penaltyGrid");
  penaltyGrid.innerHTML = "";
  const penalties = Array.isArray(settings.penalties) ? settings.penalties : [];
  if (!penalties.length) {
    penaltyGrid.innerHTML = '<span class="muted">Sin penalizaciones definidas.</span>';
  }
  for (const penalty of penalties) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "action-btn penalty-btn";
    btn.disabled = busy || !currentCard || currentCard.points <= 0;
    btn.innerHTML = '<span class="icon">' + escapeHtml(penalty.icon) + "</span><span>" + escapeHtml(penalty.name) + '</span><span class="cost">' + penalty.points + " ⭐</span>";
    btn.addEventListener("click", () =>
      performAction({ type: "penalty", name: penalty.name, points: penalty.points }, "📶 Acerca la tarjeta para guardar " + penalty.points + " ⭐…"));
    penaltyGrid.appendChild(btn);
  }

  const rewardGrid = $("rewardGrid");
  rewardGrid.innerHTML = "";
  for (const reward of settings.rewards) {
    const afford = currentCard && currentCard.points >= reward.points;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "action-btn reward-btn" + (currentCard && !afford ? " cant-afford" : "");
    btn.disabled = busy || !currentCard || !afford;
    btn.innerHTML = '<span class="icon">' + escapeHtml(reward.icon) + "</span><span>" + escapeHtml(reward.name) + '</span><span class="cost">' + reward.points + " ⭐</span>";
    btn.addEventListener("click", () =>
      performAction({ type: "reward", name: reward.name, points: reward.points }, "📶 Acerca la tarjeta para canjear…"));
    rewardGrid.appendChild(btn);
  }

  $("undoBtn").disabled = busy || !currentCard || !currentCard.history.length;
  const rewriteBtn = $("rewriteBtn");
  if (rewriteBtn) rewriteBtn.disabled = busy || !currentCard;
}

function editorRow(item, negative = false) {
  const row = document.createElement("div");
  row.className = "editor-row";
  row.innerHTML =
    '<input class="icon-input" type="text" maxlength="4" value="' + escapeHtml(item.icon) + '" aria-label="Icono">' +
    '<input class="name-input" type="text" maxlength="40" value="' + escapeHtml(item.name) + '" aria-label="Nombre">' +
    '<input class="points-input" type="number" min="' + (negative ? "-9999" : "1") + '" max="' + (negative ? "-1" : "9999") + '" value="' + item.points + '" aria-label="Puntos">' +
    '<button type="button" class="danger small-btn delete-btn">🗑️</button>';
  row.querySelector(".delete-btn").addEventListener("click", () => row.remove());
  return row;
}

function renderEditors() {
  const taskEditor = $("taskEditor");
  taskEditor.innerHTML = "";
  settings.tasks.forEach((t) => taskEditor.appendChild(editorRow(t)));
  const penaltyEditor = $("penaltyEditor");
  penaltyEditor.innerHTML = "";
  (Array.isArray(settings.penalties) ? settings.penalties : []).forEach((p) => penaltyEditor.appendChild(editorRow(p, true)));
  const rewardEditor = $("rewardEditor");
  rewardEditor.innerHTML = "";
  settings.rewards.forEach((r) => rewardEditor.appendChild(editorRow(r)));
}

function collectEditor(container, negative = false) {
  const items = [];
  container.querySelectorAll(".editor-row").forEach((row) => {
    const name = row.querySelector(".name-input").value.trim();
    const raw = Math.floor(Number(row.querySelector(".points-input").value) || 0);
    const points = negative ? -Math.abs(raw) : raw;
    const icon = row.querySelector(".icon-input").value.trim() || "⭐";
    if (name && (negative ? points < 0 : points > 0)) items.push({ id: uid(), icon, name, points });
  });
  return items;
}

// ---------- Eventos ----------

async function init() {
  await loadExternalCatalog();
  renderEditors();
  renderActions();
  renderCard();

  // Vistas: principal (niños) y avanzado (gestión, tras el engranaje) con pestañas.
  const showAdvanced = () => {
    $("kidView").hidden = true;
    $("advancedView").hidden = false;
    window.scrollTo({ top: 0, behavior: "smooth" });
  };
  const showKid = () => {
    $("advancedView").hidden = true;
    $("kidView").hidden = false;
    window.scrollTo({ top: 0, behavior: "smooth" });
  };
  $("advancedBtn").addEventListener("click", showAdvanced);
  $("backBtn").addEventListener("click", showKid);
  document.querySelectorAll(".tab-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".tab-btn").forEach((b) => {
        const active = b === btn;
        b.classList.toggle("active", active);
        b.setAttribute("aria-selected", active ? "true" : "false");
      });
      ["tabPoints", "tabCard", "tabSettings"].forEach((id) => {
        $(id).hidden = id !== btn.dataset.target;
      });
    });
  });

  // Apertura desde el registro URI de una tarjeta: se intenta leer sin tocar
  // nada (autoescaneo al final de init). Si Chrome lo rechaza por falta de
  // gesto del usuario, se vuelve al botón «Leer tarjeta» destacado.
  const fromCard = new URLSearchParams(window.location.search).get("origen") === "tarjeta";
  if (fromCard) {
    $("readBtn").classList.add("pulse-attention");
    const emptyText = document.querySelector("#cardEmpty p");
    if (emptyText) emptyText.textContent = "Has llegado desde la tarjeta 👋 Acércala otra vez para leer tus puntos.";
  }

  $("unlockForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const pin = $("pinInput").value;
    if (!pinIsCorrect(pin)) { toast("❌ PIN incorrecto.", true); return; }
    signingKey = await deriveSigningKey(pin);
    unlocked = true;
    $("pinInput").value = "";
    $("lockState").innerHTML = "<b>Desbloqueado</b> en este dispositivo.";
    $("unlockBtn").hidden = true;
    $("lockBtn").hidden = false;
    $("pinInput").hidden = true;
    toast("🔓 Control parental desbloqueado.");
    await verifyCurrentCard();
  });

  $("lockBtn").addEventListener("click", () => {
    unlocked = false;
    signingKey = null;
    if (currentCard) cardVerifiedStatus = cardSignature ? "unverified" : "legacy";
    renderCard();
    $("lockState").innerHTML = 'Bloqueado. PIN inicial: <b>1234</b>';
    $("unlockBtn").hidden = false;
    $("lockBtn").hidden = true;
    $("pinInput").hidden = false;
    toast("🔒 Bloqueado.");
  });

  async function startRead(auto = false) {
    if (busy) return;
    busy = true;
    $("readBtn").classList.remove("pulse-attention");
    renderActions();
    toast(NFC_SUPPORTED ? "📶 Acerca la tarjeta al móvil…" : "🧪 Leyendo la tarjeta demo…");
    try {
      const parsed = await readCard();
      currentCard = parsed.state;
      cardSignature = parsed.signature;
      cardSigningInput = parsed.signingInput;
      cardVerifiedStatus = cardSignature ? "unverified" : "legacy";
      await verifyCurrentCard();
      renderCard();
      renderActions();
      toast("💳 Tarjeta de " + currentCard.name + ": " + currentCard.points + " ⭐");
    } catch (e) {
      if (auto) {
        // Chrome puede exigir un gesto para escanear: respaldo con el botón.
        $("readBtn").classList.add("pulse-attention");
        toast("💳 Toca «Leer tarjeta» y acércala otra vez.");
      } else {
        toast("❌ " + e.message, true);
      }
    } finally {
      busy = false;
      renderActions();
    }
  }

  $("readBtn").addEventListener("click", () => startRead(false));

  // Cerrar la tarjeta actual: vuelve al estado vacío y al botón «Leer tarjeta»
  // (no borra nada de la tarjeta física, solo descarga la vista).
  $("closeCardBtn").addEventListener("click", () => {
    currentCard = null;
    cardSignature = null;
    cardSigningInput = null;
    cardVerifiedStatus = null;
    renderCard();
    renderActions();
  });

  // Reescribe la tarjeta actual con el mismo estado pero en formato nuevo
  // (URI de la app + JSON), para que Android la abra al pasarla. Sin tocar puntos.
  $("rewriteBtn").addEventListener("click", async () => {
    if (!currentCard) { toast("📶 Primero lee una tarjeta.", true); return; }
    if (!requireUnlocked() || busy) return;
    // Única vía para rescatar una tarjeta con firma no válida (p. ej. tras
    // cambiar el PIN): el padre/madre confirma asumir los datos leídos.
    if (cardVerifiedStatus === "invalid" &&
        !confirm("La firma de esta tarjeta no coincide (¿manipulada o PIN cambiado?). Si aceptas los datos leídos (" +
          currentCard.points + " puntos), la tarjeta se reescribirá firmada con el PIN actual. ¿Continuar?")) return;
    busy = true;
    renderActions();
    renderCard();
    toast(NFC_SUPPORTED ? "📶 Acerca la misma tarjeta para actualizarla…" : "🧪 Actualizando la tarjeta demo…");
    try {
      const signed = await writeCard(clone(currentCard));
      setCardSignature(signed);
      renderCard();
      toast("🔄 Tarjeta actualizada: al pasarla se abrirá la app. Puntos intactos: " + currentCard.points + " ⭐");
    } catch (e) {
      toast("❌ No se ha actualizado la tarjeta: " + e.message, true);
    } finally {
      busy = false;
      renderActions();
      renderCard();
    }
  });

  $("undoBtn").addEventListener("click", () =>
    performAction({ type: "undo" }, "📶 Acerca la tarjeta para deshacer…"));

  $("manualForm").addEventListener("submit", (e) => e.preventDefault());
  const manual = (sign) => () => {
    const amount = Math.floor(Number($("manualPoints").value) || 0);
    if (!amount || amount < 1) { toast("Escribe una cantidad de puntos válida.", true); return; }
    performAction(
      { type: "manual", name: $("manualReason").value.trim() || "Ajuste", delta: sign * amount },
      "📶 Acerca la tarjeta para guardar el ajuste…");
  };
  $("manualAddBtn").addEventListener("click", manual(1));
  $("manualSubBtn").addEventListener("click", manual(-1));

  $("createForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!requireUnlocked() || busy) return;
    const name = $("newChildName").value.trim();
    if (!name) return;
    const state = newCardState(name, $("newChildAvatar").value);
    busy = true;
    renderActions();
    toast(NFC_SUPPORTED ? "📶 Acerca la tarjeta en blanco para escribirla…" : "🧪 Creando tarjeta demo…");
    try {
      const signed = await writeCard(state);
      currentCard = state;
      setCardSignature(signed);
      $("newChildName").value = "";
      renderCard();
      renderActions();
      toast("✨ Tarjeta creada para " + name + ".");
      celebrate();
    } catch (err) {
      toast("❌ No se ha podido escribir la tarjeta: " + err.message, true);
    } finally {
      busy = false;
      renderActions();
    }
  });

  // Actualización forzada: fuera service worker y cachés de la app, marca
  // para que al recargar el catálogo de tareas.json se sincronice con el
  // guardado en este móvil conservando los items personalizados por delante
  // (sin esto, los ajustes guardados en el móvil lo ignoraban siempre) y
  // recarga con un parámetro anti-caché. No se re-registra el SW aquí: lo hace
  // el script de la página nueva al cargar, sin volver a precargar cachés
  // antes de recargar.
  $("forceUpdateBtn").addEventListener("click", async () => {
    if (!confirm("Se buscará la versión nueva de la app y el catálogo de tareas.json se sincronizará con este móvil: tus items personalizados se quedarán por delante y el PIN se conserva. ¿Continuar?")) return;
    const btn = $("forceUpdateBtn");
    btn.disabled = true;
    btn.textContent = "⏳ Actualizando…";
    toast("🔄 Buscando la versión nueva de la app y de las tareas…");
    try { sessionStorage.setItem(FORCE_CATALOG_KEY, "1"); } catch { /* sin sessionStorage solo se actualiza la app */ }
    try {
      if ("serviceWorker" in navigator) {
        const cleanup = (async () => {
          const regs = await navigator.serviceWorker.getRegistrations();
          await Promise.all(regs.map((r) => r.unregister()));
          const keys = await caches.keys();
          await Promise.all(keys.filter((k) => k.startsWith("tareas-nfc")).map((k) => caches.delete(k)));
        })();
        // Si desregistrar/borrar cachés se atasca, se recarga igual a los 3 s:
        // este botón no debe quedarse esperando al service worker.
        await Promise.race([cleanup, new Promise((r) => setTimeout(r, 3000))]);
      }
    } catch {
      // Sin SW tampoco pasa nada: la recarga anti-caché de abajo basta.
    }
    const url = new URL(window.location.href);
    url.searchParams.set("v", Date.now().toString());
    window.location.replace(url.href);
  });

  $("pinForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!requireUnlocked()) return;
    const pin = $("newPinInput").value;
    if (pin.length < 4) { toast("El PIN debe tener al menos 4 dígitos.", true); return; }
    settings.pinHash = hashPin(pin);
    saveSettings();
    signingKey = await deriveSigningKey(pin);
    $("newPinInput").value = "";
    await verifyCurrentCard();
    toast("🔐 PIN actualizado. Las tarjetas firmadas con el PIN anterior se re-firmarán al reescribirlas.");
  });

  $("addTaskBtn").addEventListener("click", () =>
    $("taskEditor").appendChild(editorRow({ icon: "⭐", name: "", points: 10 })));
  $("addPenaltyBtn").addEventListener("click", () =>
    $("penaltyEditor").appendChild(editorRow({ icon: "😠", name: "", points: -1 }, true)));
  $("addRewardBtn").addEventListener("click", () =>
    $("rewardEditor").appendChild(editorRow({ icon: "🎁", name: "", points: 100 })));

  $("saveSettingsBtn").addEventListener("click", () => {
    if (!requireUnlocked()) return;
    const tasks = collectEditor($("taskEditor"));
    const penalties = collectEditor($("penaltyEditor"), true);
    const rewards = collectEditor($("rewardEditor"));
    if (!tasks.length || !rewards.length) { toast("Deja al menos una tarea y un premio.", true); return; }
    settings.tasks = tasks;
    settings.penalties = penalties;
    settings.rewards = rewards;
    saveSettings();
    renderEditors();
    renderActions();
    toast("💾 Ajustes guardados en este móvil. Exporta una copia para llevarlos a otro móvil.");
  });

  $("resetSettingsBtn").addEventListener("click", () => {
    if (!requireUnlocked()) return;
    if (!confirm("¿Restaurar tareas, premios y PIN (1234) por defecto?")) return;
    settings = clone(DEFAULT_SETTINGS);
    settings.tasks = clone(catalogDefaults.tasks);
    settings.penalties = clone(catalogDefaults.penalties || DEFAULT_SETTINGS.penalties);
    settings.rewards = clone(catalogDefaults.rewards);
    unlocked = false;
    saveSettings();
    $("lockState").innerHTML = 'Bloqueado. PIN inicial: <b>1234</b>';
    $("unlockBtn").hidden = false;
    $("lockBtn").hidden = true;
    $("pinInput").hidden = false;
    renderEditors();
    renderActions();
    toast("↩️ Valores por defecto restaurados.");
  });

  $("exportBtn").addEventListener("click", () => {
    const demo = localStorage.getItem(DEMO_CARD_KEY);
    const data = { app: "tareas-nfc-backup", exportedAt: new Date().toISOString(), settings, demoCard: demo ? JSON.parse(demo) : null };
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "tareas-nfc-ajustes.json";
    a.click();
    URL.revokeObjectURL(a.href);
    toast("⬇️ Copia exportada. Guárdala donde quieras (USB, email…).");
  });

  $("importFile").addEventListener("change", async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    try {
      const data = JSON.parse(await file.text());
      const incoming = data.settings || data;
      if (!Array.isArray(incoming.tasks) || !Array.isArray(incoming.rewards)) throw new Error("formato no válido");
      settings = {
        pinHash: incoming.pinHash ?? null,
        tasks: incoming.tasks,
        // Copias antiguas no traen penalizaciones: se ponen las de por defecto.
        penalties: Array.isArray(incoming.penalties)
          ? incoming.penalties.map((item) => ({
              id: String(item?.id || uid()),
              icon: String(item?.icon || "⭐"),
              name: String(item?.name || ""),
              points: -Math.abs(Math.floor(Number(item?.points) || 0)),
            })).filter((item) => item.name && item.points < 0)
          : clone(DEFAULT_SETTINGS.penalties),
        rewards: incoming.rewards,
      };
      saveSettings();
      if (data.demoCard) localStorage.setItem(DEMO_CARD_KEY, JSON.stringify(normalizeCard(data.demoCard)));
      unlocked = false;
      $("lockState").innerHTML = 'Bloqueado. PIN inicial: <b>1234</b>';
      $("unlockBtn").hidden = false;
      $("lockBtn").hidden = true;
      $("pinInput").hidden = false;
      renderEditors();
      renderActions();
      toast("⬆️ Copia importada en este móvil.");
    } catch {
      toast("❌ No he podido importar ese fichero.", true);
    } finally {
      e.target.value = "";
    }
  });

  // Si la app se abrió desde el registro URI de una tarjeta, intentar leer
  // directamente (el permiso NFC ya suele estar concedido de usos anteriores).
  if (fromCard) setTimeout(() => startRead(true), 600);
}

document.addEventListener("DOMContentLoaded", init);
