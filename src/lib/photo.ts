// Profile photos: pick or take a picture, crop it square, shrink it to a
// small JPEG and upload it to the `avatars` bucket on the Chip Flip server.
// The public URL is saved on the player's profile so other players see it.
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';
import { Platform } from 'react-native';

import { supabase } from './supabase';

export type PhotoSource = 'library' | 'camera';
export type PickResult = { kind: 'ok'; uri: string } | { kind: 'cancel' } | { kind: 'denied' } | { kind: 'error' };

const SIZE = 320;

/** Opens the photo library or the camera and returns a small square JPEG. */
export async function pickPhoto(source: PhotoSource): Promise<PickResult> {
  try {
    if (Platform.OS !== 'web') {
      const perm = source === 'camera' ? await ImagePicker.requestCameraPermissionsAsync() : await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!perm.granted) return { kind: 'denied' };
    }
    const opts: ImagePicker.ImagePickerOptions = { mediaTypes: ['images'], allowsEditing: true, aspect: [1, 1], quality: 1 };
    const res = source === 'camera' ? await ImagePicker.launchCameraAsync(opts) : await ImagePicker.launchImageLibraryAsync(opts);
    if (res.canceled || !res.assets?.[0]) return { kind: 'cancel' };
    const a = res.assets[0];
    const ctx = ImageManipulator.manipulate(a.uri);
    // Crop to a centered square in case the editor wasn't shown (web).
    const side = Math.min(a.width, a.height);
    if (side > 0 && a.width !== a.height) ctx.crop({ originX: (a.width - side) / 2, originY: (a.height - side) / 2, width: side, height: side });
    ctx.resize({ width: SIZE, height: SIZE });
    const img = await ctx.renderAsync();
    const out = await img.saveAsync({ format: SaveFormat.JPEG, compress: 0.8 });
    return { kind: 'ok', uri: out.uri };
  } catch {
    return { kind: 'error' };
  }
}

async function bytesOf(uri: string): Promise<ArrayBuffer> {
  const res = await fetch(uri);
  return res.arrayBuffer();
}

/** Uploads a picked photo for this player and returns its public URL. */
export async function uploadPhoto(userId: string, uri: string): Promise<string | null> {
  try {
    const body = await bytesOf(uri);
    const path = `${userId}/${Date.now().toString(36)}.jpg`;
    const { error } = await supabase.storage.from('avatars').upload(path, body, { contentType: 'image/jpeg', upsert: false });
    if (error) return null;
    return supabase.storage.from('avatars').getPublicUrl(path).data.publicUrl;
  } catch {
    return null;
  }
}

/** Removes every photo this player has uploaded, except `keep`. */
export async function removePhotos(userId: string, keep?: string | null): Promise<void> {
  try {
    const { data } = await supabase.storage.from('avatars').list(userId, { limit: 100 });
    const names = (data ?? []).map((f) => `${userId}/${f.name}`).filter((p) => !keep || !keep.endsWith(p));
    if (names.length) await supabase.storage.from('avatars').remove(names);
  } catch {
    // Old files are only clean-up; never block the player on it.
  }
}

// ── Other players' photos ──
// Friends, leaderboard rows and online opponents are looked up by user id.
const cache = new Map<string, string | null>();

/** Photo URLs for these players (null when they haven't set one). */
export async function photosFor(ids: string[]): Promise<Map<string, string | null>> {
  const missing = [...new Set(ids)].filter((id) => !cache.has(id));
  if (missing.length) {
    const { data } = await supabase.from('profiles').select('id, photo_url').in('id', missing);
    for (const id of missing) cache.set(id, null);
    for (const r of (data ?? []) as { id: string; photo_url: string | null }[]) cache.set(r.id, r.photo_url);
  }
  return new Map(ids.map((id) => [id, cache.get(id) ?? null]));
}

export function rememberPhoto(id: string, url: string | null) {
  cache.set(id, url);
}
