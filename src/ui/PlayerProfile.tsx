// Another player's profile, opened from the leaderboard: level, daily
// streak and ranked record, with Add friend and Report or block.
import { useEffect, useState } from 'react';
import { ActivityIndicator, Modal, Pressable, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { friends, useFriends } from '@/lib/friends';
import { lobby } from '@/lib/online';
import { players, type PlayerCard } from '@/lib/players';
import { levelTitle } from '@/lib/progress';
import { Icon } from './icons';
import { RecordCard } from './Rivalry';
import { useVsRecord } from '@/lib/rivalries';
import { Button, Card, Display, Label, Paper, T } from './kit';
import { LevelBadge } from './LevelBadge';
import { PlayerSheet, type PlayerRef } from './PlayerActions';
import { Avatar } from './Players';
import { Stat } from './Profile';
import { anton, C, F } from './theme';

export function PlayerProfile({ player, onClose }: { player: PlayerRef | null; onClose: () => void }) {
  return (
    <Modal visible={!!player} animationType="slide" onRequestClose={onClose} presentationStyle="fullScreen">
      {player && <Page key={player.id} player={player} onClose={onClose} />}
    </Modal>
  );
}

function Page({ player, onClose }: { player: PlayerRef; onClose: () => void }) {
  const insets = useSafeAreaInsets();
  const [card, setCard] = useState<PlayerCard | null | 'blocked' | 'loading'>('loading');
  const [safety, setSafety] = useState(false);
  const fetchCard = (id: string) => void players.card(id).then(setCard);
  const load = () => {
    setCard('loading');
    fetchCard(player.id);
  };
  // Keyed per player, so the first load starts from 'loading' already.
  useEffect(() => fetchCard(player.id), [player.id]);
  useEffect(() => {
    void friends.refresh();
  }, []);

  const vs = useVsRecord(player.id, true);
  const { list } = useFriends();
  const friendship = list.find((f) => f.other.id === player.id && f.kind === 'friend') ?? null;
  const [removing, setRemoving] = useState(false);
  const c = card !== 'loading' && card !== 'blocked' && card ? card : null;
  const name = c?.name ?? player.name;
  const rate = c && c.played ? `${Math.round((c.wins / c.played) * 100)}%` : '—';

  return (
    <Paper>
      <View style={{ paddingTop: insets.top + 6, paddingHorizontal: 16, paddingBottom: 8, flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        <Pressable onPress={onClose} accessibilityRole="button" accessibilityLabel="Back" hitSlop={10}>
          <Icon name="back" size={26} />
        </Pressable>
        <Text allowFontScaling={false} style={{ ...anton(32), color: C.ink, textTransform: 'uppercase' }}>
          Profile
        </Text>
      </View>
      <ScrollView contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: insets.bottom + 24, gap: 14, maxWidth: 560, width: '100%', alignSelf: 'center' }}>
        <View style={{ alignItems: 'center', gap: 8 }}>
          <Avatar glyph={(name[0] ?? '?').toUpperCase()} hue={player.hue ?? 200} size={92} photo={c?.photo ?? player.photo ?? null} />
          <Display size={26}>{name}</Display>
          {c && <FriendButton id={c.id} name={c.name} photo={c.photo} />}
          {friendship && (
            <T style={{ color: C.muted, fontSize: 12.5 }}>
              Friends since {new Date(friendship.since).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}
            </T>
          )}
        </View>
        {friendship && card !== 'blocked' && (
          <Button
            title={`Play ${name} online`}
            variant="blue"
            onPress={() => {
              onClose();
              // Once this page has closed, open the invite.
              setTimeout(() => lobby.open({ kind: 'invite', friendId: player.id, friendName: name }), 400);
            }}
          />
        )}

        {card === 'loading' ? (
          <ActivityIndicator color={C.ink} style={{ marginTop: 30 }} />
        ) : card === 'blocked' ? (
          <T style={{ textAlign: 'center', color: C.muted, marginTop: 20 }}>You can’t see this player’s profile.</T>
        ) : !c ? (
          <View style={{ alignItems: 'center', gap: 12, marginTop: 20 }}>
            <T style={{ color: C.muted }}>Couldn’t load this profile.</T>
            <Button title="Try again" variant="ghost" onPress={load} style={{ width: 160 }} />
          </View>
        ) : (
          <>
            <Card accent={C.blue}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14, padding: 14 }}>
                <LevelBadge level={c.level} size={58} />
                <View style={{ flex: 1 }}>
                  <Label style={{ fontSize: 9.5, opacity: 0.75 }}>Level {c.level}</Label>
                  <Display size={22}>{levelTitle(c.level)}</Display>
                </View>
              </View>
            </Card>
            {vs && <RecordCard r={vs} name={name} />}
            <Card>
              <View style={{ padding: 14 }}>
                <Label style={{ fontSize: 9.5, opacity: 0.75 }}>Current streak</Label>
                <Text allowFontScaling={false} style={{ ...anton(24), color: C.ink, textTransform: 'uppercase' }}>
                  🔥 {c.dayStreak} {c.dayStreak === 1 ? 'day' : 'days'}
                </Text>
              </View>
            </Card>
            <View style={{ flexDirection: 'row', gap: 10 }}>
              <Stat label="Match wins" value={c.wins} />
              <Stat label="Win rate" value={rate} />
            </View>
            <View style={{ flexDirection: 'row', gap: 10 }}>
              <Stat label="Current win streak" value={c.streak ?? 0} />
              <Stat label="All-time win streak" value={c.bestStreak} />
            </View>
            <View style={{ flexDirection: 'row', gap: 10 }}>
              <Stat label="Matches played" value={c.played} />
            </View>
            <T style={{ textAlign: 'center', color: C.muted, fontSize: 12 }}>Stats count ranked matches only</T>
          </>
        )}
        {friendship &&
          (!removing ? (
            <Button title="Remove friend" variant="ghost" onPress={() => setRemoving(true)} />
          ) : (
            <View style={{ gap: 8 }}>
              <Button
                title={`Yes, remove ${name}`}
                variant="danger"
                onPress={() => {
                  onClose();
                  void friends.remove(friendship);
                }}
              />
              <Pressable onPress={() => setRemoving(false)} accessibilityRole="button" hitSlop={8} style={{ alignSelf: 'center' }}>
                <T style={{ color: C.muted, fontSize: 12.5, textDecorationLine: 'underline' }}>Keep {name} as a friend</T>
              </Pressable>
            </View>
          ))}
        <Pressable onPress={() => setSafety(true)} accessibilityRole="button" hitSlop={8} style={{ alignSelf: 'center', marginTop: 6 }}>
          <T style={{ color: C.muted, fontSize: 12.5, textDecorationLine: 'underline' }}>Report or block {player.name}</T>
        </Pressable>
      </ScrollView>
      <PlayerSheet player={safety ? player : null} onClose={() => { setSafety(false); load(); }} />
    </Paper>
  );
}

/** Add friend, Accept, Request sent or Friends. They must accept a request. */
function FriendButton({ id, name, photo }: { id: string; name: string; photo: string | null }) {
  const { list, ready } = useFriends();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const rel = list.find((f) => f.other.id === id) ?? null;
  if (!ready) return <ActivityIndicator color={C.ink} />;
  if (rel?.kind === 'friend') return <Pill text="Friends" icon="check" />;
  if (rel?.kind === 'sent') return <Pill text="Friend request sent" />;
  const add = async () => {
    setBusy(true);
    setFailed(false);
    const ok = await friends.add({ id, name, code: '', photo });
    setBusy(false);
    if (!ok) setFailed(true);
  };
  return (
    <View style={{ alignItems: 'center', gap: 6 }}>
      <Button title={rel?.kind === 'incoming' ? `Accept ${name}’s request` : 'Add friend'} icon="addFriend" disabled={busy} onPress={() => void add()} style={{ minWidth: 200 }} />
      {failed && <T style={{ color: C.red, fontSize: 13 }}>Couldn’t send the request. Try again.</T>}
    </View>
  );
}

function Pill({ text, icon }: { text: string; icon?: 'check' }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, borderWidth: 2, borderColor: C.ink, backgroundColor: C.white, paddingHorizontal: 12, paddingVertical: 6 }}>
      {icon && <Icon name={icon} size={16} />}
      <T style={{ fontFamily: F.bodyBold, fontSize: 13.5 }}>{text}</T>
    </View>
  );
}
