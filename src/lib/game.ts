// Match controller: owns the live MatchState, runs computer turns, guards
// against double taps and stale timers, saves after every change and
// records the result exactly once. The rules themselves are in core/.
// (Same controller as the web version, with the web shell swapped for
// native storage, sound and haptics.)
import { useSyncExternalStore } from 'react';
import { AccessibilityInfo, AppState } from 'react-native';

import { chooseAction, chooseBySkill } from '@/core/ai';
import { MODES, WINDOWS, cellsForCard, isCorner, isJack, isRemoveJack, isWildJack } from '@/core/board';
import { canSwap, createMatch, currentSeatId, forfeit, lockedCells, play, seatById, sequenceCount, targetsFor, toWin } from '@/core/engine';
import { randomSeed } from '@/core/rng';
import { DECK_SIZE, type Action, type CardId, type Difficulty, type GameModeId, type MatchState, type Seat, type Sequence } from '@/core/types';
import { gameMusic, haptic, resultsMusic, sfx } from '@/ui/sound';
import { SIDE_COLORS, validColors } from '@/ui/theme';
import { kv } from './kv';
import { photosFor } from './photo';
import { profile } from './profile';
import { ads } from './ads';
import { lobby, online, friendlyError, type OnlineView, type RematchInfo } from './online';
import { progress, type MatchSummary } from './progress';
import { START_RATING, RATING_FLOOR, comebackSkill, nextRating, opponentRating, ratingToSkill } from './skill';

export interface SeatSetup {
  kind: 'you' | 'bot' | 'local';
  difficulty: Difficulty;
  name: string;
}

export interface SetupConfig {
  mode: GameModeId;
  seats: SeatSetup[];
  colors?: number[];
  /** Casual matches are just for fun: nothing is recorded. */
  casual?: boolean;
  /** Online head to head (ranked, recorded by the server). */
  online?: boolean;
}

export interface OnlineInfo {
  matchId: string;
  version: number;
  /** When the current turn runs out (ms since epoch). */
  deadline: number | null;
  /** Your turn timed out and a card was played for you. */
  timedOut: boolean;
  /** After the match: who asked for a rematch, and until when. */
  rematch: RematchInfo | null;
}

export type View = 'none' | 'intro' | 'play' | 'results';

export interface GameState {
  view: View;
  match: MatchState | null;
  config: SetupConfig | null;
  selected: CardId | null;
  /** True while a chip is landing; input is ignored until it clears. */
  busy: boolean;
  /** Pass-and-play: seat waiting to take the device. */
  handoff: string | null;
  /** Seat whose hand is visible. */
  viewer: string | null;
  /** Sequences just completed, for the flip. */
  fresh: Sequence[];
  hint: { text: string; id: number } | null;
  thinking: string | null;
  online: OnlineInfo | null;
}

interface Saved {
  match: MatchState;
  config: SetupConfig;
  recorded: boolean;
  youPlaced: boolean;
  /** Time actually spent playing (not left in the background). */
  activeMs?: number;
}

// A new sequence's chips flip one by one (480ms + 220ms each, 1.1s flip),
// so the cheer waits until the last chip has landed.
// The flips start once the last chip has dropped into place (380 ms).
export const FLIP_START = 480;
export const FLIP_STAGGER = 220;
export const FLIP_MS = 1100;
const FLIP_DONE = FLIP_START + 4 * FLIP_STAGGER + FLIP_MS + 60;
const TIMING = { intro: 3400, land: 380, bot: [700, 1200] as [number, number], seqHold: FLIP_DONE + 500, endHold: 1900, winHold: 1700 + 2000 };

const MATCH_KEY = 'cf.match';
const RATING_KEY = 'cf.rating';
// Ranked losses in a row, so the next bot can ease off.
const LOSS_RUN_KEY = 'cf.lossRun';
const lossRun = () => Number(kv.get(LOSS_RUN_KEY)) || 0;
const setupKey = (mode: string) => `cf.setup.${mode}`;

export const BOT_NAMES = [
  'Pip', 'Juno', 'Atlas', 'Mika', 'Rook', 'Nova', 'Ziggy', 'Bramble', 'Echo', 'Fable', 'Indigo', 'Kit', 'Lumen', 'Maple', 'Nimbus',
  'Orbit', 'Pixel', 'Quill', 'Rune', 'Sable', 'Tango', 'Umber', 'Vesper', 'Wren', 'Yuki', 'Zephyr', 'Basil', 'Clover', 'Dash',
  'Ember', 'Fern', 'Gizmo', 'Halo', 'Iris', 'Jinx', 'Koda', 'Moss', 'Nico', 'Olive', 'Pepper', 'Quinn', 'Remy', 'Sage', 'Tully',
  'Vale', 'Willow', 'Yara', 'Zuri', 'Biscuit', 'Cosmo',
];

let reduceMotion = false;
AccessibilityInfo.isReduceMotionEnabled?.().then((v) => (reduceMotion = v)).catch(() => {});
AccessibilityInfo.addEventListener?.('reduceMotionChanged', (v) => (reduceMotion = v));
export const reducedMotion = () => reduceMotion;

function getRating(): number {
  const v = Number(kv.get(RATING_KEY));
  return Number.isFinite(v) && v > 0 ? v : START_RATING;
}

class GameController {
  state: GameState = blank();
  private listeners = new Set<() => void>();
  private timers = new Set<ReturnType<typeof setTimeout>>();
  private token = 0;
  private saved: Saved | null = null;
  private hintId = 0;
  private loaded = false;
  private unwatch: (() => void) | null = null;
  private seatPhotos = new Map<string, string | null>();
  private onlineStarted = 0;
  private syncing = false;

  subscribe = (f: () => void) => {
    this.listeners.add(f);
    return () => {
      this.listeners.delete(f);
    };
  };
  get = () => this.state;

  private set(p: Partial<GameState>) {
    this.state = { ...this.state, ...p };
    this.listeners.forEach((f) => f());
  }

  private after(ms: number, f: () => void) {
    const tok = this.token;
    const id = setTimeout(() => {
      this.timers.delete(id);
      if (tok === this.token) f();
    }, ms);
    this.timers.add(id);
  }

  private clearTimers() {
    this.token++;
    this.timers.forEach(clearTimeout);
    this.timers.clear();
  }

  // ------------------------------------------------------------ persistence

  /** Reads a saved match once storage has loaded. */
  load() {
    if (this.loaded) return;
    this.loaded = true;
    this.saved = kv.json<Saved | null>(MATCH_KEY, null);
    if (this.saved && this.saved.match?.v !== 2) this.saved = null;
    if (this.saved && this.saved.match.phase === 'over' && !this.saved.recorded) this.record();
    this.set({ ...blank() });
  }

  private persist() {
    if (this.saved) kv.set(MATCH_KEY, JSON.stringify(this.saved));
  }

  private clearSaved() {
    this.saved = null;
    kv.remove(MATCH_KEY);
  }

  /** A saved, unfinished match for the resume card. */
  resumable(): { mode: GameModeId; score: number[]; youSide: number } | null {
    const s = this.saved;
    if (!s || s.match.phase === 'over') return null;
    const you = s.match.seats.find((x) => x.kind === 'you')!;
    return { mode: s.match.mode, score: s.match.sides.map((x) => sequenceCount(s.match, x.index)), youSide: you.side };
  }

  /** True if starting a new match now would forfeit the saved one. */
  startWouldForfeit() {
    return !!this.saved && this.saved.match.phase !== 'over' && this.saved.youPlaced;
  }

  lastSetup(mode: GameModeId): SetupConfig | null {
    const c = kv.json<SetupConfig | null>(setupKey(mode), null);
    return c && c.mode === mode && c.seats?.length === MODES[mode].players ? c : null;
  }

  // ------------------------------------------------------------ lifecycle

  start(config: SetupConfig) {
    this.abandonSaved();
    kv.set(setupKey(config.mode), JSON.stringify(config));
    const ranked = !config.casual && config.seats.every((s) => s.kind !== 'local');
    if (!ranked && !config.casual) config = { ...config, casual: true };
    const me = getRating();
    // Ranked opponents come from the server's hidden rating when connected.
    const fromServer = ranked ? profile.takeOpponent() : null;
    const opp = ranked ? (fromServer?.opp ?? opponentRating(me)) : 0;
    const seats = buildSeats(config, ranked ? opp : null);
    const base = createMatch({ mode: config.mode, seats, seed: randomSeed() });
    const colors = validColors(config.colors, MODES[config.mode].sides);
    const match: MatchState = {
      ...base,
      colors,
      rated: ranked ? { me, opp } : undefined,
      sides: base.sides.map((s) => (MODES[config.mode].teams ? { ...s, name: `Team ${SIDE_COLORS[colors[s.index]].name.toLowerCase()}` } : s)),
    };
    match.id = `${Date.now().toString(36)}${match.id}`;
    this.saved = { match, config, recorded: false, youPlaced: false };
    this.persist();
    this.clearTimers();
    this.set({ ...blank(), view: 'intro', match, config });
    gameMusic.play(match.id);
    this.after(reducedMotion() ? 300 : TIMING.intro, () => this.enterPlay());
  }

  resume() {
    if (!this.saved) return;
    this.clearTimers();
    const m = this.saved.match;
    this.set({ ...blank(), view: 'play', match: m, config: this.saved.config });
    gameMusic.play(m.id);
    this.beginTurn();
  }

  private enterPlay() {
    this.set({ view: 'play' });
    this.beginTurn();
  }

  /** Back home. The match stays saved and can be resumed. */
  leave() {
    if (this.state.online) {
      // The match keeps going on the server; rejoin from the Lobby.
      this.stopOnline();
      gameMusic.stop();
      this.set({ ...blank() });
      return;
    }
    this.persist();
    this.clearTimers();
    gameMusic.stop();
    this.set({ ...blank() });
  }

  forfeit() {
    const o = this.state.online;
    if (o) {
      online
        .resign(o.matchId)
        .then((v) => this.applyView(v))
        .catch((e) => this.hint(friendlyError(String(e?.message))));
      return;
    }
    const m = this.state.match;
    if (!m || m.phase === 'over' || !this.saved) return;
    const you = m.seats.find((s) => s.kind === 'you')!;
    const done = forfeit(m, you.id);
    this.saved.match = done;
    this.clearTimers();
    this.record();
    gameMusic.stop();
    this.set({ match: done, view: 'results', handoff: null, selected: null, busy: false });
    sfx.matchLoss();
    resultsMusic('loss');
  }

  /** Leaves the results screen; the finished match is cleared. */
  exit() {
    const o = this.state.online;
    const me = profile.get().userId;
    // Leaving takes back your rematch request.
    if (o?.rematch && me && o.rematch.asked.includes(me) && !o.rematch.nextId) void online.rematch(o.matchId, false).catch(() => null);
    this.stopOnline();
    this.clearTimers();
    gameMusic.stop();
    this.clearSaved();
    this.set({ ...blank() });
  }

  playAgain() {
    if (this.state.online) {
      this.exit();
      lobby.open({ kind: 'find' });
      return;
    }
    const cfg = this.state.config;
    this.clearSaved();
    if (cfg) this.start(cfg);
  }

  /** Starting something new while a match is saved forfeits it if you had
   *  already played a card, and simply discards it otherwise. */
  private abandonSaved() {
    const s = this.saved;
    if (!s || s.match.phase === 'over') return;
    if (s.youPlaced) {
      const you = s.match.seats.find((x) => x.kind === 'you')!;
      s.match = forfeit(s.match, you.id);
      this.record();
    }
    this.clearSaved();
  }

  // ------------------------------------------------------------ turns

  private replace(match: MatchState, extra: Partial<GameState> = {}) {
    if (this.saved) this.saved.match = match;
    this.persist();
    this.set({ match, ...extra });
  }

  private beginTurn() {
    const m = this.state.match;
    if (!m || m.phase !== 'playing') return;
    const id = currentSeatId(m);
    const seat = seatById(m, id);
    if (seat.kind === 'remote') {
      this.set({ thinking: id, selected: null, handoff: null, viewer: m.seats.find((x) => x.kind === 'you')!.id });
      return;
    }
    if (seat.kind === 'bot') {
      this.set({ thinking: id, selected: null });
      const [a, b] = TIMING.bot;
      this.after(a + Math.random() * (b - a), () => this.botMove(id));
      return;
    }
    const humans = m.seats.filter((s) => s.kind === 'you' || s.kind === 'local');
    if (humans.length > 1 && this.state.viewer !== id) {
      this.set({ handoff: id, viewer: null, thinking: null, selected: null });
    } else {
      this.set({ handoff: null, viewer: id, thinking: null, selected: null });
      sfx.turn();
    }
  }

  /** Pass-and-play: the next player confirms they have the device. */
  reveal() {
    const id = this.state.handoff;
    if (!id) return;
    this.set({ handoff: null, viewer: id });
    sfx.turn();
  }

  private botMove(id: string) {
    const m = this.state.match;
    if (!m || m.phase !== 'playing' || currentSeatId(m) !== id) return;
    const bot = seatById(m, id);
    const a = bot.skill != null ? chooseBySkill(m, id, bot.skill) : chooseAction(m, id, bot.difficulty ?? 'medium');
    if (!a) return;
    this.commit(id, a);
  }

  /** Card tap. Tapping the selected card again clears the selection. */
  selectCard(card: CardId) {
    const m = this.state.match;
    if (!this.canAct()) return;
    const id = currentSeatId(m!);
    if (!m!.hands[id].includes(card)) return;
    this.set({ selected: this.state.selected === card ? null : card });
    sfx.select();
    haptic.tap();
  }

  /** Board tap with a card selected: place (or remove with a one-eyed jack). */
  tapCell(cell: number) {
    const m = this.state.match;
    if (!m || !this.canAct()) return;
    const id = currentSeatId(m);
    const card = this.state.selected;
    if (card == null) return this.hint('Pick a card first. Its spaces light up.');
    if (!targetsFor(m, id, card).includes(cell)) {
      if (isRemoveJack(card)) return this.hint("Tap an opponent's chip that isn't in a chip flip.");
      return this.hint(m.board[cell] !== null ? 'That space is taken.' : 'Tap one of the highlighted spaces.');
    }
    this.commit(id, isRemoveJack(card) ? { kind: 'remove', card, cell } : { kind: 'place', card, cell });
  }

  /** Exchanges the selected dead card for a new one (once per turn). */
  swapDead() {
    const m = this.state.match;
    const card = this.state.selected;
    if (!m || card == null || !this.canAct()) return;
    const id = currentSeatId(m);
    if (!canSwap(m, id, card)) return this.hint('You can swap one dead card per turn.');
    this.commit(id, { kind: 'swap', card });
  }

  private canAct() {
    const s = this.state;
    const m = s.match;
    if (!m || s.view !== 'play' || s.busy || s.handoff || m.phase !== 'playing') return false;
    const seat = seatById(m, currentSeatId(m));
    return (seat.kind === 'you' || seat.kind === 'local') && s.viewer === seat.id;
  }

  private hint(text: string) {
    sfx.invalid();
    haptic.warning();
    this.set({ hint: { text, id: ++this.hintId } });
  }

  dismissHint() {
    this.set({ hint: null });
  }

  private commit(seatId: string, a: Action) {
    const m = this.state.match!;
    if (this.state.online) return this.commitOnline(seatId, a);
    const out = play(m, seatId, a);
    if (!out.ok) return this.hint("That move isn't allowed.");
    const seat = seatById(m, seatId);
    if (seat.kind === 'you' && this.saved && a.kind !== 'swap') this.saved.youPlaced = true;
    this.moveSound(seat, a);
    this.afterMove(seatId, out.state, out.sequences);
  }

  private moveSound(seat: Seat, a: Action) {
    if (a.kind === 'swap') sfx.swap();
    else if (a.kind === 'remove') sfx.remove();
    else sfx.place(seat.side);
    if (a.kind !== 'swap' && seat.kind !== 'bot' && seat.kind !== 'remote') haptic.place();
  }

  /** Shows a move that has happened: chips land, new chip flips flip, then
   *  the next turn (or the results). */
  private afterMove(seatId: string, next: MatchState, newSeqs: Sequence[]) {
    const seat = seatById(next, seatId);
    const out = { sequences: newSeqs };
    const madeSeq = out.sequences.length > 0;
    this.replace(next, { busy: true, selected: null, thinking: null, fresh: madeSeq ? out.sequences : this.state.fresh });
    const youSide = next.seats.find((s) => s.kind === 'you')!.side;
    const cheer = () => {
      if (out.sequences[0].side === youSide) {
        sfx.sequenceWin();
        haptic.success();
      } else sfx.sequenceLoss();
    };

    if (next.phase === 'playing') {
      if (madeSeq) this.after(FLIP_DONE, cheer);
      const sameSeat = currentSeatId(next) === seatId;
      this.after(madeSeq ? TIMING.seqHold : sameSeat ? 120 : TIMING.land, () => {
        this.set({ busy: false });
        if (sameSeat && seat.kind !== 'bot' && seat.kind !== 'remote') return; // a swap keeps the turn
        this.beginTurn();
      });
      return;
    }
    // Game over: record immediately so closing the app can't lose it.
    if (this.state.online) this.recordOnline(next);
    else this.record();
    const won = next.winnerSide === youSide;
    if (madeSeq) this.after(FLIP_DONE, cheer);
    // After a winning line: let the chips flip and the confetti fall, then
    // hold a couple of seconds before the results.
    this.after(madeSeq ? FLIP_DONE + TIMING.winHold : TIMING.endHold, () => {
      gameMusic.stop();
      this.set({ busy: false, view: 'results' });
      if (won) sfx.matchWin();
      else sfx.matchLoss();
      resultsMusic(won ? 'win' : 'loss');
    });
  }


  // ------------------------------------------------------------ online

  /** Opens an online match (new, or rejoining one in progress). */
  async startOnline(matchId: string) {
    this.abandonSaved();
    this.stopOnline();
    this.clearTimers();
    let view: OnlineView;
    try {
      view = await online.state(matchId);
    } catch (e) {
      this.set({ ...blank() });
      throw e;
    }
    const match = this.toLocal(view);
    const config: SetupConfig = { mode: 'h2h', seats: [], online: true };
    const info = this.infoOf(view);
    const fresh = match.moveCounter === 0;
    this.onlineStarted = Date.now();
    this.set({ ...blank(), view: fresh ? 'intro' : 'play', match, config, online: info });
    gameMusic.play(match.id);
    this.unwatch = this.watch(matchId);
    void this.loadSeatPhotos(matchId);
    if (match.phase === 'over') {
      this.set({ view: 'results' });
      return;
    }
    this.scheduleTick();
    if (fresh) this.after(reducedMotion() ? 300 : TIMING.intro, () => this.enterPlay());
    else this.beginTurn();
  }

  /** The opponent's photo, looked up once the match is on screen. */
  private async loadSeatPhotos(matchId: string) {
    const ids = (this.state.match?.seats ?? []).map((x) => x.userId).filter((x): x is string => !!x);
    try {
      this.seatPhotos = await photosFor(ids);
    } catch {
      return;
    }
    const m = this.state.match;
    if (!m || this.state.online?.matchId !== matchId) return;
    this.set({ match: { ...m, seats: m.seats.map((x) => (x.kind === 'remote' && x.userId ? { ...x, photo: this.seatPhotos.get(x.userId) ?? null } : x)) } });
  }

  private watch(matchId: string) {
    const offRow = online.watchMatch(matchId, (row) => {
      const o = this.state.online;
      if (!o || o.matchId !== matchId) return;
      if (row.version > o.version) void this.sync();
      else if (row.rematch_id) void this.joinRematch(row.rematch_id);
      else if (o.rematch && row.rematch) this.set({ online: { ...o, rematch: { ...o.rematch, asked: row.rematch } } });
    });
    const sub = AppState.addEventListener('change', (st) => {
      if (st === 'active') void this.sync();
    });
    return () => {
      offRow();
      sub.remove();
    };
  }

  /** Asks the opponent for a rematch (or takes the ask back). */
  async askRematch(on = true): Promise<void> {
    const o = this.state.online;
    const me = profile.get().userId;
    if (!o?.rematch || !me) return;
    const asked = on ? [...new Set([...o.rematch.asked, me])] : o.rematch.asked.filter((x) => x !== me);
    this.set({ online: { ...o, rematch: { ...o.rematch, asked } } });
    try {
      const r = await online.rematch(o.matchId, on);
      if (r.matchId) await this.joinRematch(r.matchId);
    } catch (e) {
      const now = this.state.online;
      if (now?.matchId === o.matchId && now.rematch) this.set({ online: { ...now, rematch: { ...now.rematch, asked: now.rematch.asked.filter((x) => x !== me) } } });
      throw e;
    }
  }

  private rematching: string | null = null;
  private async joinRematch(matchId: string) {
    if (this.rematching === matchId || this.state.online?.matchId === matchId) return;
    this.rematching = matchId;
    try {
      await this.startOnline(matchId);
    } catch (e) {
      this.hint(friendlyError(String((e as Error)?.message)));
    } finally {
      this.rematching = null;
    }
  }

  private stopOnline() {
    this.unwatch?.();
    this.unwatch = null;
  }

  /** Fetches the latest match from the server. */
  private async sync() {
    const o = this.state.online;
    if (!o || this.syncing) return;
    this.syncing = true;
    try {
      this.applyView(await online.state(o.matchId));
    } catch {
      /* try again on the next change */
    } finally {
      this.syncing = false;
    }
  }

  private infoOf(v: OnlineView): OnlineInfo {
    const me = profile.get().userId;
    const timedOutSeat = v.state.timedOut ? v.state.seats.find((x) => x.id === v.state.timedOut) : null;
    return { matchId: v.id, version: v.version, deadline: v.deadline ? Date.parse(v.deadline) : null, timedOut: !!timedOutSeat && timedOutSeat.userId === me, rematch: v.rematch ?? null };
  }

  /** The server's match with your seat as "you" and the opponent as remote. */
  private toLocal(v: OnlineView): MatchState {
    const me = profile.get().userId;
    const s = v.state;
    return {
      ...s,
      seats: s.seats.map((x) => {
        const mine = x.userId === me;
        return { ...x, kind: mine ? 'you' : 'remote', photo: mine ? profile.get().profile?.photo ?? null : (x.userId && this.seatPhotos.get(x.userId)) || null };
      }),
      rated: undefined,
    };
  }

  private applyView(v: OnlineView) {
    const o = this.state.online;
    if (!o || o.matchId !== v.id || v.version < o.version) return;
    const prev = this.state.match!;
    const next = this.toLocal(v);
    const info = this.infoOf(v);
    const newMoves = next.moves.filter((x) => x.n > prev.moveCounter);
    if (!newMoves.length && next.phase === prev.phase) {
      // Nothing new on the board (for example your hand after a sync).
      this.set({ match: next, online: info });
      this.scheduleTick();
      return;
    }
    this.set({ online: info });
    if (info.timedOut) this.hint('Time ran out, so a card was played for you.');
    const me = next.seats.find((x) => x.kind === 'you')!;
    const last = newMoves[newMoves.length - 1];
    for (const mv of newMoves) {
      const seat = seatById(next, mv.seat);
      // Your own moves already made their sound when you tapped.
      if (seat.id !== me.id || info.timedOut) this.moveSound(seat, mv.action);
    }
    const newSeqs = next.sequences.slice(prev.sequences.length);
    if (last) this.afterMove(last.seat, next, newSeqs);
    else {
      // Ended without a move (a forfeit).
      this.replace(next, { busy: false });
      this.recordOnline(next);
      gameMusic.stop();
      const won = next.winnerSide === me.side;
      this.set({ view: 'results' });
      if (won) sfx.matchWin();
      else sfx.matchLoss();
      resultsMusic(won ? 'win' : 'loss');
    }
    this.scheduleTick();
  }

  private commitOnline(seatId: string, a: Action) {
    const o = this.state.online!;
    const m = this.state.match!;
    const seat = seatById(m, seatId);
    this.moveSound(seat, a);
    this.set({ busy: true, selected: null });
    online
      .play(o.matchId, a)
      .then((v) => {
        this.set({ busy: false });
        this.applyView(v);
      })
      .catch((e) => {
        this.set({ busy: false });
        this.hint(friendlyError(String(e?.message)));
        void this.sync();
      });
  }

  /** When the turn clock runs out, ask the server to settle it. */
  private scheduleTick() {
    const o = this.state.online;
    const m = this.state.match;
    if (!o || !o.deadline || !m || m.phase !== 'playing') return;
    const matchId = o.matchId;
    const version = o.version;
    this.after(Math.max(500, o.deadline - Date.now() + 700), () => {
      const now = this.state.online;
      if (!now || now.matchId !== matchId || now.version !== version) return;
      online
        .tick(matchId)
        .then((v) => {
          this.applyView(v);
          // Still the same turn (clocks a little apart): check again soon.
          if (this.state.online?.version === version) this.after(2000, () => this.scheduleTick());
        })
        .catch(() => this.after(3000, () => this.scheduleTick()));
    });
  }

  private recordOnline(m: MatchState) {
    ads.gameCompleted(m.id);
    progress.match(summarize(m, Date.now() - this.onlineStarted));
    void profile.refreshRecord();
  }

  // ------------------------------------------------------------ developer controls
  // Temporary tools for trying rare moments on demand. Shown only in
  // development builds (Expo Go), never in the store app.

  private devEdit(f: (m: MatchState) => MatchState | null) {
    const m = this.state.match;
    if (!m || m.phase !== 'playing' || this.state.view !== 'play') return;
    const next = f(JSON.parse(JSON.stringify(m)) as MatchState);
    if (!next) return this.hint('Not possible right now.');
    this.replace(next, { selected: null });
  }

  /** Puts `card` in `seatId`'s hand, in place of their first card. */
  private give(m: MatchState, seatId: string, card: CardId) {
    const hand = m.hands[seatId];
    if (hand.includes(card)) return;
    const out = hand[0];
    m.hands[seatId] = [card, ...hand.slice(1)];
    for (const pile of [m.deck, m.discard, ...Object.values(m.hands).filter((h) => h !== m.hands[seatId])]) {
      const i = pile.indexOf(card);
      if (i >= 0) {
        pile[i] = out;
        return;
      }
    }
  }

  private findCard(m: MatchState, seatId: string, ok: (c: CardId) => boolean): CardId | null {
    const mine = new Set(m.hands[seatId]);
    for (const pile of [m.deck, m.discard])
      for (const c of pile) if (ok(c) && !mine.has(c)) return c;
    for (let c = 0; c < DECK_SIZE; c++) if (ok(c) && !mine.has(c)) return c;
    return null;
  }

  private you(m: MatchState) {
    return m.seats.find((x) => x.kind === 'you')!;
  }

  private otherSide(m: MatchState, side: number) {
    return m.sides.find((x) => x.index !== side)!.index;
  }

  /** An empty straight line of five (no corners). */
  private emptyWindow(m: MatchState) {
    const w = WINDOWS.filter((x) => x.cells.every((c) => !isCorner(c) && m.board[c] === null));
    return w.length ? w[Math.floor(Math.random() * w.length)] : null;
  }

  /** Fills in completed sequences for `side` until it has `count`. */
  private addSequences(m: MatchState, side: number, seat: string, count: number) {
    while (sequenceCount(m, side) < count) {
      const w = this.emptyWindow(m);
      if (!w) return false;
      w.cells.forEach((c) => (m.board[c] = side));
      m.sequences.push({ side, cells: w.cells, dir: w.dir, seat });
    }
    return true;
  }

  /** Four in a line with the fifth space open, and the card for it in hand. */
  private oneAway(m: MatchState, side: number, seatIds: string[]) {
    const w = this.emptyWindow(m);
    if (!w) return false;
    const gap = w.cells[Math.floor(Math.random() * 5)];
    w.cells.forEach((c) => c !== gap && (m.board[c] = side));
    const card = this.findCard(m, seatIds[0], (c) => !isJack(c) && cellsForCard(c).includes(gap));
    if (card == null) return false;
    seatIds.forEach((id) => this.give(m, id, card));
    return true;
  }

  dev = {
    deadCard: () =>
      this.devEdit((m) => {
        const you = this.you(m);
        const opp = this.otherSide(m, you.side);
        const locked = lockedCells(m);
        const card = this.findCard(m, you.id, (c) => !isJack(c) && cellsForCard(c).every((x) => m.board[x] === null || !locked.has(x)));
        if (card == null) return null;
        cellsForCard(card).forEach((x) => m.board[x] === null && (m.board[x] = opp));
        this.give(m, you.id, card);
        return m;
      }),
    wildJack: () =>
      this.devEdit((m) => {
        const you = this.you(m);
        const card = this.findCard(m, you.id, isWildJack);
        if (card == null) return null;
        this.give(m, you.id, card);
        return m;
      }),
    removeJack: () =>
      this.devEdit((m) => {
        const you = this.you(m);
        const card = this.findCard(m, you.id, isRemoveJack);
        if (card == null) return null;
        this.give(m, you.id, card);
        // Make sure there's something to remove.
        if (!targetsFor(m, you.id, card).length) {
          const opp = this.otherSide(m, you.side);
          const open = m.board.flatMap((o, c) => (o === null && !isCorner(c) ? [c] : []));
          open.sort(() => Math.random() - 0.5).slice(0, 3).forEach((c) => (m.board[c] = opp));
        }
        return m;
      }),
    setUpSequence: () =>
      this.devEdit((m) => {
        const you = this.you(m);
        return this.oneAway(m, you.side, [you.id]) ? m : null;
      }),
    winNext: () =>
      this.devEdit((m) => {
        const you = this.you(m);
        if (!this.addSequences(m, you.side, you.id, toWin(m) - 1)) return null;
        return this.oneAway(m, you.side, [you.id]) ? m : null;
      }),
    opponentWinsNext: () =>
      this.devEdit((m) => {
        const you = this.you(m);
        const opp = this.otherSide(m, you.side);
        const bots = m.sides[opp].seats;
        if (!this.addSequences(m, opp, bots[0], toWin(m) - 1)) return null;
        return this.oneAway(m, opp, bots) ? m : null;
      }),
    endMatch: (won: boolean) => {
      const m0 = this.state.match;
      if (!m0 || m0.phase !== 'playing') return;
      const m = JSON.parse(JSON.stringify(m0)) as MatchState;
      const you = this.you(m);
      const side = won ? you.side : this.otherSide(m, you.side);
      const seat = won ? you.id : m.sides[side].seats[0];
      if (!this.addSequences(m, side, seat, toWin(m))) return this.hint('Not possible right now.');
      const done: MatchState = { ...m, phase: 'over', winnerSide: side, ending: 'sequences', endedAt: Date.now() };
      if (this.saved) this.saved.youPlaced = true;
      this.clearTimers();
      this.replace(done, { busy: false, selected: null, fresh: [], handoff: null });
      this.record();
      gameMusic.stop();
      this.set({ view: 'results' });
      if (won) sfx.matchWin();
      else sfx.matchLoss();
      resultsMusic(won ? 'win' : 'loss');
    },
  };

  // ------------------------------------------------------------ results

  private record() {
    const s = this.saved;
    if (!s || s.recorded || s.match.phase !== 'over') return;
    s.recorded = true;
    this.persist();
    // Every finished match counts toward the next ad, casual ones too.
    ads.gameCompleted(s.match.id);
    if (s.config.casual) return;
    const m = s.match;
    const you = m.seats.find((x) => x.kind === 'you')!;
    const won = m.winnerSide === you.side;
    const forfeited = m.forfeitedBy === you.id;
    const summary = summarize(m, s.activeMs ?? 0);
    progress.match(summary);
    profile.recordRanked({ matchId: m.id, mode: m.mode, won, forfeit: forfeited, sequences: sequenceCount(m, you.side), opp: m.rated?.opp ?? START_RATING });
    // Offline fallback rating (the server keeps its own).
    if (m.rated) {
      kv.set(RATING_KEY, String(Math.round(Math.max(RATING_FLOOR, nextRating(getRating(), m.rated.opp, won && !forfeited)))));
      kv.set(LOSS_RUN_KEY, String(won && !forfeited ? 0 : lossRun() + 1));
    }
  }
}

function blank(): GameState {
  return { view: 'none', match: null, config: null, selected: null, busy: false, handoff: null, viewer: null, fresh: [], hint: null, thinking: null, online: null };
}

const SIDE_HUES = [250, 305, 168];

/** Ranked computer players get a strength near the player's rating; the
 *  label is kept internally but never shown in ranked. */
function botStrength(s: SeatSetup, rated: number | null): { difficulty?: Difficulty; skill?: number } {
  if (s.kind !== 'bot') return {};
  if (rated == null) return { difficulty: s.difficulty };
  const skill = comebackSkill(ratingToSkill(opponentRating(rated, Math.random)), lossRun());
  return { skill, difficulty: skill > 0.7 ? 'hard' : skill < 0.3 ? 'easy' : 'medium' };
}

export function buildSeats(config: SetupConfig, rated: number | null = null): Seat[] {
  const mode = MODES[config.mode];
  const me = profile.get().profile;
  const used = new Set(config.seats.map((s) => s.name.toLowerCase()));
  const pool = BOT_NAMES.filter((n) => !used.has(n.toLowerCase()) && n.toLowerCase() !== me?.name.toLowerCase());
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  return config.seats.map((s, i) => {
    const side = i % mode.sides;
    const name = s.kind === 'you' ? me?.name || 'You' : s.kind === 'bot' ? pool.pop() ?? `Bot ${i}` : s.name.trim() || `Player ${i + 1}`;
    return {
      id: s.kind === 'you' ? 'you' : `s${i}`,
      name,
      kind: s.kind,
      ...botStrength(s, rated),
      side,
      glyph: name[0]?.toUpperCase() ?? '?',
      hue: SIDE_HUES[side % 3] + Math.floor(i / mode.sides) * 16,
      photo: s.kind === 'you' ? me?.photo ?? null : null,
    };
  });
}

export const game = new GameController();

/** Developer controls show in development builds only. */
export const DEV_TOOLS = __DEV__ || process.env.EXPO_PUBLIC_DEV_TOOLS === '1';

export function useGame(): GameState {
  return useSyncExternalStore(game.subscribe, game.get, game.get);
}

export function summarize(m: MatchState, activeMs: number): MatchSummary {
  const you = m.seats.find((s) => s.kind === 'you')!;
  const mine = you.side;
  const won = m.winnerSide === mine && m.forfeitedBy !== you.id;
  const mySeqs = m.sequences.filter((q) => q.side === mine);
  const first = m.sequences[0];
  const myMoves = m.moves.filter((x) => x.seat === you.id);
  return {
    matchId: m.id,
    mode: m.mode,
    won,
    forfeit: m.forfeitedBy === you.id,
    sequences: mySeqs.length,
    diagonals: mySeqs.filter((q) => q.dir === 'diag' || q.dir === 'anti').length,
    wildJacks: myMoves.filter((x) => x.action.kind === 'place' && isWildJack(x.action.card)).length,
    removals: myMoves.filter((x) => x.action.kind === 'remove').length,
    shutout: won && m.sequences.every((q) => q.side === mine),
    comeback: won && !!first && first.side !== mine,
    durationMs: activeMs || (m.endedAt ?? Date.now()) - m.startedAt,
    sides: m.sides.length,
  };
}
