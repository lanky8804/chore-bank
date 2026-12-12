const assert = require("assert");
const { ukToday, todaySlot, choresStillToDo, reminderText } = require("./lib");

// Saturday 12 Dec 2026, midday UK (GMT in winter)
let t = ukToday(new Date("2026-12-12T12:00:00Z"));
assert.deepStrictEqual(t, { ymd: "2026-12-12", dayIndex: 5, monday: "2026-12-07" });
// Just after midnight UK in summer (BST): 23:30 UTC on 14 Jun is already Mon 15 Jun in the UK
t = ukToday(new Date("2026-06-14T23:30:00Z"));
assert.deepStrictEqual(t, { ymd: "2026-06-15", dayIndex: 0, monday: "2026-06-15" });
// Sunday belongs to the week that began the Monday before
t = ukToday(new Date("2026-12-13T10:00:00Z"));
assert.strictEqual(t.monday, "2026-12-07"); assert.strictEqual(t.dayIndex, 6);

t = ukToday(new Date("2026-12-12T12:00:00Z")); // Saturday
const chores = [
  { id: "a", name: "Make bed", icon: "🛏️", active: true, schedule: "daily", days: [] },
  { id: "b", name: "Tidy", icon: "🧸", active: true, schedule: "weekly", days: [] },
  { id: "c", name: "Dishes", icon: "🍽️", active: true, schedule: "custom", days: [0, 2, 4] },   // Mon Wed Fri
  { id: "d", name: "Bins", icon: "🗑️", active: true, schedule: "custom", days: [5] },           // Sat
  { id: "e", name: "Off", icon: "x", active: false, schedule: "daily", days: [] }
];
assert.strictEqual(todaySlot(chores[0], t), "D2026-12-12");
assert.strictEqual(todaySlot(chores[1], t), "W2026-12-07");
assert.strictEqual(todaySlot(chores[2], t), null);
let todo = choresStillToDo(chores, {}, t).map(c => c.id);
assert.deepStrictEqual(todo, ["a", "b", "d"]);
todo = choresStillToDo(chores, { "a_D2026-12-12": "pending", "b_W2026-12-07": "approved", "d_D2026-12-12": "rejected" }, t).map(c => c.id);
assert.deepStrictEqual(todo, ["d"]); // rejected counts as still to do
assert.strictEqual(reminderText([chores[0]]).title, "1 job to do today");
assert.strictEqual(reminderText(chores.slice(0, 4)).body.includes("and 1 more"), true);
console.log("functions helper tests passed");
