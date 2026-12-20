// Run: npx firebase emulators:exec --only firestore "node tests/rules.test.mjs"
import { initializeTestEnvironment, assertSucceeds, assertFails } from "@firebase/rules-unit-testing";
import { doc, setDoc, getDoc, updateDoc, deleteDoc, writeBatch, serverTimestamp, collection, getDocs } from "firebase/firestore";
import { readFileSync } from "node:fs";

const env = await initializeTestEnvironment({
  projectId: "demo-chore-bank",
  firestore: { rules: readFileSync(new URL("../firestore.rules", import.meta.url), "utf8"), host: "127.0.0.1", port: 8080 }
});
let pass = 0, fail = 0;
async function t(name, p) {
  try { await p(); pass++; console.log("  ok  ", name); }
  catch (e) { fail++; console.log("  FAIL", name, "-", String(e.message).split("\n")[0]); }
}
const reset = async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async ctx => {
    const db = ctx.firestore();
    await setDoc(doc(db, "config/family"), { parents: ["mum"], childUid: "kid" });
    await setDoc(doc(db, "chores/c1"), { name: "Make bed", icon: "🛏️", pence: 50, photo: true, active: true, schedule: "daily", days: [] });
    await setDoc(doc(db, "chores/c2"), { name: "Tidy", icon: "🧸", pence: 100, photo: false, active: true, schedule: "weekly", days: [] });
    await setDoc(doc(db, "chores/off"), { name: "Off", icon: "x", pence: 100, photo: false, active: false, schedule: "daily", days: [] });
    await setDoc(doc(db, "ledger/seed"), { kind: "add", pence: 500, note: "", date: new Date(), subId: null });
  });
};
const kid = () => env.authenticatedContext("kid").firestore();
const mum = () => env.authenticatedContext("mum").firestore();
const stranger = () => env.authenticatedContext("eve").firestore();
const anon = () => env.unauthenticatedContext().firestore();
const sub = (o = {}) => ({ choreId: "c1", slot: "D2026-12-12", name: "Make bed", pence: 50, photo: "data:image/jpeg;base64,AAAA", status: "pending", date: serverTimestamp(), ...o });
const subId = "c1_D2026-12-12";

console.log("Child cannot touch money or chores");
await reset();
await t("child can read chores, ledger, subs", async () => { await assertSucceeds(getDocs(collection(kid(), "chores"))); await assertSucceeds(getDocs(collection(kid(), "ledger"))); await assertSucceeds(getDocs(collection(kid(), "subs"))); });
await t("child cannot add to ledger", () => assertFails(setDoc(doc(kid(), "ledger/x"), { kind: "add", pence: 10000, note: "", date: serverTimestamp(), subId: null })));
await t("child cannot fake an earn entry", () => assertFails(setDoc(doc(kid(), "ledger/earn_x"), { kind: "earn", pence: 50, note: "", date: serverTimestamp(), subId: "x" })));
await t("child cannot edit/delete ledger", async () => { await assertFails(updateDoc(doc(kid(), "ledger/seed"), { pence: 99999 })); await assertFails(deleteDoc(doc(kid(), "ledger/seed"))); });
await t("child cannot change a chore's amount", () => assertFails(updateDoc(doc(kid(), "chores/c1"), { pence: 99999 })));
await t("child cannot create or delete chores", async () => { await assertFails(setDoc(doc(kid(), "chores/new"), { name: "x", icon: "x", pence: 100, photo: false, active: true, schedule: "daily", days: [] })); await assertFails(deleteDoc(doc(kid(), "chores/c1"))); });
await t("child cannot change roles", async () => { await assertFails(updateDoc(doc(kid(), "config/family"), { parents: ["mum", "kid"], childUid: "kid" })); await assertFails(setDoc(doc(kid(), "config/family"), { parents: ["kid"], childUid: null })); });

console.log("Child submissions");
await t("child can submit a valid Done", () => assertSucceeds(setDoc(doc(kid(), "subs/" + subId), sub())));
await t("child cannot submit with a bigger amount", async () => { await reset(); await assertFails(setDoc(doc(kid(), "subs/" + subId), sub({ pence: 5000 }))); });
await t("child cannot rename the chore on a submission", () => assertFails(setDoc(doc(kid(), "subs/" + subId), sub({ name: "Hacked" }))));
await t("child cannot submit as already approved", () => assertFails(setDoc(doc(kid(), "subs/" + subId), sub({ status: "approved" }))));
await t("child cannot submit with a wrong doc id", () => assertFails(setDoc(doc(kid(), "subs/anything"), sub())));
await t("child cannot submit an inactive chore", () => assertFails(setDoc(doc(kid(), "subs/off_D2026-12-12"), sub({ choreId: "off", name: "Off", pence: 100, photo: null }))));
await t("child cannot submit without photo when one is needed", () => assertFails(setDoc(doc(kid(), "subs/" + subId), sub({ photo: null }))));
await t("child can submit weekly chore with W slot and no photo", () => assertSucceeds(setDoc(doc(kid(), "subs/c2_W2026-12-07"), sub({ choreId: "c2", slot: "W2026-12-07", name: "Tidy", pence: 100, photo: null }))));
await t("child cannot use a D slot on a weekly chore", () => assertFails(setDoc(doc(kid(), "subs/c2_D2026-12-12"), sub({ choreId: "c2", slot: "D2026-12-12", name: "Tidy", pence: 100, photo: null }))));
await t("child cannot approve their own submission", async () => { await reset(); await setDoc(doc(kid(), "subs/" + subId), sub()); await assertFails(updateDoc(doc(kid(), "subs/" + subId), { status: "approved", photo: null })); });
await t("child cannot overwrite a pending submission", () => assertFails(setDoc(doc(kid(), "subs/" + subId), sub())));
await t("child cannot delete a submission", () => assertFails(deleteDoc(doc(kid(), "subs/" + subId))));

console.log("Parent review");
await t("parent cannot approve without ledger entry", () => assertFails(updateDoc(doc(mum(), "subs/" + subId), { status: "approved", photo: null })));
await t("parent approves with ledger entry in one batch", async () => {
  const m = mum(), b = writeBatch(m);
  b.update(doc(m, "subs/" + subId), { status: "approved", photo: null });
  b.set(doc(m, "ledger/earn_" + subId), { kind: "earn", pence: 50, note: "Make bed", date: serverTimestamp(), subId });
  await assertSucceeds(b.commit());
});
await t("approving twice is blocked", async () => {
  const m = mum(), b = writeBatch(m);
  b.update(doc(m, "subs/" + subId), { status: "approved", photo: null });
  b.set(doc(m, "ledger/earn_" + subId), { kind: "earn", pence: 50, note: "Make bed", date: serverTimestamp(), subId });
  await assertFails(b.commit());
});
await t("child cannot re-send an approved submission", () => assertFails(setDoc(doc(kid(), "subs/" + subId), sub())));
await t("parent rejects, child may resend, parent cannot be bypassed", async () => {
  await reset();
  await setDoc(doc(kid(), "subs/" + subId), sub());
  await assertSucceeds(updateDoc(doc(mum(), "subs/" + subId), { status: "rejected", photo: null }));
  await assertSucceeds(setDoc(doc(kid(), "subs/" + subId), sub()));
});
await t("parent can add, take, zero, adjust", async () => {
  for (const [k, p] of [["add", 100], ["take", -50], ["zero", -550], ["adjust", 1234]])
    await assertSucceeds(setDoc(doc(mum(), "ledger/" + k), { kind: k, pence: p, note: "n", date: serverTimestamp(), subId: null }));
});
await t("parent cannot backdate or use fractional pence", async () => {
  await assertFails(setDoc(doc(mum(), "ledger/bd"), { kind: "add", pence: 1, note: "", date: new Date("2020-01-01"), subId: null }));
  await assertFails(setDoc(doc(mum(), "ledger/fr"), { kind: "add", pence: 1.5, note: "", date: serverTimestamp(), subId: null }));
});
await t("parent can log a denial (£0 move) but not with money or bad fields", async () => {
  await assertSucceeds(setDoc(doc(mum(), "ledger/den1"), { kind: "denied", pence: 0, missed: 50, note: "Make bed", date: serverTimestamp(), subId: "x" }));
  await assertFails(setDoc(doc(mum(), "ledger/den2"), { kind: "denied", pence: 50, missed: 50, note: "n", date: serverTimestamp(), subId: "x" }));
  await assertFails(setDoc(doc(mum(), "ledger/den3"), { kind: "denied", pence: 0, note: "n", date: serverTimestamp(), subId: "x" }));
  await assertFails(setDoc(doc(mum(), "ledger/den4"), { kind: "add", pence: 5, missed: 50, note: "n", date: serverTimestamp(), subId: null }));
});
await t("child cannot log a denial", () => assertFails(setDoc(doc(kid(), "ledger/den5"), { kind: "denied", pence: 0, missed: 50, note: "n", date: serverTimestamp(), subId: "x" })));
await t("parent cannot edit ledger", () => assertFails(updateDoc(doc(mum(), "ledger/seed"), { pence: 1 })));
await t("parent can create a chore with createdAt", () => assertSucceeds(setDoc(doc(mum(), "chores/ca"), { name: "New", icon: "⭐", pence: 75, photo: false, active: true, schedule: "daily", days: [], createdAt: serverTimestamp() })));
await t("parent can manage chores", async () => {
  await assertSucceeds(setDoc(doc(mum(), "chores/n"), { name: "New", icon: "⭐", pence: 75, photo: false, active: true, schedule: "custom", days: [1, 3] }));
  await assertSucceeds(updateDoc(doc(mum(), "chores/n"), { pence: 80 }));
  await assertSucceeds(deleteDoc(doc(mum(), "chores/n")));
});

console.log("Strangers and set-up");
await t("signed-out user reads nothing", async () => { await assertFails(getDocs(collection(anon(), "chores"))); await assertFails(getDoc(doc(anon(), "config/family"))); });
await t("unlinked account reads nothing", async () => { await assertFails(getDocs(collection(stranger(), "ledger"))); await assertFails(getDocs(collection(stranger(), "subs"))); await assertFails(getDoc(doc(stranger(), "config/family"))); });
await t("unlinked account cannot write anything", async () => { await assertFails(setDoc(doc(stranger(), "ledger/x"), { kind: "add", pence: 1, note: "", date: serverTimestamp(), subId: null })); await assertFails(updateDoc(doc(stranger(), "config/family"), { parents: ["eve"], childUid: "kid" })); });
await t("unlinked account can request pairing for itself only", async () => {
  await assertSucceeds(setDoc(doc(stranger(), "pairing/eve"), { email: "e@x.com", requestedAt: serverTimestamp() }));
  await assertFails(setDoc(doc(stranger(), "pairing/other"), { email: "e@x.com", requestedAt: serverTimestamp() }));
  await assertFails(updateDoc(doc(stranger(), "pairing/eve"), { linked: true }));
});
await t("parent can read and link pairing requests", async () => {
  await assertSucceeds(getDocs(collection(mum(), "pairing")));
  const m = mum(), b = writeBatch(m);
  b.update(doc(m, "config/family"), { childUid: "eve" });
  b.update(doc(m, "pairing/eve"), { linked: true });
  await assertSucceeds(b.commit());
});
await t("child cannot list pairing requests", () => assertFails(getDocs(collection(kid(), "pairing"))));
await t("first user can create the family, only as sole parent", async () => {
  await env.clearFirestore();
  await assertFails(setDoc(doc(stranger(), "config/family"), { parents: ["eve", "x"], childUid: null }));
  await assertFails(setDoc(doc(stranger(), "config/family"), { parents: ["someoneelse"], childUid: null }));
  await assertSucceeds(getDoc(doc(stranger(), "config/family")));
  await assertSucceeds(setDoc(doc(stranger(), "config/family"), { parents: ["eve"], childUid: null }));
});
await t("after set-up nobody else can re-create the family", () => assertFails(setDoc(doc(env.authenticatedContext("zed").firestore(), "config/family"), { parents: ["zed"], childUid: null })));
await t("parent cannot remove themselves", () => assertFails(updateDoc(doc(env.authenticatedContext("eve").firestore(), "config/family"), { parents: [] })));

console.log("Notification devices");
await reset();
const dev = (o = {}) => ({ token: "tok1", role: "child", uid: "kid", updatedAt: serverTimestamp(), ...o });
await t("child can register its own device as child", () => assertSucceeds(setDoc(doc(kid(), "devices/tok1"), dev())));
await t("child cannot register as a parent device", () => assertFails(setDoc(doc(kid(), "devices/tok2"), dev({ token: "tok2", role: "parent" }))));
await t("parent registers as parent only", async () => { await assertSucceeds(setDoc(doc(mum(), "devices/tok3"), dev({ token: "tok3", role: "parent", uid: "mum" }))); await assertFails(setDoc(doc(mum(), "devices/tok4"), dev({ token: "tok4", role: "child", uid: "mum" }))); });
await t("cannot register for someone else or mismatched token", async () => { await assertFails(setDoc(doc(kid(), "devices/tok5"), dev({ token: "tok5", uid: "mum" }))); await assertFails(setDoc(doc(kid(), "devices/tok6"), dev({ token: "other" }))); });
await t("stranger cannot register a device", () => assertFails(setDoc(doc(stranger(), "devices/tok7"), dev({ token: "tok7", uid: "eve" }))));
await t("nobody can read devices", async () => { await assertFails(getDoc(doc(kid(), "devices/tok1"))); await assertFails(getDocs(collection(mum(), "devices"))); });
await t("owner can delete own device, others cannot", async () => { await assertFails(deleteDoc(doc(mum(), "devices/tok1"))); await assertSucceeds(deleteDoc(doc(kid(), "devices/tok1"))); });

console.log("Savings goal");
await reset();
const goal = { name: "Battle pass", icon: "🎮", pence: 800 };
await t("child can read goal but not change or delete it", async () => {
  await env.withSecurityRulesDisabled(async ctx => setDoc(doc(ctx.firestore(), "config/goal"), goal));
  await assertSucceeds(getDoc(doc(kid(), "config/goal")));
  await assertFails(setDoc(doc(kid(), "config/goal"), { ...goal, pence: 1 }));
  await assertFails(deleteDoc(doc(kid(), "config/goal")));
});
await t("stranger cannot read goal", () => assertFails(getDoc(doc(stranger(), "config/goal"))));
await t("parent can set, change and validate goal", async () => {
  await assertSucceeds(setDoc(doc(mum(), "config/goal"), { ...goal, pence: 900 }));
  await assertFails(setDoc(doc(mum(), "config/goal"), { ...goal, pence: -5 }));
  await assertFails(setDoc(doc(mum(), "config/goal"), { ...goal, extra: 1 }));
});
await t("child cannot redeem", () => assertFails(setDoc(doc(kid(), "ledger/r"), { kind: "redeem", pence: -900, note: "x", date: serverTimestamp(), subId: null })));
await t("parent redeem must match price and clear the goal", async () => {
  const m = mum();
  let b = writeBatch(m); b.set(doc(m, "ledger/r1"), { kind: "redeem", pence: -900, note: "Battle pass", date: serverTimestamp(), subId: null });
  await assertFails(b.commit()); // goal not cleared
  b = writeBatch(m); b.set(doc(m, "ledger/r2"), { kind: "redeem", pence: -100, note: "x", date: serverTimestamp(), subId: null }); b.delete(doc(m, "config/goal"));
  await assertFails(b.commit()); // wrong amount
  b = writeBatch(m); b.set(doc(m, "ledger/r3"), { kind: "redeem", pence: -900, note: "Battle pass", date: serverTimestamp(), subId: null }); b.delete(doc(m, "config/goal"));
  await assertSucceeds(b.commit());
});
await t("redeem with no goal is refused", () => assertFails(setDoc(doc(mum(), "ledger/r4"), { kind: "redeem", pence: -900, note: "x", date: serverTimestamp(), subId: null })));

console.log(`\n${pass} passed, ${fail} failed`);
await env.cleanup();
process.exit(fail ? 1 : 0);
