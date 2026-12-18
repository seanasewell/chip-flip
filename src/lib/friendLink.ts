// ── Friend links: share a link that opens Add a friend with your code filled in ──
// The link is a web page (works in any messaging app). It opens Chip Flip through
// chipflip://add?code=…, or offers the App Store and Google Play when it isn't installed.
import { useSyncExternalStore } from 'react';

import { cleanCode } from './friends';

const PAGE = 'https://seanasewell.github.io/chip-flip/add/';

export const friendLinkFor = (code: string) => `${PAGE}?code=${encodeURIComponent(code)}`;

// A code that arrived by link and hasn't been shown yet.
let pending: string | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

export const friendLink = {
  /** Called when the app is opened by a friend link. */
  receive(raw: string | string[] | undefined) {
    const code = cleanCode(Array.isArray(raw) ? (raw[0] ?? '') : (raw ?? ''));
    if (code.length !== 6) return;
    pending = code;
    emit();
  },
  /** Take the waiting code (once). */
  take(): string | null {
    const c = pending;
    pending = null;
    if (c) emit();
    return c;
  },
  peek: () => pending,
  subscribe(fn: () => void) {
    listeners.add(fn);
    return () => {
      listeners.delete(fn);
    };
  },
};

export const usePendingFriendCode = () => useSyncExternalStore(friendLink.subscribe, friendLink.peek, friendLink.peek);
