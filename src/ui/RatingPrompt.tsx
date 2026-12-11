// "Are you liking Chip Flip?" Asked once, after the first finished match and
// after any rewards pop-up. Five stars opens the App Store's rating sheet;
// fewer stars stays in the app and offers a box to say what could be better.
import { useState } from 'react';
import { ActivityIndicator, Modal, Pressable, TextInput, View } from 'react-native';
import Animated from 'react-native-reanimated';

import { feedback } from '@/lib/feedback';
import { Icon } from './icons';
import { Button, Card, Display, T } from './kit';
import { fadeIn, fadeOut, pop } from './motion';
import { haptic } from './sound';
import { C, F } from './theme';

type Step = 'ask' | 'better' | 'thanks';

export function RatingPrompt({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [stars, setStars] = useState(0);
  const [step, setStep] = useState<Step>('ask');
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    if (!stars) return;
    setBusy(true);
    void feedback.rate(stars);
    if (stars === 5) {
      onClose();
      // Let this pop-up close before Apple's sheet appears.
      setTimeout(() => void feedback.openStoreReview(), 450);
    } else {
      setStep('better');
    }
    setBusy(false);
  };

  const sendText = async () => {
    setBusy(true);
    if (text.trim()) await feedback.message(text);
    setBusy(false);
    setStep('thanks');
  };

  return (
    <Modal visible={open} transparent animationType="none" statusBarTranslucent onRequestClose={onClose}>
      {open && (
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: 16 }}>
          <Animated.View entering={fadeIn(200)} exiting={fadeOut(150)} style={{ position: 'absolute', left: 0, top: 0, right: 0, bottom: 0, backgroundColor: 'rgba(17,17,17,0.6)' }} />
          <Animated.View entering={pop(0)} style={{ width: '100%', maxWidth: 400 }} accessibilityViewIsModal>
            <Card shadow={C.green} offset={5}>
              <View style={{ paddingTop: 24, paddingBottom: 16, paddingHorizontal: 16, alignItems: 'center' }}>
                {step === 'ask' && (
                  <>
                    <Display size={28} style={{ textAlign: 'center' }}>
                      Are you liking{'\n'}Chip Flip?
                    </Display>
                    <T style={{ color: C.muted, fontSize: 14, marginTop: 8, textAlign: 'center' }}>Tap a star to rate it.</T>
                    <View style={{ flexDirection: 'row', gap: 6, marginTop: 16 }} accessibilityRole="adjustable" accessibilityLabel={`Rating, ${stars} of 5 stars`}>
                      {[1, 2, 3, 4, 5].map((n) => (
                        <Pressable
                          key={n}
                          onPress={() => {
                            setStars(n);
                            haptic.tap();
                          }}
                          accessibilityRole="button"
                          accessibilityLabel={`${n} ${n === 1 ? 'star' : 'stars'}`}
                          hitSlop={4}
                          style={{ padding: 2 }}
                        >
                          <Icon name={n <= stars ? 'starFill' : 'star'} size={44} color={n <= stars ? '#FFB800' : C.ink} stroke={2} />
                        </Pressable>
                      ))}
                    </View>
                    <View style={{ alignSelf: 'stretch', gap: 8, marginTop: 20 }}>
                      {busy ? <ActivityIndicator color={C.ink} /> : <Button title="Submit" disabled={!stars} onPress={() => void submit()} />}
                      <Button title="Not now" variant="ghost" onPress={onClose} />
                    </View>
                  </>
                )}

                {step === 'better' && (
                  <>
                    <Display size={26} style={{ textAlign: 'center' }}>
                      Thanks for rating!
                    </Display>
                    <T style={{ color: C.muted, fontSize: 14, marginTop: 8, textAlign: 'center' }}>What would make Chip Flip better?</T>
                    <TextInput
                      value={text}
                      onChangeText={(t) => setText(t.slice(0, 2000))}
                      placeholder="Tell us anything (optional)"
                      placeholderTextColor={C.faint}
                      multiline
                      style={{ alignSelf: 'stretch', marginTop: 14, minHeight: 96, borderWidth: 2, borderColor: C.ink, backgroundColor: C.white, padding: 10, fontFamily: F.body, fontSize: 14, color: C.ink, textAlignVertical: 'top' }}
                    />
                    <View style={{ alignSelf: 'stretch', gap: 8, marginTop: 14 }}>
                      {busy ? <ActivityIndicator color={C.ink} /> : <Button title={text.trim() ? 'Send' : 'Done'} onPress={() => (text.trim() ? void sendText() : onClose())} />}
                    </View>
                  </>
                )}

                {step === 'thanks' && (
                  <>
                    <Display size={26} style={{ textAlign: 'center' }}>
                      Got it, thank you!
                    </Display>
                    <T style={{ color: C.muted, fontSize: 14, marginTop: 8, textAlign: 'center' }}>We read every message.</T>
                    <View style={{ alignSelf: 'stretch', marginTop: 16 }}>
                      <Button title="Done" onPress={onClose} />
                    </View>
                  </>
                )}
              </View>
            </Card>
          </Animated.View>
        </View>
      )}
    </Modal>
  );
}
