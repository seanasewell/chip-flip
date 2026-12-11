// The bell on the Lobby, and the sheet it opens: friend requests, game
// invites and online matches waiting on you, each with its action.
import { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, View } from 'react-native';

import { friends } from '@/lib/friends';
import { game } from '@/lib/game';
import { notifications, useNotifications, type Note } from '@/lib/notifications';
import { friendlyError, invites, lobby } from '@/lib/online';
import { useProfile } from '@/lib/profile';
import { Icon } from './icons';
import { Sheet, T } from './kit';
import { Avatar } from './Players';
import { C, F } from './theme';

const hueOf = (name: string) => ((name.charCodeAt(0) || 65) * 47) % 360;

function ago(at: number) {
  const s = Math.max(0, Math.round((Date.now() - at) / 1000));
  if (s < 60) return 'Just now';
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} hr ago`;
  const d = Math.round(h / 24);
  return d === 1 ? 'Yesterday' : `${d} days ago`;
}

function text(n: Note) {
  switch (n.kind) {
    case 'friend_request':
      return `${n.name} wants to be friends`;
    case 'friend_accepted':
      return `${n.name} accepted your friend request`;
    case 'invite':
      return `${n.name} invited you to play`;
    case 'missed_invite':
      return `You missed a game invite from ${n.name}`;
    case 'your_turn':
      return `It’s your turn against ${n.name}`;
  }
}

/** Bell with a count of new notifications. */
export function NotificationBell() {
  const { online, userId } = useProfile();
  const { unread } = useNotifications();
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (online === 'on' && userId) notifications.start();
  }, [online, userId]);
  useEffect(
    () =>
      notifications.onOpenRequest(() => {
        setOpen(true);
        void notifications.refresh();
      }),
    [],
  );

  return (
    <>
      <Pressable
        onPress={() => {
          setOpen(true);
          void notifications.refresh();
        }}
        accessibilityRole="button"
        accessibilityLabel={unread ? `Notifications, ${unread} new` : 'Notifications'}
        hitSlop={8}
        style={{ width: 38, height: 38, alignItems: 'center', justifyContent: 'center' }}
      >
        <View style={{ width: 38, height: 38, borderRadius: 19, borderWidth: 2, borderColor: C.ink, backgroundColor: C.paper, alignItems: 'center', justifyContent: 'center' }}>
          <Icon name="bell" size={20} stroke={2.4} />
        </View>
        {unread > 0 && (
          <View style={{ position: 'absolute', top: -4, right: -5, minWidth: 20, height: 20, paddingHorizontal: 4, borderRadius: 10, borderWidth: 2, borderColor: C.ink, backgroundColor: C.red, alignItems: 'center', justifyContent: 'center' }}>
            <T allowFontScaling={false} style={{ fontFamily: F.bodyBold, fontSize: 11, lineHeight: 13, color: C.white }}>
              {unread > 9 ? '9+' : unread}
            </T>
          </View>
        )}
      </Pressable>
      {open && <NotificationsSheet
        open={open}
        onClose={() => {
          setOpen(false);
          notifications.markSeen();
        }}
      />}
    </>
  );
}

function NotificationsSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { notes } = useNotifications();
  const { online } = useProfile();
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const act = async (n: Note, run: () => Promise<unknown> | void) => {
    setBusy(n.id);
    setErr(null);
    try {
      await run();
    } catch (e) {
      setErr(friendlyError(String((e as Error)?.message)));
    } finally {
      setBusy(null);
    }
  };

  const actions = (n: Note): { label: string; primary?: boolean; run: () => Promise<unknown> | void }[] => {
    switch (n.kind) {
      case 'friend_request':
        return [
          { label: 'Accept', primary: true, run: () => friends.accept(n.friendship) },
          { label: 'Decline', run: () => friends.remove(n.friendship) },
        ];
      case 'invite':
        return [
          {
            label: 'Answer',
            primary: true,
            run: () => {
              onClose();
              // The invite pop-up has Play / Not now and the countdown.
              setTimeout(() => invites.set(n.invite), 350);
            },
          },
        ];
      case 'missed_invite':
        return [
          {
            label: 'Invite back',
            run: () => {
              onClose();
              setTimeout(() => lobby.open({ kind: 'invite', friendId: n.userId, friendName: n.name }), 350);
            },
          },
        ];
      case 'your_turn':
        return [
          {
            label: 'Play',
            primary: true,
            run: async () => {
              onClose();
              await game.startOnline(n.matchId);
            },
          },
        ];
      default:
        return [];
    }
  };

  // Highlight what's new since the bell was last opened.
  const [seen] = useState(() => notifications.seenAt());

  return (
    <Sheet open={open} onClose={onClose} title="Notifications">
      {online !== 'on' && notes.length === 0 ? (
        <T style={{ color: C.muted, textAlign: 'center', paddingVertical: 24 }}>Connect to the internet to see friend requests and game invites.</T>
      ) : notes.length === 0 ? (
        <View style={{ alignItems: 'center', paddingVertical: 24, gap: 6 }}>
          <Icon name="bell" size={30} color={C.muted} />
          <T style={{ fontFamily: F.bodyBold }}>No notifications</T>
          <T style={{ color: C.muted, fontSize: 13, textAlign: 'center' }}>Friend requests and game invites will show up here.</T>
        </View>
      ) : (
        <ScrollView style={{ maxHeight: 460 }} contentContainerStyle={{ gap: 8 }}>
          {err && <T style={{ color: C.red, fontSize: 13 }}>{err}</T>}
          {notes.map((n) => (
            <View key={n.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 10, borderWidth: 2, borderColor: C.ink, backgroundColor: n.at > seen ? '#DDE3FF' : C.white, padding: 10 }}>
              <Avatar glyph={(n.name[0] ?? '?').toUpperCase()} hue={hueOf(n.name)} size={38} photo={n.photo} />
              <View style={{ flex: 1 }}>
                <T style={{ fontFamily: F.bodyBold, fontSize: 14 }}>{text(n)}</T>
                <T style={{ color: C.muted, fontSize: 12 }}>{ago(n.at)}</T>
              </View>
              {busy === n.id ? (
                <ActivityIndicator color={C.ink} />
              ) : (
                <View style={{ gap: 6 }}>
                  {actions(n).map((a) => (
                    <Pressable
                      key={a.label}
                      onPress={() => void act(n, a.run)}
                      accessibilityRole="button"
                      style={{ paddingHorizontal: 10, height: 30, justifyContent: 'center', borderWidth: 2, borderColor: C.ink, backgroundColor: a.primary ? C.green : C.paper }}
                    >
                      <T style={{ fontFamily: F.bodyBold, fontSize: 12.5 }}>{a.label}</T>
                    </Pressable>
                  ))}
                </View>
              )}
            </View>
          ))}
        </ScrollView>
      )}
    </Sheet>
  );
}
