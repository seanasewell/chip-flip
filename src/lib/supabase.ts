// Supabase client for the app (Expo / React Native setup from Supabase's docs).
import 'react-native-url-polyfill/auto';

import AsyncStorage from '@react-native-async-storage/async-storage';
import { createClient, processLock } from '@supabase/supabase-js';
import { AppState, Platform } from 'react-native';

// Public values (they ship inside the app). The fallbacks keep over-the-air updates
// working: eas update with an EAS environment doesn't read this project's .env file.
const url = (process.env.EXPO_PUBLIC_SUPABASE_URL ?? '').trim() || 'https://pgdevqhmhrurkthphqjz.supabase.co';
const key = (process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? '').trim() || 'sb_publishable_26S0I3W08dV1QOl55PeTug_OuYJW4Xq';

export const supabaseConfigured = !!url && !!key;

export const supabase = createClient(url || 'https://invalid.supabase.co', key || 'missing', {
  auth: {
    ...(Platform.OS !== 'web' ? { storage: AsyncStorage } : {}),
    autoRefreshToken: true,
    persistSession: true,
    detectSessionInUrl: false,
    lock: processLock,
    flowType: 'pkce',
  },
});

// Refresh the session only while the app is in the foreground.
if (Platform.OS !== 'web') {
  AppState.addEventListener('change', (state) => {
    if (state === 'active') supabase.auth.startAutoRefresh();
    else supabase.auth.stopAutoRefresh();
  });
}

