// Star ratings and written feedback, sent to the Chip Flip server for the
// developer to read. Also decides when to ask for a rating.
import Constants from 'expo-constants';
import * as StoreReview from 'expo-store-review';
import { Platform } from 'react-native';

import { kv } from './kv';
import { profile } from './profile';
import { supabase } from './supabase';

const ASKED_KEY = 'cf.ratingAsked';

async function send(row: { kind: 'rating' | 'message'; rating?: number; message?: string }): Promise<boolean> {
  await profile.connect();
  const uid = profile.get().userId;
  if (!uid) return false;
  const { error } = await supabase.from('feedback').insert({
    user_id: uid,
    kind: row.kind,
    rating: row.rating ?? null,
    message: row.message?.trim().slice(0, 2000) || null,
    app_version: Constants.expoConfig?.version ?? null,
    platform: Platform.OS,
  });
  return !error;
}

export const feedback = {
  /** Asked once, after the first finished match. */
  shouldAsk: () => !kv.get(ASKED_KEY),
  markAsked: () => kv.set(ASKED_KEY, String(Date.now())),

  rate: (stars: number) => send({ kind: 'rating', rating: Math.max(1, Math.min(5, Math.round(stars))) }),
  message: (text: string) => send({ kind: 'message', message: text }),

  /** The App Store's own rating sheet (iOS shows it at most a few times a year, and never in TestFlight). */
  async openStoreReview() {
    try {
      if (await StoreReview.isAvailableAsync()) await StoreReview.requestReview();
    } catch {
      // Not available here.
    }
  },
};
