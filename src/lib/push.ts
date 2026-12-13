// Push notifications: asks permission, saves this phone's Expo push token on
// the server (which sends a push for friend requests, accepted requests and
// game invites), and handles taps on those notifications.
import Constants from 'expo-constants';
import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';

import { kv } from './kv';
import { profile } from './profile';
import { supabase } from './supabase';

const ASKED_KEY = 'cf.pushAsked';
/** Notifications.AndroidImportance.HIGH (the lint rule can't see the re-exported enum). */
const ANDROID_HIGH = 6;
export const PUSH_SUPPORTED = Platform.OS !== 'web';

export type PushStatus = 'granted' | 'denied' | 'undetermined' | 'unsupported';

// While the app is open, the bell and the invite pop-up already show these.
if (PUSH_SUPPORTED) {
  Notifications.setNotificationHandler({
    handleNotification: async () => ({ shouldShowBanner: false, shouldShowList: true, shouldPlaySound: false, shouldSetBadge: false }),
  });
}

let registeredFor: string | null = null;

export const push = {
  /** Onboarding shows the notifications page whenever the phone can still
   *  show its "Allow notifications?" dialog, even after signing out and back
   *  in. Once you've allowed or denied it, only Settings can change it. */
  async shouldAsk(): Promise<boolean> {
    return (await push.status()) === 'undetermined';
  },
  markAsked: () => kv.set(ASKED_KEY, String(Date.now())),

  async status(): Promise<PushStatus> {
    if (!PUSH_SUPPORTED) return 'unsupported';
    try {
      const p = await Notifications.getPermissionsAsync();
      return p.granted ? 'granted' : p.canAskAgain === false || p.status === 'denied' ? 'denied' : 'undetermined';
    } catch {
      return 'unsupported';
    }
  },

  /** Opens the system's "Allow notifications?" dialog. */
  async request(): Promise<boolean> {
    if (!PUSH_SUPPORTED) return false;
    push.markAsked();
    try {
      if (Platform.OS === 'android') {
        await Notifications.setNotificationChannelAsync('default', { name: 'Friends and invites', importance: ANDROID_HIGH });
      }
      const p = await Notifications.requestPermissionsAsync({ ios: { allowAlert: true, allowSound: true, allowBadge: false } });
      if (p.granted) void push.register();
      return p.granted;
    } catch {
      return false;
    }
  },

  /** Saves this phone's token for the signed-in player (when allowed). */
  async register() {
    const uid = profile.get().userId;
    if (!PUSH_SUPPORTED || !uid || registeredFor === uid || !Device.isDevice) return;
    try {
      if (!(await Notifications.getPermissionsAsync()).granted) return;
      const projectId = (Constants.expoConfig?.extra as { eas?: { projectId?: string } } | undefined)?.eas?.projectId;
      const { data: token } = await Notifications.getExpoPushTokenAsync(projectId ? { projectId } : undefined);
      const { error } = await supabase.rpc('save_push_token', { p_token: token, p_platform: Platform.OS });
      if (!error) registeredFor = uid;
    } catch {
      // No token (simulator, Expo Go on Android, or no push setup yet).
    }
  },

  /** Taps on a notification, including the one that opened the app. */
  onTap(handle: (data: Record<string, unknown>) => void): () => void {
    if (!PUSH_SUPPORTED) return () => {};
    const seen = new Set<string>();
    const run = (r: Notifications.NotificationResponse | null) => {
      if (!r) return;
      const id = r.notification.request.identifier;
      if (seen.has(id)) return;
      seen.add(id);
      handle((r.notification.request.content.data ?? {}) as Record<string, unknown>);
    };
    void Notifications.getLastNotificationResponseAsync().then(run).catch(() => {});
    const sub = Notifications.addNotificationResponseReceivedListener(run);
    return () => sub.remove();
  },
};
