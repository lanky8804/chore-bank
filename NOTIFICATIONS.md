# Notifications set-up

Needs the Firebase **Blaze** plan (functions and the scheduler). Needs iOS 16.4+, with the app added to the Home Screen.

1. **Blaze + budget alert.** Firebase console > upgrade plan. Google Cloud console > Billing > Budgets & alerts > create a £2 budget with email alerts.
2. **Push key.** Firebase console > Project settings > Cloud Messaging > Web Push certificates > Generate key pair. Put the public key in `js/firebase-config.js` as `vapidKey`.
3. **Deploy key for GitHub.** Firebase console > Project settings > Service accounts > Generate new private key (downloads a JSON file).
   Then Google Cloud console > IAM > find the `firebase-adminsdk-…` account > Edit > add roles **Editor**, **Cloud Functions Admin** and **Service Account User**.
4. **GitHub secret.** Repo > Settings > Secrets and variables > Actions > New repository secret, name `FIREBASE_SERVICE_ACCOUNT`, value = the whole contents of the JSON file.
5. **Deploy.** Repo > Actions > Deploy to Firebase > Run workflow. (It also runs whenever `functions/` or the rules change.)
6. **Turn on on each device.** Child's iPad: open the Home Screen app, tap *Turn on notifications*, Allow. Parent's phone: Home Screen app, sign in, Settings tab > *Turn on notifications*.

Reminder times are in `functions/index.js` (07:30 daily, 16:30 weekdays, UK time).
