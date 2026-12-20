// Chore Bank (Firebase version). Plain ES modules, no build step.
// Two Firebase "sessions" can be signed in on one device:
//   child  - the child's account, stays signed in on the iPad. Can read, and send "Done" only.
//   parent - a parent's account, signed in only while the parent area is in use.
// The real protection is in firestore.rules, not in this file.
import { initializeApp } from "https://www.gstatic.com/firebasejs/13.5.0/firebase-app.js";
import {
  initializeAuth, indexedDBLocalPersistence, onAuthStateChanged, signInWithEmailAndPassword, signOut, setPersistence,
  browserLocalPersistence, browserSessionPersistence, connectAuthEmulator
} from "https://www.gstatic.com/firebasejs/13.5.0/firebase-auth.js";
import {
  initializeFirestore, persistentLocalCache, persistentMultipleTabManager, connectFirestoreEmulator,
  collection, doc, onSnapshot, query, where, setDoc, addDoc, updateDoc, deleteDoc, getDocs,
  writeBatch, serverTimestamp, Timestamp, arrayUnion
} from "https://www.gstatic.com/firebasejs/13.5.0/firebase-firestore.js";
import { isSupported, getMessaging, getToken, deleteToken } from "https://www.gstatic.com/firebasejs/13.5.0/firebase-messaging.js";
import { firebaseConfig, vapidKey } from "./firebase-config.js?v=9";
const VERSION = "v9 (layout fix)";

const DAYS = ["Mon","Tue","Wed","Thu","Fri","Sat","Sun"];
const $ = s => document.querySelector(s);
const esc = s => String(s).replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const fmt = p => (p < 0 ? "-" : "") + "£" + (Math.abs(p) / 100).toFixed(2);
const shortDate = d => new Date(d).toLocaleString("en-GB", {day:"numeric", month:"short", hour:"2-digit", minute:"2-digit"});

/* ---------- Dates and slots ----------
   A "slot" is one thing a chore can be done for: D<yyyy-mm-dd> = a day, W<monday yyyy-mm-dd> = a week. */
const ymd = d => d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
function startOfWeek(d){
  const x = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); // Monday
  return x;
}
function parseYMD(s){ const [y, m, d] = s.slice(1).split("-").map(Number); return new Date(y, m - 1, d); }
const startOfDay = d => new Date(d.getFullYear(), d.getMonth(), d.getDate());
function addDays(d, n){ const x = new Date(d); x.setDate(x.getDate() + n); return x; }
// The slots a chore has in the week that starts on Monday `mon`: [{slot, end}] where end is the last day it can be done.
function slotsOfWeek(c, mon){
  if (c.schedule === "weekly") return [{slot: "W" + ymd(mon), end: addDays(mon, 6), weekly: true}];
  const days = c.schedule === "daily" ? [0,1,2,3,4,5,6] : (c.days || []);
  return days.map(i => addDays(mon, i)).map(date => ({slot: "D" + ymd(date), end: date}));
}
function todaySlot(c){
  const now = new Date();
  if (c.schedule === "weekly") return "W" + ymd(startOfWeek(now));
  if (c.schedule === "daily") return "D" + ymd(now);
  const idx = (now.getDay() + 6) % 7;
  return (c.days || []).includes(idx) ? "D" + ymd(now) : null;
}
function nextDueLabel(c){
  if (c.schedule !== "custom" || !(c.days || []).length) return "";
  const t = (new Date().getDay() + 6) % 7;
  const days = c.days.slice().sort((a, b) => a - b);
  const next = days.find(d => d > t);
  return DAYS[next !== undefined ? next : days[0]];
}
function schedLabel(c){
  if (c.schedule === "daily") return "Every day";
  if (c.schedule === "weekly") return "Once a week";
  return (c.days || []).slice().sort((a, b) => a - b).map(i => DAYS[i]).join(", ") || "No days set";
}
function slotLabel(slot){
  const d = parseYMD(slot);
  if (slot[0] === "W") return "week of " + d.toLocaleDateString("en-GB", {day:"numeric", month:"short"});
  return d.toLocaleDateString("en-GB", {weekday:"short", day:"numeric", month:"short"});
}

/* ---------- Data helpers (all take a session's data object) ---------- */
const blank = () => ({goal: null, family: undefined, pairing: null, chores: [], ledger: [], recent: [], pending: [], loaded: {}, error: null, errs: {}});
const subsOf = d => { const m = new Map(); d.recent.concat(d.pending).forEach(s => m.set(s.id, s)); return [...m.values()]; };
const subId = (choreId, slot) => choreId + "_" + slot;
const findSub = (d, choreId, slot) => subsOf(d).find(s => s.id === subId(choreId, slot));
const slotDone = (d, choreId, slot) => { const s = findSub(d, choreId, slot); return !!s && s.status !== "rejected"; };
const balance = d => d.ledger.reduce((a, e) => a + e.pence, 0);
/* A slot is "missed" once its day has passed without the chore being sent (waiting or approved counts as sent).
   A weekly chore is only missed once the whole week is over. Chores are not counted before the day they were created.
   This is only for showing the child and parents what was not earned: it never touches the ledger or balance. */
// Chores made before "missed" existed have no created date, so they count from the day it launched (13 Dec 2026).
const MISSED_STARTS = new Date(2026, 11, 13);
function weekStats(d, mon){
  const today = startOfDay(new Date());
  let done = 0, missed = 0, future = 0;
  const missedList = [];
  d.chores.filter(c => c.active).forEach(c => {
    const born = startOfDay(c.createdAt || MISSED_STARTS);
    slotsOfWeek(c, mon).forEach(x => {
      if (born && x.end < born) return;
      if (slotDone(d, c.id, x.slot)) done += c.pence;
      else if (x.end < today) {
        missed += c.pence;
        missedList.push({name: c.name, icon: c.icon, pence: c.pence,
          when: x.weekly ? "weekly job" : x.end.toLocaleDateString("en-GB", {weekday: "short"})});
      } else future += c.pence;
    });
  });
  return {done, missed, left: future, total: done + missed + future, missedList};
}
const weekTotals = d => weekStats(d, startOfWeek(new Date()));

const kindLabel = k => ({earn: "Chore done", add: "Added", take: "Taken out", zero: "Set to £0", adjust: "Balance corrected", redeem: "Redeemed", denied: "Not approved"}[k] || k);
function parsePence(str){
  const n = parseFloat(String(str).replace(",", "."));
  return isNaN(n) || n <= 0 ? 0 : Math.round(n * 100);
}
const toDate = v => (v && v.toDate ? v.toDate() : v instanceof Date ? v : new Date());
const mapDoc = s => { const x = s.data({serverTimestamps: "estimate"}); if (x.date) x.date = toDate(x.date); if (x.requestedAt) x.requestedAt = toDate(x.requestedAt); if (x.createdAt) x.createdAt = toDate(x.createdAt); return {id: s.id, ...x}; };

/* ---------- Firebase sessions ---------- */
const configured = !String(firebaseConfig.apiKey).startsWith("YOUR_");
const useEmulator = ["localhost", "127.0.0.1"].includes(location.hostname) && /[?&]emulator\b/.test(location.search);
const sessions = {};
function makeSession(name, persistent){
  const app = initializeApp(firebaseConfig, name);
  // Explicit storage list (no pop-up/redirect helper) so sign-in is remembered reliably in an iPad Home Screen app.
  const auth = initializeAuth(app, {persistence: [indexedDBLocalPersistence, browserLocalPersistence, browserSessionPersistence]});
  const db = initializeFirestore(app, persistent
    ? {localCache: persistentLocalCache({tabManager: persistentMultipleTabManager()})}
    : {});
  if (useEmulator) {
    connectAuthEmulator(auth, "http://127.0.0.1:9099", {disableWarnings: true});
    connectFirestoreEmulator(db, "127.0.0.1", 8080);
  }
  return {name, app, auth, db, user: null, ready: false, data: blank(), unsubs: [], weekKey: null};
}
let childS, parentS;
const debugHandle = () => { if (useEmulator) window.__chore = {childS, parentS}; };
if (configured) {
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
  childS = makeSession("child", true);        // keeps an offline copy so the iPad works without wifi
  parentS = makeSession("parent", false);     // nothing kept on the device after sign-out
  debugHandle();
}

function stopListeners(S){ S.unsubs.forEach(u => u()); S.unsubs = []; }
function resetSession(S){ stopListeners(S); S.dataOn = false; S.data = blank(); }
const fail = (S, key = "x") => err => {
  console.warn("Firestore:", key, err.code);
  S.data.errs[key] = err.code || "error"; S.data.error = err.code || "error"; render();
};

/* Listen to chores, money log and Done-submissions. Only works once the account is linked. */
function listenData(S){
  const d = S.data, db = S.db;
  S.weekKey = ymd(startOfWeek(new Date()));
  const weekStart = Timestamp.fromDate(addDays(startOfWeek(new Date()), -7)); // last week too, for the comparison
  const watch = (key, ref) => onSnapshot(ref, snap => {
    d[key] = snap.docs.map(mapDoc);
    if (key === "ledger") d.ledger.sort((a, b) => a.date - b.date);
    d.loaded[key] = true; delete d.errs[key];
    d.error = Object.values(d.errs)[0] || null; render();
  }, fail(S, key));
  S.unsubs.push(
    onSnapshot(doc(db, "config", "goal"), snap => { d.goal = snap.exists() ? snap.data() : null; render(); }, fail(S, "goal")),
    watch("chores", collection(db, "chores")),
    watch("ledger", collection(db, "ledger")),
    watch("recent", query(collection(db, "subs"), where("date", ">=", weekStart))),
    watch("pending", query(collection(db, "subs"), where("status", "==", "pending")))
  );
  S.dataOn = true;
}
function relistenRecent(S){ // a new week has started: only this week's submissions are needed
  if (!S.dataOn) return;
  stopListeners(S); S.dataOn = false;
  if (S === childS) startChild(); else startParent();
}

function startChild(){
  const S = childS, d = S.data, u = S.user;
  stopListeners(S); S.dataOn = false;
  const ref = doc(S.db, "pairing", u.uid);
  S.unsubs.push(onSnapshot(ref, snap => {
    if (!snap.exists()) { // first time on this iPad: ask a parent to link it
      setDoc(ref, {email: u.email || "", requestedAt: serverTimestamp()}).catch(fail(S));
      d.pairing = "waiting";
    } else if (snap.data().linked === true) {
      d.pairing = "linked";
      if (!S.dataOn) listenData(S);
    } else d.pairing = "waiting";
    render();
  }, fail(S)));
}

function startParent(){
  const S = parentS, d = S.data, db = S.db;
  stopListeners(S); S.dataOn = false;
  S.unsubs.push(onSnapshot(doc(db, "config", "family"), {includeMetadataChanges: true}, snap => {
    if (!snap.exists()) { d.family = null; render(); return; }
    d.family = snap.data();
    // Wait until the server has the family document, or the other listeners would be refused.
    if (d.family.parents.includes(S.user.uid) && !S.dataOn && !snap.metadata.hasPendingWrites) {
      listenData(S);
      S.unsubs.push(onSnapshot(collection(db, "pairing"), p => { d.pairing = p.docs.map(mapDoc); render(); }, fail(S, "pairing")));
    }
    render();
  }, err => { d.family = "denied"; render(); }));
}

/* ---------- Push notifications ----------
   The child's iPad registers as "child" (reminders). A parent's own phone registers as "parent" (approvals).
   A parent signed in on the child's iPad is never registered, so the iPad only ever gets child reminders. */
const pushState = {supported: false, token: null, busy: false, error: ""};
const isStandalone = () => window.navigator.standalone === true || matchMedia("(display-mode: standalone)").matches;
async function initPush(){
  try {
    pushState.supported = !!vapidKey && "serviceWorker" in navigator && "Notification" in window && await isSupported();
  } catch (e) { pushState.supported = false; }
  [childS, parentS].forEach(S => { if (S.user) registerPush(S, false).catch(() => {}); });
  render();
}
const pushRole = S => S === childS ? "child" : (childS.user ? null : "parent");
// asked = true when called from a button tap (the only time iOS lets us ask permission)
async function registerPush(S, asked){
  const role = pushRole(S);
  if (!pushState.supported || !role || !S.user) return false;
  if (Notification.permission === "denied") return false;
  let step = "permission";
  try {
    if (Notification.permission !== "granted") {
      if (!asked) return false;
      if (await Notification.requestPermission() !== "granted") { render(); return false; }
    }
    step = "service worker";
    const reg = await navigator.serviceWorker.register("sw.js?v=9", {updateViaCache: "none"});
    await navigator.serviceWorker.ready;
    step = "push token";
    const token = await getToken(getMessaging(S.app), {vapidKey, serviceWorkerRegistration: reg});
    if (!token) throw new Error("No token returned");
    step = "saving";
    await setDoc(doc(S.db, "devices", token), {token, role, uid: S.user.uid, updatedAt: serverTimestamp()});
    pushState.token = token;
  } catch (e) {
    e.step = step;
    throw e;
  }
  pushState.error = "";
  localStorage.setItem("cb-push-" + role, "1");
  return true;
}
async function unregisterPush(S){ // when a parent signs out on their own phone
  try {
    const t = pushState.token;
    if (t) await deleteDoc(doc(S.db, "devices", t));
    localStorage.removeItem("cb-push-parent");
  } catch (e) { /* best effort */ }
}
const pushOn = role => pushState.supported && Notification.permission === "granted" && localStorage.getItem("cb-push-" + role) === "1";
async function enablePush(S){
  if (!isStandalone()) { toast("First add this app to the Home Screen, then open it from there.", true); return; }
  try {
    const ok = await registerPush(S, true);
    toast(ok ? "Notifications are on" : "Notifications were not allowed", !ok);
  } catch (e) {
    console.warn("Push", e);
    // Show the real reason on screen so it can be diagnosed.
    pushState.error = `Step "${e.step || "start"}" failed: ${e.code || e.name || "error"} - ${e.message || e}`;
    toast("Could not turn on notifications: " + pushState.error, true);
  }
  render();
}
function pushCard(S, who){
  if (!pushState.supported) return "";
  if (!isStandalone()) return `<div class="card"><b>🔔 Notifications</b><p class="muted">To get ${who}, tap Share, then <b>Add to Home Screen</b>, and open the app from there.</p></div>`;
  if (Notification.permission === "denied") return `<div class="card"><b>🔔 Notifications are blocked</b><p class="muted">Turn them on in Settings → Notifications → Chore Bank on this device.</p></div>`;
  const role = S === childS ? "child" : "parent";
  if (pushOn(role)) return `<div class="card"><b>🔔 Notifications are on</b><p class="muted">This device will get ${who}.</p></div>`;
  return `<div class="card"><b>🔔 Get ${who}</b><p class="muted">Tap the button, then choose Allow.</p><button class="primary" data-act="${role === "child" ? "enablePushChild" : "enablePushParent"}">Turn on notifications</button>${pushState.error ? `<p class="bad" style="word-break:break-word">${esc(pushState.error)}</p>` : ""}</div>`;
}

/* ---------- App state ---------- */
let view = null;            // welcome | signin | child | parent
let signinRole = "parent";
let tab = "bal";
let modalOk = null;
let pendingChoreId = null;
let lastDay = ymd(new Date());
let idleTimer = null;

function toast(msg, bad){
  const t = $("#toast");
  t.textContent = msg;
  t.className = "toast show" + (bad ? " bad" : "");
  clearTimeout(toast._t);
  toast._t = setTimeout(() => { t.className = "toast" + (bad ? " bad" : ""); }, bad ? 9000 : 2800);
}
const reportErr = e => toast(e && e.code === "permission-denied" ? "Not allowed." : "Could not save. Check the connection.", true);

function compress(file, cb){
  const reader = new FileReader();
  reader.onload = () => {
    const img = new Image();
    img.onload = () => {
      const s = Math.min(1, 640 / Math.max(img.width, img.height));
      const c = document.createElement("canvas");
      c.width = Math.max(1, Math.round(img.width * s));
      c.height = Math.max(1, Math.round(img.height * s));
      c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
      cb(c.toDataURL("image/jpeg", 0.7));
    };
    img.onerror = () => toast("That picture could not be read.", true);
    img.src = reader.result;
  };
  reader.readAsDataURL(file);
}

/* ---------- Routing and rendering ---------- */
let renderQueued = false;
function render(){
  if (renderQueued) return;
  renderQueued = true;
  requestAnimationFrame(() => { renderQueued = false; draw(); });
}
function show(name){
  ["msg", "signin", "child", "parent"].forEach(n => { $("#" + n + "View").hidden = n !== name; });
}
function showMsg(title, text, buttons){
  show("msg");
  $("#msgTitle").textContent = title;
  $("#msgText").textContent = text || "";
  $("#msgBtns").innerHTML = (buttons || []).map(b =>
    `<button class="${b.cls || ""}" data-act="${b.act}">${esc(b.label)}</button>`).join("");
}

function draw(){
  if (!configured) {
    showMsg("Almost ready", "Firebase is not connected yet. Paste your Firebase config into js/firebase-config.js (see SETUP.md), then reload.");
    return;
  }
  if (!childS.ready || !parentS.ready) { showMsg("Loading…"); return; }
  if (!view) view = childS.user ? "child" : parentS.user ? "parent" : "welcome";
  if (view === "child" && !childS.user) view = parentS.user ? "parent" : "welcome";
  if (view === "parent" && !parentS.user) view = childS.user ? "child" : "welcome";

  if (view === "welcome") {
    showMsg("Chore Bank", "Who is using this device?", [
      {label: "I'm a parent", act: "goParentSignin", cls: "primary"},
      {label: "Set up this iPad for my child", act: "goChildSignin"}
    ]);
  } else if (view === "signin") {
    show("signin");
  } else if (view === "child") {
    drawChild();
  } else {
    drawParent();
  }
}

/* ---------- Child view ---------- */
function barHtml(st){
  const g = st.total ? st.done / st.total * 100 : 0, r = st.total ? st.missed / st.total * 100 : 0;
  return `<div class="bar"><span style="width:${g}%"></span><span class="miss" style="width:${r}%"></span></div>`;
}
// Child home: big "still to earn" left and "possible" right on one row, bar, then done (left) and missed (right).
// Layout is inline so it still looks right if an older stylesheet is cached.
function weekCard(d){
  const st = weekTotals(d);
  return `<div class="card">
    <div class="muted">This week · resets on Monday</div>
    <div style="display:flex;justify-content:space-between;align-items:baseline;gap:10px"><div class="wk">${fmt(st.left)} <span>still to earn</span></div><div class="muted" style="white-space:nowrap">${fmt(st.total)} possible</div></div>
    ${barHtml(st)}
    <div style="display:flex;justify-content:space-between;gap:10px;font-size:15px;font-weight:600"><span class="good" style="font-size:15px">${fmt(st.done)} done</span>${st.missed > 0 ? `<span class="bad" style="font-size:15px">${fmt(st.missed)} missed</span>` : "<span></span>"}</div>
  </div>`;
}

// Parent Balance tab: one line per figure (they add up), the missed chore names, and last week in a line at the bottom.
function weekCardParent(d){
  const st = weekTotals(d), last = weekStats(d, addDays(startOfWeek(new Date()), -7));
  const row = (label, amount, cls, extra) => `<div class="wrow"><div><span class="${cls || ""}">${label}</span>${extra ? `<div class="muted ${cls || ""}" style="font-size:13px">${extra}</div>` : ""}</div><b class="${cls || ""}">${fmt(amount)}</b></div>`;
  // Group missed slots by chore: one line each, e.g. "🤖 Daily Hoover (Mon, Tue)".
  const groups = new Map();
  st.missedList.forEach(m => {
    const k = (m.icon || "⭐") + "|" + m.name;
    if (!groups.has(k)) groups.set(k, {icon: m.icon || "⭐", name: m.name, days: []});
    groups.get(k).days.push(m.when);
  });
  const names = [...groups.values()].map(g => `<div>${esc(g.icon)} ${esc(g.name)} (${g.days.map(esc).join(", ")})</div>`).join("");
  return `<div class="card">
    <div class="muted">This week · resets on Monday</div>
    ${barHtml(st)}
    ${row("Possible to earn", st.total)}
    ${row("Earned (approved + waiting)", st.done, "good")}
    ${row("Missed", st.missed, st.missed ? "bad" : "", names)}
    ${row("Still to earn", st.left)}
    <div class="wdiv"></div>
    <div class="muted">Last week: earned ${fmt(last.done)} · missed ${fmt(last.missed)} of ${fmt(last.total)}</div>
  </div>`;
}

/* ---------- Savings goal ---------- */
function goalCard(d, forParent){
  const g = d.goal;
  if (!g) return "";
  const bal = balance(d);
  const pct = Math.max(0, Math.min(100, Math.round(bal / g.pence * 100)));
  const toGo = Math.max(0, g.pence - bal);
  const stars = [25, 50, 75, 100].map(n => `<span class="star ${pct >= n ? "on" : ""}" style="${pct >= n ? "" : "filter:grayscale(1);opacity:.45"}">${pct >= n ? "⭐" : "☆"}</span>`).join("");
  const msg = toGo ? `<b>${fmt(toGo)}</b> to go` : (forParent ? "Ready to redeem" : "You have enough! 🎉");
  return `<div class="card goal">
    <div style="display:flex;align-items:center;gap:12px">
      <div class="ico" style="width:46px;height:46px;font-size:24px">${esc(g.icon || "🎯")}</div>
      <div style="flex:1;min-width:0;font-size:18px;font-weight:700">Saving for ${esc(g.name)}</div>
      <div style="font-size:18px;font-weight:700;white-space:nowrap">${fmt(g.pence)}</div>
    </div>
    <div class="bar" style="margin-top:14px"><span style="width:${pct}%"></span></div>
    <div style="display:flex;justify-content:space-between;align-items:center;gap:10px">
      <div style="display:flex;gap:6px;font-size:24px">${stars}</div>
      <div class="${toGo ? "muted" : "good"}" style="font-size:16px;text-align:right">${msg}</div>
    </div>
  </div>`;
}


// The child's to-do list only holds chores due today that have not been sent yet
// (or were rejected and can be tried again). Sent ones move to "Waiting for a grown-up".
function childTodo(d){
  return d.chores.filter(c => {
    if (!c.active) return false;
    const slot = todaySlot(c);
    if (!slot) return false;
    const sub = findSub(d, c.id, slot);
    return !sub || sub.status === "rejected";
  });
}
function childChoreCard(d, c){
  const slot = todaySlot(c);
  const sub = findSub(d, c.id, slot);
  const rejected = sub && sub.status === "rejected";
  const status = rejected ? `<div class="bad">Not approved. Please try again.</div>` : "";
  return `<div class="card chore">
    <div class="ico">${esc(c.icon || "⭐")}</div>
    <div class="info"><b>${esc(c.name)}</b>
      <div class="muted">${schedLabel(c)} · +${fmt(c.pence)}${c.photo ? " · photo needed" : ""}</div>
      ${status}</div>
    <button class="primary" data-act="done" data-id="${esc(c.id)}">${c.photo ? "📷 Done" : "Done"}</button>
  </div>`;
}

function histRows(list){
  return list.map(e => e.kind === "denied" ? `
    <div class="hist den">
      <div><div class="n">${kindLabel(e.kind)}${e.note ? " · " + esc(e.note) : ""}</div>
      <div class="muted">${shortDate(e.date)}</div></div>
      <div class="a no">${fmt(e.missed || 0)} not paid</div>
    </div>` : `
    <div class="hist">
      <div><div class="n">${kindLabel(e.kind)}${e.note ? " · " + esc(e.note) : ""}</div>
      <div class="muted">${shortDate(e.date)}</div></div>
      <div class="a ${e.pence < 0 ? "neg" : "pos"}">${e.pence < 0 ? "" : "+"}${fmt(e.pence)}</div>
    </div>`).join("");
}

function drawChild(){
  const S = childS, d = S.data;
  show("child");
  const sync = $("#childSync");
  if (d.error === "permission-denied") {
    $("#childBal").textContent = "–";
    $("#childLast").textContent = "";
    $("#childWeek").innerHTML = `<div class="card empty">This iPad is not linked to the family account. Ask a grown-up to open Parent → Settings and link it.</div>`;
    $("#childChores").innerHTML = $("#childPending").innerHTML = $("#childHist").innerHTML = "";
    sync.textContent = ""; $("#childPush").innerHTML = "";
    return;
  }
  if (d.pairing !== "linked") {
    $("#childBal").textContent = "£–";
    $("#childLast").textContent = "";
    $("#childWeek").innerHTML = `<div class="card"><b>Waiting to be linked</b><p class="muted">A grown-up needs to open <b>Parent → Settings</b> and tap <b>Link as child's iPad</b>. This only happens once.</p></div>`;
    $("#childChores").innerHTML = $("#childPending").innerHTML = $("#childHist").innerHTML = "";
    sync.textContent = ""; $("#childPush").innerHTML = "";
    return;
  }
  $("#childBal").textContent = fmt(balance(d));
  const last = d.ledger.slice().reverse().find(e => e.kind !== "denied");
  $("#childLast").textContent = last ? `Last change: ${kindLabel(last.kind)} ${fmt(last.pence)}` : "Finish a job to start saving";
  $("#childGoal").innerHTML = goalCard(d, false);
  $("#childWeek").innerHTML = weekCard(d);

  const todo = childTodo(d);
  $("#childChores").innerHTML = todo.length
    ? todo.map(c => childChoreCard(d, c)).join("")
    : `<div class="card empty">${d.chores.some(c => c.active) ? "All done for now 🎉" : "No jobs yet. A grown-up can add some."}</div>`;

  const pend = d.pending.slice().sort((a, b) => a.date - b.date);
  $("#childPending").innerHTML = pend.length ? pend.map(s => `
    <div class="card chore">
      ${s.photo ? `<img src="${esc(s.photo)}" alt="" style="width:64px;height:64px;border-radius:12px;object-fit:cover">` : `<div class="ico">✔️</div>`}
      <div class="info"><b>${esc(s.name)}</b><div class="muted">For ${slotLabel(s.slot)} · sent ${shortDate(s.date)}</div></div>
    </div>`).join("") : `<div class="card empty">Nothing waiting.</div>`;

  const hist = d.ledger.slice(-5).reverse();
  $("#childHist").innerHTML = hist.length ? histRows(hist) : `<div class="empty">No money yet.</div>`;
  sync.textContent = navigator.onLine ? "" : "Offline. Anything you send will go through when the internet is back.";
  $("#childPush").innerHTML = pushCard(childS, "reminders when jobs are due");
  $("#childVer").textContent = "Version " + VERSION;
}

function submitDone(chore, photo){
  const S = childS, d = S.data, slot = todaySlot(chore);
  if (!slot) { toast("Not due today", true); return; }
  if (slotDone(d, chore.id, slot)) { toast("Already sent", true); return; }
  // The document id is chore+slot, so a slot can only ever be sent once (unless a parent rejects it).
  setDoc(doc(S.db, "subs", subId(chore.id, slot)), {
    choreId: chore.id, slot, name: chore.name, pence: chore.pence,
    photo: photo || null, status: "pending", date: serverTimestamp()
  }).catch(reportErr);
  toast("Sent! A grown-up will check it.");
}

/* ---------- Parent view ---------- */
function drawParent(){
  const S = parentS, d = S.data;
  show("parent");
  $("#toChildBtn").hidden = true;
  const lockBtn = document.querySelector('#parentView [data-act="parentSignOut"]');
  lockBtn.textContent = childS.user ? "Lock" : "Sign out";
  document.querySelectorAll("[data-tab]").forEach(b => b.classList.toggle("on", b.dataset.tab === tab));
  const body = $("#parentBody");
  const unlinked = Array.isArray(d.pairing) ? d.pairing.filter(p => p.linked !== true) : [];
  $("#setBadge").innerHTML = unlinked.length ? `<span class="badge">${unlinked.length}</span>` : "";
  const pending = d.pending.length;
  $("#reviewBadge").innerHTML = pending ? `<span class="badge">${pending}</span>` : "";

  if (d.family === undefined) { body.innerHTML = `<div class="card empty">Loading…</div>`; return; }
  if (d.family === "denied" || (d.family && !d.family.parents.includes(S.user.uid))) {
    body.innerHTML = `<div class="card"><b>This account is not a parent.</b><p class="muted">Signed in as ${esc(S.user.email || "")}. Ask the family's parent to link it in Settings, or sign out and use a different account.</p></div>`;
    return;
  }
  if (d.family === null) {
    body.innerHTML = `<div class="card"><b>Set up your family</b>
      <p class="muted">You are the first person to sign in, so you will be the parent. After this, only parents can change chores or money.</p>
      <button class="primary" data-act="setupFamily">Make me the parent</button></div>`;
    return;
  }
  if (tab === "bal") body.innerHTML = balanceTab(d);
  if (tab === "chores") body.innerHTML = choresTab(d);
  if (tab === "review") body.innerHTML = reviewTab(d);
  if (tab === "hist") body.innerHTML = historyTab(d);
  if (tab === "goal") body.innerHTML = goalTab(d);
  if (tab === "set") body.innerHTML = settingsTab(d, unlinked);
  if (d.error && d.error !== "permission-denied") body.insertAdjacentHTML("afterbegin", `<div class="card bad">Connection problem (${esc(d.error)}). Retrying…</div>`);
}

function balanceTab(d){
  const b = balance(d);
  const recent = histRows(d.ledger.slice(-3).reverse());
  return `
    <div class="bigbal">
      <div class="lbl">Balance remaining</div>
      <div class="amt" data-act="editBal" style="cursor:pointer" title="Tap to edit">${fmt(b)}</div>
      <div class="sub">Tap the amount to type a new balance · ${d.ledger.length} changes logged</div>
    </div>
    <div class="btns">
      <button class="good-btn" data-act="add">+ Add</button>
      <button data-act="take">− Take out</button>
      <button class="danger" data-act="zero">Set to £0</button>
    </div>
    <h2>This week</h2>
    ${weekCardParent(d)}
    <h2>Latest changes</h2>
    <div class="card">${recent || '<div class="empty">Nothing yet.</div>'}</div>`;
}

function choresTab(d){
  const rows = d.chores.slice().sort((a, b) => a.name.localeCompare(b.name)).map(c => `
    <div class="card chore" style="${c.active ? "" : "opacity:.55"}">
      <div class="ico">${esc(c.icon || "⭐")}</div>
      <div class="info"><b>${esc(c.name)}</b>
        <div class="muted">${fmt(c.pence)} · ${schedLabel(c)} · ${c.photo ? "photo needed" : "no photo"} · ${c.active ? "on" : "off"}</div></div>
      <div style="display:flex;flex-direction:column;gap:6px">
        <button class="small" data-act="editChore" data-id="${esc(c.id)}">Edit</button>
        <button class="small" data-act="toggleChore" data-id="${esc(c.id)}">${c.active ? "Turn off" : "Turn on"}</button>
      </div>
    </div>`).join("");
  return `
    <button class="primary" data-act="newChore" style="width:100%;margin-bottom:14px">+ Add a chore</button>
    ${rows || '<div class="card empty">No chores yet.</div>'}`;
}

function reviewTab(d){
  const pend = d.pending.slice().sort((a, b) => a.date - b.date);
  if (!pend.length) return `<div class="card empty">Nothing to check right now.</div>`;
  return pend.map(s => `
    <div class="card">
      <div style="display:flex;justify-content:space-between;align-items:baseline;gap:10px">
        <b style="font-size:19px">${esc(s.name)}</b>
        <span class="pill">+${fmt(s.pence)}</span>
      </div>
      <div class="muted">For ${slotLabel(s.slot)} · sent ${shortDate(s.date)}</div>
      ${s.photo ? `<img class="thumb" src="${esc(s.photo)}" alt="Photo of the chore">` : `<div class="muted" style="margin:10px 0">No photo sent.</div>`}
      <div class="btns" style="grid-template-columns:1fr 1fr">
        <button class="danger" data-act="reject" data-id="${esc(s.id)}">Not done</button>
        <button class="good-btn" data-act="approve" data-id="${esc(s.id)}">Approve</button>
      </div>
    </div>`).join("");
}

function goalTab(d){
  const g = d.goal;
  if (!g) return `<div class="card"><b>Savings goal</b><p class="muted">Pick one thing to save for. The child sees a progress bar and stars on the home screen.</p>
    <button class="primary" data-act="setGoal">Set a goal</button></div>`;
  const enough = balance(d) >= g.pence;
  return `${goalCard(d, true)}
    <button class="${enough ? "good-btn" : ""}" data-act="redeemGoal" style="width:100%;margin-bottom:10px" ${enough ? "" : "disabled"}>${enough ? "Redeem: take " + fmt(g.pence) + " off the balance" : "Redeem (needs " + fmt(g.pence - balance(d)) + " more)"}</button>
    <div class="btns" style="grid-template-columns:1fr 1fr"><button data-act="setGoal">Change goal</button><button class="danger" data-act="removeGoal">Remove goal</button></div>`;
}

function historyTab(d){
  if (!d.ledger.length) return `<div class="card empty">No history yet.</div>`;
  return `<div class="card">${histRows(d.ledger.slice().reverse())}</div>`;
}

function settingsTab(d, unlinked){
  const f = d.family;
  const reqs = unlinked.length ? unlinked.map(p => `
    <div class="card">
      <b>${esc(p.email || "Unknown account")}</b>
      <div class="muted">Asked to be linked ${shortDate(p.date || p.requestedAt)}</div>
      <div class="btns" style="grid-template-columns:1fr 1fr">
        <button class="primary small" data-act="linkChild" data-id="${esc(p.id)}">Link as child's iPad</button>
        <button class="small" data-act="linkParent" data-id="${esc(p.id)}">Link as a parent</button>
      </div>
    </div>`).join("") : `<div class="card empty">No accounts waiting.</div>`;
  const device = childS.user
    ? `<p class="muted">The child account on this device is ${esc(childS.user.email || "")}.</p>
       <button data-act="removeChildHere">Remove child account from this device</button>`
    : `<p class="muted">This device is not set up as the child's iPad.</p>
       <button data-act="goChildSignin">Use this device as the child's iPad</button>`;
  return `
    <h2 style="margin-top:6px">Accounts waiting to be linked</h2>
    ${reqs}
    <h2>Family</h2>
    <div class="card">
      <div class="muted">Signed in as ${esc(parentS.user.email || "")}</div>
      <div class="muted">Parents: ${f.parents.length} · Child's iPad: ${f.childUid ? "linked" : "not linked yet"}</div>
    </div>
    <h2>Notifications</h2>
    ${childS.user ? `<div class="card"><p class="muted">Approval alerts are set up on your own phone, not on the child's iPad. Open Chore Bank on your phone, sign in, and turn them on in Settings.</p></div>` : (pushCard(parentS, "an alert when a chore needs approving") || `<div class="card"><p class="muted">Notifications are not available yet.</p></div>`)}
    <h2>This device</h2>
    <div class="card">${device}</div>
    <div class="sync">Version ${VERSION}</div>`;
}

/* ---------- Modal ---------- */
function openModal(title, html, okLabel, onOk){
  $("#mTitle").textContent = title;
  $("#mBody").innerHTML = html;
  $("#mOk").textContent = okLabel || "OK";
  $("#mOk").className = "primary";
  $("#mErr").textContent = "";
  modalOk = onOk;
  $("#modal").hidden = false;
  setTimeout(() => { const f = $("#mBody input"); if (f) f.focus(); }, 60);
}
function closeModal(){ $("#modal").hidden = true; modalOk = null; }

const ledgerAdd = (kind, pence, note) => addDoc(collection(parentS.db, "ledger"),
  {kind, pence, note, date: serverTimestamp(), subId: null});

function openAmountModal(kind){
  const d = parentS.data, b = balance(d);
  if (kind === "zero") {
    if (b === 0) { toast("Balance is already £0.00", true); return; }
    openModal("Set balance to £0.00",
      `<p class="muted">The balance is now ${fmt(b)}. This will take all of it out and log the change.</p>
       <div class="field"><label>Note (optional)</label><input type="text" id="mNote" value="Reset by parent"></div>`,
      "Set to £0",
      () => { ledgerAdd("zero", -b, $("#mNote").value.trim()).catch(reportErr); toast("Balance set to £0.00"); return true; });
    $("#mOk").className = "danger";
    return;
  }
  const isAdd = kind === "add";
  openModal(isAdd ? "Add money" : "Take money out",
    `<p class="muted">Balance now: ${fmt(b)}</p>
     <div class="field"><label>Amount (£)</label><input type="number" inputmode="decimal" step="0.01" min="0.01" id="mAmt" placeholder="0.00"></div>
     <div class="field"><label>Note (optional)</label><input type="text" id="mNote" placeholder="${isAdd ? "e.g. Bonus for helping" : "e.g. Bike fund"}"></div>`,
    isAdd ? "Add" : "Take out",
    () => {
      const p = parsePence($("#mAmt").value);
      if (!p) { $("#mErr").textContent = "Enter an amount above £0."; return false; }
      if (!isAdd && p > balance(parentS.data)) { $("#mErr").textContent = `That is more than the balance (${fmt(balance(parentS.data))}).`; return false; }
      ledgerAdd(isAdd ? "add" : "take", isAdd ? p : -p, $("#mNote").value.trim()).catch(reportErr);
      toast(isAdd ? `Added ${fmt(p)}` : `Took out ${fmt(p)}`);
      return true;
    });
}

function openEditBalanceModal(){
  const b = balance(parentS.data);
  openModal("Edit balance",
    `<p class="muted">Type the amount that should be there now. The change is logged with a note.</p>
     <div class="field"><label>New balance (£)</label><input type="number" inputmode="decimal" step="0.01" min="0" id="mAmt" value="${(b / 100).toFixed(2)}"></div>
     <div class="field"><label>Reason (optional)</label><input type="text" id="mNote" placeholder="e.g. Fixing a mistake"></div>`,
    "Save balance",
    () => {
      const raw = $("#mAmt").value.trim();
      const n = parseFloat(raw.replace(",", "."));
      if (raw === "" || isNaN(n) || n < 0) { $("#mErr").textContent = "Enter an amount of £0 or more."; return false; }
      const target = Math.round(n * 100), diff = target - balance(parentS.data);
      if (diff === 0) { $("#mErr").textContent = "That is already the balance."; return false; }
      ledgerAdd("adjust", diff, $("#mNote").value.trim()).catch(reportErr);
      toast("Balance now " + fmt(target));
      return true;
    });
}

function openChoreModal(id){
  const d = parentS.data;
  const c = id ? d.chores.find(x => x.id === id) : null;
  const val = c
    ? {name: c.name, icon: c.icon, amt: (c.pence / 100).toFixed(2), photo: c.photo, schedule: c.schedule, days: c.days || []}
    : {name: "", icon: "⭐", amt: "", photo: true, schedule: "daily", days: []};
  const dayBoxes = DAYS.map((n, i) =>
    `<label><input type="checkbox" data-day="${i}" ${val.days.includes(i) ? "checked" : ""}>${n}</label>`).join("");

  openModal(c ? "Edit chore" : "New chore",
    `<div class="field"><label>Chore name</label><input type="text" id="cName" value="${esc(val.name)}" placeholder="e.g. Feed the cat"></div>
     <div class="field"><label>Picture (an emoji)</label><input type="text" id="cIcon" value="${esc(val.icon)}" maxlength="4"></div>
     <div class="field"><label>Money for each time it's done (£)</label><input type="number" inputmode="decimal" step="0.01" min="0.01" id="cAmt" value="${val.amt}" placeholder="0.50"></div>
     <div class="field"><label>How often</label>
       <select id="cSched">
         <option value="daily" ${val.schedule === "daily" ? "selected" : ""}>Every day</option>
         <option value="weekly" ${val.schedule === "weekly" ? "selected" : ""}>Once a week</option>
         <option value="custom" ${val.schedule === "custom" ? "selected" : ""}>Certain days</option>
       </select></div>
     <div class="field" id="cDaysWrap" ${val.schedule === "custom" ? "" : "hidden"}><label>Which days</label><div class="days">${dayBoxes}</div></div>
     <label class="check"><input type="checkbox" id="cPhoto" ${val.photo ? "checked" : ""}> Photo needed as proof</label>
     ${c ? `<div style="margin-top:22px"><button class="danger" id="mDel">Delete chore</button></div>` : ""}`,
    "Save",
    () => {
      const name = $("#cName").value.trim();
      const icon = $("#cIcon").value.trim() || "⭐";
      const pence = parsePence($("#cAmt").value);
      const schedule = $("#cSched").value;
      const days = [...document.querySelectorAll("#mBody [data-day]")].filter(x => x.checked).map(x => +x.dataset.day);
      if (!name) { $("#mErr").textContent = "Give the chore a name."; return false; }
      if (!pence) { $("#mErr").textContent = "Enter an amount above £0."; return false; }
      if (schedule === "custom" && !days.length) { $("#mErr").textContent = "Pick at least one day."; return false; }
      const data = {name, icon, pence, photo: $("#cPhoto").checked, schedule, days: schedule === "custom" ? days : []};
      if (c) updateDoc(doc(parentS.db, "chores", c.id), data).catch(reportErr);
      else addDoc(collection(parentS.db, "chores"), {...data, active: true, createdAt: serverTimestamp()}).catch(reportErr);
      toast(c ? "Chore updated" : "Chore added");
      return true;
    });

  $("#cSched").addEventListener("change", () => { $("#cDaysWrap").hidden = $("#cSched").value !== "custom"; });
  const del = $("#mDel");
  if (del) del.onclick = async () => {
    if (!del.dataset.armed) { del.dataset.armed = "1"; del.textContent = "Tap again to delete"; return; }
    const b = writeBatch(parentS.db);
    b.delete(doc(parentS.db, "chores", id));
    d.pending.filter(s => s.choreId === id).forEach(s => b.delete(doc(parentS.db, "subs", s.id)));
    closeModal();
    try { await b.commit(); toast("Chore deleted"); } catch (e) { reportErr(e); }
  };
}

function openGoalModal(){
  const g = parentS.data.goal || {name: "", icon: "🎯", pence: 0};
  openModal(parentS.data.goal ? "Change goal" : "Set a goal",
    `<div class="field"><label>What is it?</label><input type="text" id="gName" value="${esc(g.name)}" placeholder="e.g. Battle pass" maxlength="60"></div>
     <div class="field"><label>Picture (an emoji)</label><input type="text" id="gIcon" value="${esc(g.icon)}" maxlength="4"></div>
     <div class="field"><label>Price (£)</label><input type="number" inputmode="decimal" step="0.01" min="0.01" id="gAmt" value="${g.pence ? (g.pence / 100).toFixed(2) : ""}" placeholder="0.00"></div>`,
    "Save goal",
    () => {
      const name = $("#gName").value.trim(), pence = parsePence($("#gAmt").value);
      if (!name) { $("#mErr").textContent = "Say what the goal is."; return false; }
      if (!pence) { $("#mErr").textContent = "Enter a price above £0."; return false; }
      setDoc(doc(parentS.db, "config", "goal"), {name, icon: $("#gIcon").value.trim() || "🎯", pence}).catch(reportErr);
      toast("Goal saved");
      return true;
    });
}
function openRedeemModal(){
  const d = parentS.data, g = d.goal;
  if (!g || balance(d) < g.pence) { toast("Not enough saved yet", true); return; }
  openModal("Redeem " + g.name,
    `<p class="muted">This takes ${fmt(g.pence)} off the balance (${fmt(balance(d))} now), adds it to the history, and clears the goal.</p>`,
    "Redeem",
    () => {
      const db = parentS.db, b = writeBatch(db);
      b.set(doc(collection(db, "ledger")), {kind: "redeem", pence: -g.pence, note: g.name, date: serverTimestamp(), subId: null});
      b.delete(doc(db, "config", "goal"));
      b.commit().then(() => toast("Redeemed: " + g.name)).catch(reportErr);
      return true;
    });
  $("#mOk").className = "good-btn";
}

/* ---------- Approvals ---------- */
async function approve(id){
  const s = parentS.data.pending.find(x => x.id === id);
  if (!s) return;
  const db = parentS.db, b = writeBatch(db);
  b.update(doc(db, "subs", id), {status: "approved", photo: null}); // photo is not kept once checked
  b.set(doc(db, "ledger", "earn_" + id), {kind: "earn", pence: s.pence, note: s.name, date: serverTimestamp(), subId: id});
  try { await b.commit(); toast(`Approved: +${fmt(s.pence)}`); } catch (e) { reportErr(e); }
}
async function reject(id){
  const s = parentS.data.pending.find(x => x.id === id);
  if (!s) return;
  const db = parentS.db, b = writeBatch(db);
  b.update(doc(db, "subs", id), {status: "rejected", photo: null});
  // Keep a permanent record so History can show it (a retry overwrites the submission). No money moves.
  b.set(doc(collection(db, "ledger")), {kind: "denied", pence: 0, missed: s.pence, note: s.name, date: serverTimestamp(), subId: id});
  try { await b.commit(); toast("Marked as not done"); } catch (e) { reportErr(e); }
}

/* ---------- Linking accounts ---------- */
async function link(id, role){
  const db = parentS.db, b = writeBatch(db);
  b.update(doc(db, "config", "family"), role === "child" ? {childUid: id} : {parents: arrayUnion(id)});
  b.update(doc(db, "pairing", id), {linked: true, role});
  try { await b.commit(); toast(role === "child" ? "Child's iPad linked" : "Parent added"); } catch (e) { reportErr(e); }
}

/* ---------- Sign in / out ---------- */
function openSignin(role){
  signinRole = role;
  view = "signin";
  $("#signinTitle").textContent = role === "parent" ? "Parent sign-in" : "Set up child's iPad";
  $("#signinHelp").textContent = role === "parent"
    ? "Sign in with your parent email and password."
    : "Sign in with the child's account. You only do this once on this iPad.";
  $("#siEmail").value = ""; $("#siPass").value = ""; $("#siErr").textContent = "";
  render();
  setTimeout(() => $("#siEmail").focus(), 80);
}
const authMessage = e => ({
  "auth/invalid-credential": "That email or password is not right.",
  "auth/wrong-password": "That email or password is not right.",
  "auth/user-not-found": "That email or password is not right.",
  "auth/invalid-email": "That email address does not look right.",
  "auth/user-disabled": "This account has been turned off.",
  "auth/too-many-requests": "Too many tries. Wait a minute and try again.",
  "auth/network-request-failed": "No internet connection."
}[e.code] || "Could not sign in (" + (e.code || "error") + ").");

async function doSignin(){
  const email = $("#siEmail").value.trim(), pass = $("#siPass").value;
  if (!email || !pass) { $("#siErr").textContent = "Enter your email and password."; return; }
  $("#siBtn").disabled = true; $("#siErr").textContent = "";
  try {
    if (signinRole === "parent") {
      // On the child's iPad a parent stays signed in only for this visit; on their own phone it is remembered.
      await setPersistence(parentS.auth, childS.user ? browserSessionPersistence : browserLocalPersistence);
      await signInWithEmailAndPassword(parentS.auth, email, pass);
      tab = "bal"; view = "parent";
    } else {
      await signInWithEmailAndPassword(childS.auth, email, pass);
      await signOut(parentS.auth); // never leave a parent signed in on the child's device
      view = "child";
    }
  } catch (e) { $("#siErr").textContent = authMessage(e); }
  $("#siBtn").disabled = false;
  render();
}

async function parentSignOut(){
  closeModal();
  if (!childS.user) await unregisterPush(parentS); // own phone: stop alerts once signed out
  await signOut(parentS.auth);
  view = childS.user ? "child" : "welcome";
  if (childS.user) toast("Parent area locked");
  render();
}
function resetIdle(){
  clearTimeout(idleTimer);
  if (parentS && parentS.user && childS.user) idleTimer = setTimeout(parentSignOut, 5 * 60 * 1000);
}

/* ---------- Events ---------- */
document.addEventListener("click", async e => {
  const tabBtn = e.target.closest("[data-tab]");
  if (tabBtn) { tab = tabBtn.dataset.tab; render(); return; }
  const el = e.target.closest("[data-act]");
  if (!el) return;
  const act = el.dataset.act, id = el.dataset.id;
  switch (act) {
    case "parent": if (parentS.user) { view = "parent"; render(); } else openSignin("parent"); break;
    case "goParentSignin": openSignin("parent"); break;
    case "goChildSignin": openSignin("child"); break;
    case "signinBack": view = null; render(); break;
    case "parentSignOut": parentSignOut(); break;
    case "childFromParent": view = "child"; render(); break;
    case "setupFamily":
      setDoc(doc(parentS.db, "config", "family"), {parents: [parentS.user.uid], childUid: null}).catch(reportErr);
      break;
    case "linkChild": link(id, "child"); break;
    case "linkParent": link(id, "parent"); break;
    case "removeChildHere":
      await signOut(childS.auth); resetSession(childS);
      view = "parent"; toast("Child account removed from this device"); render();
      break;
    case "done": {
      const c = childS.data.chores.find(x => x.id === id);
      if (!c) break;
      if (c.photo) { pendingChoreId = id; $("#cam").value = ""; $("#cam").click(); }
      else submitDone(c, null);
      break;
    }
    case "add": openAmountModal("add"); break;
    case "take": openAmountModal("take"); break;
    case "zero": openAmountModal("zero"); break;
    case "editBal": openEditBalanceModal(); break;
    case "newChore": openChoreModal(null); break;
    case "editChore": openChoreModal(id); break;
    case "toggleChore": {
      const c = parentS.data.chores.find(x => x.id === id);
      if (c) updateDoc(doc(parentS.db, "chores", id), {active: !c.active}).catch(reportErr);
      break;
    }
    case "enablePushChild": enablePush(childS); break;
    case "enablePushParent": enablePush(parentS); break;
    case "setGoal": openGoalModal(); break;
    case "redeemGoal": openRedeemModal(); break;
    case "removeGoal": parentS.data.goal && deleteDoc(doc(parentS.db, "config", "goal")).then(() => toast("Goal removed")).catch(reportErr); break;
    case "approve": approve(id); break;
    case "reject": reject(id); break;
  }
});

if (configured) {
  $("#cam").addEventListener("change", e => {
    const file = e.target.files && e.target.files[0];
    const chore = childS.data.chores.find(x => x.id === pendingChoreId);
    if (!file || !chore) return;
    compress(file, dataUrl => submitDone(chore, dataUrl));
  });
  $("#siBtn").addEventListener("click", doSignin);
  $("#siPass").addEventListener("keydown", e => { if (e.key === "Enter") doSignin(); });
  $("#mCancel").addEventListener("click", closeModal);
  $("#mOk").addEventListener("click", () => { if (modalOk && modalOk() !== false) closeModal(); });
  $("#modal").addEventListener("click", e => { if (e.target.id === "modal") closeModal(); });
  document.addEventListener("pointerdown", resetIdle);
  window.addEventListener("online", render);
  window.addEventListener("offline", render);

  // Auth state for both sessions.
  [childS, parentS].forEach(S => onAuthStateChanged(S.auth, user => {
    const changed = (S.user && S.user.uid) !== (user && user.uid);
    S.user = user; S.ready = true;
    if (changed) {
      resetSession(S);
      if (user) (S === childS ? startChild : startParent)();
    }
    resetIdle();
    if (user) registerPush(S, false).catch(() => {}); // refresh the token if notifications were already allowed
    render();
  }));
  initPush();

  // Midnight and Monday roll-over: refresh what is "today" and what counts as "this week".
  const rollover = () => {
    const day = ymd(new Date());
    if (day === lastDay) return;
    lastDay = day;
    [childS, parentS].forEach(S => { if (S.dataOn && S.weekKey !== ymd(startOfWeek(new Date()))) relistenRecent(S); });
    render();
  };
  setInterval(rollover, 30000);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) rollover(); });
}
render();
