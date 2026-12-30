// Other players' profiles (opened from the leaderboard), and publishing your
// own level and daily streak so others can see them. Both are worked out on
// the phone, like XP.
import { levelOf, progress, type Progress } from './progress';
import { profile } from './profile';
import { supabase } from './supabase';

export interface PlayerCard {
  id: string;
  name: string;
  photo: string | null;
  level: number;
  dayStreak: number;
  played: number;
  wins: number;
  /** Ranked wins in a row right now (missing from older servers). */
  streak?: number;
  bestStreak: number;
}

/** Start of the day after `key` (YYYY-MM-DD) plus one more day, local time:
 *  a streak still counts until the end of the day after the last day played. */
function streakUntil(key: string): string | null {
  const [y, m, d] = key.split('-').map(Number);
  if (!y || !m || !d) return null;
  return new Date(y, m - 1, d + 2).toISOString();
}

let sent = '';
let timer: ReturnType<typeof setTimeout> | null = null;

// Your level, XP, achievements and daily streak are saved on the server too, so a
// reinstall or a new phone picks up where you left off. Pulled once per account.
let pulledFor = '';
let lastSaved = '';

async function syncProgress(uid: string) {
  if (pulledFor !== uid && progress.owner() === uid) {
    const { data, error } = await supabase.rpc('get_progress');
    if (error) return;
    const got = (data ?? {}) as { data?: Progress | null; floor?: number };
    pulledFor = uid;
    progress.merge(uid, got.data ?? null, got.floor ?? 0);
  }
  if (pulledFor !== uid) return;
  const p = progress.get();
  const key = JSON.stringify([p.xp, Object.keys(p.unlocked).length, p.streak, p.days.length, p.stats.matchesPlayed]);
  if (key === lastSaved) return;
  const { error } = await supabase.rpc('save_progress', { p_data: { ...p, last: null, processed: p.processed.slice(-300) } });
  if (!error) lastSaved = key;
}

async function publish() {
  const uid = profile.get().userId;
  if (!uid) return;
  await syncProgress(uid).catch(() => {});
  const p = progress.get();
  const level = levelOf(p.xp).level;
  const dayStreak = progress.currentStreak();
  const until = p.streak.last ? streakUntil(p.streak.last) : null;
  const key = `${uid}|${level}|${dayStreak}|${until}`;
  if (key === sent) return;
  const { data, error } = await supabase.from('profiles').update({ level, day_streak: dayStreak, day_streak_until: until }).eq('id', uid).select('id');
  // No row yet (before onboarding finishes): try again next time.
  if (!error && data?.length) sent = key;
}

export const players = {
  /** Keeps your level and streak up to date for other players. */
  start(): () => void {
    const run = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => void publish().catch(() => {}), 1500);
    };
    run();
    const offs = [progress.subscribe(run), profile.subscribe(run)];
    return () => offs.forEach((off) => off());
  },

  async card(id: string): Promise<PlayerCard | null | 'blocked'> {
    const { data, error } = await supabase.rpc('player_card', { p_user: id });
    if (error) return null;
    return data ? (data as PlayerCard) : 'blocked';
  },
};
