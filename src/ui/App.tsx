import { useEffect, useState } from 'react';
import { BackHandler, View } from 'react-native';
import Animated from 'react-native-reanimated';
import { fadeIn } from './motion';

import type { GameModeId } from '@/core/types';
import { useGame } from '@/lib/game';
import { invites, useLobby, type Invite } from '@/lib/online';
import { progress } from '@/lib/progress';
import { profile as profileStore, useProfile } from '@/lib/profile';
import { ads } from '@/lib/ads';
import { purchases } from '@/lib/purchases';
import { usePendingFriendCode } from '@/lib/friendLink';
import { safety } from '@/lib/safety';
import { notifications } from '@/lib/notifications';
import { players } from '@/lib/players';
import { push } from '@/lib/push';
import { supabase } from '@/lib/supabase';
import { Friends } from './Friends';
import { SimulatedAdHost } from './RemoveAds';
import { GameScreen } from './GameScreen';
import { Home } from './Home';
import { IncomingInvite, InviteListener, OnlineLobby } from './Online';
import { Profile, Settings } from './Profile';
import { Ranks } from './Ranks';
import { Rewards } from './Rewards';
import { Setup } from './Setup';
import { TabBar, type Tab } from './Tabs';
import { TutorialGate } from './Tutorial';
import { Welcome } from './Welcome';

type Page = { name: 'setup'; mode: GameModeId } | { name: 'settings' } | { name: 'friends' };

/** Screen flow: welcome on first launch, then the tabs, with setup and
 *  settings as pages on top, and matches full screen. */
export function ChipFlipApp() {
  const { profile, online } = useProfile();
  const g = useGame();
  const lobbyReq = useLobby();
  const [tab, setTab] = useState<Tab>('play');
  const [page, setPage] = useState<Page | null>(null);

  // Whoever signs in (or starts as a guest) lands on the Lobby tab, never on
  // the tab the previous player left open.
  const uid = profile?.id ?? null;
  const [lastUid, setLastUid] = useState(uid);
  if (uid !== lastUid) {
    setLastUid(uid);
    setTab('play');
    setPage(null);
  }

  // A friend link opens the Friends page (it shows Add a friend with their code).
  const linkedCode = usePendingFriendCode();
  const [openedFor, setOpenedFor] = useState<string | null>(null);
  const linkKey = linkedCode && uid ? linkedCode : null;
  if (linkKey !== openedFor) {
    setOpenedFor(linkKey);
    if (linkKey && page?.name !== 'friends') setPage({ name: 'friends' });
  }

  // Remove ads follows the player (checked with the store, or simulated in Expo Go).
  // Runs on launch too, including when the app opens with a player already signed in.
  useEffect(() => {
    void purchases.start(uid).then(() => ads.warmUp());
  }, [uid]);

  // The players you've blocked, for hiding them around the app; and this
  // phone's push token, if notifications are on.
  useEffect(() => {
    if (online !== 'on') return;
    void safety.refresh();
    void push.register();
    // Your level and daily streak, for your profile as other players see it.
    return players.start();
  }, [online, uid]);

  // Tapping a push: a game invite opens its pop-up (if it's still open),
  // anything else opens the bell on the Lobby.
  useEffect(
    () =>
      push.onTap(async (data) => {
        setPage(null);
        setTab('play');
        if (data.kind === 'invite' && typeof data.inviteId === 'string') {
          await profileStore.connect();
          const { data: inv } = await supabase.from('online_invites').select('*').eq('id', data.inviteId).maybeSingle();
          if (inv && inv.status === 'pending' && Date.parse(inv.expires_at) > Date.now()) {
            invites.set(inv as Invite);
            return;
          }
        }
        setTimeout(() => notifications.requestOpen(), 400);
      }),
    [],
  );

  // Android back button closes a page.
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (page && g.view === 'none') {
        setPage(null);
        return true;
      }
      return false;
    });
    return () => sub.remove();
  }, [page, g.view]);

  const openTab = (t: Tab) => {
    progress.refresh();
    setTab(t);
  };

  let key: string;
  let screen: React.ReactNode;
  let tabs = false;
  if (!profile) {
    key = 'welcome';
    screen = <Welcome />;
  } else if (g.view !== 'none' && g.match) {
    key = g.view === 'results' ? `results-${g.match.id}` : `game-${g.match.id}`;
    screen = <GameScreen />;
  } else if (lobbyReq) {
    key = `lobby-${lobbyReq.kind}`;
    screen = <OnlineLobby req={lobbyReq} />;
  } else if (page?.name === 'setup') {
    key = `setup-${page.mode}`;
    screen = <Setup mode={page.mode} onBack={() => setPage(null)} />;
  } else if (page?.name === 'friends') {
    tabs = true;
    key = 'friends';
    screen = <Friends onBack={() => setPage(null)} />;
  } else if (page?.name === 'settings') {
    tabs = true;
    key = 'settings';
    screen = <Settings onBack={() => setPage(null)} />;
  } else {
    tabs = true;
    key = `tab-${tab}`;
    screen =
      tab === 'play' ? (
        <Home onMode={(mode) => setPage({ name: 'setup', mode })} onLevel={() => openTab('profile')} />
      ) : tab === 'ranks' ? (
        <Ranks />
      ) : tab === 'rewards' ? (
        <Rewards />
      ) : (
        <Profile onSettings={() => setPage({ name: 'settings' })} onAchievements={() => openTab('rewards')} onFriends={() => setPage({ name: 'friends' })} />
      );
  }
  return (
    <View style={{ flex: 1 }}>
      <Animated.View key={key} entering={fadeIn()} style={{ flex: 1 }}>
        {screen}
      </Animated.View>
      {tabs && profile && <TutorialGate playerId={profile.id} onPlay={() => setPage({ name: 'setup', mode: 'h2h' })} />}
      <SimulatedAdHost />
      {profile && <InviteListener />}
      {profile && <IncomingInvite />}
      {tabs && (
        <TabBar
          tab={tab}
          onTab={(t) => {
            setPage(null);
            openTab(t);
          }}
        />
      )}
    </View>
  );
}
