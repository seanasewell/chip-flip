// Plays a full online match between two throwaway guest accounts against the
// real server: pairing, hidden hands, legal moves, wrong-turn rejection,
// realtime updates and the ranked result. Run: npx tsx scripts/online-smoke.ts
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { readFileSync } from 'node:fs';

import { chooseAction } from '../src/core/ai';
import { currentSeatId } from '../src/core/engine';
import type { MatchState } from '../src/core/types';

const env = Object.fromEntries(
  readFileSync('.env', 'utf8')
    .split('\n')
    .filter((l) => l.includes('='))
    .map((l) => l.split('=').map((x) => x.trim()) as [string, string]),
);
const URL = env.EXPO_PUBLIC_SUPABASE_URL;
const KEY = env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY;

async function guest(name: string) {
  const c = createClient(URL, KEY, { auth: { persistSession: false } });
  const { data, error } = await c.auth.signInAnonymously();
  if (error) throw error;
  const uid = data.user!.id;
  const { error: e2 } = await c.from('profiles').insert({ id: uid, name });
  if (e2) throw e2;
  return { c, uid, name };
}

async function call(c: SupabaseClient, action: string, body: Record<string, unknown> = {}) {
  const { data, error } = await c.functions.invoke('online', { body: { action, ...body } });
  if (error) {
    const ctx = (error as { context?: Response }).context;
    const j = ctx ? await ctx.json().catch(() => ({})) : {};
    throw new Error(`${action}: ${(j as { error?: string }).error ?? error.message}`);
  }
  return data;
}

const assert = (ok: unknown, msg: string) => {
  if (!ok) throw new Error('FAILED: ' + msg);
  console.log('  ok -', msg);
};

async function main() {
  const a = await guest('Smoke A');
  const b = await guest('Smoke B');
  console.log('players', a.uid.slice(0, 8), b.uid.slice(0, 8));

  // Realtime: B listens for the new match while waiting.
  let bSawMatch = '';
  const ch = b.c.channel('t').on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'online_matches' }, (p) => (bSawMatch = (p.new as { id: string }).id));
  await new Promise<void>((res) => ch.subscribe((st) => st === 'SUBSCRIBED' && res()));

  const r1 = await call(b.c, 'find');
  assert(r1.waiting, 'first player waits in the queue');
  const r2 = await call(a.c, 'find');
  assert(r2.matchId, 'second player is paired');
  const matchId = r2.matchId as string;
  await new Promise((r) => setTimeout(r, 2500));
  assert(bSawMatch === matchId, 'waiting player hears about the match live');

  const va = (await call(a.c, 'state', { matchId })).match;
  const vb = (await call(b.c, 'state', { matchId })).match;
  const sa = va.state as MatchState;
  const seatA = sa.seats.find((s) => s.userId === a.uid)!.id;
  const seatB = sa.seats.find((s) => s.userId === b.uid)!.id;
  assert(sa.hands[seatA].every((x) => x >= 0) && sa.hands[seatB].every((x) => x === -1), "A sees own hand, not B's");
  assert((vb.state as MatchState).hands[seatA].every((x) => x === -1), "B can't see A's hand");
  assert(sa.deck.every((x) => x === -1), 'deck is hidden');

  // Direct table read can't see the secret state.
  const { data: direct } = await a.c.from('online_matches').select('state').eq('id', matchId).single();
  assert((direct!.state as MatchState).hands[seatA].every((x) => x === -1), 'table copy hides all hands');

  // Wrong player moving is rejected.
  const turnUser = va.turnUser as string;
  const wrong = turnUser === a.uid ? b : a;
  let rejected = false;
  try {
    await call(wrong.c, 'play', { matchId, move: { kind: 'swap', card: 0 } });
  } catch (e) {
    rejected = String(e).includes('not-your-turn');
  }
  assert(rejected, 'moving out of turn is rejected');

  // Play the whole match with the easy AI choosing for whoever is up.
  let moves = 0;
  let view = va;
  while (view.status === 'active' && moves < 200) {
    const who = view.turnUser === a.uid ? a : b;
    const v = (await call(who.c, 'state', { matchId })).match;
    const s = v.state as MatchState;
    const seat = currentSeatId(s);
    const act = chooseAction(s, seat, 'hard');
    if (!act) throw new Error('no action');
    view = (await call(who.c, 'play', { matchId, move: act })).match;
    moves++;
  }
  const end = view.state as MatchState;
  assert(view.status === 'finished', `match finished after ${moves} moves (${end.ending})`);
  const winner = end.seats.find((s) => s.side === end.winnerSide)!.userId;
  assert(view.winner === winner, 'winner recorded on the match');

  const { data: sa2 } = await a.c.from('player_stats').select('played,wins,losses').eq('user_id', a.uid).single();
  const { data: sb2 } = await b.c.from('player_stats').select('played,wins,losses').eq('user_id', b.uid).single();
  assert(sa2!.played === 1 && sb2!.played === 1 && sa2!.wins + sb2!.wins === 1, 'both records updated, one win');

  // Friends invite: A invites B, B gets it live and accepts.
  await a.c.from('friendships').insert({ requester: a.uid, addressee: b.uid });
  await b.c.from('friendships').update({ status: 'accepted' }).eq('requester', a.uid);
  let bInvite = '';
  const ch2 = b.c.channel('inv').on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'online_invites' }, (p) => (bInvite = (p.new as { id: string }).id));
  await new Promise<void>((res) => ch2.subscribe((st) => st === 'SUBSCRIBED' && res()));
  const inv = (await call(a.c, 'invite', { to: b.uid })).invite;
  await new Promise((r) => setTimeout(r, 2500));
  assert(bInvite === inv.id, 'friend hears the invite live');
  const acc = await call(b.c, 'respond', { inviteId: inv.id, accept: true });
  assert(acc.matchId, 'accepting starts a match');
  const m2 = acc.matchId as string;

  // Turn timer: nobody moves for 45 s (+8 s on the first turn), then a card is played for them.
  const before = (await call(a.c, 'state', { matchId: m2 })).match;
  console.log('  waiting out the turn timer…');
  await new Promise((r) => setTimeout(r, Date.parse(before.deadline) - Date.now() + 1500));
  const afterT = (await call(a.c, 'tick', { matchId: m2 })).match;
  assert((afterT.state as MatchState).moveCounter === 1 && afterT.state.timedOut, 'timed-out turn is played automatically');
  assert(afterT.turnUser !== before.turnUser, 'turn passes after a timeout');
  const res = (await call(b.c, 'resign', { matchId: m2 })).match;
  assert(res.status === 'finished' && res.winner === a.uid, 'resigning ends the match for the other player');

  // Finishing frees both players to find again; cancel cleans the queue.
  const again = await call(a.c, 'find');
  assert(again.waiting, 'can queue again after the match');
  await call(a.c, 'cancel');
  await a.c.removeAllChannels();
  await b.c.removeAllChannels();
  // Clean up the throwaway accounts.
  await a.c.rpc('delete_account');
  await b.c.rpc('delete_account');
  console.log('ALL PASSED');
  process.exit(0);
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
