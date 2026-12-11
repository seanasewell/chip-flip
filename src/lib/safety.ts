// Reporting and blocking other players.
//   • A report goes to the Chip Flip server for the developer to review.
//   • Blocking ends any friendship, cancels invites, and the two players are
//     never paired online again. Blocked players' photos and names are hidden
//     on the leaderboard and they don't show up in friend search.
import { useSyncExternalStore } from 'react';

import { profile } from './profile';
import { supabase } from './supabase';

export type ReportReason = 'photo' | 'name' | 'cheating' | 'other';

export const REPORT_REASONS: { id: ReportReason; title: string; sub: string }[] = [
  { id: 'photo', title: 'Inappropriate photo', sub: 'Offensive, sexual or not suitable for everyone' },
  { id: 'name', title: 'Offensive name', sub: 'Rude, hateful or impersonating someone' },
  { id: 'cheating', title: 'Cheating or stalling', sub: 'Leaving matches on purpose or abusing the game' },
  { id: 'other', title: 'Something else', sub: 'Harassment or anything else we should know' },
];

export interface BlockedPlayer {
  id: string;
  name: string;
}

interface State {
  ready: boolean;
  list: BlockedPlayer[];
}

let state: State = { ready: false, list: [] };
let forUser: string | null = null;
const listeners = new Set<() => void>();
const set = (p: Partial<State>) => {
  state = { ...state, ...p };
  listeners.forEach((l) => l());
};

export const safety = {
  subscribe(fn: () => void) {
    listeners.add(fn);
    return () => {
      listeners.delete(fn);
    };
  },
  get: () => state,

  /** Loads the players you've blocked. */
  async refresh() {
    const me = profile.get().userId;
    if (!me) return;
    if (forUser !== me) {
      forUser = me;
      set({ ready: false, list: [] });
    }
    const { data, error } = await supabase.from('blocks').select('blocked, created_at').order('created_at', { ascending: false });
    if (error) return;
    const ids = (data ?? []).map((r: { blocked: string }) => r.blocked);
    const names = new Map<string, string>();
    if (ids.length) {
      const { data: ps } = await supabase.from('profiles').select('id, name').in('id', ids);
      for (const p of (ps ?? []) as { id: string; name: string }[]) names.set(p.id, p.name);
    }
    set({ ready: true, list: ids.map((id) => ({ id, name: names.get(id) ?? 'Player' })) });
  },

  isBlocked(id: string | null | undefined): boolean {
    return !!id && state.list.some((b) => b.id === id);
  },

  async block(id: string, name: string): Promise<boolean> {
    await profile.connect();
    if (!profile.get().userId) return false;
    const before = state.list;
    if (!safety.isBlocked(id)) set({ list: [{ id, name }, ...before] });
    const { error } = await supabase.rpc('block_player', { p_target: id });
    if (error) {
      set({ list: before });
      return false;
    }
    return true;
  },

  async unblock(id: string): Promise<boolean> {
    const before = state.list;
    set({ list: before.filter((b) => b.id !== id) });
    const { error } = await supabase.from('blocks').delete().eq('blocked', id);
    if (error) {
      set({ list: before });
      return false;
    }
    return true;
  },

  async report(id: string, reason: ReportReason, details?: string, matchId?: string | null): Promise<boolean> {
    await profile.connect();
    const me = profile.get().userId;
    if (!me || me === id) return false;
    const { error } = await supabase.from('reports').insert({
      reporter: me,
      reported: id,
      reason,
      details: details?.trim().slice(0, 500) || null,
      match_id: matchId ?? null,
    });
    return !error;
  },
};

export function useBlocks(): State {
  return useSyncExternalStore(safety.subscribe, safety.get, safety.get);
}
