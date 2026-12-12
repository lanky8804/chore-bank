# Chore Bank: Firebase set-up (about 15 minutes, free, no card needed)

You will make one Firebase project, paste its config into the app, publish the security rules, put the app online, and link the iPad.

## 1. Create the project
1. Go to <https://console.firebase.google.com> and choose **Add project**. Name it `chore-bank`. Turn Google Analytics off.

## 2. Turn on sign-in and make the two accounts
1. **Build → Authentication → Get started → Email/Password → Enable → Save.**
2. On the **Users** tab choose **Add user** twice:
   - one for you (a real email and a strong password) – the parent login;
   - one for your child's iPad (any email you like, e.g. `kid@chorebank.example`, plus a password) – you will type it into the iPad once.
3. Optional but recommended once both exist: **Authentication → Settings → User actions**, untick **Enable create (sign-up)** so nobody else can make accounts.

## 3. Create the database and publish the rules
1. **Build → Firestore Database → Create database.** Choose a UK/Europe location (e.g. `europe-west2`, London) and **Production mode**.
2. Open the **Rules** tab, delete what is there, paste in everything from `firestore.rules`, and press **Publish**.
   These rules are what stop the child's account changing the balance. Please do not skip this step.

## 4. Connect the app
1. **Project settings (cog) → General → Your apps → Web (`</>`)**. Register an app called `chore-bank` (no Hosting needed here).
2. Copy the `firebaseConfig` values into `js/firebase-config.js` (`apiKey`, `authDomain`, `projectId`, `appId`). Send me that block, or paste it in yourself; these values are not secrets.

## 5. Put the app online (needs HTTPS)
Easiest is Firebase Hosting, using a terminal on your computer in this folder:
```
npm install -g firebase-tools
firebase login
firebase use --add          # pick your chore-bank project
firebase deploy --only hosting,firestore:rules
```
It prints a `https://….web.app` address. (Any HTTPS static host works too; if you use another address, add it under **Authentication → Settings → Authorized domains**.)

## 6. First run
1. **Your phone/computer:** open the address → **I'm a parent** → sign in → **Make me the parent**. Do this *before* anyone else signs in: the first account to do it becomes the parent.
2. **iPad:** open the address in Safari → **Share → Add to Home Screen** → open it → **Set up this iPad for my child** → sign in with the child account. It will say *Waiting to be linked*.
3. **Your phone:** **Settings** tab → the iPad appears under *Accounts waiting to be linked* → **Link as child's iPad**.
4. Add chores in the **Chores** tab. Done.

To use the parent area on the iPad, tap **Parent** and sign in with your parent email and password. It signs you out again after 5 idle minutes, on **Lock**, or when the app is closed.

## Notes
- **Photos** are shrunk and kept inside the Firestore document, then deleted when you approve or reject. (Firebase's separate Storage product now needs a paid plan, and this keeps everything free.)
- **Offline:** the iPad keeps a copy and sends "Done" taps when the internet returns.
- **Free limits** (Spark plan: 50,000 reads and 20,000 writes a day) are far above what one child needs.
- **Running the rule tests** (optional): `npm i firebase @firebase/rules-unit-testing firebase-tools`, then `npx firebase emulators:exec --only firestore "node tests/rules.test.mjs"`.
