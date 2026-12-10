// Copies the game rules (src/core) into the online game server function, so
// the server checks moves with exactly the same engine as the app. Deno needs
// explicit .ts extensions on relative imports.
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';

const from = 'src/core';
const to = 'supabase/functions/online/core';
mkdirSync(to, { recursive: true });
for (const f of readdirSync(from).filter((f) => f.endsWith('.ts'))) {
  const src = readFileSync(`${from}/${f}`, 'utf8').replace(/from "(\.\/[a-z]+)"/g, 'from "$1.ts"').replace(/from '(\.\/[a-z]+)'/g, "from '$1.ts'");
  writeFileSync(`${to}/${f}`, `// Generated from src/core/${f} by scripts/sync-online-core.mjs. Do not edit.\n${src}`);
}
console.log('synced', readdirSync(to).join(', '));
