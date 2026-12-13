// Checks rematch on the real server: two guests play (one resigns), one asks
// for a rematch, then the other; a new match between them starts once.
// Run: npx tsx scripts/online-rematch-smoke.ts
import { createClient } from '@supabase/supabase-js';
import { readFileSync } from 'node:fs';

const env = Object.fromEntries(readFileSync('.env', 'utf8').split('\n').filter((l) => l.includes('=')).map((l) => l.split('=').map((x) => x.trim())));
const mk = () => createClient(env.EXPO_PUBLIC_SUPABASE_URL, env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY, { auth: { persistSession: false } });
const caller = (c: ReturnType<typeof mk>) => async (action: string, body: Record<string, unknown> = {}) => {
  const { data, error } = await c.functions.invoke('online', { body: { action, ...body } });
  if (error) {
    let code = error.message;
    try { code = (await (error as any).context.json()).error; } catch {}
    return { error: code };
  }
  return data;
};
(async () => {
  const a = mk(), b = mk();
  const ua = (await a.auth.signInAnonymously()).data.user!.id;
  const ub = (await b.auth.signInAnonymously()).data.user!.id;
  await a.from('profiles').insert({ id: ua, name: 'RematchA' });
  await b.from('profiles').insert({ id: ub, name: 'RematchB' });
  const A = caller(a), B = caller(b);
  console.log('A find', JSON.stringify(await A('find')));
  const r = await B('find');
  console.log('B find', JSON.stringify(r));
  const matchId = r.matchId;
  const resigned = await A('resign', { matchId });
  console.log('after resign status', resigned.match.status, 'rematch', JSON.stringify(resigned.match.rematch));
  // Realtime row should carry the rematch list.
  const got: any[] = [];
  const ch = b.channel('t').on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'online_matches', filter: `id=eq.${matchId}` }, (p) => got.push(p.new)).subscribe();
  await new Promise((r) => setTimeout(r, 2500));
  console.log('A asks', JSON.stringify(await A('rematch', { matchId })));
  console.log('A cancels', JSON.stringify(await A('rematch', { matchId, on: false })));
  console.log('A asks again', JSON.stringify(await A('rematch', { matchId })));
  const [x, y] = await Promise.all([B('rematch', { matchId }), A('rematch', { matchId })]);
  console.log('B asks + A again (same time)', JSON.stringify(x), JSON.stringify(y));
  await new Promise((r) => setTimeout(r, 2000));
  console.log('realtime rows to B', JSON.stringify(got.map((g) => ({ rematch: g.rematch, rematch_id: g.rematch_id }))));
  const next = x.matchId ?? y.matchId;
  const s = await B('state', { matchId: next });
  console.log('new match', s.match?.status, s.match?.state.seats.map((z: any) => z.name).join(' vs '));
  console.log('A active', JSON.stringify(await A('active')));
  await B('resign', { matchId: next });
  // Outsider can't ask.
  const c = mk(); await c.auth.signInAnonymously();
  console.log('outsider', JSON.stringify(await caller(c)('rematch', { matchId })));
  void b.removeChannel(ch);
  console.log('IDS', ua, ub, (await c.auth.getUser()).data.user!.id);
  process.exit(0);
})();
