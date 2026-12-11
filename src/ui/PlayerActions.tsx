// A player's card with Report and Block, opened from the leaderboard, a
// friend's page or an online opponent.
import { useState } from 'react';
import { ActivityIndicator, TextInput, View } from 'react-native';

import { REPORT_REASONS, safety, useBlocks, type ReportReason } from '@/lib/safety';
import { Button, Row, Sheet, T } from './kit';
import { Avatar } from './Players';
import { C, F } from './theme';

export interface PlayerRef {
  id: string;
  name: string;
  photo?: string | null;
  hue?: number;
}

type Step = 'menu' | 'report' | 'block' | 'sent' | 'blocked' | 'error';

/** Report and Block rows for a player, as part of another sheet or page. */
export function SafetyRows({ player, onReport, onBlock }: { player: PlayerRef; onReport: () => void; onBlock: () => void }) {
  const { list } = useBlocks();
  const blocked = list.some((b) => b.id === player.id);
  return (
    <>
      <Row icon="flag" title={`Report ${player.name}`} sub="Offensive photo or name, cheating or harassment" onPress={onReport} />
      {blocked ? (
        <Row icon="block" title={`Unblock ${player.name}`} sub="They can be matched with you online again" onPress={() => void safety.unblock(player.id)} />
      ) : (
        <Row icon="block" title={`Block ${player.name}`} sub="Never matched online, and removed from your friends" danger onPress={onBlock} />
      )}
    </>
  );
}

type SheetProps = { onClose: () => void; matchId?: string | null; start?: Step; children?: React.ReactNode };

/** Sheet with the player's picture and the report / block steps. */
export function PlayerSheet({ player, ...rest }: SheetProps & { player: PlayerRef | null }) {
  // Keyed by player so each one starts fresh.
  return player ? <PlayerSheetFor key={player.id} player={player} {...rest} /> : null;
}

function PlayerSheetFor({ player, onClose, matchId, start = 'menu', children }: SheetProps & { player: PlayerRef }) {
  const [step, setStep] = useState<Step>(start);
  const [reason, setReason] = useState<ReportReason | null>(null);
  const [details, setDetails] = useState('');
  const [busy, setBusy] = useState(false);
  const { list } = useBlocks();
  const blocked = list.some((b) => b.id === player.id);
  const name = player.name;

  const sendReport = async () => {
    if (!reason) return;
    setBusy(true);
    const ok = await safety.report(player.id, reason, details, matchId);
    setBusy(false);
    setStep(ok ? 'sent' : 'error');
  };
  const doBlock = async () => {
    setBusy(true);
    const ok = await safety.block(player.id, name);
    setBusy(false);
    setStep(ok ? 'blocked' : 'error');
  };

  const title = step === 'report' ? `Report ${name}` : step === 'block' ? `Block ${name}?` : step === 'sent' ? 'Thanks for telling us' : step === 'blocked' ? `${name} is blocked` : step === 'error' ? 'Something went wrong' : name;

  return (
    <Sheet open onClose={onClose} title={title}>
      {step === 'menu' && (
        <>
          <View style={{ alignItems: 'center', marginBottom: 14 }}>
            <Avatar glyph={(name[0] ?? '?').toUpperCase()} hue={player.hue ?? 230} size={84} photo={blocked ? null : player.photo} />
          </View>
          {children}
          <SafetyRows player={player} onReport={() => setStep('report')} onBlock={() => setStep('block')} />
        </>
      )}

      {step === 'report' && (
        <>
          <T style={{ fontSize: 13.5, color: C.muted, marginBottom: 10 }}>What’s wrong? We review every report, usually within a day.</T>
          {REPORT_REASONS.map((r) => (
            <Row key={r.id} icon={reason === r.id ? 'check' : undefined} title={r.title} sub={r.sub} onPress={() => setReason(r.id)} />
          ))}
          <TextInput
            value={details}
            onChangeText={(t) => setDetails(t.slice(0, 500))}
            placeholder="Anything else? (optional)"
            placeholderTextColor={C.faint}
            multiline
            style={{ marginTop: 10, minHeight: 70, borderWidth: 2, borderColor: C.ink, backgroundColor: C.white, padding: 10, fontFamily: F.body, fontSize: 14, color: C.ink, textAlignVertical: 'top' }}
          />
          <View style={{ height: 12 }} />
          {busy ? <ActivityIndicator color={C.ink} /> : <Button title="Send report" icon="flag" disabled={!reason} onPress={() => void sendReport()} />}
        </>
      )}

      {step === 'block' && (
        <>
          <T style={{ fontSize: 14, lineHeight: 20, color: C.muted, marginBottom: 14 }}>
            You won’t be matched with {name} online, they’ll be removed from your friends, and their photo is hidden from you. They aren’t told. You can unblock them in Settings.
          </T>
          {busy ? <ActivityIndicator color={C.ink} /> : <Button title={`Block ${name}`} icon="block" variant="danger" onPress={() => void doBlock()} />}
          <View style={{ height: 8 }} />
          <Button title="Cancel" variant="ghost" onPress={() => setStep('menu')} />
        </>
      )}

      {step === 'sent' && (
        <>
          <T style={{ fontSize: 14, lineHeight: 20, color: C.muted, marginBottom: 14 }}>
            Your report was sent. We’ll review it and remove anything that breaks the rules. {name} isn’t told who reported them.
          </T>
          {!blocked && <Row icon="block" title={`Also block ${name}`} sub="Never matched online again" danger onPress={() => setStep('block')} />}
          <View style={{ height: 8 }} />
          <Button title="Done" onPress={onClose} />
        </>
      )}

      {step === 'blocked' && (
        <>
          <T style={{ fontSize: 14, lineHeight: 20, color: C.muted, marginBottom: 14 }}>You won’t see or be matched with {name} again. You can unblock them in Settings.</T>
          <Button title="Done" onPress={onClose} />
        </>
      )}

      {step === 'error' && (
        <>
          <T style={{ fontSize: 14, lineHeight: 20, color: C.muted, marginBottom: 14 }}>Check your connection and try again.</T>
          <Button title="Back" variant="ghost" onPress={() => setStep('menu')} />
        </>
      )}
    </Sheet>
  );
}

/** Settings list of blocked players, each with Unblock. */
export function BlockedPlayers() {
  const { list, ready } = useBlocks();
  if (!ready) return null;
  if (!list.length) return <Row icon="block" title="Blocked players" sub="You haven’t blocked anyone" />;
  return (
    <>
      {list.map((b) => (
        <Row
          key={b.id}
          icon="block"
          title={b.name}
          sub="Blocked"
          right={<Button title="Unblock" variant="ghost" height={34} onPress={() => void safety.unblock(b.id)} style={{ width: 100 }} />}
        />
      ))}
    </>
  );
}
