// Your record against another player: a short line, and a card for profiles and results.
import { View } from 'react-native';

import { recordLine, type VsRecord } from '@/lib/rivalries';
import { Card, Label, T } from './kit';
import { C, F } from './theme';

const tone = (r: VsRecord) => (r.wins > r.losses ? C.greenText : r.losses > r.wins ? C.red : C.muted);

/** "You lead Kate 5–3" in green, red when they lead. */
export function RecordText({ r, name, size = 12.5 }: { r: VsRecord; name: string; size?: number }) {
  return <T style={{ fontFamily: F.bodyBold, fontSize: size, color: tone(r) }}>{recordLine(name, r)}</T>;
}

/** A card with your record against them, shown once you've finished a game together. */
export function RecordCard({ r, name }: { r: VsRecord; name: string }) {
  return (
    <Card accent={tone(r)}>
      <View style={{ padding: 14, gap: 4 }}>
        <Label style={{ fontSize: 9.5, opacity: 0.75 }}>Your record vs {name}</Label>
        <RecordText r={r} name={name} size={17} />
        <T style={{ color: C.muted, fontSize: 12 }}>
          {r.wins} {r.wins === 1 ? 'win' : 'wins'} · {r.losses} {r.losses === 1 ? 'loss' : 'losses'} in online games
        </T>
      </View>
    </Card>
  );
}
