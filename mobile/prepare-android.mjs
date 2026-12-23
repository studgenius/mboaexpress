// Run after `npx cap add android`: our icons, name, permissions and links.
// The android/ folder is generated on each build and never committed.
import fs from 'node:fs';

const main = 'android/app/src/main';
fs.cpSync('res', `${main}/res`, { recursive: true });

const file = `${main}/AndroidManifest.xml`;
let m = fs.readFileSync(file, 'utf8');
const put = (from, to) => { if (!m.includes(from)) throw new Error(`Manifest changed: "${from}" not found`); m = m.replace(from, to); };

// Sign-in tokens must not leave the phone in a backup.
put('android:allowBackup="true"', 'android:allowBackup="false"');
// Links to the site (parcel, trip, payment return) open the app.
const host = JSON.parse(fs.readFileSync('capacitor.config.json', 'utf8')).server.hostname;
put('</activity>', `
            <intent-filter android:autoVerify="true">
                <action android:name="android.intent.action.VIEW" />
                <category android:name="android.intent.category.DEFAULT" />
                <category android:name="android.intent.category.BROWSABLE" />
                <data android:scheme="https" android:host="${host}" />
            </intent-filter>
        </activity>`);
// Only what the app uses. No ACCESS_BACKGROUND_LOCATION: the driver's position
// is shared by a visible service, started when the driver goes online.
const permissions = ['ACCESS_COARSE_LOCATION', 'ACCESS_FINE_LOCATION', 'POST_NOTIFICATIONS', 'FOREGROUND_SERVICE', 'FOREGROUND_SERVICE_LOCATION'];
put('</manifest>', `${permissions.filter((p) => !m.includes(`.${p}"`)).map((p) => `    <uses-permission android:name="android.permission.${p}" />\n`).join('')}    <uses-feature android:name="android.hardware.location.gps" android:required="false" />\n</manifest>`);
fs.writeFileSync(file, m);

const gradle = 'android/app/build.gradle';
let g = fs.readFileSync(gradle, 'utf8');
const run = Number(process.env.BUILD_NUMBER || 1);
if (!/versionCode 1\b/.test(g) || !g.includes('versionName "1.0"')) throw new Error('build.gradle changed: version not found');
g = g.replace(/versionCode 1\b/, `versionCode ${run}`).replace('versionName "1.0"', `versionName "0.1.${run}"`);
fs.writeFileSync(gradle, g);
console.log(`Android project ready, version 0.1.${run}`);
