import { useCallback, useEffect, useRef, useState } from 'react';
import type { CSSProperties, PointerEvent as ReactPointerEvent, ReactNode } from 'react';
import {
  Activity,
  ArrowLeft,
  Crosshair,
  Flame,
  Gauge,
  ListOrdered,
  MousePointerClick,
  Percent,
  Play,
  RotateCcw,
  Sparkles,
  Target as TargetIcon,
  Timer,
  Trash2,
  Trophy,
  User,
  Volume2,
  VolumeX,
  Zap,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import './App.css';

type Mode = 'classic' | 'blitz' | 'precision' | 'sequence';
type Phase = 'menu' | 'countdown' | 'playing' | 'over';
type EffectKind = 'hit' | 'miss' | 'level';

interface ModeConfig {
  id: Mode;
  name: string;
  tagline: string;
  description: string;
  duration: number;
  icon: LucideIcon;
  baseSize: number;
  minSize: number;
  baseLife: number | null;
  missPenalty: number;
  scoreMult: number;
  gapMin: number;
  gapMax: number;
  hitsPerLevel: number;
}

interface Target {
  id: number;
  x: number;
  y: number;
  size: number;
  order: number | null;
  spawnedAt: number;
  life: number | null;
}

interface Effect {
  id: number;
  left: string;
  top: string;
  text: string;
  kind: EffectKind;
  expiresAt: number;
}

interface Stats {
  score: number;
  hits: number;
  misses: number;
  combo: number;
  maxCombo: number;
  rtSum: number;
  rtCount: number;
  bestRt: number | null;
  level: number;
  rounds: number;
}

interface BestRecord {
  score: number;
  accuracy: number;
  bestRt: number | null;
  maxCombo: number;
  plays: number;
}

type Bests = Partial<Record<Mode, BestRecord>>;

interface GameRun extends Stats {
  mode: Mode;
  active: boolean;
  endsAt: number;
  nextSpawnAt: number;
  nextId: number;
  seqNext: number;
  targets: Target[];
  effects: Effect[];
}

interface GameResult {
  mode: Mode;
  stats: Stats;
  isNewScore: boolean;
  isNewReaction: boolean;
  previousScore: number | null;
}

const MODES: Record<Mode, ModeConfig> = {
  classic: {
    id: 'classic',
    name: 'Classic',
    tagline: '60-second endurance',
    description: 'Hit every target for a full minute. Targets shrink and vanish faster as your level climbs.',
    duration: 60,
    icon: Timer,
    baseSize: 82,
    minSize: 46,
    baseLife: 2400,
    missPenalty: 20,
    scoreMult: 1,
    gapMin: 130,
    gapMax: 300,
    hitsPerLevel: 8,
  },
  blitz: {
    id: 'blitz',
    name: 'Blitz',
    tagline: '20-second sprint',
    description: 'Pure speed. Score as many hits as possible before the clock runs out.',
    duration: 20,
    icon: Zap,
    baseSize: 74,
    minSize: 44,
    baseLife: 1600,
    missPenalty: 10,
    scoreMult: 1.2,
    gapMin: 55,
    gapMax: 145,
    hitsPerLevel: 5,
  },
  precision: {
    id: 'precision',
    name: 'Precision',
    tagline: '45 seconds, tiny targets',
    description: 'Small targets and heavy miss penalties. Accuracy is everything.',
    duration: 45,
    icon: Crosshair,
    baseSize: 50,
    minSize: 26,
    baseLife: 2600,
    missPenalty: 50,
    scoreMult: 1.5,
    gapMin: 160,
    gapMax: 330,
    hitsPerLevel: 6,
  },
  sequence: {
    id: 'sequence',
    name: 'Sequence',
    tagline: '60 seconds, numbered order',
    description: 'Hit numbered targets in order. Each completed round adds another target.',
    duration: 60,
    icon: ListOrdered,
    baseSize: 70,
    minSize: 42,
    baseLife: null,
    missPenalty: 25,
    scoreMult: 1,
    gapMin: 450,
    gapMax: 450,
    hitsPerLevel: 1,
  },
};

const MODE_ORDER: Mode[] = ['classic', 'blitz', 'precision', 'sequence'];
const MAX_LEVEL = 10;
const COUNTDOWN_FROM = 3;
const STORAGE = {
  name: 'reflex-arena:name',
  sound: 'reflex-arena:sound',
  bests: 'reflex-arena:bests',
} as const;

const EMPTY_STATS: Stats = {
  score: 0,
  hits: 0,
  misses: 0,
  combo: 0,
  maxCombo: 0,
  rtSum: 0,
  rtCount: 0,
  bestRt: null,
  level: 1,
  rounds: 0,
};

function readStorage(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStorage(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Local storage can be unavailable in private browsing modes.
  }
}

function loadBests(): Bests {
  const raw = readStorage(STORAGE.bests);
  if (!raw) return {};
  try {
    const value: unknown = JSON.parse(raw);
    if (typeof value !== 'object' || value === null) return {};
    const result: Bests = {};
    for (const mode of MODE_ORDER) {
      const row = (value as Record<string, unknown>)[mode];
      if (typeof row !== 'object' || row === null) continue;
      const item = row as Record<string, unknown>;
      if (
        typeof item.score === 'number' &&
        typeof item.accuracy === 'number' &&
        typeof item.maxCombo === 'number' &&
        typeof item.plays === 'number'
      ) {
        result[mode] = {
          score: item.score,
          accuracy: item.accuracy,
          maxCombo: item.maxCombo,
          plays: item.plays,
          bestRt: typeof item.bestRt === 'number' ? item.bestRt : null,
        };
      }
    }
    return result;
  } catch {
    return {};
  }
}

function accuracyOf(stats: Stats): number | null {
  const attempts = stats.hits + stats.misses;
  return attempts > 0 ? (stats.hits / attempts) * 100 : null;
}

function averageReaction(stats: Stats): number | null {
  return stats.rtCount > 0 ? stats.rtSum / stats.rtCount : null;
}

function formatMs(value: number | null): string {
  return value === null ? '—' : `${Math.round(value)} ms`;
}

function formatPercent(value: number | null): string {
  return value === null ? '—' : `${value.toFixed(1)}%`;
}

function gradeFor(accuracy: number | null, hits: number): string {
  if (accuracy === null || hits === 0) return '–';
  if (accuracy >= 96) return 'S';
  if (accuracy >= 90) return 'A';
  if (accuracy >= 80) return 'B';
  if (accuracy >= 65) return 'C';
  return 'D';
}

function randomBetween(min: number, max: number): number {
  return min + Math.random() * (max - min);
}

function comboMultiplier(combo: number): number {
  return 1 + Math.min(combo, 25) * 0.08;
}

function createSound(): (kind: 'hit' | 'miss' | 'tick' | 'go' | 'end' | 'record') => void {
  let context: AudioContext | null = null;
  return (kind) => {
    try {
      const AudioContextConstructor = window.AudioContext;
      if (!AudioContextConstructor) return;
      context ??= new AudioContextConstructor();
      if (context.state === 'suspended') void context.resume();
      const presets = {
        hit: { frequency: 680, duration: 0.08, type: 'triangle' as OscillatorType },
        miss: { frequency: 170, duration: 0.16, type: 'sawtooth' as OscillatorType },
        tick: { frequency: 440, duration: 0.06, type: 'square' as OscillatorType },
        go: { frequency: 880, duration: 0.15, type: 'square' as OscillatorType },
        end: { frequency: 300, duration: 0.22, type: 'sine' as OscillatorType },
        record: { frequency: 1040, duration: 0.2, type: 'triangle' as OscillatorType },
      };
      const preset = presets[kind];
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      oscillator.type = preset.type;
      oscillator.frequency.setValueAtTime(preset.frequency, context.currentTime);
      gain.gain.setValueAtTime(0.0001, context.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.12, context.currentTime + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.0001, context.currentTime + preset.duration);
      oscillator.connect(gain);
      gain.connect(context.destination);
      oscillator.start();
      oscillator.stop(context.currentTime + preset.duration + 0.02);
    } catch {
      // Sound is optional and must never interrupt gameplay.
    }
  };
}

function newRun(mode: Mode, now: number): GameRun {
  return {
    ...EMPTY_STATS,
    mode,
    active: true,
    endsAt: now + MODES[mode].duration * 1000,
    nextSpawnAt: now + 300,
    nextId: 1,
    seqNext: 1,
    targets: [],
    effects: [],
  };
}

function choosePosition(width: number, height: number, size: number, existing: Target[]) {
  const margin = size / 2 + 12;
  const minX = Math.min(margin, width / 2);
  const maxX = Math.max(minX, width - margin);
  const minY = Math.min(margin, height / 2);
  const maxY = Math.max(minY, height - margin);
  let x = width / 2;
  let y = height / 2;

  for (let attempt = 0; attempt < 35; attempt += 1) {
    x = randomBetween(minX, maxX);
    y = randomBetween(minY, maxY);
    const overlaps = existing.some((target) => {
      const otherX = (target.x / 100) * width;
      const otherY = (target.y / 100) * height;
      return Math.hypot(otherX - x, otherY - y) < (target.size + size) / 2 + 12;
    });
    if (!overlaps) break;
  }
  return { x: (x / width) * 100, y: (y / height) * 100 };
}

function makeTarget(run: GameRun, width: number, height: number, order: number | null = null): Target {
  const config = MODES[run.mode];
  const rawSize = Math.max(config.minSize, config.baseSize - (run.level - 1) * 3);
  const scale = Math.min(1, Math.max(0.78, Math.min(width, height) / 520));
  const size = Math.round(rawSize * scale);
  const life = config.baseLife === null
    ? null
    : Math.max(900, config.baseLife - (run.level - 1) * 120);
  const position = choosePosition(width, height, size, run.targets);
  const target: Target = {
    id: run.nextId,
    x: position.x,
    y: position.y,
    size,
    order,
    spawnedAt: performance.now(),
    life,
  };
  run.nextId += 1;
  return target;
}

function addEffect(
  run: GameRun,
  left: string,
  top: string,
  text: string,
  kind: EffectKind,
  now: number,
): void {
  run.effects.push({
    id: run.nextId,
    left,
    top,
    text,
    kind,
    expiresAt: now + (kind === 'level' ? 1100 : 700),
  });
  run.nextId += 1;
}

interface StatTileProps {
  icon: ReactNode;
  label: string;
  value: string;
  tone?: 'default' | 'cyan' | 'blue' | 'danger' | 'gold';
}

function StatTile({ icon, label, value, tone = 'default' }: StatTileProps) {
  return (
    <div className={`stat-tile stat-tile--${tone}`}>
      <span className="stat-tile__icon">{icon}</span>
      <span className="stat-tile__body">
        <span className="stat-tile__label">{label}</span>
        <span className="stat-tile__value">{value}</span>
      </span>
    </div>
  );
}

function BrandMark() {
  return (
    <svg className="brand__mark" viewBox="0 0 48 48" aria-hidden="true">
      <defs>
        <linearGradient id="reflex-brand-gradient" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#22d3ee" />
          <stop offset="100%" stopColor="#3b82f6" />
        </linearGradient>
      </defs>
      <polygon
        points="24,3 42,13.5 42,34.5 24,45 6,34.5 6,13.5"
        fill="rgba(34,211,238,0.08)"
        stroke="url(#reflex-brand-gradient)"
        strokeWidth="2.5"
        strokeLinejoin="round"
      />
      <circle cx="24" cy="24" r="8" fill="none" stroke="url(#reflex-brand-gradient)" strokeWidth="2.5" />
      <circle cx="24" cy="24" r="2.5" fill="#22d3ee" />
      <path d="M24 9v7M24 32v7M9 24h7M32 24h7" stroke="url(#reflex-brand-gradient)" strokeWidth="2.5" strokeLinecap="round" />
    </svg>
  );
}

function App() {
  const [phase, setPhase] = useState<Phase>('menu');
  const [selectedMode, setSelectedMode] = useState<Mode>('classic');
  const [activeMode, setActiveMode] = useState<Mode>('classic');
  const [name, setName] = useState(() => (readStorage(STORAGE.name) ?? '').slice(0, 16));
  const [soundOn, setSoundOn] = useState(() => readStorage(STORAGE.sound) !== 'off');
  const [bests, setBests] = useState<Bests>(loadBests);
  const [hud, setHud] = useState<Stats>(EMPTY_STATS);
  const [targets, setTargets] = useState<Target[]>([]);
  const [effects, setEffects] = useState<Effect[]>([]);
  const [timeLeft, setTimeLeft] = useState(MODES.classic.duration * 1000);
  const [countdown, setCountdown] = useState(COUNTDOWN_FROM);
  const [result, setResult] = useState<GameResult | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);

  const runRef = useRef<GameRun | null>(null);
  const arenaRef = useRef<HTMLDivElement | null>(null);
  const soundOnRef = useRef(soundOn);
  const bestsRef = useRef(bests);
  const soundFunctionRef = useRef<((kind: 'hit' | 'miss' | 'tick' | 'go' | 'end' | 'record') => void) | null>(null);

  const displayName = name.trim() || 'Player';
  const activeConfig = MODES[activeMode];

  useEffect(() => {
    writeStorage(STORAGE.name, name);
  }, [name]);

  useEffect(() => {
    soundOnRef.current = soundOn;
    writeStorage(STORAGE.sound, soundOn ? 'on' : 'off');
  }, [soundOn]);

  useEffect(() => {
    bestsRef.current = bests;
    writeStorage(STORAGE.bests, JSON.stringify(bests));
  }, [bests]);

  const playSound = useCallback((kind: 'hit' | 'miss' | 'tick' | 'go' | 'end' | 'record') => {
    if (!soundOnRef.current) return;
    soundFunctionRef.current ??= createSound();
    soundFunctionRef.current(kind);
  }, []);

  const syncRun = useCallback((run: GameRun) => {
    setHud({
      score: run.score,
      hits: run.hits,
      misses: run.misses,
      combo: run.combo,
      maxCombo: run.maxCombo,
      rtSum: run.rtSum,
      rtCount: run.rtCount,
      bestRt: run.bestRt,
      level: run.level,
      rounds: run.rounds,
    });
    setTargets([...run.targets]);
    setEffects([...run.effects]);
  }, []);

  const finishRun = useCallback(() => {
    const run = runRef.current;
    if (!run || !run.active) return;
    run.active = false;

    const stats: Stats = {
      score: run.score,
      hits: run.hits,
      misses: run.misses,
      combo: run.combo,
      maxCombo: run.maxCombo,
      rtSum: run.rtSum,
      rtCount: run.rtCount,
      bestRt: run.bestRt,
      level: run.level,
      rounds: run.rounds,
    };
    const previous = bestsRef.current[run.mode];
    const previousScore = previous?.score ?? 0;
    const previousRt = previous?.bestRt ?? null;
    const isNewScore = stats.score > previousScore;
    const isNewReaction = stats.bestRt !== null && (previousRt === null || stats.bestRt < previousRt);
    const nextRecord: BestRecord = {
      score: Math.max(previousScore, stats.score),
      accuracy: isNewScore ? (accuracyOf(stats) ?? 0) : (previous?.accuracy ?? 0),
      bestRt: isNewReaction ? stats.bestRt : previousRt,
      maxCombo: Math.max(previous?.maxCombo ?? 0, stats.maxCombo),
      plays: (previous?.plays ?? 0) + 1,
    };

    const nextBests = { ...bestsRef.current, [run.mode]: nextRecord };
    bestsRef.current = nextBests;
    setBests(nextBests);
    setResult({ mode: run.mode, stats, isNewScore, isNewReaction, previousScore: previous ? previous.score : null });
    setHud(stats);
    setTargets([]);
    setEffects([]);
    setTimeLeft(0);
    playSound(isNewScore ? 'record' : 'end');
    setPhase('over');
  }, [playSound]);

  const startGame = useCallback((mode: Mode) => {
    runRef.current = null;
    setActiveMode(mode);
    setHud(EMPTY_STATS);
    setTargets([]);
    setEffects([]);
    setResult(null);
    setTimeLeft(MODES[mode].duration * 1000);
    setCountdown(COUNTDOWN_FROM);
    setPhase('countdown');
    playSound('tick');
  }, [playSound]);

  useEffect(() => {
    if (phase !== 'countdown') return;
    const timerId = window.setTimeout(() => {
      if (countdown > 1) {
        setCountdown((value) => value - 1);
        playSound('tick');
      } else {
        const run = newRun(activeMode, performance.now());
        runRef.current = run;
        setPhase('playing');
        playSound('go');
      }
    }, 750);
    return () => window.clearTimeout(timerId);
  }, [phase, countdown, activeMode, playSound]);

  const tick = useCallback(() => {
    const run = runRef.current;
    if (!run || !run.active) return;
    const now = performance.now();
    if (now >= run.endsAt) {
      finishRun();
      return;
    }

    const config = MODES[run.mode];
    let changed = false;

    const alive: Target[] = [];
    for (const target of run.targets) {
      if (target.life !== null && now - target.spawnedAt >= target.life) {
        run.misses += 1;
        run.combo = 0;
        run.score = Math.max(0, run.score - config.missPenalty);
        addEffect(run, `${target.x}%`, `${target.y}%`, 'MISS', 'miss', now);
        playSound('miss');
        changed = true;
      } else {
        alive.push(target);
      }
    }
    if (alive.length !== run.targets.length) {
      run.targets = alive;
      run.nextSpawnAt = now + randomBetween(config.gapMin, config.gapMax);
    }

    if (now >= run.nextSpawnAt) {
      const rect = arenaRef.current?.getBoundingClientRect();
      const width = rect?.width || 800;
      const height = rect?.height || 500;
      if (run.mode === 'sequence') {
        if (run.targets.length === 0) {
          const count = Math.min(2 + run.level, 8);
          run.targets = [];
          for (let order = 1; order <= count; order += 1) {
            run.targets.push(makeTarget(run, width, height, order));
          }
          run.seqNext = 1;
          changed = true;
        }
      } else {
        const maxConcurrent = run.level >= (run.mode === 'blitz' ? 4 : 7) ? 2 : 1;
        if (run.targets.length < maxConcurrent) {
          run.targets.push(makeTarget(run, width, height));
          run.nextSpawnAt = now + randomBetween(config.gapMin, config.gapMax);
          changed = true;
        }
      }
    }

    const oldEffectCount = run.effects.length;
    run.effects = run.effects.filter((effect) => effect.expiresAt > now);
    if (oldEffectCount !== run.effects.length) changed = true;

    setTimeLeft(Math.max(0, Math.round((run.endsAt - now) / 100) * 100));
    if (changed) syncRun(run);
  }, [finishRun, playSound, syncRun]);

  useEffect(() => {
    if (phase !== 'playing') return;
    const intervalId = window.setInterval(tick, 40);
    return () => window.clearInterval(intervalId);
  }, [phase, tick]);

  const handleTargetHit = useCallback((id: number) => {
    const run = runRef.current;
    if (!run || !run.active) return;
    const now = performance.now();
    if (now >= run.endsAt) {
      finishRun();
      return;
    }
    const target = run.targets.find((item) => item.id === id);
    if (!target) return;
    const config = MODES[run.mode];

    if (target.order !== null && target.order !== run.seqNext) {
      run.misses += 1;
      run.combo = 0;
      run.score = Math.max(0, run.score - config.missPenalty);
      addEffect(run, `${target.x}%`, `${target.y}%`, 'WRONG ORDER', 'miss', now);
      playSound('miss');
      syncRun(run);
      return;
    }

    const reaction = Math.max(1, now - target.spawnedAt);
    run.hits += 1;
    run.combo += 1;
    run.maxCombo = Math.max(run.maxCombo, run.combo);
    run.rtSum += reaction;
    run.rtCount += 1;
    run.bestRt = run.bestRt === null ? reaction : Math.min(run.bestRt, reaction);

    const reference = target.life ?? 2500;
    const speedBonus = Math.max(0, Math.round((1 - reaction / reference) * 100));
    const points = Math.round((100 + speedBonus) * comboMultiplier(run.combo) * config.scoreMult);
    run.score += points;
    run.targets = run.targets.filter((item) => item.id !== id);
    addEffect(run, `${target.x}%`, `${target.y}%`, `+${points}`, 'hit', now);
    playSound('hit');

    if (target.order !== null) {
      run.seqNext += 1;
      if (run.targets.length === 0) {
        const bonus = 100 * run.level;
        run.score += bonus;
        run.rounds += 1;
        run.level = Math.min(MAX_LEVEL, run.level + 1);
        run.nextSpawnAt = now + 450;
        addEffect(run, '50%', '14%', `ROUND CLEAR +${bonus}`, 'level', now);
      }
    } else {
      run.nextSpawnAt = now + randomBetween(config.gapMin, config.gapMax);
      run.level = Math.min(MAX_LEVEL, 1 + Math.floor(run.hits / config.hitsPerLevel));
      if (run.level > 1 && run.hits % config.hitsPerLevel === 0) {
        addEffect(run, '50%', '14%', `LEVEL ${run.level}`, 'level', now);
      }
    }
    syncRun(run);
  }, [finishRun, playSound, syncRun]);

  const handleArenaPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    const run = runRef.current;
    if (!run || !run.active) return;
    if (event.target !== event.currentTarget && (event.target as HTMLElement).closest('.target')) return;
    const now = performance.now();
    if (now >= run.endsAt) {
      finishRun();
      return;
    }
    const rect = event.currentTarget.getBoundingClientRect();
    run.misses += 1;
    run.combo = 0;
    run.score = Math.max(0, run.score - MODES[run.mode].missPenalty);
    addEffect(run, `${event.clientX - rect.left}px`, `${event.clientY - rect.top}px`, 'MISS', 'miss', now);
    playSound('miss');
    syncRun(run);
  };

  const quitToMenu = () => {
    if (runRef.current) runRef.current.active = false;
    runRef.current = null;
    setTargets([]);
    setEffects([]);
    setResult(null);
    setPhase('menu');
  };

  const resetRecords = () => {
    bestsRef.current = {};
    setBests({});
    setConfirmReset(false);
  };

  const selectedConfig = MODES[selectedMode];
  const timePercent = Math.max(0, Math.min(100, (timeLeft / (activeConfig.duration * 1000)) * 100));
  const danger = phase === 'playing' && timeLeft <= 5000;
  const attempts = hud.hits + hud.misses;
  const accuracy = attempts > 0 ? (hud.hits / attempts) * 100 : null;
  const nextSequenceTarget = targets.reduce(
    (minimum, target) => target.order !== null && target.order < minimum ? target.order : minimum,
    Number.POSITIVE_INFINITY,
  );

  const renderMenu = () => {
    const hasRecords = MODE_ORDER.some((mode) => bests[mode] !== undefined);
    return (
      <section className="menu">
        <div className="menu__hero">
          <span className="badge"><Sparkles size={14} aria-hidden="true" /> Reaction training arena</span>
          <h1 className="menu__title">Train your reflexes.<span className="menu__title-accent"> Own the arena.</span></h1>
          <p className="menu__subtitle">
            Four modes, one goal: hit faster and cleaner than your last run. Your personal bests are saved in this browser.
          </p>
        </div>

        <div className="menu__layout">
          <div className="menu__main">
            <div className="card player-card">
              <label className="field-label" htmlFor="player-name">Player name</label>
              <div className="input-wrap">
                <User size={18} aria-hidden="true" />
                <input
                  id="player-name"
                  className="text-input"
                  value={name}
                  maxLength={16}
                  placeholder="Enter your name"
                  autoComplete="off"
                  spellCheck={false}
                  onChange={(event) => setName(event.target.value.slice(0, 16))}
                />
              </div>
            </div>

            <div className="mode-grid" role="radiogroup" aria-label="Game mode">
              {MODE_ORDER.map((mode) => {
                const config = MODES[mode];
                const Icon = config.icon;
                const best = bests[mode];
                const selected = selectedMode === mode;
                return (
                  <button
                    key={mode}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    className={`mode-card${selected ? ' is-selected' : ''}`}
                    onClick={() => setSelectedMode(mode)}
                  >
                    <span className="mode-card__top">
                      <span className="mode-card__icon"><Icon size={22} aria-hidden="true" /></span>
                      <span className="chip">{config.duration}s</span>
                    </span>
                    <span className="mode-card__name">{config.name}</span>
                    <span className="mode-card__tagline">{config.tagline}</span>
                    <span className="mode-card__desc">{config.description}</span>
                    <span className="mode-card__best">
                      <Trophy size={14} aria-hidden="true" />
                      {best ? `Best ${best.score.toLocaleString()}` : 'No record yet'}
                    </span>
                  </button>
                );
              })}
            </div>

            <button type="button" className="btn btn--primary btn--xl" onClick={() => startGame(selectedMode)}>
              <Play size={20} aria-hidden="true" /> Play {selectedConfig.name}
            </button>
          </div>

          <aside className="menu__side">
            <div className="card records-card">
              <div className="card__head">
                <h2 className="card__title"><Trophy size={18} aria-hidden="true" /> Personal bests</h2>
              </div>
              <div className="table-scroll">
                <table className="records-table">
                  <thead><tr><th>Mode</th><th>Score</th><th>Acc.</th><th>Fastest</th><th>Plays</th></tr></thead>
                  <tbody>
                    {MODE_ORDER.map((mode) => {
                      const best = bests[mode];
                      return (
                        <tr key={mode}>
                          <td>{MODES[mode].name}</td>
                          <td>{best ? best.score.toLocaleString() : '—'}</td>
                          <td>{best ? formatPercent(best.accuracy) : '—'}</td>
                          <td>{best ? formatMs(best.bestRt) : '—'}</td>
                          <td>{best ? best.plays : '—'}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              {hasRecords && (
                confirmReset ? (
                  <div className="confirm-row">
                    <span>Erase all records?</span>
                    <button type="button" className="btn btn--danger btn--sm" onClick={resetRecords}>Yes, erase</button>
                    <button type="button" className="btn btn--ghost btn--sm" onClick={() => setConfirmReset(false)}>Cancel</button>
                  </div>
                ) : (
                  <button type="button" className="btn btn--ghost btn--sm" onClick={() => setConfirmReset(true)}>
                    <Trash2 size={14} aria-hidden="true" /> Reset records
                  </button>
                )
              )}
            </div>

            <div className="card howto-card">
              <h2 className="card__title"><MousePointerClick size={18} aria-hidden="true" /> How to play</h2>
              <ul className="howto-list">
                <li>Click or tap targets the moment they appear.</li>
                <li>Missed clicks and expired targets break your combo and cost points.</li>
                <li>Faster hits and longer combos multiply your score.</li>
                <li>In Sequence, hit the numbers in order, starting from 1.</li>
                <li>Press Esc during a run to return to the menu.</li>
              </ul>
            </div>
          </aside>
        </div>
      </section>
    );
  };

  const renderGame = () => {
    const comboMult = comboMultiplier(hud.combo);
    const ActiveIcon = activeConfig.icon;
    return (
      <section className="game">
        <div className="hud">
          <div className="hud__primary">
            <div className="hud-card hud-card--score">
              <span className="hud-card__label">Score</span>
              <span className="hud-card__value">{hud.score.toLocaleString()}</span>
            </div>
            <div className={`hud-card hud-card--time${danger ? ' is-danger' : ''}`}>
              <span className="hud-card__label">Time left</span>
              <span className="hud-card__value">{(timeLeft / 1000).toFixed(1)}s</span>
            </div>
            <div className={`hud-card hud-card--combo${hud.combo >= 5 ? ' is-hot' : ''}`}>
              <span className="hud-card__label">Combo</span>
              <span className="hud-card__value"><Flame size={20} aria-hidden="true" /> {hud.combo}<span className="hud-card__sub">x{comboMult.toFixed(2)}</span></span>
            </div>
          </div>
          <div className="hud__secondary">
            <StatTile icon={<Percent size={16} />} label="Accuracy" value={formatPercent(accuracy)} tone="cyan" />
            <StatTile icon={<Activity size={16} />} label="Avg reaction" value={formatMs(averageReaction(hud))} />
            <StatTile icon={<Gauge size={16} />} label="Best reaction" value={formatMs(hud.bestRt)} tone="blue" />
            <StatTile icon={<TargetIcon size={16} />} label="Hits" value={String(hud.hits)} />
            <StatTile icon={<MousePointerClick size={16} />} label="Misses" value={String(hud.misses)} tone="danger" />
            <StatTile icon={<Sparkles size={16} />} label="Level" value={`${hud.level} / ${MAX_LEVEL}`} tone="gold" />
          </div>
          <div
            className="progress"
            role="progressbar"
            aria-label="Time remaining"
            aria-valuemin={0}
            aria-valuemax={activeConfig.duration}
            aria-valuenow={Math.round(timeLeft / 1000)}
          >
            <div className={`progress__bar${danger ? ' is-danger' : ''}`} style={{ width: `${timePercent}%` }} />
          </div>
        </div>

        <div
          ref={arenaRef}
          className={`arena arena--${activeMode}${phase === 'playing' ? ' is-live' : ''}`}
          role="region"
          aria-label="Game arena"
          onPointerDown={handleArenaPointerDown}
          onContextMenu={(event) => event.preventDefault()}
        >
          <div className="arena__grid" aria-hidden="true" />
          {targets.map((target) => {
            const isNext = target.order !== null && target.order === nextSequenceTarget;
            const style = {
              left: `${target.x}%`,
              top: `${target.y}%`,
              width: target.size,
              height: target.size,
              '--life': target.life !== null ? `${target.life}ms` : '0ms',
              '--size': `${target.size}px`,
            } as CSSProperties;
            return (
              <button
                key={target.id}
                type="button"
                tabIndex={-1}
                aria-label={target.order !== null ? `Target ${target.order}` : 'Target'}
                className={`target${target.order !== null ? ' target--numbered' : ''}${isNext ? ' is-next' : ''}`}
                style={style}
                onPointerDown={(event) => {
                  event.stopPropagation();
                  if (event.pointerType === 'mouse' && event.button !== 0) return;
                  handleTargetHit(target.id);
                }}
              >
                <span className="target__glow" />
                <span className="target__ring" />
                <span className="target__core" />
                {target.life !== null && <span className="target__timer" />}
                {target.order !== null && <span className="target__label">{target.order}</span>}
              </button>
            );
          })}
          {effects.map((effect) => (
            <div key={effect.id} className={`fx fx--${effect.kind}`} style={{ left: effect.left, top: effect.top }}>
              {effect.kind !== 'level' && <span className="fx__ring" />}
              <span className="fx__text">{effect.text}</span>
            </div>
          ))}
          {phase === 'countdown' && (
            <div className="arena__overlay" aria-live="assertive">
              <span key={countdown} className="countdown">{countdown}</span>
              <span className="arena__overlay-text">Get ready: {activeConfig.name}</span>
              {activeMode === 'sequence' && <span className="arena__overlay-hint">Hit the numbers in order, starting at 1</span>}
            </div>
          )}
        </div>

        <div className="game__controls">
          <span className="chip chip--player"><User size={14} /> {displayName}</span>
          <span className="chip chip--mode"><ActiveIcon size={14} /> {activeConfig.name}</span>
          <span className="game__spacer" />
          <button type="button" className="btn btn--ghost btn--sm" onClick={() => startGame(activeMode)}>
            <RotateCcw size={16} /> Restart
          </button>
          <button type="button" className="btn btn--ghost btn--sm" onClick={quitToMenu}>
            <ArrowLeft size={16} /> Menu
          </button>
        </div>
      </section>
    );
  };

  const renderResults = () => {
    if (!result) return null;
    const config = MODES[result.mode];
    const Icon = config.icon;
    const stats = result.stats;
    const grade = gradeFor(accuracyOf(stats), stats.hits);
    const best = bests[result.mode];
    return (
      <section className="results">
        <div className="card results__card">
          <div className="results__head">
            <span className="badge"><Icon size={14} /> {config.name} complete</span>
            <h2 className="results__title">Nice run, {displayName}</h2>
            {result.isNewScore && <div className="record-banner"><Trophy size={18} /> New personal best!</div>}
          </div>
          <div className="results__hero">
            <div className="results__score">
              <span className="results__score-label">Final score</span>
              <span className="results__score-value">{stats.score.toLocaleString()}</span>
              <span className="results__score-sub">
                {result.previousScore === null
                  ? 'First recorded run in this mode'
                  : result.isNewScore
                    ? `Previous best: ${result.previousScore.toLocaleString()}`
                    : `Personal best: ${(best?.score ?? result.previousScore).toLocaleString()}`}
              </span>
            </div>
            <div className={`grade grade--${grade === '–' ? 'none' : grade.toLowerCase()}`}>
              <span className="grade__letter">{grade}</span>
              <span className="grade__label">Accuracy grade</span>
            </div>
          </div>
          {result.isNewReaction && (
            <div className="record-banner record-banner--sub">
              <Gauge size={16} /> Fastest reaction yet in {config.name}: {formatMs(stats.bestRt)}
            </div>
          )}
          <div className="results__grid">
            <StatTile icon={<Percent size={16} />} label="Accuracy" value={formatPercent(accuracyOf(stats))} tone="cyan" />
            <StatTile icon={<Activity size={16} />} label="Avg reaction" value={formatMs(averageReaction(stats))} />
            <StatTile icon={<Gauge size={16} />} label="Best reaction" value={formatMs(stats.bestRt)} tone="blue" />
            <StatTile icon={<TargetIcon size={16} />} label="Hits" value={String(stats.hits)} />
            <StatTile icon={<MousePointerClick size={16} />} label="Misses" value={String(stats.misses)} tone="danger" />
            <StatTile icon={<Flame size={16} />} label="Max combo" value={String(stats.maxCombo)} tone="gold" />
            <StatTile icon={<Zap size={16} />} label="Hits / second" value={(stats.hits / config.duration).toFixed(2)} />
            <StatTile
              icon={<Sparkles size={16} />}
              label={result.mode === 'sequence' ? 'Rounds cleared' : 'Level reached'}
              value={result.mode === 'sequence' ? String(stats.rounds) : `${stats.level} / ${MAX_LEVEL}`}
            />
          </div>
          <div className="results__actions">
            <button type="button" className="btn btn--primary btn--lg" onClick={() => startGame(result.mode)}>
              <RotateCcw size={18} /> Play again
            </button>
            <button
              type="button"
              className="btn btn--ghost btn--lg"
              onClick={() => {
                setSelectedMode(result.mode);
                setPhase('menu');
              }}
            >
              <ArrowLeft size={18} /> Change mode
            </button>
          </div>
        </div>
      </section>
    );
  };

  useEffect(() => {
    if (phase !== 'countdown' && phase !== 'playing') return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') quitToMenu();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [phase]);

  return (
    <div className="app">
      <div className="bg-grid" aria-hidden="true" />
      <div className="bg-glow bg-glow--a" aria-hidden="true" />
      <div className="bg-glow bg-glow--b" aria-hidden="true" />
      <header className="topbar">
        <div className="brand">
          <BrandMark />
          <div className="brand__text">
            <span className="brand__name">REFLEX<b>ARENA</b></span>
            <span className="brand__tag">Precision reaction training</span>
          </div>
        </div>
        <div className="topbar__actions">
          <button
            type="button"
            className={`icon-btn${soundOn ? ' is-on' : ''}`}
            onClick={() => setSoundOn((value) => !value)}
            aria-pressed={soundOn}
            aria-label={soundOn ? 'Turn sound off' : 'Turn sound on'}
            title={soundOn ? 'Sound on' : 'Sound off'}
          >
            {soundOn ? <Volume2 size={20} /> : <VolumeX size={20} />}
          </button>
        </div>
      </header>
      <main className="main">
        {phase === 'menu' && renderMenu()}
        {(phase === 'countdown' || phase === 'playing') && renderGame()}
        {phase === 'over' && renderResults()}
      </main>
      <footer className="footer">
        <span>Reflex Arena</span>
        <span className="footer__dot" aria-hidden="true" />
        <span>Records are stored locally in your browser</span>
      </footer>
    </div>
  );
}

export default App;
