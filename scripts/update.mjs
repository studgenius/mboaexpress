#!/usr/bin/env node
// Brings a local copy up to date in one step:
//   1. downloads the latest code (git pull)
//   2. applies new database changes to the local Supabase, keeping your data
//   3. installs any new web packages
// Run from VS Code: Terminal > Run Task > "MboaExpress: Update",
// or in a terminal at the project folder: node scripts/update.mjs
// Add --reset to rebuild the local database from scratch with sample data.
import { execSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const reset = process.argv.includes('--reset');

const run = (command, cwd = root) => {
  console.log(`\n> ${command}`);
  execSync(command, { cwd, stdio: 'inherit', shell: true });
};
const tryRun = (command, cwd = root) => {
  try { run(command, cwd); return true; } catch { return false; }
};

if (!existsSync(join(root, '.git'))) {
  console.error('This folder was not cloned with Git, so it cannot update itself.\n' +
    'Follow "Update from VS Code" in docs/LOCAL_DEV.md once (clone the repository), then use this task.');
  process.exit(1);
}

// 1. Code. Local edits are kept aside and restored if Git needs it.
if (!tryRun('git pull --ff-only --autostash')) {
  console.error('\nGit could not update automatically (your copy has changes that clash).\n' +
    'In VS Code open Source Control, commit or discard your changes, then run the update again.');
  process.exit(1);
}

// 2. Database.
const dbOk = reset ? tryRun('npx supabase db reset') : tryRun('npx supabase migration up');
if (!dbOk) {
  console.warn('\nThe database was not updated. Is Supabase running? Start it with: npx supabase start\n' +
    'Then run the update again. If the error says a migration conflicts with your local data, run: node scripts/update.mjs --reset');
}

// 3. Web packages.
tryRun('npm install', join(root, 'web'));

console.log('\nDone. Restart the web app (npm run dev in web) and the functions so they pick up the changes.' +
  (dbOk ? '' : '\nThe database step needs your attention (see above).'));
