// Chip Flip online game server (Supabase Edge Function).
//
// The only place online matches change. It pairs players, deals, checks every
// move with the same engine the app uses (core/, synced from src/core), keeps
// the deck and each player's hand hidden from the other, runs the 45-second
// turn timer and records ranked results for both players.
//
// POST { action, ... } with the player's Supabase session token.
import { createClient } from 'npm:@supabase/supabase-js@2';

import { chooseAction } from './core/ai.ts';
import { createMatch, currentSeatId, forfeit, play, sequenceCount } from './core/engine.ts';
import { randomSeed } from './core/rng.ts';
import type { Action, MatchState, Seat } from './core/types.ts';

const TURN_MS = 45_000;
/** Turns in a row a player can miss before they forfeit. */
const MAX_TIMEOUTS = 3;
const INVITE_MS = 2 * 60_000;
/** After a match ends, both players have this long to ask for a rematch. */
const REMATCH_MS = 60_000;
/** After this long in the queue with nobody found, the player may get a bot. */
const BOT_AFTER_MS = 25_000;
/** The bot's seat. Not a real account: never recorded, reported or paired. */
const BOT_ID = '00000000-0000-4000-8000-0000000b0700';
const BOT_NAMES = ['Nova', 'Rook', 'Pixel', 'Echo', 'Jinx', 'Blaze', 'Maple', 'Orbit', 'Juno', 'Ziggy'];
/** How long the bot "thinks" before its card goes down. */
const botDelay = () => 1600 + Math.floor(Math.random() * 1800);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
  auth: { persistSession: false, autoRefreshToken: false },
});

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

class Fail extends Error {
  constructor(
    public code: string,
    public status = 400,
  ) {
    super(code);
  }
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });

interface Row {
  id: string;
  status: 'active' | 'finished';
  players: string[];
  names: string[];
  state: MatchState & { timedOut?: string | null };
  turn_user: string | null;
  deadline: string | null;
  winner: string | null;
  version: number;
  updated_at: string;
  rematch: string[] | null;
  rematch_id: string | null;
}

// ---------------------------------------------------------------- helpers

async function nameOf(uid: string): Promise<string> {
  if (uid === BOT_ID) return BOT_NAMES[Math.floor(Math.random() * BOT_NAMES.length)];
  const { data } = await admin.from('profiles').select('name').eq('id', uid).maybeSingle();
  return (data?.name as string | undefined)?.trim() || 'Player';
}

async function ratingOf(uid: string): Promise<number> {
  const { data } = await admin.rpc('online_rating', { p_user: uid });
  return typeof data === 'number' ? data : 1000;
}

/** The match as one player may see it: their own hand, everyone else's
 *  hand and the deck as face-down cards. `viewer` null hides every hand. */
function viewFor(s: MatchState, viewer: string | null, timedOut: string | null = null) {
  const hands: Record<string, number[]> = {};
  for (const seat of s.seats) hands[seat.id] = seat.userId === viewer ? s.hands[seat.id] : s.hands[seat.id].map(() => -1);
  return { ...s, deck: s.deck.map(() => -1), hands, rng: 0, timedOut };
}

async function loadRow(matchId: string, uid: string): Promise<Row> {
  const { data, error } = await admin.from('online_matches').select('*').eq('id', matchId).maybeSingle();
  if (error) throw new Fail('server', 500);
  if (!data || !(data.players as string[]).includes(uid)) throw new Fail('not-found', 404);
  return data as Row;
}

async function loadSecret(matchId: string): Promise<{ state: MatchState; timeouts: number[] }> {
  const { data, error } = await admin.rpc('online_secret_get', { p_match: matchId });
  if (error || !data) throw new Fail('server', 500);
  return data as { state: MatchState; timeouts: number[] };
}

function userOfSeat(s: MatchState, seatId: string) {
  return s.seats.find((x) => x.id === seatId)!.userId!;
}

/** Saves a new state if nobody else changed the match first. */
async function save(row: Row, s: MatchState, timeouts: number[], timedOut: string | null = null): Promise<Row> {
  const over = s.phase === 'over';
  const winner = over && s.winnerSide != null ? s.seats.find((x) => x.side === s.winnerSide)!.userId! : null;
  const nextUser = over ? null : userOfSeat(s, currentSeatId(s));
  const patch = {
    state: viewFor(s, null, timedOut),
    status: over ? 'finished' : 'active',
    turn_user: nextUser,
    // The bot's turn ends after a short "thinking" pause; the app's turn
    // timer asks the server to play it then.
    deadline: over ? null : new Date(Date.now() + (nextUser === BOT_ID ? botDelay() : TURN_MS)).toISOString(),
    winner,
    version: row.version + 1,
    updated_at: new Date().toISOString(),
  };
  const { data, error } = await admin.from('online_matches').update(patch).eq('id', row.id).eq('version', row.version).select('*');
  if (error) throw new Fail('server', 500);
  if (!data?.length) throw new Fail('conflict', 409);
  const { error: e2 } = await admin.rpc('online_secret_put', { p_match: row.id, p_state: s, p_timeouts: timeouts });
  if (e2) throw new Fail('server', 500);
  if (over) await recordResults(s);
  return data[0] as Row;
}

/** Ranked results for both players, each rated against the other. Against
 *  a bot only the real player is recorded, rated as an even match. */
async function recordResults(s: MatchState) {
  const players = s.seats.map((seat) => ({ seat, uid: seat.userId! }));
  const ratings = await Promise.all(players.map((p) => ratingOf(p.uid)));
  const vsBot = players.some((p) => p.uid === BOT_ID);
  await Promise.all(
    players.map((p, i) =>
      p.uid === BOT_ID ? null : admin.rpc('online_record', {
        p_user: p.uid,
        p_match: s.id,
        p_won: s.winnerSide === p.seat.side,
        p_forfeit: s.forfeitedBy === p.seat.id,
        p_sequences: sequenceCount(s, p.seat.side),
        p_opp: vsBot ? ratings[i] : ratings[1 - i],
      }),
    ),
  );
}

async function createOnlineMatch(users: string[], source: 'queue' | 'invite' | 'bot' | 'rematch', opts: { id?: string; names?: string[] } = {}): Promise<string> {
  const names = opts.names ?? (await Promise.all(users.map(nameOf)));
  const seats: Seat[] = users.map((uid, i) => ({
    id: `p${i}`,
    name: names[i],
    kind: 'local',
    side: i,
    glyph: names[i][0]?.toUpperCase() ?? '?',
    hue: [250, 305][i],
    photo: null,
    userId: uid,
    ...(uid === BOT_ID ? { bot: true } : {}),
  }));
  const id = opts.id ?? crypto.randomUUID();
  const s: MatchState = { ...createMatch({ mode: 'h2h', seats, seed: randomSeed() }), id, colors: [0, 1] };
  const { error } = await admin.from('online_matches').insert({
    id,
    mode: 'h2h',
    players: users,
    names,
    state: viewFor(s, null),
    turn_user: userOfSeat(s, currentSeatId(s)),
    // A little longer for the first turn while both phones open the match.
    deadline: new Date(Date.now() + (userOfSeat(s, currentSeatId(s)) === BOT_ID ? botDelay() + 2_500 : TURN_MS + 8_000)).toISOString(),
    source,
  });
  if (error) throw new Fail('server', 500);
  const { error: e2 } = await admin.rpc('online_secret_put', { p_match: id, p_state: s, p_timeouts: [0, 0] });
  if (e2) throw new Fail('server', 500);
  return id;
}

async function activeMatchOf(uid: string): Promise<string | null> {
  const { data } = await admin.from('online_matches').select('id').contains('players', [uid]).eq('status', 'active').order('created_at', { ascending: false }).limit(1);
  return (data?.[0]?.id as string | undefined) ?? null;
}

/** If the player whose turn it is ran out of time: a card is played for
 *  them (or, after MAX_TIMEOUTS in a row, they forfeit). */
async function settleTimeout(row: Row): Promise<Row> {
  if (row.status !== 'active' || !row.deadline || Date.parse(row.deadline) > Date.now()) return row;
  const { state, timeouts } = await loadSecret(row.id);
  if (state.phase !== 'playing') return row;
  const seatId = currentSeatId(state);
  if (userOfSeat(state, seatId) === BOT_ID) return save(row, await botTurn(state, seatId), timeouts);
  const idx = state.seats.findIndex((x) => x.id === seatId);
  const t = timeouts.slice();
  t[idx] = (t[idx] ?? 0) + 1;
  if (t[idx] >= MAX_TIMEOUTS) return save(row, forfeit(state, seatId), t, seatId);
  const a = chooseAction(state, seatId, 'easy');
  const out = a ? play(state, seatId, a) : null;
  if (!out || !out.ok) return save(row, forfeit(state, seatId), t, seatId);
  // A dead-card swap keeps the turn; play once more so the turn passes.
  let next = out.state;
  if (next.phase === 'playing' && currentSeatId(next) === seatId) {
    const b = chooseAction(next, seatId, 'easy');
    const again = b && b.kind !== 'swap' ? play(next, seatId, b) : null;
    next = again && again.ok ? again.state : forfeit(next, seatId);
  }
  return save(row, next, t, seatId);
}

/** The bot plays its turn, about as strong as the real player. */
async function botTurn(state: MatchState, seatId: string): Promise<MatchState> {
  const human = state.seats.find((x) => x.userId !== BOT_ID)!.userId!;
  const rating = await ratingOf(human);
  // Gentler steps: most players meet easy and medium bots; hard only on a long winning run.
  const level = rating < 1050 ? 'easy' : rating > 1300 ? 'hard' : 'medium';
  let next = state;
  // A dead-card swap keeps the turn, so allow a couple of tries.
  for (let i = 0; i < 3 && next.phase === 'playing' && currentSeatId(next) === seatId; i++) {
    const a = chooseAction(next, seatId, level);
    const out = a ? play(next, seatId, a) : null;
    if (!out || !out.ok) break;
    next = out.state;
  }
  return next.phase === 'playing' && currentSeatId(next) === seatId ? forfeit(next, seatId) : next;
}

async function viewResponse(row: Row, uid: string) {
  const { state } = await loadSecret(row.id);
  return {
    match: {
      id: row.id,
      status: row.status,
      version: row.version,
      deadline: row.deadline,
      turnUser: row.turn_user,
      winner: row.winner,
      state: viewFor(state, uid, row.state?.timedOut ?? null),
      rematch: rematchOf(row),
    },
  };
}

/** Who has asked for a rematch, and until when they can. */
function rematchOf(row: Row) {
  if (row.status !== 'finished') return null;
  return { asked: row.rematch ?? [], nextId: row.rematch_id, until: Date.parse(row.updated_at) + REMATCH_MS };
}

/** Starts the rematch once, whoever gets here first. */
async function startRematch(row: Row): Promise<string> {
  const id = crypto.randomUUID();
  const { data: claimed } = await admin.from('online_matches').update({ rematch_id: id }).eq('id', row.id).is('rematch_id', null).select('id');
  if (!claimed?.length) {
    const { data } = await admin.from('online_matches').select('rematch_id').eq('id', row.id).maybeSingle();
    if (data?.rematch_id) return data.rematch_id as string;
    throw new Fail('server', 500);
  }
  const users = Math.random() < 0.5 ? row.players.slice() : row.players.slice().reverse();
  const names = users.map((u) => row.names[row.players.indexOf(u)]);
  await admin.from('online_queue').delete().in('user_id', row.players.filter((u) => u !== BOT_ID));
  return createOnlineMatch(users, users.includes(BOT_ID) ? 'bot' : 'rematch', { id, names });
}

// ---------------------------------------------------------------- actions

async function handle(uid: string, body: Record<string, unknown>) {
  switch (body.action) {
    case 'find': {
      const current = await activeMatchOf(uid);
      if (current) return { matchId: current };
      const other = await admin.rpc('online_pair', { p_user: uid, p_name: await nameOf(uid), p_rating: await ratingOf(uid) });
      if (other.error) throw new Fail('server', 500);
      if (!other.data) {
        // Nobody found for a while: play a bot instead, if the player asked.
        if (body.bot === true) {
          const { data: q } = await admin.from('online_queue').select('joined_at').eq('user_id', uid).maybeSingle();
          if (q && Date.now() - Date.parse(q.joined_at as string) >= BOT_AFTER_MS) {
            await admin.from('online_queue').delete().eq('user_id', uid);
            const pair = Math.random() < 0.5 ? [BOT_ID, uid] : [uid, BOT_ID];
            return { matchId: await createOnlineMatch(pair, 'bot'), bot: true };
          }
        }
        return { waiting: true };
      }
      const pair = Math.random() < 0.5 ? [other.data as string, uid] : [uid, other.data as string];
      return { matchId: await createOnlineMatch(pair, 'queue') };
    }
    case 'cancel': {
      await admin.from('online_queue').delete().eq('user_id', uid);
      return { ok: true };
    }
    case 'active': {
      return { matchId: await activeMatchOf(uid) };
    }
    case 'invite': {
      const to = String(body.to ?? '');
      if (!UUID.test(to) || to === uid) throw new Fail('bad-request');
      const { data: f } = await admin
        .from('friendships')
        .select('id')
        .eq('status', 'accepted')
        .or(`and(requester.eq.${uid},addressee.eq.${to}),and(requester.eq.${to},addressee.eq.${uid})`)
        .limit(1);
      if (!f?.length) throw new Fail('not-friends', 403);
      await admin.from('online_invites').update({ status: 'cancelled' }).eq('from_user', uid).eq('status', 'pending');
      const { data, error } = await admin
        .from('online_invites')
        .insert({ from_user: uid, to_user: to, from_name: await nameOf(uid), to_name: await nameOf(to), expires_at: new Date(Date.now() + INVITE_MS).toISOString() })
        .select('*')
        .single();
      if (error) throw new Fail('server', 500);
      return { invite: data };
    }
    case 'cancelInvite': {
      await admin.from('online_invites').update({ status: 'cancelled' }).eq('id', String(body.inviteId)).eq('from_user', uid).eq('status', 'pending');
      return { ok: true };
    }
    case 'respond': {
      const { data: inv } = await admin.from('online_invites').select('*').eq('id', String(body.inviteId)).eq('to_user', uid).maybeSingle();
      if (!inv || inv.status !== 'pending') throw new Fail('invite-gone', 410);
      if (Date.parse(inv.expires_at) < Date.now()) {
        await admin.from('online_invites').update({ status: 'expired' }).eq('id', inv.id);
        throw new Fail('invite-gone', 410);
      }
      if (!body.accept) {
        await admin.from('online_invites').update({ status: 'declined' }).eq('id', inv.id).eq('status', 'pending');
        return { ok: true };
      }
      if ((await activeMatchOf(uid)) || (await activeMatchOf(inv.from_user))) throw new Fail('busy', 409);
      const { data: claimed } = await admin.from('online_invites').update({ status: 'accepted' }).eq('id', inv.id).eq('status', 'pending').select('id');
      if (!claimed?.length) throw new Fail('invite-gone', 410);
      const matchId = await createOnlineMatch(Math.random() < 0.5 ? [inv.from_user, uid] : [uid, inv.from_user], 'invite');
      await admin.from('online_invites').update({ match_id: matchId }).eq('id', inv.id);
      await admin.from('online_queue').delete().in('user_id', [uid, inv.from_user]);
      return { matchId };
    }
    case 'rematch': {
      const row = await loadRow(String(body.matchId), uid);
      if (row.status !== 'finished') throw new Fail('not-over', 409);
      if (row.rematch_id) return { matchId: row.rematch_id };
      const on = body.on !== false;
      if (on && Date.now() > Date.parse(row.updated_at) + REMATCH_MS) throw new Fail('rematch-expired', 410);
      const other = row.players.find((p) => p !== uid)!;
      if (on && other !== BOT_ID) {
        const { data: blocked } = await admin.rpc('is_blocked', { a: uid, b: other });
        if (blocked) throw new Fail('rematch-expired', 410);
      }
      const { data, error } = await admin.rpc('online_rematch_ask', { p_match: row.id, p_user: uid, p_on: on });
      if (error) throw new Fail('server', 500);
      const res = (data as { asked: string[]; next_id: string | null }[] | null)?.[0];
      if (!res) {
        // Someone already started it.
        const fresh = await loadRow(row.id, uid);
        if (fresh.rematch_id) return { matchId: fresh.rematch_id };
        throw new Fail('rematch-expired', 410);
      }
      if (!on) return { ok: true };
      // The bot always says yes.
      const both = other === BOT_ID || row.players.every((p) => res.asked.includes(p));
      if (!both) return { waiting: true };
      if ((await activeMatchOf(uid)) || (other !== BOT_ID && (await activeMatchOf(other)))) throw new Fail('busy', 409);
      return { matchId: await startRematch(row) };
    }
    case 'state': {
      const row = await settleTimeout(await loadRow(String(body.matchId), uid));
      return viewResponse(row, uid);
    }
    case 'tick': {
      const row = await settleTimeout(await loadRow(String(body.matchId), uid));
      return viewResponse(row, uid);
    }
    case 'play': {
      let row = await loadRow(String(body.matchId), uid);
      row = await settleTimeout(row);
      if (row.status !== 'active') throw new Fail('over', 409);
      if (row.turn_user !== uid) throw new Fail('not-your-turn', 409);
      const { state, timeouts } = await loadSecret(row.id);
      const seatId = currentSeatId(state);
      const out = play(state, seatId, body.move as Action);
      if (!out.ok) throw new Fail(out.error, 422);
      const t = timeouts.slice();
      t[state.seats.findIndex((x) => x.id === seatId)] = 0;
      row = await save(row, out.state, t);
      return viewResponse(row, uid);
    }
    case 'resign': {
      let row = await loadRow(String(body.matchId), uid);
      if (row.status !== 'active') return viewResponse(row, uid);
      const { state, timeouts } = await loadSecret(row.id);
      const seat = state.seats.find((x) => x.userId === uid)!;
      row = await save(row, forfeit(state, seat.id), timeouts);
      return viewResponse(row, uid);
    }
    default:
      throw new Fail('unknown-action');
  }
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  try {
    const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
    const { data: auth } = await admin.auth.getUser(token);
    const uid = auth?.user?.id;
    if (!uid) throw new Fail('unauthorized', 401);
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    return json(await handle(uid, body));
  } catch (e) {
    if (e instanceof Fail) return json({ error: e.code }, e.status);
    console.error(e);
    return json({ error: 'server' }, 500);
  }
});
