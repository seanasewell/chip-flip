// Checks the bot fallback end to end on the real server: a guest queues,
// nobody comes, after 30 s they get a bot, and the match plays to the end.
// Run: npx tsx scripts/online-bot-smoke.ts
import { createClient } from '@supabase/supabase-js';
import { readFileSync } from 'node:fs';

import { chooseAction } from '../src/core/ai';
import { currentSeatId } from '../src/core/engine';
import type { MatchState } from '../src/core/types';

const env = Object.fromEntries(readFileSync('.env', 'utf8').split('\n').filter((l) => l.includes('=')).map((l) => l.split('=').map((x) => x.trim())));
const c = createClient(env.EXPO_PUBLIC_SUPABASE_URL, env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY, { auth: { persistSession: false } });
const call = async (action: string, body: Record<string, unknown> = {}) => {
  const { data, error } = await c.functions.invoke('online', { body: { action, ...body } });
  if (error) {
    let code = error.message;
    try { code = (await (error as any).context.json()).error; } catch {}
    throw new Error(action + ' ' + code);
  }
  return data;
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
(async () => {
  const { data } = await c.auth.signInAnonymously();
  const uid = data.user!.id;
  await c.from('profiles').insert({ id: uid, name: 'BotSmoke' });
  const t0 = Date.now();
  let r = await call('find');
  console.log('first find', JSON.stringify(r));
  r = await call('find', { bot: true });
  console.log('early bot ask (should wait)', JSON.stringify(r));
  while (Date.now() - t0 < 30_000) { await sleep(5000); r = await call('find', { bot: Date.now() - t0 >= 30_000 }); }
  r = await call('find', { bot: true });
  console.log('after 30s', JSON.stringify(r), Math.round((Date.now() - t0) / 1000) + 's');
  const matchId = r.matchId as string;
  let m = (await call('state', { matchId })).match;
  const botSeat = m.state.seats.find((s: any) => s.userId !== uid);
  console.log('bot seat', botSeat.name, 'bot flag', botSeat.bot, 'first turn', m.turnUser === uid ? 'me' : 'bot');
  let moves = 0, botMoves = 0;
  while (m.status === 'active' && moves < 200) {
    if (m.turnUser === uid) {
      const st = m.state as MatchState;
      const seat = currentSeatId(st);
      const a = chooseAction(st, seat, 'medium');
      try { m = (await call('play', { matchId, move: a })).match; moves++; } catch (e) { console.log('play err', String(e)); m = (await call('state', { matchId })).match; }
    } else {
      const wait = Math.max(0, Date.parse(m.deadline) - Date.now()) + 300;
      if (wait > 6000) console.log('LONG bot wait', wait);
      await sleep(wait);
      const before = m.version;
      m = (await call('tick', { matchId })).match;
      if (m.version > before) botMoves++;
    }
  }
  console.log('finished', m.status, 'winner', m.winner === uid ? 'me' : 'bot', 'my moves', moves, 'bot turns', botMoves);
  const { data: rec } = await c.from('ranked_matches').select('won, mode').eq('user_id', uid);
  console.log('ranked rows for me', JSON.stringify(rec));
  console.log('UID', uid);
})();
