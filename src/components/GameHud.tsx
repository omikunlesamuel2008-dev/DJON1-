import React, { useState } from 'react';
import {
  Crosshair,
  Heart,
  Pause,
  Play,
  Send,
  ShieldAlert,
  ShoppingBag,
  Volume2,
  VolumeX,
  Wrench,
} from 'lucide-react';
import type { ChatMessage, HudState, WeaponId } from '../shared/types.ts';
import { TACTICAL_COSTS, WEAPON_ORDER, WEAPONS } from '../shared/weapons.ts';

interface GameHudProps {
  hud: HudState;
  armoryOpen: boolean;
  paused: boolean;
  muted: boolean;
  chatMessages: ChatMessage[];
  onToggleArmory: () => void;
  onTogglePause: () => void;
  onToggleMute: () => void;
  onLockPointer: () => void;
  onSelectWeapon: (id: WeaponId) => void;
  onBuyWeapon: (id: WeaponId) => void;
  onBuyTactical: (item: 'medkit' | 'grenade' | 'turret' | 'ammo') => void;
  onUseMedkit: () => void;
  onThrowGrenade: () => void;
  onDeployTurret: () => void;
  onSendChat: (text: string) => void;
  onQuitMatch: () => void;
}

export const GameHud: React.FC<GameHudProps> = ({
  hud,
  armoryOpen,
  paused,
  muted,
  chatMessages,
  onToggleArmory,
  onTogglePause,
  onToggleMute,
  onLockPointer,
  onSelectWeapon,
  onBuyWeapon,
  onBuyTactical,
  onUseMedkit,
  onThrowGrenade,
  onDeployTurret,
  onSendChat,
  onQuitMatch,
}) => {
  const [chatInput, setChatInput] = useState('');
  const [chatOpen, setChatOpen] = useState(false);

  const activeWeaponDef = WEAPONS[hud.activeWeapon];
  const mag = hud.magAmmo[hud.activeWeapon] ?? 0;
  const reserve = hud.reserveAmmo[hud.activeWeapon] ?? 0;
  const hpPct = Math.max(0, Math.min(100, (hud.hp / hud.maxHp) * 100));

  const handleChatSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = chatInput.trim();
    if (!clean) return;
    onSendChat(clean);
    setChatInput('');
  };

  return (
    <div className="pointer-events-none fixed inset-0 z-20 select-none">
      {/* Damage Red Vignette */}
      {hud.damageFlash > 0.02 && (
        <div
          className="fixed inset-0 pointer-events-none transition-opacity duration-75"
          style={{
            opacity: Math.min(0.75, hud.damageFlash),
            background:
              'radial-gradient(circle at center, transparent 48%, rgba(220, 38, 38, 0.72) 100%)',
          }}
        />
      )}

      {/* Top-Left Wave & Score Telemetry */}
      <div className="fixed top-4 left-4 flex items-stretch gap-3 pointer-events-auto">
        <div className="bg-slate-950/90 border border-slate-800 rounded-lg px-4 py-2.5 flex items-center gap-5">
          <div>
            <div className="text-[11px] font-medium text-slate-400">Wave</div>
            <div className="font-display text-2xl font-bold text-amber-400 leading-none font-mono-tabular">
              {hud.wave}
            </div>
          </div>
          <div className="h-8 w-px bg-slate-800" />
          <div>
            <div className="text-[11px] font-medium text-slate-400">
              {hud.waveState === 'countdown' ? 'Next Breach' : 'Hostiles Left'}
            </div>
            <div className="font-mono-tabular text-lg font-bold text-slate-100 leading-tight">
              {hud.waveState === 'countdown' ? `${hud.waveTimerSec}s` : hud.zombiesRemaining}
            </div>
          </div>
          <div className="h-8 w-px bg-slate-800" />
          <div>
            <div className="text-[11px] font-medium text-slate-400">Score</div>
            <div className="font-mono-tabular text-lg font-bold text-slate-100 leading-tight">
              {hud.score.toLocaleString()}
            </div>
          </div>
          <div className="h-8 w-px bg-slate-800 hidden sm:block" />
          <div className="hidden sm:block">
            <div className="text-[11px] font-medium text-slate-400">Eliminations</div>
            <div className="font-mono-tabular text-lg font-bold text-slate-100 leading-tight">
              {hud.kills} <span className="text-xs text-slate-400 font-normal">/ {hud.headshots} HS</span>
            </div>
          </div>
        </div>
      </div>

      {/* Top-Right Controls & Co-op Squad List */}
      <div className="fixed top-4 right-4 flex flex-col items-end gap-2 pointer-events-auto">
        <div className="flex items-center gap-2 bg-slate-950/90 border border-slate-800 rounded-lg p-1.5">
          <button
            type="button"
            onClick={onToggleArmory}
            className="px-3 py-1.5 rounded bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
          >
            <ShoppingBag className="w-3.5 h-3.5" />
            <span>Armory [B]</span>
          </button>
          <button
            type="button"
            onClick={onToggleMute}
            title={muted ? 'Unmute Audio' : 'Mute Audio'}
            className="p-1.5 rounded bg-slate-900 hover:bg-slate-800 text-slate-200 border border-slate-800 transition-colors"
          >
            {muted ? <VolumeX className="w-4 h-4 text-rose-400" /> : <Volume2 className="w-4 h-4" />}
          </button>
          <button
            type="button"
            onClick={onTogglePause}
            title="Pause / Menu"
            className="px-2.5 py-1.5 rounded bg-slate-900 hover:bg-slate-800 text-slate-200 border border-slate-800 text-xs font-medium flex items-center gap-1 transition-colors whitespace-nowrap shrink-0"
          >
            {paused ? <Play className="w-3.5 h-3.5" /> : <Pause className="w-3.5 h-3.5" />}
            <span>Menu</span>
          </button>
        </div>

        {/* Squad Roster in Co-op */}
        {hud.mode === 'coop' && hud.players.length > 0 && (
          <div className="bg-slate-950/90 border border-slate-800 rounded-lg px-3 py-2 w-56 space-y-1.5">
            <div className="flex items-center justify-between text-[11px] text-slate-400">
              <span>Squad Status</span>
              <button
                type="button"
                onClick={() => setChatOpen((v) => !v)}
                className="text-sky-400 hover:text-sky-300 font-medium"
              >
                {chatOpen ? 'Hide Chat' : 'Squad Chat'}
              </button>
            </div>
            {hud.players.map((pl) => (
              <div key={pl.uid} className="flex items-center justify-between text-xs gap-2">
                <span className={`truncate ${pl.alive ? 'text-slate-200' : 'text-rose-400 line-through'}`}>
                  {pl.name}
                </span>
                <span className="font-mono-tabular text-slate-300 shrink-0">
                  {pl.alive ? `${pl.hp} HP` : 'DOWN'}
                </span>
              </div>
            ))}
          </div>
        )}

        {/* Collapsible Co-op Chat */}
        {hud.mode === 'coop' && chatOpen && (
          <div className="bg-slate-950/92 border border-slate-800 rounded-lg p-2.5 w-64 space-y-2">
            <div className="max-h-28 overflow-y-auto space-y-1 text-xs">
              {chatMessages.length === 0 ? (
                <div className="text-slate-500">No squad messages yet.</div>
              ) : (
                chatMessages.slice(-8).map((m) => (
                  <div key={m.id} className="break-words">
                    <span className="text-sky-400 font-medium">{m.sender}: </span>
                    <span className="text-slate-200">{m.text}</span>
                  </div>
                ))
              )}
            </div>
            <form onSubmit={handleChatSubmit} className="flex gap-1.5">
              <input
                type="text"
                value={chatInput}
                onChange={(e) => setChatInput(e.target.value)}
                maxLength={140}
                placeholder="Message squad..."
                className="flex-1 min-w-0 bg-slate-900 border border-slate-700 rounded px-2 py-1 text-xs text-slate-100 focus:outline-none focus:border-amber-500"
              />
              <button
                type="submit"
                className="p-1.5 bg-amber-500 hover:bg-amber-400 text-slate-950 rounded"
              >
                <Send className="w-3.5 h-3.5" />
              </button>
            </form>
          </div>
        )}
      </div>

      {/* Center Reticle & Hitmarker */}
      {!armoryOpen && !paused && hud.waveState !== 'gameover' && (
        <div className="fixed inset-0 flex items-center justify-center pointer-events-none">
          <div className="relative flex items-center justify-center">
            <Crosshair
              className={`w-6 h-6 transition-transform duration-75 ${
                hud.hitMarker === 'head'
                  ? 'text-amber-400 scale-125'
                  : hud.hitMarker === 'body'
                  ? 'text-rose-400 scale-110'
                  : 'text-slate-100/80'
              }`}
              strokeWidth={1.75}
            />
            {hud.hitMarker !== 'none' && (
              <div
                className={`absolute w-8 h-8 border-2 rotate-45 ${
                  hud.hitMarker === 'head' ? 'border-amber-400' : 'border-white'
                }`}
              />
            )}
          </div>
        </div>
      )}

      {/* Center Announcement Banner */}
      {hud.bannerText && (
        <div className="fixed top-20 left-1/2 -translate-x-1/2 bg-slate-950/92 border border-amber-500/50 rounded-lg px-5 py-2 text-center pointer-events-none">
          <span className="font-display text-sm sm:text-base font-bold tracking-wide text-amber-400">
            {hud.bannerText}
          </span>
        </div>
      )}

      {/* Subtle Aim Prompt when Pointer Unlocked */}
      {!hud.pointerLocked && !armoryOpen && !paused && hud.waveState !== 'gameover' && (
        <div className="fixed top-32 left-1/2 -translate-x-1/2 pointer-events-auto">
          <button
            type="button"
            onClick={onLockPointer}
            className="bg-slate-950/90 hover:bg-slate-900 border border-slate-700 rounded-lg px-4 py-1.5 text-xs text-slate-200 transition-colors whitespace-nowrap"
          >
            Click Viewport to Lock Aim · WASD Move · Right-Drag or Arrow Keys to Turn
          </button>
        </div>
      )}

      {/* Bottom-Left Vitals & Tactical Gear */}
      <div className="fixed bottom-4 left-4 bg-slate-950/90 border border-slate-800 rounded-lg p-3.5 w-64 space-y-2.5 pointer-events-auto">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2 text-xs font-medium text-slate-300">
            <Heart className="w-4 h-4 text-rose-500" />
            <span>Health</span>
          </div>
          <span className="font-mono-tabular text-sm font-bold text-slate-100">
            {hud.hp} / {hud.maxHp}
          </span>
        </div>
        <div className="h-2 bg-slate-800 rounded overflow-hidden">
          <div
            className={`h-full transition-all duration-150 ${
              hpPct > 50 ? 'bg-emerald-500' : hpPct > 25 ? 'bg-amber-500' : 'bg-rose-500'
            }`}
            style={{ width: `${hpPct}%` }}
          />
        </div>
        <div className="flex items-center justify-between text-[11px] text-slate-400">
          <span>Stamina</span>
          <span className="font-mono-tabular">{hud.stamina}%</span>
        </div>
        <div className="h-1 bg-slate-800 rounded overflow-hidden">
          <div className="h-full bg-sky-400" style={{ width: `${hud.stamina}%` }} />
        </div>

        <div className="pt-1 border-t border-slate-800 grid grid-cols-3 gap-1.5 text-center">
          <button
            type="button"
            onClick={onUseMedkit}
            className="bg-slate-900 hover:bg-slate-800 border border-slate-800 rounded py-1.5 px-1 text-[11px] transition-colors"
          >
            <div className="text-emerald-400 font-mono-tabular font-bold">{hud.medkits}</div>
            <div className="text-slate-400">Med [F]</div>
          </button>
          <button
            type="button"
            onClick={onThrowGrenade}
            className="bg-slate-900 hover:bg-slate-800 border border-slate-800 rounded py-1.5 px-1 text-[11px] transition-colors"
          >
            <div className="text-amber-400 font-mono-tabular font-bold">{hud.grenades}</div>
            <div className="text-slate-400">Frag [G]</div>
          </button>
          <button
            type="button"
            onClick={onDeployTurret}
            className="bg-slate-900 hover:bg-slate-800 border border-slate-800 rounded py-1.5 px-1 text-[11px] transition-colors"
          >
            <div className="text-sky-400 font-mono-tabular font-bold">
              {hud.turretCount}/{hud.maxTurrets}
            </div>
            <div className="text-slate-400">Turret [T]</div>
          </button>
        </div>
      </div>

      {/* Bottom-Center Compact Weapon Selector */}
      <div className="fixed bottom-4 left-1/2 -translate-x-1/2 hidden lg:flex items-center gap-1.5 bg-slate-950/90 border border-slate-800 rounded-lg p-1.5 pointer-events-auto">
        {WEAPON_ORDER.map((wId) => {
          const def = WEAPONS[wId];
          const unlocked = hud.unlockedWeapons.includes(wId);
          const active = hud.activeWeapon === wId;
          return (
            <button
              key={wId}
              type="button"
              onClick={() => (unlocked ? onSelectWeapon(wId) : onBuyWeapon(wId))}
              className={`px-3 py-1.5 rounded text-xs font-medium transition-colors whitespace-nowrap shrink-0 flex items-center gap-1.5 ${
                active
                  ? 'bg-amber-500 text-slate-950 font-semibold'
                  : unlocked
                  ? 'bg-slate-900 text-slate-200 hover:bg-slate-800'
                  : 'bg-slate-900/60 text-slate-400 hover:text-slate-200 border border-dashed border-slate-700'
              }`}
            >
              <span className="font-mono-tabular opacity-75">[{def.slot}]</span>
              <span>{def.shortName}</span>
              {!unlocked && (
                <span className="font-mono-tabular text-[11px] text-amber-400">
                  {def.scrapCost}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* Bottom-Right Ammo & Scrap Readout */}
      <div className="fixed bottom-4 right-4 bg-slate-950/90 border border-slate-800 rounded-lg p-3.5 w-60 space-y-2 pointer-events-auto">
        <div className="flex items-center justify-between">
          <span className="text-xs font-semibold text-amber-400 truncate">
            {activeWeaponDef.shortName}
          </span>
          <div className="flex items-center gap-1 text-xs font-mono-tabular text-amber-300">
            <Wrench className="w-3.5 h-3.5" />
            <span>{hud.scrap} Scrap</span>
          </div>
        </div>
        <div className="flex items-baseline justify-between">
          <div className="font-mono-tabular text-3xl font-bold text-slate-100 leading-none">
            {mag}
            <span className="text-base text-slate-400 font-normal"> / {reserve}</span>
          </div>
          <span className="text-[11px] text-slate-400">
            {hud.isReloading ? 'Reloading...' : '[R] Reload'}
          </span>
        </div>
        {hud.isReloading && (
          <div className="h-1.5 bg-slate-800 rounded overflow-hidden">
            <div
              className="h-full bg-amber-400 transition-all duration-75"
              style={{ width: `${Math.round(hud.reloadProgress * 100)}%` }}
            />
          </div>
        )}
      </div>

      {/* Field Armory Modal [B] */}
      {armoryOpen && (
        <div className="fixed inset-0 z-30 bg-black/70 flex items-center justify-center p-4 pointer-events-auto">
          <div className="bg-slate-950 border border-slate-800 rounded-xl max-w-2xl w-full p-6 space-y-5">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <div>
                <h2 className="font-display text-xl font-bold text-slate-100">
                  Field Armory & Fabrication
                </h2>
                <p className="text-xs text-slate-400">
                  Spend salvaged Scrap on weapons, ammunition, and automated defense gear.
                </p>
              </div>
              <div className="flex items-center gap-4">
                <div className="font-mono-tabular text-base font-bold text-amber-400">
                  {hud.scrap} Scrap
                </div>
                <button
                  type="button"
                  onClick={onToggleArmory}
                  className="px-3 py-1.5 rounded bg-slate-800 hover:bg-slate-700 text-xs font-medium text-slate-200 whitespace-nowrap"
                >
                  Resume [B]
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {WEAPON_ORDER.map((wId) => {
                const w = WEAPONS[wId];
                const unlocked = hud.unlockedWeapons.includes(wId);
                const cost = unlocked ? w.ammoCost : w.scrapCost;
                const canAfford = hud.scrap >= cost;
                return (
                  <div
                    key={wId}
                    className="bg-slate-900 border border-slate-800 rounded-lg p-3.5 flex flex-col justify-between gap-3"
                  >
                    <div>
                      <div className="flex items-center justify-between">
                        <span className="font-display font-bold text-sm text-slate-100">
                          [{w.slot}] {w.name}
                        </span>
                        <span className="text-xs font-mono-tabular text-slate-400">
                          {w.damage} DMG
                        </span>
                      </div>
                      <p className="text-xs text-slate-400 mt-1">{w.description}</p>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs text-slate-400 font-mono-tabular">
                        {unlocked
                          ? `Ammo: ${hud.magAmmo[wId]}/${hud.reserveAmmo[wId]}`
                          : `Unlock: ${w.scrapCost} Scrap`}
                      </span>
                      <button
                        type="button"
                        disabled={!canAfford}
                        onClick={() => onBuyWeapon(wId)}
                        className={`px-3 py-1.5 rounded text-xs font-semibold transition-colors whitespace-nowrap ${
                          canAfford
                            ? 'bg-amber-500 hover:bg-amber-400 text-slate-950'
                            : 'bg-slate-800 text-slate-500 cursor-not-allowed'
                        }`}
                      >
                        {unlocked ? `+${w.ammoPackAmount} Ammo (${w.ammoCost})` : `Unlock (${w.scrapCost})`}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 pt-2 border-t border-slate-800">
              <button
                type="button"
                disabled={hud.scrap < TACTICAL_COSTS.medkit}
                onClick={() => onBuyTactical('medkit')}
                className="bg-slate-900 hover:bg-slate-800 disabled:opacity-40 border border-slate-800 rounded-lg p-2.5 text-left transition-colors"
              >
                <div className="text-xs font-semibold text-emerald-400">Medkit (+50 HP)</div>
                <div className="text-xs font-mono-tabular text-slate-300 mt-0.5">
                  {TACTICAL_COSTS.medkit} Scrap
                </div>
              </button>
              <button
                type="button"
                disabled={hud.scrap < TACTICAL_COSTS.grenade}
                onClick={() => onBuyTactical('grenade')}
                className="bg-slate-900 hover:bg-slate-800 disabled:opacity-40 border border-slate-800 rounded-lg p-2.5 text-left transition-colors"
              >
                <div className="text-xs font-semibold text-amber-400">Frag Grenade</div>
                <div className="text-xs font-mono-tabular text-slate-300 mt-0.5">
                  {TACTICAL_COSTS.grenade} Scrap
                </div>
              </button>
              <button
                type="button"
                disabled={hud.scrap < TACTICAL_COSTS.turret || hud.turretCount >= hud.maxTurrets}
                onClick={() => onBuyTactical('turret')}
                className="bg-slate-900 hover:bg-slate-800 disabled:opacity-40 border border-slate-800 rounded-lg p-2.5 text-left transition-colors"
              >
                <div className="text-xs font-semibold text-sky-400">Deploy Auto-Turret</div>
                <div className="text-xs font-mono-tabular text-slate-300 mt-0.5">
                  {TACTICAL_COSTS.turret} Scrap
                </div>
              </button>
              <button
                type="button"
                disabled={hud.scrap < TACTICAL_COSTS.ammoRefill}
                onClick={() => onBuyTactical('ammo')}
                className="bg-slate-900 hover:bg-slate-800 disabled:opacity-40 border border-slate-800 rounded-lg p-2.5 text-left transition-colors"
              >
                <div className="text-xs font-semibold text-slate-200">Squad Ammo Drop</div>
                <div className="text-xs font-mono-tabular text-slate-300 mt-0.5">
                  {TACTICAL_COSTS.ammoRefill} Scrap
                </div>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Pause Menu Modal */}
      {paused && !armoryOpen && hud.waveState !== 'gameover' && (
        <div className="fixed inset-0 z-30 bg-black/75 flex items-center justify-center p-4 pointer-events-auto">
          <div className="bg-slate-950 border border-slate-800 rounded-xl max-w-md w-full p-6 space-y-5">
            <div className="flex items-center gap-3">
              <ShieldAlert className="w-6 h-6 text-amber-400" />
              <div>
                <h2 className="font-display text-xl font-bold text-slate-100">Mission Paused</h2>
                <p className="text-xs text-slate-400">
                  {hud.mode === 'coop'
                    ? 'Online co-op simulation continues while paused.'
                    : 'Simulation suspended.'}
                </p>
              </div>
            </div>

            <div className="bg-slate-900 border border-slate-800 rounded-lg p-3.5 text-xs text-slate-300 space-y-1.5">
              <div className="flex justify-between">
                <span className="text-slate-400">Move / Sprint / Jump</span>
                <span className="font-mono-tabular">WASD · Shift · Space</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">Aim / Fire / Reload</span>
                <span className="font-mono-tabular">Mouse · Click · R</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">Weapons & Armory</span>
                <span className="font-mono-tabular">1-4 · B</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">Medkit / Grenade / Turret</span>
                <span className="font-mono-tabular">F · G · T</span>
              </div>
            </div>

            <div className="flex items-center justify-end gap-3">
              <button
                type="button"
                onClick={onQuitMatch}
                className="px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-xs font-semibold text-rose-400 transition-colors whitespace-nowrap"
              >
                Abandon Operation
              </button>
              <button
                type="button"
                onClick={onTogglePause}
                className="px-4 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-semibold transition-colors whitespace-nowrap"
              >
                Resume Combat
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
