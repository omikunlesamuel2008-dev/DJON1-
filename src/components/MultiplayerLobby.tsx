import React, { useEffect, useState } from 'react';
import type { User } from 'firebase/auth';
import { Check, Copy, LogIn, Play, Plus, Send, Users } from 'lucide-react';
import {
  createMultiplayerRoom,
  findRoomByCode,
  joinMultiplayerRoom,
  leaveMultiplayerRoom,
  setMemberReadyState,
  setRoomStatus,
  subscribeOpenRooms,
  subscribeRoomDetails,
} from '../firebase/service.ts';
import type {
  ChatMessage,
  Difficulty,
  RoomMemberRecord,
  RoomRecord,
  WeaponId,
} from '../shared/types.ts';
import { WEAPONS } from '../shared/weapons.ts';

interface MultiplayerLobbyProps {
  user: User | null;
  initialWeapon: WeaponId;
  initialJoinCode?: string | null;
  onSignIn: () => void;
  onLaunchCoopMatch: (room: RoomRecord, ws: WebSocket, weaponId: WeaponId) => void;
}

export const MultiplayerLobby: React.FC<MultiplayerLobbyProps> = ({
  user,
  initialWeapon,
  initialJoinCode,
  onSignIn,
  onLaunchCoopMatch,
}) => {
  const [openRooms, setOpenRooms] = useState<RoomRecord[]>([]);
  const [activeRoom, setActiveRoom] = useState<RoomRecord | null>(null);
  const [members, setMembers] = useState<RoomMemberRecord[]>([]);
  const [roomName, setRoomName] = useState('Sector 9 Defense Squad');
  const [difficulty, setDifficulty] = useState<Difficulty>('normal');
  const [maxPlayers, setMaxPlayers] = useState(4);
  const [joinCode, setJoinCode] = useState(initialJoinCode || '');
  const [selectedWeapon, setSelectedWeapon] = useState<WeaponId>(initialWeapon);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const [wsRef, setWsRef] = useState<WebSocket | null>(null);
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [chatInput, setChatInput] = useState('');

  // Subscribe to open rooms when signed in
  useEffect(() => {
    if (!user) return;
    const unsub = subscribeOpenRooms(setOpenRooms);
    return () => unsub();
  }, [user]);

  // Subscribe to active room & members
  useEffect(() => {
    if (!user || !activeRoom?.id) return;
    const unsub = subscribeRoomDetails(
      activeRoom.id,
      (updatedRoom) => {
        if (!updatedRoom) {
          setActiveRoom(null);
          return;
        }
        setActiveRoom(updatedRoom);
      },
      setMembers,
    );
    return () => unsub();
  }, [user, activeRoom?.id]);

  // Connect WebSocket when inside an active room
  useEffect(() => {
    if (!user || !activeRoom) return;
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = new WebSocket(`${proto}//${window.location.host}/ws`);

    ws.onopen = () => {
      ws.send(
        JSON.stringify({
          type: 'join_room',
          roomCode: activeRoom.code,
          uid: user.uid,
          name: user.displayName || 'Survivor',
          difficulty: activeRoom.difficulty,
          weaponId: selectedWeapon,
        }),
      );
    };

    ws.onmessage = (event) => {
      try {
        const msg = JSON.parse(String(event.data));
        if (msg.type === 'room_joined' && Array.isArray(msg.chat)) {
          setChatMessages(msg.chat);
        } else if (msg.type === 'chat' && msg.message) {
          setChatMessages((prev) => [...prev.slice(-30), msg.message]);
        } else if (msg.type === 'match_started') {
          onLaunchCoopMatch(activeRoom, ws, selectedWeapon);
        }
      } catch {
        // ignore malformed packets
      }
    };

    setWsRef(ws);
    return () => {
      // Only close on unmount/leave if match has not transitioned into gameplay
      if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
        // Parent takes ownership when onLaunchCoopMatch fires; otherwise close
        if (activeRoom.status === 'waiting') {
          ws.close();
        }
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.uid, activeRoom?.id]);

  // Auto-join if room code came from URL invite
  useEffect(() => {
    if (user && initialJoinCode && !activeRoom) {
      void handleJoinByCode(initialJoinCode);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user, initialJoinCode]);

  const handleCreateRoom = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      const created = await createMultiplayerRoom(
        user,
        roomName,
        difficulty,
        maxPlayers,
        selectedWeapon,
      );
      setReady(true);
      setActiveRoom(created);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to create squad room.');
    } finally {
      setBusy(false);
    }
  };

  const handleJoinRoom = async (room: RoomRecord) => {
    if (!user) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      await joinMultiplayerRoom(user, room, selectedWeapon);
      setReady(false);
      setActiveRoom(room);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to join room.');
    } finally {
      setBusy(false);
    }
  };

  const handleJoinByCode = async (codeOverride?: string) => {
    if (!user) return;
    const code = (codeOverride ?? joinCode).trim().toUpperCase();
    if (code.length !== 6) {
      setErrorMsg('Enter a valid 6-character squad code.');
      return;
    }
    setBusy(true);
    setErrorMsg(null);
    try {
      const found = await findRoomByCode(code);
      if (!found) {
        setErrorMsg(`No active squad found with code ${code}.`);
      } else if (found.playerCount >= found.maxPlayers) {
        setErrorMsg('That squad is currently full.');
      } else {
        await joinMultiplayerRoom(user, found, selectedWeapon);
        setReady(false);
        setActiveRoom(found);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Lookup failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleLeaveRoom = async () => {
    if (!user || !activeRoom) return;
    setBusy(true);
    try {
      if (wsRef && wsRef.readyState === WebSocket.OPEN) {
        wsRef.close();
      }
      await leaveMultiplayerRoom(user, activeRoom);
      setActiveRoom(null);
      setMembers([]);
      setChatMessages([]);
    } finally {
      setBusy(false);
    }
  };

  const handleToggleReady = async () => {
    if (!user || !activeRoom) return;
    const nextReady = !ready;
    setReady(nextReady);
    await setMemberReadyState(activeRoom.id, user, nextReady, selectedWeapon);
  };

  const handleStartMatch = async () => {
    if (!user || !activeRoom || !wsRef) return;
    setBusy(true);
    try {
      await setRoomStatus(activeRoom.id, 'playing');
      if (wsRef.readyState === WebSocket.OPEN) {
        wsRef.send(JSON.stringify({ type: 'start_match', roomCode: activeRoom.code }));
      }
      onLaunchCoopMatch({ ...activeRoom, status: 'playing' }, wsRef, selectedWeapon);
    } finally {
      setBusy(false);
    }
  };

  const handleCopyInvite = () => {
    if (!activeRoom) return;
    const url = `${window.location.origin}/?room=${activeRoom.code}`;
    void navigator.clipboard?.writeText(url);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  const handleSendChat = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = chatInput.trim();
    if (!clean || !wsRef || wsRef.readyState !== WebSocket.OPEN) return;
    wsRef.send(JSON.stringify({ type: 'chat', text: clean }));
    setChatInput('');
  };

  if (!user) {
    return (
      <div className="bg-slate-900 border border-slate-800 rounded-xl p-8 max-w-xl mx-auto text-center space-y-4">
        <Users className="w-10 h-10 text-amber-400 mx-auto" />
        <h2 className="font-display text-2xl font-bold text-slate-100">
          Online Co-op Multiplayer
        </h2>
        <p className="text-sm text-slate-300 leading-relaxed">
          Sign in with your Google account to host private or public co-op squads, coordinate via live room chat, and defend Sector 9 alongside friends.
        </p>
        <button
          type="button"
          onClick={onSignIn}
          className="px-5 py-2.5 bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-sm rounded-lg inline-flex items-center gap-2 transition-colors whitespace-nowrap"
        >
          <LogIn className="w-4 h-4" />
          <span>Sign in with Google</span>
        </button>
      </div>
    );
  }

  // Staging Lobby View when inside a room
  if (activeRoom) {
    const isHost = activeRoom.hostUid === user.uid;
    return (
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 bg-slate-900 border border-slate-800 rounded-xl p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-800 pb-4">
            <div>
              <div className="text-xs text-slate-400">
                Co-op Staging Room · {activeRoom.difficulty.toUpperCase()} · {members.length}/{activeRoom.maxPlayers} Operators
              </div>
              <h2 className="font-display text-2xl font-bold text-slate-100 mt-0.5">
                {activeRoom.name}
              </h2>
            </div>
            <div className="flex items-center gap-2">
              <div className="bg-slate-950 border border-slate-800 rounded-lg px-3 py-1.5 font-mono-tabular text-base font-bold text-amber-400">
                {activeRoom.code}
              </div>
              <button
                type="button"
                onClick={handleCopyInvite}
                className="px-3 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-medium text-slate-200 flex items-center gap-1.5 transition-colors whitespace-nowrap"
              >
                {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copied ? 'Link Copied' : 'Copy Invite'}</span>
              </button>
            </div>
          </div>

          <div className="space-y-2.5">
            <div className="text-xs font-medium text-slate-400">Squad Roster</div>
            {members.map((m) => (
              <div
                key={m.uid}
                className="flex items-center justify-between bg-slate-950 border border-slate-800 rounded-lg px-4 py-3"
              >
                <div>
                  <div className="text-sm font-semibold text-slate-100">
                    {m.displayName}
                    {m.uid === activeRoom.hostUid && (
                      <span className="ml-2 text-xs text-amber-400 font-normal">· Host</span>
                    )}
                  </div>
                  <div className="text-xs text-slate-400">
                    Loadout: {WEAPONS[m.weaponId]?.name || 'P9 Tactical Sidearm'}
                  </div>
                </div>
                <span
                  className={`text-xs font-semibold ${
                    m.ready ? 'text-emerald-400' : 'text-slate-400'
                  }`}
                >
                  {m.ready ? 'Ready' : 'Preparing'}
                </span>
              </div>
            ))}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-800">
            <button
              type="button"
              onClick={handleLeaveRoom}
              disabled={busy}
              className="px-4 py-2 rounded-lg bg-slate-950 hover:bg-slate-800 border border-slate-700 text-xs font-semibold text-rose-400 transition-colors whitespace-nowrap"
            >
              Leave Squad
            </button>
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={handleToggleReady}
                className={`px-4 py-2 rounded-lg text-xs font-semibold border transition-colors whitespace-nowrap ${
                  ready
                    ? 'bg-emerald-500/15 border-emerald-500 text-emerald-300'
                    : 'bg-slate-800 border-slate-700 text-slate-200 hover:bg-slate-700'
                }`}
              >
                {ready ? 'Ready Confirmed' : 'Mark Ready'}
              </button>
              {isHost && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleStartMatch}
                  className="px-5 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-bold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
                >
                  <Play className="w-4 h-4" />
                  <span>Deploy Squad</span>
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Live Squad Chat */}
        <div className="bg-slate-900 border border-slate-800 rounded-xl p-5 flex flex-col h-96">
          <div className="text-xs font-semibold text-slate-300 border-b border-slate-800 pb-2.5">
            Squad Comms
          </div>
          <div className="flex-1 overflow-y-auto py-3 space-y-2 text-xs">
            {chatMessages.length === 0 ? (
              <div className="text-slate-500">Share your room code with friends to coordinate loadouts.</div>
            ) : (
              chatMessages.map((c) => (
                <div key={c.id}>
                  <span className="text-sky-400 font-semibold">{c.sender}: </span>
                  <span className="text-slate-200">{c.text}</span>
                </div>
              ))
            )}
          </div>
          <form onSubmit={handleSendChat} className="flex gap-2 pt-2 border-t border-slate-800">
            <input
              type="text"
              value={chatInput}
              onChange={(e) => setChatInput(e.target.value)}
              maxLength={140}
              placeholder="Type message..."
              className="flex-1 min-w-0 bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-xs text-slate-100 focus:outline-none focus:border-amber-500"
            />
            <button
              type="submit"
              className="px-3 py-2 bg-amber-500 hover:bg-amber-400 text-slate-950 rounded-lg"
            >
              <Send className="w-4 h-4" />
            </button>
          </form>
        </div>
      </div>
    );
  }

  // Room Browser & Host Form
  return (
    <div className="grid grid-cols-1 lg:grid-cols-5 gap-6">
      <form
        onSubmit={handleCreateRoom}
        className="lg:col-span-2 bg-slate-900 border border-slate-800 rounded-xl p-6 space-y-4"
      >
        <h2 className="font-display text-xl font-bold text-slate-100">Host Co-op Squad</h2>
        {errorMsg && (
          <div className="bg-rose-950/60 border border-rose-800 text-rose-200 text-xs rounded-lg p-3">
            {errorMsg}
          </div>
        )}
        <div className="space-y-1.5">
          <label className="text-xs font-medium text-slate-300">Squad Name</label>
          <input
            type="text"
            value={roomName}
            onChange={(e) => setRoomName(e.target.value)}
            maxLength={40}
            required
            className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-sm text-slate-100 focus:outline-none focus:border-amber-500"
          />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-slate-300">Difficulty</label>
            <select
              value={difficulty}
              onChange={(e) => setDifficulty(e.target.value as Difficulty)}
              className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-sm text-slate-100 focus:outline-none focus:border-amber-500"
            >
              <option value="normal">Normal</option>
              <option value="hard">Hard</option>
              <option value="nightmare">Nightmare</option>
            </select>
          </div>
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-slate-300">Max Players</label>
            <select
              value={maxPlayers}
              onChange={(e) => setMaxPlayers(Number(e.target.value))}
              className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-sm text-slate-100 focus:outline-none focus:border-amber-500"
            >
              <option value={2}>2 Operators</option>
              <option value={3}>3 Operators</option>
              <option value={4}>4 Operators</option>
            </select>
          </div>
        </div>
        <div className="space-y-1.5">
          <label className="text-xs font-medium text-slate-300">Starting Sidearm</label>
          <select
            value={selectedWeapon}
            onChange={(e) => setSelectedWeapon(e.target.value as WeaponId)}
            className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-sm text-slate-100 focus:outline-none focus:border-amber-500"
          >
            <option value="pistol">P9 Tactical Sidearm</option>
            <option value="shotgun">SG-12 Trench Breacher</option>
            <option value="rifle">M4A Spec-Ops Carbine</option>
          </select>
        </div>
        <button
          type="submit"
          disabled={busy}
          className="w-full py-2.5 bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-sm rounded-lg inline-flex items-center justify-center gap-2 transition-colors whitespace-nowrap"
        >
          <Plus className="w-4 h-4" />
          <span>Create Co-op Room</span>
        </button>
      </form>

      <div className="lg:col-span-3 bg-slate-900 border border-slate-800 rounded-xl p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-display text-xl font-bold text-slate-100">Active Squads</h2>
          <div className="flex items-center gap-2">
            <input
              type="text"
              value={joinCode}
              onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
              maxLength={6}
              placeholder="ROOM CODE"
              className="w-28 bg-slate-950 border border-slate-800 rounded-lg px-3 py-1.5 text-xs font-mono-tabular text-slate-100 uppercase focus:outline-none focus:border-amber-500"
            />
            <button
              type="button"
              disabled={busy}
              onClick={() => handleJoinByCode()}
              className="px-3.5 py-1.5 bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-slate-100 rounded-lg transition-colors whitespace-nowrap"
            >
              Join Code
            </button>
          </div>
        </div>

        <div className="space-y-2.5 max-h-80 overflow-y-auto">
          {openRooms.length === 0 ? (
            <div className="bg-slate-950 border border-slate-800 rounded-lg p-6 text-center text-sm text-slate-400">
              No public squads active right now. Create a room to invite teammates.
            </div>
          ) : (
            openRooms.map((r) => (
              <div
                key={r.id}
                className="flex items-center justify-between gap-4 bg-slate-950 border border-slate-800 rounded-lg px-4 py-3"
              >
                <div className="min-w-0">
                  <div className="text-sm font-semibold text-slate-100 truncate">{r.name}</div>
                  <div className="text-xs text-slate-400">
                    Host: {r.hostName} · {r.difficulty.toUpperCase()} · Code{' '}
                    <span className="font-mono-tabular text-amber-400">{r.code}</span> ·{' '}
                    <span className="font-mono-tabular">
                      {r.playerCount}/{r.maxPlayers}
                    </span>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={busy || r.playerCount >= r.maxPlayers || r.status !== 'waiting'}
                  onClick={() => handleJoinRoom(r)}
                  className="px-4 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:bg-slate-800 disabled:text-slate-500 text-slate-950 text-xs font-semibold transition-colors whitespace-nowrap shrink-0"
                >
                  {r.status !== 'waiting'
                    ? 'In Combat'
                    : r.playerCount >= r.maxPlayers
                    ? 'Full'
                    : 'Join'}
                </button>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
};
