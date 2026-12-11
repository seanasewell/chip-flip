// Online head to head: the Lobby tab card, the lobby (finding an opponent or
// waiting on a friend's answer) and the incoming-invite pop-up.
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Modal, Pressable, View } from 'react-native';
import Animated from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { game } from '@/lib/game';
import { BOT_AFTER_SECONDS, friendlyError, invites, lobby, online, useIncomingInvite, type Invite, type LobbyRequest } from '@/lib/online';
import { profile, useProfile } from '@/lib/profile';
import { Button, Card, Display, Label, Paper, T } from './kit';
import { pop } from './motion';
import { haptic, sfx } from './sound';
import { C, F } from './theme';

/** An online match still in progress (to rejoin from the Lobby tab). */
export function useActiveOnline(): string | null {
  const { online: conn } = useProfile();
  const [id, setId] = useState<string | null>(null);
  useEffect(() => {
    if (conn !== 'on') return;
    let live = true;
    online
      .active()
      .then((r) => live && setId(r.matchId))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [conn]);
  return id;
}

/** Lobby tab: play someone online right now (or rejoin a match). */
export function OnlineCard() {
  const { online: conn } = useProfile();
  const active = useActiveOnline();
  const [err, setErr] = useState<string | null>(null);
  const offline = conn !== 'on';
  return (
    <Card shadow={C.blue} accent={C.blue}>
      <View style={{ padding: 14, gap: 10 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          <T style={{ fontSize: 26, lineHeight: 32 }}>🌐</T>
          <View style={{ flex: 1 }}>
            <Display size={20}>Play online</Display>
            <T style={{ fontSize: 13, color: C.muted }}>Ranked head to head game with a real player</T>
          </View>
        </View>
        {active ? (
          <Button
            title="Rejoin your online match"
            variant="blue"
            onPress={() =>
              game.startOnline(active).catch((e) => setErr(friendlyError(String(e?.message))))
            }
          />
        ) : (
          <Button title={offline ? 'Connecting…' : 'Find a match'} variant="blue" disabled={offline} onPress={() => lobby.open({ kind: 'find' })} />
        )}
        <T style={{ fontSize: 12, color: C.muted, textAlign: 'center' }}>Or invite a friend from Profile → Friends.</T>
        {err && <T style={{ fontSize: 13, color: C.red, textAlign: 'center' }}>{err}</T>}
      </View>
    </Card>
  );
}

const fmt = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

/** Full-screen lobby while looking for an opponent or waiting on a friend. */
export function OnlineLobby({ req }: { req: LobbyRequest }) {
  const insets = useSafeAreaInsets();
  const [secs, setSecs] = useState(0);
  const [msg, setMsg] = useState<string | null>(null);
  const [inviteLeft, setInviteLeft] = useState<number | null>(null);
  const done = useRef(false);

  const open = (matchId: string) => {
    if (done.current) return;
    done.current = true;
    sfx.turn();
    haptic.success();
    game
      .startOnline(matchId)
      .then(() => lobby.close())
      .catch((e) => {
        done.current = false;
        setMsg(friendlyError(String(e?.message)));
      });
  };

  useEffect(() => {
    const t = setInterval(() => setSecs((s) => s + 1), 1000);
    return () => clearInterval(t);
  }, []);

  // Looking for a match: ask now and every few seconds (keeps your place in
  // line); a match made by someone else arrives live. After 30 seconds with
  // nobody found, the server pairs you with a bot.
  useEffect(() => {
    if (req.kind === 'join') {
      open(req.matchId);
      return;
    }
    if (req.kind !== 'find') return;
    const offNew = online.watchNewMatches((id) => open(id));
    const started = Date.now();
    const ask = () =>
      profile
        .syncName()
        .then(() => online.find(Date.now() - started >= BOT_AFTER_SECONDS * 1000))
        .then((r) => r.matchId && open(r.matchId))
        .catch((e) => setMsg(friendlyError(String(e?.message))));
    void ask();
    const t = setInterval(ask, 5_000);
    return () => {
      clearInterval(t);
      offNew();
      if (!done.current) void online.cancel();
    };
  }, [req]);

  // Waiting on a friend: send the invite and listen for their answer.
  useEffect(() => {
    if (req.kind !== 'invite') return;
    let inviteId: string | null = null;
    let expires = 0;
    const off = online.watchInvites((inv) => {
      if (inv.id !== inviteId) return;
      if (inv.status === 'accepted' && inv.match_id) open(inv.match_id);
      else if (inv.status === 'declined') setMsg(`${req.friendName} can't play right now.`);
      else if (inv.status === 'expired') setMsg(`${req.friendName} didn't answer in time.`);
    });
    profile
      .syncName()
      .then(() => online.invite(req.friendId))
      .then((inv) => {
        inviteId = inv.id;
        expires = Date.parse(inv.expires_at);
      })
      .catch((e) => setMsg(friendlyError(String(e?.message))));
    const t = setInterval(() => {
      if (!expires) return;
      const left = Math.max(0, Math.round((expires - Date.now()) / 1000));
      setInviteLeft(left);
      if (left === 0) setMsg((m) => m ?? `${req.friendName} didn't answer in time.`);
    }, 1000);
    return () => {
      clearInterval(t);
      off();
      if (inviteId && !done.current) void online.cancelInvite(inviteId);
    };
  }, [req]);

  const title = req.kind === 'invite' ? `Waiting for\n${req.friendName}` : 'Finding an\nopponent';
  const sub =
    req.kind === 'invite'
      ? `We sent ${req.friendName} an invite.${inviteLeft != null ? ` It expires in ${fmt(inviteLeft)}.` : ''}`
      : 'If a real player can’t be found within 30 seconds, you’ll play against a bot. It’s still a ranked game, so it counts toward your wins and streaks.';
  const botLeft = Math.max(0, BOT_AFTER_SECONDS - secs);

  return (
    <Paper dark>
      <View style={{ flex: 1, paddingTop: insets.top + 40, paddingBottom: insets.bottom + 24, paddingHorizontal: 28, justifyContent: 'center' }}>
        <Label style={{ color: 'rgba(255,253,246,0.8)' }}>Online · head to head</Label>
        <View>
          <View style={{ marginTop: 12 }}>
            <Display size={46} style={{ color: msg ? C.orange : C.paper }}>
              {msg ? 'No match\nyet' : title}
            </Display>
          </View>
          <T style={{ marginTop: 10, fontSize: 15, lineHeight: 22, color: 'rgba(255,253,246,0.75)' }}>{msg ?? sub}</T>
          {!msg && req.kind === 'find' && (
            <T style={{ marginTop: 14, fontFamily: F.bodyBold, fontSize: 17, color: C.paper }} accessibilityLiveRegion="polite">
              {botLeft > 0 ? `Real player search · ${fmt(botLeft)}` : 'Pairing you with a bot…'}
            </T>
          )}
        </View>
        {!msg && <ActivityIndicator color={C.green} size="large" style={{ marginTop: 28, alignSelf: 'flex-start' }} />}
        <View style={{ marginTop: 36, gap: 10 }}>
          {msg && req.kind === 'find' && (
            <Button
              title="Try again"
              onPress={() => {
                setMsg(null);
                lobby.open({ kind: 'find' });
              }}
            />
          )}
          <Button title={msg ? 'Back' : 'Cancel'} variant="ghost" onPress={() => lobby.close()} />
        </View>
      </View>
    </Paper>
  );
}

/** Listens for invites sent to you and shows them as a pop-up. */
export function InviteListener() {
  const { online: conn, userId } = useProfile();
  useEffect(() => {
    if (conn !== 'on' || !userId) return;
    const off = online.watchInvites((inv: Invite) => {
      const cur = invites.get();
      if (inv.to_user === userId && inv.status === 'pending' && Date.parse(inv.expires_at) > Date.now()) {
        invites.set(inv);
        sfx.turn();
        haptic.success();
      } else if (cur && cur.id === inv.id && inv.status !== 'pending') invites.set(null);
    });
    return off;
  }, [conn, userId]);
  return null;
}

export function IncomingInvite() {
  const inv = useIncomingInvite();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [left, setLeft] = useState(0);
  useEffect(() => {
    if (!inv) return;
    const tick = () => {
      const s = Math.max(0, Math.round((Date.parse(inv.expires_at) - Date.now()) / 1000));
      setLeft(s);
      if (s === 0) invites.set(null);
    };
    tick();
    const t = setInterval(tick, 1000);
    return () => clearInterval(t);
  }, [inv]);
  if (!inv) return null;
  const answer = async (accept: boolean) => {
    setBusy(true);
    setErr(null);
    try {
      const r = await online.respond(inv.id, accept);
      invites.set(null);
      if (accept && r.matchId) {
        if (game.get().view !== 'none') game.leave();
        lobby.open({ kind: 'join', matchId: r.matchId });
      }
    } catch (e) {
      setErr(friendlyError(String((e as Error)?.message)));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal visible transparent animationType="none" statusBarTranslucent onRequestClose={() => void answer(false)}>
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: 18, backgroundColor: 'rgba(17,17,17,0.55)' }}>
        <Animated.View entering={pop(0)} style={{ width: '100%', maxWidth: 400 }}>
          <Card shadow={C.blue} offset={5}>
            <View style={{ padding: 18, alignItems: 'center' }}>
              <T style={{ fontSize: 40, lineHeight: 48 }}>🎲</T>
              <Display size={26} style={{ textAlign: 'center', marginTop: 4 }}>
                {inv.from_name} wants to play
              </Display>
              <T style={{ marginTop: 6, color: C.muted, fontSize: 14, textAlign: 'center' }}>Online head to head · ranked · expires in {fmt(left)}</T>
              {err && <T style={{ marginTop: 8, color: C.red, fontSize: 13, textAlign: 'center' }}>{err}</T>}
              <View style={{ alignSelf: 'stretch', gap: 10, marginTop: 16 }}>
                <Button title={busy ? 'Starting…' : 'Play'} disabled={busy} onPress={() => void answer(true)} />
                <Pressable onPress={() => void answer(false)} disabled={busy} accessibilityRole="button" style={{ alignSelf: 'center', padding: 8 }}>
                  <T style={{ fontFamily: F.bodyMed, fontSize: 14, color: C.muted, textDecorationLine: 'underline' }}>Not now</T>
                </Pressable>
              </View>
            </View>
          </Card>
        </Animated.View>
      </View>
    </Modal>
  );
}
