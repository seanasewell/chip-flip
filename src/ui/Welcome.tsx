import { useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, TextInput, useWindowDimensions, View } from 'react-native';
import Animated from 'react-native-reanimated';

import { fadeIn, fadeUp } from './motion';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { profile, useProfile } from '@/lib/profile';
import { NAME_NOT_ALLOWED, nameIsClean } from '@/lib/names';
import { push } from '@/lib/push';
import { Icon } from './icons';
import { CameraBadge, PhotoSheet } from './PhotoPicker';
import { Avatar } from './Players';
import { ProviderButtons } from './SignIn';
import { Button, Display, Paper, T } from './kit';
import { WelcomeLogo } from './Logo';
import { C, F } from './theme';

/** First launch: the animated logo, then name, photo and notifications, one page each. */
export function Welcome() {
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const { needsName } = useProfile();
  const [step, setStep] = useState<'hello' | 'name' | 'photo' | 'notify'>('hello');
  const [name, setName] = useState('');
  // Signed in with Apple or Google as a new player: straight to the name.
  const naming = step === 'name' || (needsName !== null && step === 'hello');
  const [prefilled, setPrefilled] = useState(false);
  if (needsName && !prefilled) {
    setPrefilled(true);
    setName(needsName);
  }
  const clean = nameIsClean(name);
  const ok = name.trim().length >= 1 && clean;
  const [photo, setPhoto] = useState<string | null>(null);
  const [photoOpen, setPhotoOpen] = useState(false);
  const complete = () => {
    profile.create(name);
    // Uploads in the background; the letter avatar shows until it's saved.
    if (photo) void profile.setPhoto(photo);
  };
  const toPhoto = () => {
    if (ok) setStep('photo');
  };
  // After the photo, one page asking to turn on notifications.
  const finish = () => {
    void push.shouldAsk().then((ask) => (ask ? setStep('notify') : complete()));
  };
  const [asking, setAsking] = useState(false);

  return (
    <Paper>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
        {/* Padding lives on an inner view: the keyboard view replaces its own bottom padding. */}
        <View style={{ flex: 1, paddingTop: insets.top, paddingBottom: Math.max(insets.bottom, 12) + 20, paddingHorizontal: 18 }}>
        {step === 'notify' ? (
          <Animated.View entering={fadeIn()} style={{ flex: 1 }}>
            <View style={{ flex: 1, justifyContent: 'center' }}>
              <Animated.View entering={fadeUp()}>
                <View style={{ width: 84, height: 84, borderRadius: 42, borderWidth: 2.5, borderColor: C.ink, backgroundColor: C.green, alignItems: 'center', justifyContent: 'center', marginBottom: 22 }}>
                  <Icon name="bell" size={44} stroke={2.4} />
                </View>
                <Display size={44}>
                  Don’t miss{'\n'}a game
                </Display>
                <T style={{ marginTop: 14, color: C.muted, fontSize: 15, lineHeight: 22 }}>
                  Get notified when a friend invites you to play, sends you a friend request or accepts yours.
                </T>
                <T style={{ marginTop: 10, color: C.muted, fontSize: 13 }}>You can change this anytime in Settings.</T>
              </Animated.View>
            </View>
            <View style={{ gap: 10 }}>
              <Button
                title={asking ? 'One moment…' : 'Turn on notifications'}
                icon="bell"
                disabled={asking}
                onPress={async () => {
                  setAsking(true);
                  await push.request();
                  complete();
                }}
              />
              <Button
                title="Not now"
                variant="ghost"
                disabled={asking}
                onPress={() => {
                  push.markAsked();
                  complete();
                }}
              />
            </View>
          </Animated.View>
        ) : step === 'photo' ? (
          <Animated.View key="photo" entering={fadeIn()} style={{ flex: 1 }}>
            <Pressable onPress={() => setStep('name')} accessibilityRole="button" accessibilityLabel="Back" hitSlop={10} style={{ alignSelf: 'flex-start', paddingVertical: 12 }}>
              <Icon name="back" size={24} />
            </Pressable>
            <View style={{ flex: 1, justifyContent: 'center' }}>
              <Animated.View entering={fadeUp()}>
                <Pressable onPress={() => setPhotoOpen(true)} accessibilityRole="button" accessibilityLabel={photo ? 'Change your photo' : 'Add a photo'} hitSlop={8} style={{ alignSelf: 'flex-start', marginBottom: 22 }}>
                  <Avatar glyph={(name.trim()[0] ?? '?').toUpperCase()} hue={230} size={120} you photo={photo} />
                  <CameraBadge size={38} />
                </Pressable>
                <Display size={44}>{photo ? 'Looking\ngood!' : 'Add a\nphoto'}</Display>
                <T style={{ marginTop: 14, color: C.muted, fontSize: 15, lineHeight: 22 }}>
                  {photo ? 'Tap your photo to change it.' : 'Optional. Other players see it at the table.'}
                </T>
                <T style={{ marginTop: 10, color: C.muted, fontSize: 13 }}>You can change this anytime in Settings.</T>
              </Animated.View>
            </View>
            <View style={{ gap: 10 }}>
              {photo ? (
                <Button title="Next" icon="arrow" onPress={finish} />
              ) : (
                <>
                  <Button title="Add a photo" icon="camera" onPress={() => setPhotoOpen(true)} />
                  <Button title="Skip for now" variant="ghost" onPress={finish} />
                </>
              )}
            </View>
            <PhotoSheet open={photoOpen} onClose={() => setPhotoOpen(false)} hasPhoto={!!photo} onPicked={setPhoto} onRemove={() => setPhoto(null)} />
          </Animated.View>
        ) : !naming ? (
          <>
            <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
              <WelcomeLogo width={Math.min(240, width * 0.58)} />
              <T style={{ textAlign: 'center', marginTop: 16, fontSize: 15, lineHeight: 22, color: C.muted }}>
                Play a card. Claim its space.{'\n'}Five in a row. Flip your chips.
              </T>
            </View>
            <View style={{ gap: 10 }}>
              <ProviderButtons mode="signin" />
              <Button title="Play as a guest" variant="ghost" onPress={() => setStep('name')} />
              <T style={{ textAlign: 'center', fontSize: 12, lineHeight: 18, color: C.muted, marginTop: 4 }}>Guests can save their progress to Apple or Google later in Settings.</T>
            </View>
          </>
        ) : (
          <Animated.View key="name" entering={fadeIn()} style={{ flex: 1 }}>
            <View style={{ flex: 1, justifyContent: 'center' }}>
              <Animated.View entering={fadeUp()}>
                <Display size={44}>
                  What should{'\n'}we call you?
                </Display>
                <T style={{ marginTop: 14, color: C.muted, fontSize: 14 }}>Shown to the other players at the table. You can change it later in Settings.</T>
                <TextInput
                  value={name}
                  onChangeText={(t) => setName(t.slice(0, 14))}
                  placeholder="Your name"
                  placeholderTextColor={C.faint}
                  autoFocus
                  autoCapitalize="words"
                  returnKeyType="next"
                  onSubmitEditing={toPhoto}
                  style={{ marginTop: 18, height: 54, borderWidth: 2, borderColor: clean ? C.ink : C.red, backgroundColor: C.white, paddingHorizontal: 14, fontFamily: F.bodyBold, fontSize: 18, color: C.ink }}
                />
                {!clean && <T style={{ marginTop: 8, color: C.red, fontSize: 13 }}>{NAME_NOT_ALLOWED}</T>}
              </Animated.View>
            </View>
            <Button title="Next" icon="arrow" disabled={!ok} onPress={toPhoto} />
          </Animated.View>
        )}
        </View>
      </KeyboardAvoidingView>
    </Paper>
  );
}
