// A throwaway guest that queues for an online match and plays it with the
// computer's moves (for testing the app against a real opponent).
// Run: npx tsx scripts/online-bot.ts [seconds-to-wait-before-each-move]
import { createClient } from '@supabase/supabase-js';
import { readFileSync } from 'node:fs';

import { chooseAction } from '../src/core/ai';
import { currentSeatId } from '../src/core/engine';
import type { MatchState } from '../src/core/types';

const env = Object.fromEntries(readFileSync('.env', 'utf8').split('\n').filter((l) => l.includes('=')).map((l) => l.split('=').map((x) => x.trim())));
const c = createClient(env.EXPO_PUBLIC_SUPABASE_URL, env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY, { auth: { persistSession: false } });
const delay = Number(process.argv[2] ?? 2) * 1000;
const call = async (action: string, body: Record<string, unknown> = {}) => {
  const { data, error } = await c.functions.invoke('online', { body: { action, ...body } });
  if (error) throw new Error(action + ' ' + error.message);
  return data;
};
(async () => {
  const { data } = await c.auth.signInAnonymously();
  const uid = data.user!.id;
  await c.from('profiles').insert({ id: uid, name: 'Robo' });
  let matchId: string | undefined;
  for (let i = 0; i < 60 && !matchId; i++) {
    const r = await call('find');
    matchId = r.matchId;
    if (!matchId) await new Promise((r) => setTimeout(r, 3000));
  }
  console.log('match', matchId);
  for (;;) {
    const v = (await call('state', { matchId })).match;
    if (v.status !== 'active') break;
    if (v.turnUser === uid) {
      await new Promise((r) => setTimeout(r, delay));
      const s = v.state as MatchState;
      const a = chooseAction(s, currentSeatId(s), 'medium');
      if (a) await call('play', { matchId, move: a }).catch((e) => console.log(String(e)));
    } else await new Promise((r) => setTimeout(r, 1500));
  }
  console.log('done');
  await c.rpc('delete_account');
  process.exit(0);
})();
