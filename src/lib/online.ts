// Online head to head: talks to the "online" server function (which deals,
// checks moves and runs the turn timer) and listens for live changes.
import type { RealtimeChannel } from '@supabase/supabase-js';
import { useSyncExternalStore } from 'react';

import type { Action, MatchState } from '@/core/types';
import { supabase } from './supabase';

export const TURN_SECONDS = 45;
/** Seconds to look for a real player before playing a bot instead. */
export const BOT_AFTER_SECONDS = 30;

export interface OnlineView {
  id: string;
  status: 'active' | 'finished';
  version: number;
  deadline: string | null;
  turnUser: string | null;
  winner: string | null;
  /** Your hand is real; the opponent's hand and the deck are face down (-1). */
  state: MatchState & { timedOut?: string | null };
  /** After the match: who asked for a rematch, and until when (ms). */
  rematch?: RematchInfo | null;
}

export interface RematchInfo {
  asked: string[];
  nextId: string | null;
  until: number;
}

export interface Invite {
  id: string;
  from_user: string;
  to_user: string;
  from_name: string;
  to_name: string;
  status: 'pending' | 'accepted' | 'declined' | 'cancelled' | 'expired';
  match_id: string | null;
  created_at: string;
  expires_at: string;
}

export interface MatchRow {
  version: number;
  status: string;
  rematch?: string[] | null;
  rematch_id?: string | null;
}

export class OnlineError extends Error {}

async function call<T>(action: string, body: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await supabase.functions.invoke('online', { body: { action, ...body } });
  if (error) {
    let code = 'network';
    try {
      const ctx = (error as { context?: Response }).context;
      if (ctx && typeof ctx.json === 'function') code = ((await ctx.json()) as { error?: string }).error ?? code;
    } catch {
      /* not JSON */
    }
    throw new OnlineError(code);
  }
  return data as T;
}

export const online = {
  /** Joins the queue (or returns a match). With `bot`, a player who has waited long enough gets a bot instead. */
  find: (bot = false) => call<{ matchId?: string; waiting?: boolean; bot?: boolean }>('find', bot ? { bot: true } : {}),
  cancel: () => call<{ ok: true }>('cancel').catch(() => null),
  active: () => call<{ matchId: string | null }>('active'),
  state: (matchId: string) => call<{ match: OnlineView }>('state', { matchId }).then((r) => r.match),
  tick: (matchId: string) => call<{ match: OnlineView }>('tick', { matchId }).then((r) => r.match),
  play: (matchId: string, move: Action) => call<{ match: OnlineView }>('play', { matchId, move }).then((r) => r.match),
  resign: (matchId: string) => call<{ match: OnlineView }>('resign', { matchId }).then((r) => r.match),
  invite: (to: string) => call<{ invite: Invite }>('invite', { to }).then((r) => r.invite),
  cancelInvite: (inviteId: string) => call<{ ok: true }>('cancelInvite', { inviteId }).catch(() => null),
  /** Ask for a rematch (or take the ask back with `on` false). */
  rematch: (matchId: string, on = true) => call<{ matchId?: string; waiting?: boolean; ok?: true }>('rematch', { matchId, on }),
  respond: (inviteId: string, accept: boolean) => call<{ matchId?: string; ok?: true }>('respond', { inviteId, accept }),

  /** Live changes to one match (each new move bumps its version). */
  watchMatch(matchId: string, onChange: (row: MatchRow) => void): () => void {
    const ch: RealtimeChannel = supabase
      .channel(`match:${matchId}`)
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'online_matches', filter: `id=eq.${matchId}` }, (p) =>
        onChange(p.new as MatchRow),
      )
      .subscribe();
    return () => void supabase.removeChannel(ch);
  },

  /** New matches that include you (someone paired with you while you wait). */
  watchNewMatches(onMatch: (matchId: string) => void): () => void {
    const ch = supabase
      .channel(`new-matches:${Math.random().toString(36).slice(2)}`)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'online_matches' }, (p) => onMatch((p.new as { id: string }).id))
      .subscribe();
    return () => void supabase.removeChannel(ch);
  },

  /** Invites you sent or received, live. */
  watchInvites(onChange: (inv: Invite) => void): () => void {
    const ch = supabase
      .channel(`invites:${Math.random().toString(36).slice(2)}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'online_invites' }, (p) => {
        if (p.new && (p.new as Invite).id) onChange(p.new as Invite);
      })
      .subscribe();
    return () => void supabase.removeChannel(ch);
  },
};

// ---------------------------------------------------------------- incoming invites

let incoming: Invite | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

export const invites = {
  subscribe(f: () => void) {
    listeners.add(f);
    return () => {
      listeners.delete(f);
    };
  },
  get: () => incoming,
  set(inv: Invite | null) {
    incoming = inv;
    emit();
  },
};

export function useIncomingInvite(): Invite | null {
  return useSyncExternalStore(invites.subscribe, invites.get, invites.get);
}

export function friendlyError(code: string): string {
  switch (code) {
    case 'not-friends':
      return 'You can only invite friends.';
    case 'invite-gone':
      return 'That invite is no longer available.';
    case 'busy':
      return 'One of you is already in an online match.';
    case 'rematch-expired':
      return 'The rematch is no longer available.';
    case 'not-your-turn':
      return "It's not your turn.";
    case 'conflict':
      return 'The match changed. Try again.';
    case 'unauthorized':
      return 'Please sign in again.';
    default:
      return 'Couldn’t reach the Chip Flip server. Check your connection and try again.';
  }
}

// ---------------------------------------------------------------- lobby

/** The online lobby screen: looking for a match, or waiting on a friend. */
export type LobbyRequest = { kind: 'find' } | { kind: 'invite'; friendId: string; friendName: string } | { kind: 'join'; matchId: string };

let request: LobbyRequest | null = null;
const lobbyListeners = new Set<() => void>();

export const lobby = {
  subscribe(f: () => void) {
    lobbyListeners.add(f);
    return () => {
      lobbyListeners.delete(f);
    };
  },
  get: () => request,
  open(r: LobbyRequest) {
    request = r;
    lobbyListeners.forEach((l) => l());
  },
  close() {
    request = null;
    lobbyListeners.forEach((l) => l());
  },
};

export function useLobby(): LobbyRequest | null {
  return useSyncExternalStore(lobby.subscribe, lobby.get, lobby.get);
}
