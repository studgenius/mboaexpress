// Turns on two-step sign-in (TOTP) for the local Supabase:
// finds supabase/config.jsonc (newer CLI) or config.toml (older CLI), creating
// it with `supabase init` if missing, sets auth.mfa.totp enroll_enabled and
// verify_enabled to true, then restarts Supabase.
// Run from VS Code: Terminal > Run Task > "MboaExpress: Turn on two-step sign-in".
import { copyFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const tomlFile = join(root, 'supabase', 'config.toml');
const jsoncFile = join(root, 'supabase', 'config.jsonc');
const run = (args) => spawnSync('npx', args, { cwd: root, stdio: 'inherit', shell: process.platform === 'win32' });

// --- config.toml (older Supabase CLI) --------------------------------------
function patchToml(file) {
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
    lines.splice(start + 1, 0, ...Object.keys(seen).filter((k) => !seen[k]).map((k) => `${k} = true`));
  }
  writeFileSync(file, lines.join('\n'));
}

// --- config.jsonc (newer Supabase CLI) -------------------------------------
// Removes // and /* */ comments and trailing commas, leaving strings alone.
export function stripJsonc(text) {
  let out = '', i = 0, inStr = false;
  while (i < text.length) {
    const c = text[i], n = text[i + 1];
    if (inStr) { out += c; if (c === '\\') { out += n ?? ''; i += 2; continue; } if (c === '"') inStr = false; i++; continue; }
    if (c === '"') { inStr = true; out += c; i++; continue; }
    if (c === '/' && n === '/') { while (i < text.length && text[i] !== '\n') i++; continue; }
    if (c === '/' && n === '*') { i += 2; while (i < text.length && !(text[i] === '*' && text[i + 1] === '/')) i++; i += 2; continue; }
    out += c; i++;
  }
  return out.replace(/,(\s*[}\]])/g, '$1');
}

// Finds the {...} that follows "key": inside text, from position `from`.
function objectAfter(text, key, from = 0, to = text.length) {
  const re = new RegExp(`"${key}"\\s*:\\s*\\{`, 'g');
  re.lastIndex = from;
  const m = re.exec(text);
  if (!m || m.index >= to) return null;
  let depth = 0, inStr = false;
  for (let i = m.index + m[0].length - 1; i < text.length; i++) {
    const c = text[i];
    if (inStr) { if (c === '\\') i++; else if (c === '"') inStr = false; continue; }
    if (c === '"') inStr = true;
    else if (c === '{') depth++;
    else if (c === '}' && --depth === 0) return { open: m.index + m[0].length - 1, close: i };
  }
  return null;
}

function patchJsonc(file) {
  const text = readFileSync(file, 'utf8');
  // Edit in place when auth > mfa > totp exists, keeping comments and layout.
  const auth = objectAfter(text, 'auth');
  const mfa = auth && objectAfter(text, 'mfa', auth.open, auth.close);
  const totp = mfa && objectAfter(text, 'totp', mfa.open, mfa.close);
  if (totp) {
    let body = text.slice(totp.open + 1, totp.close);
    for (const k of ['enroll_enabled', 'verify_enabled']) {
      const re = new RegExp(`"${k}"\\s*:\\s*(true|false)`);
      body = re.test(body) ? body.replace(re, `"${k}": true`) : `\n      "${k}": true,${body}`;
    }
    writeFileSync(file, text.slice(0, totp.open + 1) + body + text.slice(totp.close));
    return;
  }
  // Otherwise rewrite the file as plain JSON (a backup keeps the comments).
  const data = JSON.parse(stripJsonc(text));
  data.auth ??= {};
  data.auth.mfa ??= {};
  data.auth.mfa.totp = { ...(data.auth.mfa.totp ?? {}), enroll_enabled: true, verify_enabled: true };
  copyFileSync(file, `${file}.bak`);
  writeFileSync(file, `${JSON.stringify(data, null, 2)}\n`);
  console.log(`(Your original settings, with comments, are saved in ${file}.bak.)`);
}

let target = existsSync(jsoncFile) ? jsoncFile : existsSync(tomlFile) ? tomlFile : null;
if (!target) {
  console.log('\nNo Supabase settings file yet: creating one with "supabase init".');
  console.log('If it asks about VS Code or IntelliJ settings, answer N.\n');
  run(['supabase', 'init']);
  target = existsSync(jsoncFile) ? jsoncFile : existsSync(tomlFile) ? tomlFile : null;
  if (!target) {
    console.error('\nCould not create the Supabase settings file. Run "npx supabase init" in this folder, then run this task again.');
    process.exit(1);
  }
}

try {
  if (target.endsWith('.jsonc')) patchJsonc(target); else patchToml(target);
} catch (e) {
  console.error(`\nCould not update ${target}: ${e.message}`);
  console.error('Open it and set auth > mfa > totp > enroll_enabled and verify_enabled to true, then restart Supabase.');
  process.exit(1);
}
console.log(`\nTwo-step sign-in is switched on in ${target.replace(root + '/', '')}. Restarting Supabase…\n`);

run(['supabase', 'stop']);
const started = run(['supabase', 'start']);
if (started.status !== 0) {
  console.error('\nSupabase did not restart. Is Docker running? Start it, then run "MboaExpress: Start backend".');
  process.exit(1);
}
console.log('\nDone. Reload the app, then Settings > Sign-in security > Turn on two-step verification.');
