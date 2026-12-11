// Profile photo: the avatar with a camera badge. Tapping it opens a sheet to
// take a photo, choose one from the library, or go back to the letter.
import { useState } from 'react';
import { ActivityIndicator, Linking, Platform, Pressable, View } from 'react-native';

import { pickPhoto, type PhotoSource } from '@/lib/photo';
import { profile, useProfile } from '@/lib/profile';
import { Icon } from './icons';
import { Row, Sheet, T } from './kit';
import { Avatar } from './Players';
import { C } from './theme';

/** Sheet with the photo choices. Calls back with a small local JPEG. */
export function PhotoSheet({ open, onClose, hasPhoto, onPicked, onRemove }: { open: boolean; onClose: () => void; hasPhoto: boolean; onPicked: (uri: string) => void; onRemove?: () => void }) {
  const [denied, setDenied] = useState<PhotoSource | null>(null);
  const [failed, setFailed] = useState(false);

  const choose = (source: PhotoSource) => {
    setDenied(null);
    setFailed(false);
    onClose();
    // iOS can't show the picker while the sheet is still closing.
    setTimeout(async () => {
      const r = await pickPhoto(source);
      if (r.kind === 'ok') onPicked(r.uri);
      else if (r.kind === 'denied') setDenied(source);
      else if (r.kind === 'error') setFailed(true);
    }, Platform.OS === 'ios' ? 450 : 50);
  };

  return (
    <>
      <Sheet open={open} onClose={onClose} title="Profile photo">
        {Platform.OS !== 'web' && <Row icon="camera" title="Take a photo" onPress={() => choose('camera')} />}
        <Row icon="image" title="Choose from library" onPress={() => choose('library')} />
        {hasPhoto && onRemove && (
          <Row
            icon="close"
            title="Remove photo"
            sub="Go back to the letter avatar"
            danger
            onPress={() => {
              onClose();
              onRemove();
            }}
          />
        )}
      </Sheet>
      <Sheet open={denied !== null || failed} onClose={() => (setDenied(null), setFailed(false))} title={failed ? 'Couldn’t open that photo' : 'Allow access'}>
        <T style={{ fontSize: 14, lineHeight: 20, color: C.muted, marginBottom: 14 }}>
          {failed
            ? 'Try a different photo.'
            : denied === 'camera'
              ? 'Chip Flip needs the camera to take your profile photo. You can turn it on in Settings.'
              : 'Chip Flip needs your photos to pick a profile photo. You can turn it on in Settings.'}
        </T>
        {!failed && <Row icon="settings" title="Open Settings" onPress={() => void Linking.openSettings()} />}
      </Sheet>
    </>
  );
}

/** Small round camera badge for the corner of an avatar. */
export function CameraBadge({ size }: { size: number }) {
  return (
    <View style={{ position: 'absolute', right: -2, bottom: -2, width: size, height: size, borderRadius: size / 2, borderWidth: 2, borderColor: C.ink, backgroundColor: C.green, alignItems: 'center', justifyContent: 'center' }}>
      <Icon name="camera" size={size * 0.56} stroke={2.4} />
    </View>
  );
}

/** The signed-in player's avatar. Tap to change the photo. */
export function EditableAvatar({ size }: { size: number }) {
  const { profile: me } = useProfile();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = async (job: () => Promise<boolean>) => {
    setBusy(true);
    setError(null);
    const ok = await job();
    setBusy(false);
    if (!ok) setError('Couldn’t save your photo. Check your connection and try again.');
  };

  return (
    <View style={{ alignItems: 'center' }}>
      <Pressable onPress={() => !busy && setOpen(true)} accessibilityRole="button" accessibilityLabel={me?.photo ? 'Change profile photo' : 'Add a profile photo'} hitSlop={8}>
        <Avatar glyph={(me?.name[0] ?? 'Y').toUpperCase()} hue={230} size={size} you photo={me?.photo} />
        {busy && (
          <View style={{ position: 'absolute', inset: 0, borderRadius: size / 2, backgroundColor: 'rgba(17,17,17,0.35)', alignItems: 'center', justifyContent: 'center' }}>
            <ActivityIndicator color={C.white} />
          </View>
        )}
        <CameraBadge size={Math.max(26, Math.round(size * 0.34))} />
      </Pressable>
      {error && <T style={{ marginTop: 8, fontSize: 12.5, color: C.red, textAlign: 'center' }}>{error}</T>}
      <PhotoSheet open={open} onClose={() => setOpen(false)} hasPhoto={!!me?.photo} onPicked={(uri) => void run(() => profile.setPhoto(uri))} onRemove={() => void run(() => profile.removePhoto())} />
    </View>
  );
}
