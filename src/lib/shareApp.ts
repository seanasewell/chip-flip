// ── Share Chip Flip itself (not a friend invite): one link for every phone ──
// The page sends iPhones to the App Store and Android phones to Google Play.
import { Share } from 'react-native';

export const GET_APP_URL = 'https://seanasewell.github.io/chip-flip/get/';

export function shareApp(): Promise<void> {
  const message = `I've been playing Chip Flip, a free strategy card game. Play a card, claim a space, get five in a row. Get it here: ${GET_APP_URL}`;
  return Share.share({ message }).then(
    () => {},
    () => {},
  );
}
