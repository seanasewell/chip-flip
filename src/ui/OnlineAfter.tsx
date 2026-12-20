// After an online match: ask the same player for a rematch, and add them as
// a friend.
import { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, View } from 'react-native';

import type { Seat } from '@/core/types';
import { ads } from '@/lib/ads';
import { friends, useFriends } from '@/lib/friends';
import { game, type OnlineInfo } from '@/lib/game';
import { friendlyError } from '@/lib/online';
import { profile } from '@/lib/profile';
import { safety, useBlocks } from '@/lib/safety';
import { Icon } from './icons';
import { Button, Card, T } from './kit';
import { Avatar } from './Players';
import { RecordText } from './Rivalry';
import { useVsRecord } from '@/lib/rivalries';
import { C, F } from './theme';

function useNow(active: boolean) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [active]);
  return now;
}

const clock = (ms: number) => {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

/** "Rematch Sam": starts a new match once you both ask within the minute. */
export function RematchButton({ info, rival }: { info: OnlineInfo; rival: Seat }) {
  const r = info.rematch;
  const now = useNow(!!r && !r.nextId);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useBlocks();
  if (!r || (rival.userId && !rival.bot && safety.isBlocked(rival.userId))) return null;
  const me = profile.get().userId;
  const mine = !!me && r.asked.includes(me);
  const theirs = !!rival.userId && r.asked.includes(rival.userId);
  const left = r.until - now;
  const starting = !!r.nextId || busy;

  if (left <= 0 && !starting) {
    return <T style={{ textAlign: 'center', color: C.muted, fontSize: 13 }}>{mine ? `${rival.name} didn’t ask for a rematch in time.` : 'Rematch time is up.'}</T>;
  }

  const ask = (on: boolean) => {
    setErr(null);
    setBusy(on);
    // A computer rival rematches straight away, so it gets the between-games ad like Play again.
    // Rematches with real players don't, so neither of you is kept waiting.
    (on && rival.bot ? ads.maybeShow() : Promise.resolve())
      .then(() => game.askRematch(on))
      .catch((e) => setErr(friendlyError(String((e as Error)?.message))))
      .finally(() => setBusy(false));
  };

  return (
    <View style={{ gap: 6 }}>
      {theirs && !mine && (
        <T style={{ textAlign: 'center', fontFamily: F.bodyBold, fontSize: 13.5, color: C.greenText }}>
          {rival.name} wants a rematch · {clock(left)}
        </T>
      )}
      {starting ? (
        <View style={{ height: 52, borderWidth: 2, borderColor: C.ink, alignItems: 'center', justifyContent: 'center', flexDirection: 'row', gap: 10, backgroundColor: C.white }}>
          <ActivityIndicator color={C.ink} />
          <T style={{ fontFamily: F.bodyBold }}>Starting the rematch…</T>
        </View>
      ) : mine ? (
        <View style={{ gap: 6 }}>
          <View style={{ height: 52, borderWidth: 2, borderColor: C.ink, alignItems: 'center', justifyContent: 'center', flexDirection: 'row', gap: 10, backgroundColor: C.white }}>
            <ActivityIndicator color={C.ink} />
            <T style={{ fontFamily: F.bodyBold }}>
              Waiting for {rival.name} · {clock(left)}
            </T>
          </View>
          <Pressable onPress={() => ask(false)} accessibilityRole="button" hitSlop={8} style={{ alignSelf: 'center' }}>
            <T style={{ color: C.muted, fontSize: 12.5, textDecorationLine: 'underline' }}>Cancel rematch</T>
          </Pressable>
        </View>
      ) : (
        <Button title={`Rematch ${rival.name}`} icon="rematch" variant={theirs ? 'blue' : 'primary'} onPress={() => ask(true)} />
      )}
      {err && <T style={{ textAlign: 'center', color: C.red, fontSize: 13 }}>{err}</T>}
    </View>
  );
}

/** The player you just played, with a button to add them as a friend. */
export function OpponentCard({ rival }: { rival: Seat }) {
  const { list, ready } = useFriends();
  const blocks = useBlocks();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    void friends.refresh();
  }, []);
  const id = rival.userId!;
  // Includes the game that just finished.
  const vs = useVsRecord(id, true);
  if (blocks.list.some((b) => b.id === id)) return null;
  const rel = list.find((f) => f.other.id === id) ?? null;

  let action: React.ReactNode;
  if (!ready) action = <ActivityIndicator color={C.ink} />;
  else if (rel?.kind === 'friend') action = <T style={{ fontFamily: F.bodyBold, fontSize: 13, color: C.greenText }}>Friends</T>;
  else if (rel?.kind === 'sent') action = <T style={{ fontFamily: F.bodyBold, fontSize: 13, color: C.muted }}>Request sent</T>;
  else
    action = (
      <Pressable
        disabled={busy}
        onPress={async () => {
          setBusy(true);
          setFailed(false);
          const ok = await friends.add({ id, name: rival.name, code: '', photo: rival.photo ?? null });
          setBusy(false);
          if (!ok) setFailed(true);
        }}
        accessibilityRole="button"
        accessibilityLabel={rel?.kind === 'incoming' ? `Accept ${rival.name}'s friend request` : `Add ${rival.name} as a friend`}
        style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 6, borderWidth: 2, borderColor: C.ink, backgroundColor: C.green, paddingHorizontal: 10, paddingVertical: 7, opacity: pressed || busy ? 0.7 : 1 })}
      >
        <Icon name="addFriend" size={16} />
        <T style={{ fontFamily: F.bodyBold, fontSize: 13 }}>{rel?.kind === 'incoming' ? 'Accept' : 'Add friend'}</T>
      </Pressable>
    );

  return (
    <Card offset={3}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 12, paddingVertical: 10 }}>
        <Avatar glyph={rival.glyph} hue={rival.hue} size={40} photo={rival.photo} />
        <View style={{ flex: 1 }}>
          <T numberOfLines={1} style={{ fontFamily: F.bodyBold, fontSize: 15 }}>
            {rival.name}
          </T>
          {vs && !failed && <RecordText r={vs} name={rival.name} />}
          <T style={{ color: failed ? C.red : C.muted, fontSize: 12.5 }}>
            {failed ? 'Couldn’t send the request. Try again.' : rel?.kind === 'incoming' ? 'Wants to be your friend' : rel?.kind === 'friend' ? 'In your friends list' : rel?.kind === 'sent' ? 'They’ll see it in their notifications' : 'Enjoyed the game? Add them as a friend.'}
          </T>
        </View>
        {action}
      </View>
    </Card>
  );
}
