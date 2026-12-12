// Chore Bank notifications (Cloud Functions, 2nd gen).
//  - notifyParents: when the child sends a chore as Done, push to the parents' phones.
//  - morningReminder / afterSchoolReminder: push to the child's iPad if chores are still to do.
// Devices register themselves in the "devices" collection (token, role).
const { onDocumentWritten } = require("firebase-functions/v2/firestore");
const { onSchedule } = require("firebase-functions/v2/scheduler");
const logger = require("firebase-functions/logger");
const admin = require("firebase-admin");
const { TZ, ukToday, choresStillToDo, reminderText } = require("./lib");

admin.initializeApp();
const db = admin.firestore();
const REGION = "europe-west2";
// The address of the live app, opened when a notification is tapped.
const APP_URL = "https://lanky8804.github.io/chore-bank/";

async function sendTo(role, title, body, tag) {
  const snap = await db.collection("devices").where("role", "==", role).get();
  const tokens = snap.docs.map(d => d.data().token).filter(Boolean);
  if (!tokens.length) { logger.info("No " + role + " devices registered"); return; }
  const res = await admin.messaging().sendEachForMulticast({
    tokens,
    data: { title, body, url: APP_URL, tag: tag || "chore-bank" },
    webpush: { headers: { Urgency: "high", TTL: "3600" } }
  });
  // Forget devices that have gone (app removed, notifications turned off).
  const dead = [];
  res.responses.forEach((r, i) => {
    const code = r.error && r.error.code;
    if (code === "messaging/registration-token-not-registered" || code === "messaging/invalid-registration-token") dead.push(tokens[i]);
    else if (r.error) logger.warn("Send failed", code);
  });
  await Promise.all(dead.map(t => db.collection("devices").doc(t).delete()));
  logger.info(`Sent to ${res.successCount}/${tokens.length} ${role} devices`);
}

exports.notifyParents = onDocumentWritten({ document: "subs/{id}", region: REGION }, async event => {
  const after = event.data.after.exists ? event.data.after.data() : null;
  const before = event.data.before.exists ? event.data.before.data() : null;
  if (!after || after.status !== "pending") return;
  if (before && before.status === "pending") return; // only when it newly becomes pending
  await sendTo("parent", `${after.name} is ready to check`, "Open Chore Bank to approve it.", "sub-" + event.params.id);
});

async function remind() {
  const t = ukToday();
  const [choresSnap, subsSnap] = await Promise.all([
    db.collection("chores").where("active", "==", true).get(),
    db.collection("subs").where("date", ">=", new Date(Date.now() - 8 * 86400000)).get()
  ]);
  const chores = choresSnap.docs.map(d => ({ id: d.id, ...d.data() }));
  const status = {};
  subsSnap.docs.forEach(d => { status[d.id] = d.data().status; });
  const todo = choresStillToDo(chores, status, t);
  if (!todo.length) { logger.info("Nothing to remind about"); return; }
  const { title, body } = reminderText(todo);
  await sendTo("child", title, body, "reminder");
}

// UK times. Change the cron text to change when reminders arrive.
exports.morningReminder = onSchedule({ schedule: "30 7 * * *", timeZone: TZ, region: REGION }, remind);
exports.afterSchoolReminder = onSchedule({ schedule: "30 16 * * 1-5", timeZone: TZ, region: REGION }, remind);
