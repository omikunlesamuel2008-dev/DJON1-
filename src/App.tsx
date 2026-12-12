import { useCallback, useEffect, useRef, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import {
  Crosshair,
  LogIn,
  LogOut,
  Play,
  RotateCcw,
  Shield,
  Trophy,
  Users,
} from 'lucide-react';
import { GameHud } from './components/GameHud.tsx';
import { LeaderboardPanel } from './components/LeaderboardPanel.tsx';
import { MenuSceneBackdrop } from './components/MenuSceneBackdrop.tsx';
import { MissionsPanel } from './components/MissionsPanel.tsx';
import { MultiplayerLobby } from './components/MultiplayerLobby.tsx';
import { auth } from './firebase/client.ts';
import {
  ensurePlayerProfile,
  fetchPlayerMissions,
  recordRunAndMissions,
  setRoomStatus,
  signInWithGoogle,
  signOutUser,
  submitLeaderboardEntry,
  type PlayerProfileRecord,
} from './firebase/service.ts';
import { AudioEngine } from './game/AudioEngine.ts';
import { ZombieGameEngine } from './game/ZombieGameEngine.ts';
import type {
  ChatMessage,
  Difficulty,
  GameMode,
  HudState,
  MissionState,
  RoomRecord,
  WeaponId,
  WsGameStatePayload,
} from './shared/types.ts';
import { WEAPONS } from './shared/weapons.ts';

type MenuTab = 'deploy' | 'coop' | 'missions' | 'leaderboard';

interface RunSummary {
  waveReached: number;
  score: number;
  kills: number;
  headshots: number;
  accuracy: number;
  scrapCollected: number;
  turretsDeployed: number;
  clearedNoDamageWave: boolean;
  durationSec: number;
}

export default function App() {
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<PlayerProfileRecord | null>(null);
  const [missions, setMissions] = useState<Record<string, MissionState>>({});
  const [authError, setAuthError] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<MenuTab>('deploy');
  const [soloDifficulty, setSoloDifficulty] = useState<Difficulty>('normal');
  const [soloWeapon, setSoloWeapon] = useState<WeaponId>('pistol');

  // Check URL ?room=CODE invite
  const [urlRoomCode] = useState<string | null>(() => {
    const params = new URLSearchParams(window.location.search);
    const code = params.get('room');
    return code ? code.trim().toUpperCase().slice(0, 6) : null;
  });

  // Active Match State
  const [inGame, setInGame] = useState(false);
  const [gameMode, setGameMode] = useState<GameMode>('solo');
  const [gameDifficulty, setGameDifficulty] = useState<Difficulty>('normal');
  const [activeRoom, setActiveRoom] = useState<RoomRecord | null>(null);
  const [hud, setHud] = useState<HudState | null>(null);
  const [armoryOpen, setArmoryOpen] = useState(false);
  const [paused, setPaused] = useState(false);
  const [muted, setMuted] = useState(false);
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [runSummary, setRunSummary] = useState<RunSummary | null>(null);
  const [submittingScore, setSubmittingScore] = useState(false);
  const [scoreSubmitted, setScoreSubmitted] = useState(false);

  const canvasMountRef = useRef<HTMLDivElement>(null);
  const engineRef = useRef<ZombieGameEngine | null>(null);
  const audioRef = useRef<AudioEngine>(new AudioEngine());
  const activeWsRef = useRef<WebSocket | null>(null);
  const initialWeaponRef = useRef<WeaponId>('pistol');
  const guestUidRef = useRef<string>(`guest_${Math.random().toString(36).slice(2, 10)}`);

  // Auth Readiness Gate
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (u) => {
      setUser(u);
      setAuthReady(true);
      if (u) {
        try {
          const [prof, mis] = await Promise.all([
            ensurePlayerProfile(u),
            fetchPlayerMissions(u.uid),
          ]);
          setProfile(prof);
          setMissions(mis);
        } catch (err) {
          console.error('Failed to load profile:', err);
        }
      } else {
        setProfile(null);
        setMissions({});
      }
    });
    return () => unsub();
  }, []);

  // Auto-navigate to Co-op tab if invite URL contains ?room=
  useEffect(() => {
    if (urlRoomCode) {
      setActiveTab('coop');
    }
  }, [urlRoomCode]);

  const handleSignIn = async () => {
    setAuthError(null);
    try {
      await signInWithGoogle();
    } catch (err) {
      setAuthError(
        err instanceof Error ? err.message : 'Google Sign-In was cancelled or blocked.',
      );
    }
  };

  const handleSignOut = async () => {
    await signOutUser();
  };

  const handleRunComplete = useCallback(
    async (summary: RunSummary, mode: GameMode, room: RoomRecord | null) => {
      setRunSummary(summary);
      setScoreSubmitted(false);

      if (user) {
        try {
          const updated = await recordRunAndMissions(user, {
            waveReached: summary.waveReached,
            kills: summary.kills,
            headshots: summary.headshots,
            scrapCollected: summary.scrapCollected,
            turretsDeployed: summary.turretsDeployed,
            clearedNoDamageWave: summary.clearedNoDamageWave,
          });
          setProfile(updated.profile);
          setMissions(updated.missions);
        } catch (err) {
          console.error('Failed to persist run stats:', err);
        }
      }

      if (mode === 'coop' && room && user && room.hostUid === user.uid) {
        try {
          await setRoomStatus(room.id, 'finished');
        } catch {
          // ignore if room already closed
        }
      }
    },
    [user],
  );

  // Mount & Unmount 3D Game Engine when entering/leaving gameplay
  useEffect(() => {
    if (!inGame || !canvasMountRef.current) return;

    const uid = user?.uid || guestUidRef.current;
    const name = user?.displayName || 'Local Operator';
    const ws = activeWsRef.current;

    const engine = new ZombieGameEngine(
      canvasMountRef.current,
      {
        mode: gameMode,
        difficulty: gameDifficulty,
        playerUid: uid,
        playerName: name,
        initialWeapon: initialWeaponRef.current,
        roomCode: activeRoom?.code,
        ws,
      },
      audioRef.current,
      {
        onHudUpdate: (nextHud) => setHud(nextHud),
        onGameOver: (summary) => {
          void handleRunComplete(summary, gameMode, activeRoom);
        },
      },
    );

    engineRef.current = engine;

    if (ws && gameMode === 'coop') {
      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(String(event.data));
          if (msg.type === 'state' && msg.payload) {
            engine.applyNetworkState(msg.payload as WsGameStatePayload);
          } else if (msg.type === 'event' && msg.event) {
            engine.applyNetworkEvent(msg.event as Record<string, unknown>);
          } else if (msg.type === 'pickup_granted') {
            engine.applyPickupGranted(msg.pickupType, Number(msg.amount || 0));
          } else if (msg.type === 'chat' && msg.message) {
            setChatMessages((prev) => [...prev.slice(-30), msg.message as ChatMessage]);
          }
        } catch {
          // ignore malformed messages
        }
      };
    }

    return () => {
      engine.dispose();
      engineRef.current = null;
    };
  }, [inGame, gameMode, gameDifficulty, activeRoom, user, handleRunComplete]);

  // Global Gameplay Hotkeys ([B] Armory, [P] Pause)
  useEffect(() => {
    if (!inGame) return;
    const onKey = (e: KeyboardEvent) => {
      if (
        document.activeElement &&
        ['INPUT', 'TEXTAREA'].includes(document.activeElement.tagName)
      ) {
        return;
      }
      if (runSummary) return;

      if (e.code === 'KeyB') {
        setArmoryOpen((prev) => {
          const next = !prev;
          engineRef.current?.setPaused(next || paused);
          return next;
        });
      } else if (e.code === 'KeyP') {
        setPaused((prev) => {
          const next = !prev;
          engineRef.current?.setPaused(next || armoryOpen);
          return next;
        });
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [inGame, armoryOpen, paused, runSummary]);

  const startSoloMatch = () => {
    audioRef.current.unlock();
    initialWeaponRef.current = soloWeapon;
    activeWsRef.current = null;
    setActiveRoom(null);
    setGameMode('solo');
    setGameDifficulty(soloDifficulty);
    setRunSummary(null);
    setArmoryOpen(false);
    setPaused(false);
    setChatMessages([]);
    setInGame(true);
  };

  const launchCoopMatch = (room: RoomRecord, ws: WebSocket, weaponId: WeaponId) => {
    audioRef.current.unlock();
    initialWeaponRef.current = weaponId;
    activeWsRef.current = ws;
    setActiveRoom(room);
    setGameMode('coop');
    setGameDifficulty(room.difficulty);
    setRunSummary(null);
    setArmoryOpen(false);
    setPaused(false);
    setInGame(true);
  };

  const quitMatch = () => {
    if (activeWsRef.current && activeWsRef.current.readyState === WebSocket.OPEN) {
      activeWsRef.current.close();
    }
    activeWsRef.current = null;
    setInGame(false);
    setHud(null);
    setRunSummary(null);
    setArmoryOpen(false);
    setPaused(false);
    setActiveRoom(null);
  };

  const handleSubmitScore = async () => {
    if (!user || !runSummary || submittingScore || scoreSubmitted) return;
    setSubmittingScore(true);
    try {
      await submitLeaderboardEntry(user, {
        score: runSummary.score,
        waveReached: runSummary.waveReached,
        kills: runSummary.kills,
        headshots: runSummary.headshots,
        accuracy: runSummary.accuracy,
        mode: gameMode,
        difficulty: gameDifficulty,
        durationSec: runSummary.durationSec,
      });
      setScoreSubmitted(true);
    } finally {
      setSubmittingScore(false);
    }
  };

  const handleToggleMute = () => {
    const next = !muted;
    setMuted(next);
    audioRef.current.setMuted(next);
  };

  if (inGame) {
    return (
      <div className="relative w-full h-full bg-[#090b0f] overflow-hidden">
        {/* Dedicated WebGL Mount Container */}
        <div ref={canvasMountRef} className="fixed inset-0 w-full h-full" />

        {hud && (
          <GameHud
            hud={hud}
            armoryOpen={armoryOpen}
            paused={paused}
            muted={muted}
            chatMessages={chatMessages}
            onToggleArmory={() => {
              const next = !armoryOpen;
              setArmoryOpen(next);
              engineRef.current?.setPaused(next || paused);
            }}
            onTogglePause={() => {
              const next = !paused;
              setPaused(next);
              engineRef.current?.setPaused(next || armoryOpen);
            }}
            onToggleMute={handleToggleMute}
            onLockPointer={() => engineRef.current?.requestLock()}
            onSelectWeapon={(id) => engineRef.current?.selectWeapon(id)}
            onBuyWeapon={(id) => engineRef.current?.buyWeapon(id)}
            onBuyTactical={(item) => engineRef.current?.buyTactical(item)}
            onUseMedkit={() => engineRef.current?.useMedkit()}
            onThrowGrenade={() => engineRef.current?.throwGrenade()}
            onDeployTurret={() => engineRef.current?.deployTurret()}
            onSendChat={(text) => {
              if (activeWsRef.current?.readyState === WebSocket.OPEN) {
                activeWsRef.current.send(JSON.stringify({ type: 'chat', text }));
              }
            }}
            onQuitMatch={quitMatch}
          />
        )}

        {/* Game Over Summary Overlay */}
        {runSummary && (
          <div className="fixed inset-0 z-40 bg-black/80 flex items-center justify-center p-4">
            <div className="bg-slate-950 border border-slate-800 rounded-xl max-w-lg w-full p-6 space-y-5">
              <div className="border-b border-slate-800 pb-4">
                <div className="text-xs text-rose-400 font-semibold">
                  Operation Terminated · {gameMode.toUpperCase()} ({gameDifficulty})
                </div>
                <h2 className="font-display text-3xl font-bold text-slate-100 mt-1">
                  Overrun on Wave {runSummary.waveReached}
                </h2>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                <div className="bg-slate-900 border border-slate-800 rounded-lg p-3">
                  <div className="text-xs text-slate-400">Final Score</div>
                  <div className="font-mono-tabular text-xl font-bold text-amber-400 mt-0.5">
                    {runSummary.score.toLocaleString()}
                  </div>
                </div>
                <div className="bg-slate-900 border border-slate-800 rounded-lg p-3">
                  <div className="text-xs text-slate-400">Eliminations</div>
                  <div className="font-mono-tabular text-xl font-bold text-slate-100 mt-0.5">
                    {runSummary.kills}
                  </div>
                </div>
                <div className="bg-slate-900 border border-slate-800 rounded-lg p-3">
                  <div className="text-xs text-slate-400">Headshots</div>
                  <div className="font-mono-tabular text-xl font-bold text-slate-100 mt-0.5">
                    {runSummary.headshots}
                  </div>
                </div>
                <div className="bg-slate-900 border border-slate-800 rounded-lg p-3">
                  <div className="text-xs text-slate-400">Accuracy</div>
                  <div className="font-mono-tabular text-xl font-bold text-slate-100 mt-0.5">
                    {runSummary.accuracy}%
                  </div>
                </div>
                <div className="bg-slate-900 border border-slate-800 rounded-lg p-3">
                  <div className="text-xs text-slate-400">Scrap Salvaged</div>
                  <div className="font-mono-tabular text-xl font-bold text-slate-100 mt-0.5">
                    {runSummary.scrapCollected}
                  </div>
                </div>
                <div className="bg-slate-900 border border-slate-800 rounded-lg p-3">
                  <div className="text-xs text-slate-400">Duration</div>
                  <div className="font-mono-tabular text-xl font-bold text-slate-100 mt-0.5">
                    {runSummary.durationSec}s
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-800">
                {user ? (
                  <button
                    type="button"
                    disabled={submittingScore || scoreSubmitted}
                    onClick={handleSubmitScore}
                    className={`px-4 py-2 rounded-lg text-xs font-semibold inline-flex items-center gap-2 transition-colors whitespace-nowrap ${
                      scoreSubmitted
                        ? 'bg-emerald-500/15 border border-emerald-500 text-emerald-300'
                        : 'bg-slate-800 hover:bg-slate-700 text-slate-100 border border-slate-700'
                    }`}
                  >
                    <Trophy className="w-4 h-4 text-amber-400" />
                    <span>
                      {scoreSubmitted
                        ? 'Submitted to Leaderboard'
                        : submittingScore
                        ? 'Submitting...'
                        : 'Submit to Leaderboard'}
                    </span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={handleSignIn}
                    className="px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-amber-400 inline-flex items-center gap-2 whitespace-nowrap"
                  >
                    <LogIn className="w-4 h-4" />
                    <span>Sign in to Save Score</span>
                  </button>
                )}

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={quitMatch}
                    className="px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-xs font-semibold text-slate-200 whitespace-nowrap"
                  >
                    Return to Base
                  </button>
                  {gameMode === 'solo' && (
                    <button
                      type="button"
                      onClick={() => {
                        quitMatch();
                        setTimeout(startSoloMatch, 40);
                      }}
                      className="px-4 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>Deploy Again</span>
                    </button>
                  )}
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="relative w-full h-full overflow-y-auto bg-[#090b0f] text-slate-100">
      <MenuSceneBackdrop />

      <div className="relative z-10 min-h-full flex flex-col">
        {/* Clean 3-Zone Top Navigation Bar */}
        <header className="w-full border-b border-slate-800/80 bg-slate-950/80">
          <div className="max-w-6xl mx-auto px-6 py-4 flex items-center justify-between gap-8">
            <button
              type="button"
              onClick={() => setActiveTab('deploy')}
              className="font-display text-xl font-bold tracking-tight text-slate-100 whitespace-nowrap shrink-0"
            >
              DEADLINE: <span className="text-amber-400">SECTOR 9</span>
            </button>

            <nav className="hidden md:flex items-center gap-6 text-sm font-medium">
              <button
                type="button"
                onClick={() => setActiveTab('deploy')}
                className={`transition-colors whitespace-nowrap shrink-0 ${
                  activeTab === 'deploy'
                    ? 'text-amber-400 border-b-2 border-amber-400 pb-0.5'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                Solo Survival
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('coop')}
                className={`transition-colors whitespace-nowrap shrink-0 ${
                  activeTab === 'coop'
                    ? 'text-amber-400 border-b-2 border-amber-400 pb-0.5'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                Co-op Squads
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('missions')}
                className={`transition-colors whitespace-nowrap shrink-0 ${
                  activeTab === 'missions'
                    ? 'text-amber-400 border-b-2 border-amber-400 pb-0.5'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                Missions
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('leaderboard')}
                className={`transition-colors whitespace-nowrap shrink-0 ${
                  activeTab === 'leaderboard'
                    ? 'text-amber-400 border-b-2 border-amber-400 pb-0.5'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                Leaderboard
              </button>
            </nav>

            <div className="flex items-center gap-3 shrink-0">
              {!authReady ? (
                <span className="text-xs text-slate-400 whitespace-nowrap">Connecting...</span>
              ) : user ? (
                <button
                  type="button"
                  onClick={handleSignOut}
                  className="px-3.5 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-xs font-medium text-slate-200 inline-flex items-center gap-2 transition-colors whitespace-nowrap shrink-0"
                >
                  <span className="max-w-[140px] truncate">{user.displayName || 'Operator'}</span>
                  <LogOut className="w-3.5 h-3.5 text-slate-400" />
                </button>
              ) : (
                <button
                  type="button"
                  onClick={handleSignIn}
                  className="px-4 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
                >
                  <LogIn className="w-3.5 h-3.5" />
                  <span>Sign in with Google</span>
                </button>
              )}
            </div>
          </div>

          {/* Mobile Tab Bar */}
          <div className="md:hidden flex items-center justify-around border-t border-slate-800/80 px-4 py-2 text-xs font-medium">
            {(['deploy', 'coop', 'missions', 'leaderboard'] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => setActiveTab(tab)}
                className={`px-2 py-1 whitespace-nowrap ${
                  activeTab === tab ? 'text-amber-400 font-semibold' : 'text-slate-400'
                }`}
              >
                {tab === 'deploy'
                  ? 'Solo'
                  : tab === 'coop'
                  ? 'Co-op'
                  : tab === 'missions'
                  ? 'Missions'
                  : 'Leaderboard'}
              </button>
            ))}
          </div>
        </header>

        {/* Main Workspace Container */}
        <main className="flex-1 max-w-6xl w-full mx-auto px-6 py-8 space-y-8">
          {authError && (
            <div className="bg-rose-950/75 border border-rose-800 text-rose-200 text-xs rounded-lg px-4 py-3">
              {authError}
            </div>
          )}

          {activeTab === 'deploy' && (
            <div className="space-y-8">
              <div className="grid grid-cols-1 lg:grid-cols-5 gap-6 items-stretch">
                {/* Left Hero Briefing */}
                <div className="lg:col-span-3 bg-slate-950/88 border border-slate-800 rounded-xl p-7 flex flex-col justify-between gap-6">
                  <div className="space-y-3">
                    <div className="text-xs font-medium text-amber-400">
                      Quarantine Compound · Algorithmic Horde Defense
                    </div>
                    <h1
                      className="font-display text-4xl sm:text-5xl font-bold text-slate-100 leading-tight"
                      style={{ textWrap: 'balance' }}
                    >
                      Survive the Breach in Sector 9
                    </h1>
                    <p className="text-sm sm:text-base text-slate-300 leading-relaxed max-w-xl">
                      Fight relentless waves of Shamblers, flanking Runners, bio-hazard Spitters, and armored Brutes navigated by real-time A* pathfinding and squad flanking logic. Salvage Scrap, unlock heavy firearms, and deploy automated turrets solo or with up to 4 friends.
                    </p>
                  </div>

                  <div className="grid grid-cols-3 gap-4 pt-4 border-t border-slate-800/80 text-xs">
                    <div>
                      <div className="text-slate-400">Combat Controls</div>
                      <div className="font-semibold text-slate-100 mt-1">
                        WASD · Mouse Aim · R Reload
                      </div>
                    </div>
                    <div>
                      <div className="text-slate-400">Tactical Support</div>
                      <div className="font-semibold text-slate-100 mt-1">
                        [F] Medkit · [G] Frag · [T] Turret
                      </div>
                    </div>
                    <div>
                      <div className="text-slate-400">Field Armory</div>
                      <div className="font-semibold text-slate-100 mt-1">
                        [B] Shop · [1-4] Weapons
                      </div>
                    </div>
                  </div>
                </div>

                {/* Right Deployment Console */}
                <div className="lg:col-span-2 bg-slate-950/92 border border-slate-800 rounded-xl p-6 flex flex-col justify-between gap-5">
                  <div className="space-y-4">
                    <h2 className="font-display text-xl font-bold text-slate-100">
                      Solo Operation Setup
                    </h2>

                    <div className="space-y-1.5">
                      <label className="text-xs font-medium text-slate-300">
                        Threat Intensity
                      </label>
                      <div className="grid grid-cols-3 gap-2">
                        {(['normal', 'hard', 'nightmare'] as const).map((d) => (
                          <button
                            key={d}
                            type="button"
                            onClick={() => setSoloDifficulty(d)}
                            className={`py-2 px-2 rounded-lg text-xs font-semibold capitalize border transition-colors whitespace-nowrap ${
                              soloDifficulty === d
                                ? 'bg-amber-500 text-slate-950 border-amber-400'
                                : 'bg-slate-900 text-slate-300 border-slate-800 hover:bg-slate-800'
                            }`}
                          >
                            {d}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="space-y-1.5">
                      <label className="text-xs font-medium text-slate-300">
                        Starting Weapon
                      </label>
                      <select
                        value={soloWeapon}
                        onChange={(e) => setSoloWeapon(e.target.value as WeaponId)}
                        className="w-full bg-slate-900 border border-slate-800 rounded-lg px-3 py-2.5 text-sm text-slate-100 focus:outline-none focus:border-amber-500"
                      >
                        {(['pistol', 'shotgun', 'rifle'] as const).map((wId) => (
                          <option key={wId} value={wId}>
                            {WEAPONS[wId].name}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div className="space-y-2.5">
                    <button
                      type="button"
                      onClick={startSoloMatch}
                      className="w-full py-3 bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-sm rounded-lg inline-flex items-center justify-center gap-2 transition-colors whitespace-nowrap"
                    >
                      <Play className="w-4 h-4" />
                      <span>Deploy Solo</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setActiveTab('coop')}
                      className="w-full py-2.5 bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-200 font-semibold text-xs rounded-lg inline-flex items-center justify-center gap-2 transition-colors whitespace-nowrap"
                    >
                      <Users className="w-4 h-4 text-sky-400" />
                      <span>Open Online Co-op Lobby</span>
                    </button>
                  </div>
                </div>
              </div>

              {/* Career Telemetry Strip */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
                <div className="bg-slate-950/88 border border-slate-800 rounded-xl p-4 flex items-center gap-3.5">
                  <Shield className="w-5 h-5 text-amber-400 shrink-0" />
                  <div>
                    <div className="text-xs text-slate-400">Highest Wave</div>
                    <div className="font-mono-tabular text-xl font-bold text-slate-100">
                      {profile ? profile.highestWave : 0}
                    </div>
                  </div>
                </div>
                <div className="bg-slate-950/88 border border-slate-800 rounded-xl p-4 flex items-center gap-3.5">
                  <Crosshair className="w-5 h-5 text-rose-400 shrink-0" />
                  <div>
                    <div className="text-xs text-slate-400">Career Kills</div>
                    <div className="font-mono-tabular text-xl font-bold text-slate-100">
                      {profile ? profile.totalKills.toLocaleString() : 0}
                    </div>
                  </div>
                </div>
                <div className="bg-slate-950/88 border border-slate-800 rounded-xl p-4 flex items-center gap-3.5">
                  <Trophy className="w-5 h-5 text-emerald-400 shrink-0" />
                  <div>
                    <div className="text-xs text-slate-400">Contracts Cleared</div>
                    <div className="font-mono-tabular text-xl font-bold text-slate-100">
                      {profile ? profile.missionsCompleted : 0} / 6
                    </div>
                  </div>
                </div>
                <div className="bg-slate-950/88 border border-slate-800 rounded-xl p-4 flex items-center gap-3.5">
                  <Users className="w-5 h-5 text-sky-400 shrink-0" />
                  <div>
                    <div className="text-xs text-slate-400">Deployments</div>
                    <div className="font-mono-tabular text-xl font-bold text-slate-100">
                      {profile ? profile.gamesPlayed : 0}
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}

          {activeTab === 'coop' && (
            <MultiplayerLobby
              user={user}
              initialWeapon={soloWeapon}
              initialJoinCode={urlRoomCode}
              onSignIn={handleSignIn}
              onLaunchCoopMatch={launchCoopMatch}
            />
          )}

          {activeTab === 'missions' && (
            <MissionsPanel
              user={user}
              missionProgress={missions}
              onSignIn={handleSignIn}
            />
          )}

          {activeTab === 'leaderboard' && (
            <LeaderboardPanel user={user} onSignIn={handleSignIn} />
          )}
        </main>
      </div>
    </div>
  );
}
