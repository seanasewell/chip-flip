// ── Your record against the people you play online (friends, Ranks players, opponents) ──
import { useEffect, useSyncExternalStore } from 'react';

import { profile } from './profile';
import { supabase } from './supabase';

export type VsRecord = { wins: number; losses: number };

let records = new Map<string, VsRecord>();
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
let loading: Promise<void> | null = null;

async function load() {
  await profile.connect();
  if (profile.get().online !== 'on') return;
  const { data, error } = await supabase.rpc('head_to_head');
  if (error || !data) return;
  records = new Map((data as { other: string; wins: number; losses: number }[]).map((r) => [r.other, { wins: r.wins, losses: r.losses }]));
  emit();
}

export const rivalries = {
  /** Reload from the server (after a match, or when a screen opens). */
  refresh() {
    loading ??= load().finally(() => {
      loading = null;
    });
    return loading;
  },
  get: (id: string): VsRecord | null => records.get(id) ?? null,
  subscribe(fn: () => void) {
    listeners.add(fn);
    return () => {
      listeners.delete(fn);
    };
  },
};

const snapshot = () => records;

/** Your record against one player (null until you've finished a game together). */
export function useVsRecord(id: string | null | undefined, refresh = false): VsRecord | null {
  const all = useSyncExternalStore(rivalries.subscribe, snapshot, snapshot);
  useEffect(() => {
    if (refresh) void rivalries.refresh();
  }, [refresh]);
  return id ? (all.get(id) ?? null) : null;
}

/** "You lead Kate 5–3", "Kate leads 5–3" or "Tied 3–3". */
export function recordLine(name: string, r: VsRecord): string {
  if (r.wins > r.losses) return `You lead ${name} ${r.wins}–${r.losses}`;
  if (r.losses > r.wins) return `${name} leads ${r.losses}–${r.wins}`;
  return `Tied ${r.wins}–${r.losses}`;
}
