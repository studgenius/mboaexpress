# MboaExpress for Android

The site in `web/`, packed as an app with [Capacitor](https://capacitorjs.com). There is one code base: a change in `web/` reaches the app at its next build.

What the app adds to the site:

* the driver's position keeps going out with the screen off, while online, with a visible notification;
* installed like any app, opens links to the site (parcel, trip, payment return), Android back button, phone sharing.

`web/src/lib/native.ts` holds everything that differs from a browser.

## Build

Actions > Android app > Run workflow. The file lands on the release page **android-test** (`MboaExpress-test.apk`). Nothing has to be installed on a computer.

The test app is called "MboaExpress Test" (`cm.mboaexpress.test`) and is signed with `test.keystore`, whose password is public: it must never sign the real app.

## Before Google Play

1. The final name of the package (`cm.mboaexpress.app` is proposed). It can never change after publication.
2. A secret signing key, kept in GitHub secrets and in a safe place, and a signed `.aab` file.
3. Firebase (free) for notifications when the app is closed. Browser notifications do not exist inside the app.
4. Declarations in Play Console: location in a foreground service (with a short video), data collected, account deletion page (`/delete-account`), privacy policy (`/privacy`).
5. The production database and address instead of the test ones.
