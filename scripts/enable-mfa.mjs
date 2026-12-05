// Turns on two-step sign-in (TOTP) for the local Supabase:
// finds supabase/config.toml (creates it with `supabase init` if missing),
// sets [auth.mfa.totp] enroll_enabled / verify_enabled = true, then restarts.
// Run from VS Code: Terminal > Run Task > "MboaExpress: Turn on two-step sign-in".
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const file = join(root, 'supabase', 'config.toml');
const run = (args) => spawnSync('npx', args, { cwd: root, stdio: 'inherit', shell: process.platform === 'win32' });

if (!existsSync(file)) {
  console.log('\nsupabase/config.toml does not exist yet: creating it with "supabase init".');
  console.log('If it asks about VS Code or IntelliJ settings, answer N.\n');
  run(['supabase', 'init']);
  if (!existsSync(file)) {
    console.error('\nCould not create supabase/config.toml. Run "npx supabase init" in this folder, then run this task again.');
    process.exit(1);
  }
}

const lines = readFileSync(file, 'utf8').split('\n');
const start = lines.findIndex((l) => /^\s*\[auth\.mfa\.totp\]\s*$/.test(l));
if (start === -1) {
  lines.push('', '# Two-step sign-in with an authenticator app (added by MboaExpress)', '[auth.mfa.totp]', 'enroll_enabled = true', 'verify_enabled = true', '');
} else {
  let end = lines.findIndex((l, i) => i > start && /^\s*\[/.test(l));
  if (end === -1) end = lines.length;
  const seen = { enroll_enabled: false, verify_enabled: false };
  for (let i = start + 1; i < end; i++) {
    const m = lines[i].match(/^\s*#?\s*(enroll_enabled|verify_enabled)\s*=/);
    if (m) { lines[i] = `${m[1]} = true`; seen[m[1]] = true; }
  }
  const missing = Object.keys(seen).filter((k) => !seen[k]).map((k) => `${k} = true`);
  lines.splice(start + 1, 0, ...missing);
}
writeFileSync(file, lines.join('\n'));
console.log('\nTwo-step sign-in is switched on in supabase/config.toml. Restarting Supabase…\n');

run(['supabase', 'stop']);
const started = run(['supabase', 'start']);
if (started.status !== 0) {
  console.error('\nSupabase did not restart. Is Docker running? Start it, then run "MboaExpress: Start backend".');
  process.exit(1);
}
console.log('\nDone. In the app: Settings > Sign-in security > Turn on two-step verification.');
