import { useState } from "react";
import { Pressable, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { MODES } from "@/core/board";
import type { GameModeId } from "@/core/types";
import { game, useGame } from "@/lib/game";
import {
  DAILY,
  DAILY_BONUS,
  levelOf,
  nextDay,
  useProgress,
} from "@/lib/progress";
import { ChipIcon } from "./Chip";
import { Icon } from "./icons";
import { Badge, Card, Display, Paper, Sheet, T } from "./kit";
import { LevelBadge } from "./LevelBadge";
import { Wordmark } from "./Logo";
import { Marquee } from "./Marquee";
import { NotificationBell } from "./Notifications";
import { OnlineCard } from "./Online";
import { RemoveAdsCard } from "./RemoveAds";
import { ChallengeSection } from "./Rewards";
import { MODE_COPY } from "./Setup";
import { C, F, applySideColors, sideColor } from "./theme";

/** Everything but Head to head, inside Group games. */
const GROUP_MODES: GameModeId[] = ["ffa3", "teams", "teams3v3", "teams3"];

/** Lobby tab: rule ribbons, resume card and game modes. */
export function Home({
  onMode,
  onLevel,
}: {
  onMode: (m: GameModeId) => void;
  onLevel: () => void;
}) {
  useGame(); // re-render when a match is saved or cleared
  applySideColors();
  const insets = useSafeAreaInsets();
  const p = useProgress();
  const [groups, setGroups] = useState(false);
  const resume = game.resumable();

  return (
    <Paper>
      <View
        style={{
          paddingTop: insets.top + 6,
          paddingHorizontal: 14,
          paddingBottom: 6,
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
        }}
      >
        <Pressable
          onPress={onLevel}
          accessibilityRole="button"
          accessibilityLabel={`Level ${levelOf(p.xp).level}. Open profile`}
          hitSlop={8}
        >
          <LevelBadge level={levelOf(p.xp).level} size={38} />
        </Pressable>
        <Wordmark height={40} />
        <NotificationBell />
      </View>
      <ScrollView contentContainerStyle={{ paddingBottom: 24 }}>
        <View style={{ height: 130, overflow: "hidden", marginBottom: 8 }}>
          <View style={{ position: "absolute", left: 0, right: 0, top: 70 }}>
            <Marquee
              items={[
                "One-eyed jacks remove",
                "Two-eyed jacks are wild",
                "Corners are free spaces",
              ]}
              color={C.pink}
              tilt={3.5}
              reverse
            />
          </View>
          <View style={{ position: "absolute", left: 0, right: 0, top: 18 }}>
            <Marquee
              items={[
                "Play a card",
                "Claim its space",
                "Five in a row",
                "Flip your chips",
              ]}
              tilt={-3}
            />
          </View>
        </View>

        <View
          style={{
            paddingHorizontal: 14,
            gap: 12,
            maxWidth: 560,
            width: "100%",
            alignSelf: "center",
          }}
        >
          {resume && (
            <Card shadow={C.green}>
              <Pressable
                onPress={() => game.resume()}
                accessibilityRole="button"
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 12,
                  padding: 14,
                }}
              >
                <View
                  style={{
                    width: 44,
                    height: 44,
                    borderWidth: 2,
                    borderColor: C.ink,
                    backgroundColor: C.green,
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  <Icon name="floppy" size={22} />
                </View>
                <View style={{ flex: 1 }}>
                  <Display size={20}>Resume match</Display>
                  <T numberOfLines={1} style={{ fontSize: 12, color: C.muted }}>
                    {MODES[resume.mode].name} · Chip flips{" "}
                    {resume.score.length === 2
                      ? `${resume.score[resume.youSide]}–${resume.score[1 - resume.youSide]}`
                      : resume.score.join("–")}
                  </T>
                </View>
                <View
                  style={{
                    backgroundColor: C.green,
                    borderWidth: 2,
                    borderColor: C.ink,
                    paddingHorizontal: 12,
                    height: 38,
                    justifyContent: "center",
                  }}
                >
                  <T style={{ fontFamily: F.bodyBold, fontSize: 13 }}>Resume</T>
                </View>
              </Pressable>
            </Card>
          )}

          <OnlineCard />

          {/* One box: Head to head on top, Group games below a divider. */}
          <Card>
            <ModeRow
              id="h2h"
              badge="Most popular"
              onPress={() => onMode("h2h")}
            />
            <View style={{ borderTopWidth: 2, borderColor: C.ink }}>
              <GroupRow onPress={() => setGroups(true)} />
            </View>
          </Card>

          <View style={{ marginTop: 6 }}>
            <ChallengeSection
              title="Daily challenges"
              set={p.daily}
              defs={DAILY}
              bonus={DAILY_BONUS}
              resets={nextDay()}
            />
          </View>

          <View style={{ marginTop: 12 }}>
            <RemoveAdsCard />
          </View>
        </View>
      </ScrollView>
      <Sheet open={groups} onClose={() => setGroups(false)} title="Group games">
        <T style={{ color: C.muted, fontSize: 13.5, marginBottom: 10 }}>
          3 to 6 players. Pass one phone around, or play the bots.
        </T>
        <Card>
          {GROUP_MODES.map((id, i) => (
            <View
              key={id}
              style={{ borderTopWidth: i ? 2 : 0, borderColor: C.ink }}
            >
              <ModeRow
                id={id}
                onPress={() => {
                  setGroups(false);
                  onMode(id);
                }}
              />
            </View>
          ))}
        </Card>
      </Sheet>
    </Paper>
  );
}

/** Group games: one compact row that opens the 3 to 6 player modes. */
function GroupRow({ onPress }: { onPress: () => void }) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel="Group games. 3 to 6 players, free-for-all or teams"
    >
      {({ pressed }) => (
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            gap: 12,
            paddingHorizontal: 14,
            paddingVertical: 11,
            backgroundColor: pressed ? C.white : "transparent",
          }}
        >
          <View style={{ flex: 1 }}>
            <Display size={17}>Group games</Display>
            <T style={{ fontSize: 12.5, color: C.muted, marginTop: 1 }}>
              3 to 6 players · free-for-all or teams
            </T>
          </View>
          <View style={{ flexDirection: "row", gap: 3 }}>
            {[0, 1, 2].map((i) => (
              <ChipIcon key={i} color={sideColor(i)} size={16} mark={0.45} />
            ))}
          </View>
          <Icon name="arrow" size={16} />
        </View>
      )}
    </Pressable>
  );
}

function ModeRow({
  id,
  badge,
  onPress,
}: {
  id: GameModeId;
  badge?: string;
  onPress: () => void;
}) {
  const m = MODES[id];
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`${m.name}. ${MODE_COPY[id]}`}
    >
      {({ pressed }) => (
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            gap: 12,
            padding: 14,
            backgroundColor: pressed ? C.white : "transparent",
          }}
        >
          <View style={{ flex: 1 }}>
            {badge && <Badge style={{ marginBottom: 6 }}>{badge}</Badge>}
            <Display size={19}>{m.name}</Display>
            <T
              style={{
                fontSize: 13.5,
                lineHeight: 19,
                color: C.muted,
                marginTop: 2,
              }}
            >
              {MODE_COPY[id]}
            </T>
            <View style={{ flexDirection: "row", gap: 4, marginTop: 8 }}>
              {Array.from({ length: m.players }, (_, i) => (
                <ChipIcon
                  key={i}
                  color={sideColor(i % m.sides)}
                  size={20}
                  mark={0.45}
                />
              ))}
            </View>
          </View>
          <View style={{ width: 37, height: 37 }}>
            <View
              style={{
                position: "absolute",
                left: 3,
                top: 3,
                width: 34,
                height: 34,
                backgroundColor: C.green,
              }}
            />
            <View
              style={{
                width: 34,
                height: 34,
                borderWidth: 2,
                borderColor: C.ink,
                backgroundColor: C.paper,
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <Icon name="arrow" size={16} />
            </View>
          </View>
        </View>
      )}
    </Pressable>
  );
}
