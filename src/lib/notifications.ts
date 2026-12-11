// The Lobby's notification bell: friend requests, accepted requests, game
// invites (live and missed) and online matches waiting on your turn. Built
// from the friends list, invites and matches on the server, kept up to date
// live, with "seen" remembered on this phone.
import type { RealtimeChannel } from '@supabase/supabase-js';
import { useSyncExternalStore } from 'react';

import { friends, type Friendship } from './friends';
import { kv } from './kv';
import type { Invite } from './online';
import { photosFor } from './photo';
import { profile } from './profile';
import { safety } from './safety';
import { supabase } from './supabase';

export type Note =
  | { kind: 'friend_request'; id: string; at: number; name: string; userId: string; photo: string | null; friendship: Friendship }
  | { kind: 'friend_accepted'; id: string; at: number; name: string; userId: string; photo: string | null }
  | { kind: 'invite'; id: string; at: number; name: string; userId: string; photo: string | null; invite: Invite }
  | { kind: 'missed_invite'; id: string; at: number; name: string; userId: string; photo: string | null }
  | { kind: 'your_turn'; id: string; at: number; name: string; userId: string; photo: string | null; matchId: string };

interface State {
  notes: Note[];
  unread: number;
}

const SEEN_KEY = 'cf.notesSeen';
const DAY = 24 * 60 * 60 * 1000;

let state: State = { notes: [], unread: 0 };
let raw: { invites: Invite[]; matches: MatchRow[] } = { invites: [], matches: [] };
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

type MatchRow = { id: string; players: string[]; names: string[]; turn_user: string | null; updated_at: string };

const seenAt = () => Number(kv.get(SEEN_KEY) ?? 0);

/** Recomputes the list from friends, invites and matches. */
function rebuild() {
  const me = profile.get().userId;
  if (!me) {
    state = { notes: [], unread: 0 };
    emit();
    return;
  }
  const now = Date.now();
  const notes: Note[] = [];
  for (const f of friends.get().list) {
    if (safety.isBlocked(f.other.id)) continue;
    if (f.kind === 'incoming') notes.push({ kind: 'friend_request', id: `fr:${f.id}`, at: f.since, name: f.other.name, userId: f.other.id, photo: f.other.photo, friendship: f });
    else if (f.kind === 'friend' && f.mine && now - f.since < 14 * DAY) notes.push({ kind: 'friend_accepted', id: `fa:${f.id}`, at: f.since, name: f.other.name, userId: f.other.id, photo: f.other.photo });
  }
  const photoOf = (id: string) => friends.get().list.find((f) => f.other.id === id)?.other.photo ?? photoCache.get(id) ?? null;
  for (const inv of raw.invites) {
    if (inv.to_user !== me || safety.isBlocked(inv.from_user)) continue;
    const live = inv.status === 'pending' && Date.parse(inv.expires_at) > now;
    const missed = (inv.status === 'pending' || inv.status === 'expired') && !live;
    if (live) notes.push({ kind: 'invite', id: `in:${inv.id}`, at: Date.parse(inv.created_at), name: inv.from_name, userId: inv.from_user, photo: photoOf(inv.from_user), invite: inv });
    else if (missed) notes.push({ kind: 'missed_invite', id: `mi:${inv.id}`, at: Date.parse(inv.created_at), name: inv.from_name, userId: inv.from_user, photo: photoOf(inv.from_user) });
  }
  for (const m of raw.matches) {
    if (m.turn_user !== me || m.id === watching) continue;
    const i = m.players.indexOf(me);
    const other = m.players[1 - i];
    notes.push({ kind: 'your_turn', id: `yt:${m.id}`, at: Date.parse(m.updated_at), name: m.names[1 - i] ?? 'Your opponent', userId: other, photo: photoOf(other), matchId: m.id });
  }
  notes.sort((a, b) => b.at - a.at);
  const seen = seenAt();
  state = { notes, unread: notes.filter((n) => n.at > seen).length };
  emit();
}

const photoCache = new Map<string, string | null>();
/** The online match on screen right now: its turns aren't news. */
let watching: string | null = null;
const openers = new Set<() => void>();
let channel: RealtimeChannel | null = null;
let forUser: string | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;

export const notifications = {
  subscribe(fn: () => void) {
    listeners.add(fn);
    const offFriends = friends.subscribe(rebuild);
    const offBlocks = safety.subscribe(rebuild);
    return () => {
      listeners.delete(fn);
      offFriends();
      offBlocks();
    };
  },
  get: () => state,
  seenAt,

  /** Fetches invites and matches, and refreshes the friends list. */
  async refresh() {
    const me = profile.get().userId;
    if (!me) return;
    const since = new Date(Date.now() - DAY).toISOString();
    const [inv, mt] = await Promise.all([
      supabase.from('online_invites').select('*').eq('to_user', me).gte('created_at', since).order('created_at', { ascending: false }).limit(20),
      supabase.from('online_matches').select('id, players, names, turn_user, updated_at').eq('status', 'active'),
      friends.refresh(),
    ]);
    raw = { invites: (inv.data ?? []) as Invite[], matches: (mt.data ?? []) as MatchRow[] };
    const ids = [...new Set([...raw.invites.map((i) => i.from_user), ...raw.matches.flatMap((m) => m.players)])].filter((id) => id !== me);
    if (ids.length) {
      const photos = await photosFor(ids).catch(() => new Map<string, string | null>());
      photos.forEach((v, k) => photoCache.set(k, v));
    }
    rebuild();
  },

  /** Starts live updates for the signed-in player (call when online). */
  start() {
    const me = profile.get().userId;
    if (!me || forUser === me) return;
    notifications.stop();
    forUser = me;
    const soon = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => void notifications.refresh(), 400);
    };
    channel = supabase
      .channel(`notes:${Math.random().toString(36).slice(2)}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'friendships' }, soon)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'online_invites' }, soon)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'online_matches' }, soon)
      .subscribe();
    void notifications.refresh();
  },

  stop() {
    if (channel) void supabase.removeChannel(channel);
    channel = null;
    forUser = null;
  },

  /** Asks the bell to open its list (after tapping a push). */
  requestOpen() {
    openers.forEach((f) => f());
  },
  onOpenRequest(fn: () => void) {
    openers.add(fn);
    return () => {
      openers.delete(fn);
    };
  },

  /** The online match being played on screen, or null. */
  watch(matchId: string | null) {
    if (watching === matchId) return;
    watching = matchId;
    rebuild();
  },

  /** Everything currently listed counts as seen. */
  markSeen() {
    kv.set(SEEN_KEY, String(Date.now()));
    rebuild();
  },
};

export function useNotifications(): State {
  return useSyncExternalStore(notifications.subscribe, notifications.get, notifications.get);
}
