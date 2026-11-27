# MedCare Admin Portal

Firebase-powered administration portal for the MedCare Flutter app.

## Modules
- Doctors: create, read, update, archive/activate, delete.
- Appointments: read, update date/time/status/payment, cancel and release doctor slots. Permanent deletion is disabled.
- Patients: read, edit profile, activate/deactivate. Permanent deletion is disabled.
- Vaccines: create, read, update, archive/activate, delete.
- Packages: create, read, update, archive/activate, delete.

## Setup
1. Confirm `js/firebase-config.js` points to your Firebase project.
2. Publish the included `firestore.rules` in Firebase Console.
3. Serve the folder through Firebase Hosting or a local web server. ES modules do not work reliably by opening `index.html` directly with `file://`.

## Important
Patient deactivation is stored as `active: false`. Your Flutter login flow should check this field if you want inactive accounts to be blocked from signing in.
