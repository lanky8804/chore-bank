# Chore Bank (Firebase version)

A chore and pocket-money app for one child. Plain HTML, CSS and JavaScript with no build step; the only dependency is the Firebase SDK, loaded as ES modules from Google's CDN (pinned to 13.5.0 in `js/app.js`).

See **SETUP.md** to get it running.

## How it works
- **Real logins.** Parents sign in with Firebase email and password. The child's iPad stays signed in with its own account.
- **Roles** live in one document, `config/family` (`parents: [uid…]`, `childUid`). A new account asks to be linked and a parent approves it in Settings.
- **The child's account can only:** read everything, and send a "Done" for a real, active chore at its real price (one per chore per day/week; resend only after a parent rejects it). It cannot touch chores, the ledger, balance or roles. This is enforced in `firestore.rules`, not just the screens.
- **Money** is the sum of an append-only ledger (`ledger/*`). Parents add entries (earn, add, take out, set to £0, correct); nobody can edit or delete them. Approving a photo writes the "earn" entry and marks the submission approved in one atomic batch.
- **Schedules, slots and the weekly "still to earn"** work as in the prototype (day slots `D…`, week slots `W…`, resets Monday, no carry-over).

## Files
`index.html`, `css/style.css`, `js/app.js`, `js/firebase-config.js` (your config), `manifest.json`, `firestore.rules`, `firebase.json`, `tests/rules.test.mjs`.
