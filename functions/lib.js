// Pure helpers (no Firebase), so they can be tested. Same slot rules as the app:
// D<yyyy-mm-dd> = a day, W<monday yyyy-mm-dd> = a week.
const TZ = "Europe/London";

// Today's date parts in UK time, whatever time zone the server runs in.
function ukToday(now = new Date()) {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit", weekday: "short" })
    .formatToParts(now).reduce((o, p) => (o[p.type] = p.value, o), {});
  const ymd = `${parts.year}-${parts.month}-${parts.day}`;
  const dayIndex = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].indexOf(parts.weekday); // Monday = 0
  const d = new Date(Date.UTC(+parts.year, +parts.month - 1, +parts.day));
  d.setUTCDate(d.getUTCDate() - dayIndex);
  const monday = d.toISOString().slice(0, 10);
  return { ymd, dayIndex, monday };
}

// The slot a chore is due for today, or null if it is not due today.
function todaySlot(chore, t) {
  if (chore.schedule === "weekly") return "W" + t.monday;
  if (chore.schedule === "daily") return "D" + t.ymd;
  return (chore.days || []).includes(t.dayIndex) ? "D" + t.ymd : null;
}

// Active chores due today that have not been sent (a rejected one counts as not sent).
// subStatusById: { "<choreId>_<slot>": "pending" | "approved" | "rejected" }
function choresStillToDo(chores, subStatusById, t) {
  return chores.filter(c => {
    if (!c.active) return false;
    const slot = todaySlot(c, t);
    if (!slot) return false;
    const st = subStatusById[c.id + "_" + slot];
    return !st || st === "rejected";
  });
}

function reminderText(todo) {
  const names = todo.map(c => `${c.icon || "⭐"} ${c.name}`);
  const list = names.length <= 3 ? names.join(", ") : names.slice(0, 3).join(", ") + ` and ${names.length - 3} more`;
  return { title: todo.length === 1 ? "1 job to do today" : `${todo.length} jobs to do today`, body: list };
}

module.exports = { TZ, ukToday, todaySlot, choresStillToDo, reminderText };
