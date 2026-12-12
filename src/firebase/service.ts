import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  type Unsubscribe,
} from 'firebase/firestore';
import { signInWithPopup, signOut, type User } from 'firebase/auth';
import { auth, db, googleProvider, handleFirestoreError, OperationType } from './client.ts';
import { MISSIONS } from '../shared/missions.ts';
import type {
  Difficulty,
  GameMode,
  LeaderboardRecord,
  MissionState,
  RoomMemberRecord,
  RoomRecord,
  WeaponId,
} from '../shared/types.ts';

export interface PlayerProfileRecord {
  uid: string;
  displayName: string;
  highestWave: number;
  totalKills: number;
  totalHeadshots: number;
  totalScrap: number;
  gamesPlayed: number;
  missionsCompleted: number;
}

function sanitizeDisplayName(name: string | null | undefined): string {
  const clean = (name || 'Survivor').replace(/[^\w\s\-]/g, '').trim().slice(0, 32);
  return clean || 'Survivor';
}

export async function signInWithGoogle(): Promise<User> {
  const result = await signInWithPopup(auth, googleProvider);
  return result.user;
}

export async function signOutUser(): Promise<void> {
  await signOut(auth);
}

export async function ensurePlayerProfile(user: User): Promise<PlayerProfileRecord> {
  const path = `players/${user.uid}`;
  const ref = doc(db, 'players', user.uid);
  try {
    const snap = await getDoc(ref);
    if (snap.exists()) {
      const data = snap.data();
      return {
        uid: user.uid,
        displayName: String(data.displayName || sanitizeDisplayName(user.displayName)),
        highestWave: Number(data.highestWave || 0),
        totalKills: Number(data.totalKills || 0),
        totalHeadshots: Number(data.totalHeadshots || 0),
        totalScrap: Number(data.totalScrap || 0),
        gamesPlayed: Number(data.gamesPlayed || 0),
        missionsCompleted: Number(data.missionsCompleted || 0),
      };
    }

    const initial: PlayerProfileRecord = {
      uid: user.uid,
      displayName: sanitizeDisplayName(user.displayName),
      highestWave: 0,
      totalKills: 0,
      totalHeadshots: 0,
      totalScrap: 0,
      gamesPlayed: 0,
      missionsCompleted: 0,
    };

    await setDoc(ref, {
      ...initial,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return initial;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function recordRunAndMissions(
  user: User,
  run: {
    waveReached: number;
    kills: number;
    headshots: number;
    scrapCollected: number;
    turretsDeployed: number;
    clearedNoDamageWave: boolean;
  },
): Promise<{ profile: PlayerProfileRecord; missions: Record<string, MissionState> }> {
  const profilePath = `players/${user.uid}`;
  try {
    const profile = await ensurePlayerProfile(user);
    const existingMissions = await fetchPlayerMissions(user.uid);
    const batch = writeBatch(db);

    let newlyCompleted = 0;
    const updatedMissions: Record<string, MissionState> = { ...existingMissions };

    for (const def of MISSIONS) {
      const prev = existingMissions[def.id] || {
        missionId: def.id,
        progress: 0,
        target: def.target,
        completed: false,
        claimed: false,
      };

      let delta = 0;
      if (def.metric === 'kills') delta = run.kills;
      else if (def.metric === 'headshots') delta = run.headshots;
      else if (def.metric === 'scrap') delta = run.scrapCollected;
      else if (def.metric === 'turrets') delta = run.turretsDeployed;
      else if (def.metric === 'no_damage_wave') delta = run.clearedNoDamageWave ? 1 : 0;

      const nextProgress =
        def.metric === 'wave'
          ? Math.min(def.target, Math.max(prev.progress, run.waveReached))
          : Math.min(def.target, prev.progress + delta);

      const completed = prev.completed || nextProgress >= def.target;
      if (completed && !prev.completed) {
        newlyCompleted += 1;
      }

      const nextState: MissionState = {
        missionId: def.id,
        progress: nextProgress,
        target: def.target,
        completed,
        claimed: completed,
      };
      updatedMissions[def.id] = nextState;

      const mRef = doc(db, 'players', user.uid, 'missions', def.id);
      if (existingMissions[def.id]) {
        batch.update(mRef, {
          progress: nextState.progress,
          target: nextState.target,
          completed: nextState.completed,
          claimed: nextState.claimed,
          updatedAt: serverTimestamp(),
        });
      } else {
        batch.set(mRef, {
          uid: user.uid,
          missionId: def.id,
          progress: nextState.progress,
          target: nextState.target,
          completed: nextState.completed,
          claimed: nextState.claimed,
          updatedAt: serverTimestamp(),
        });
      }
    }

    const nextProfile: PlayerProfileRecord = {
      uid: user.uid,
      displayName: profile.displayName,
      highestWave: Math.min(999, Math.max(profile.highestWave, run.waveReached)),
      totalKills: Math.min(10000000, profile.totalKills + run.kills),
      totalHeadshots: Math.min(10000000, profile.totalHeadshots + run.headshots),
      totalScrap: Math.min(100000000, profile.totalScrap + run.scrapCollected),
      gamesPlayed: Math.min(1000000, profile.gamesPlayed + 1),
      missionsCompleted: Math.min(10000, profile.missionsCompleted + newlyCompleted),
    };

    batch.update(doc(db, 'players', user.uid), {
      displayName: nextProfile.displayName,
      highestWave: nextProfile.highestWave,
      totalKills: nextProfile.totalKills,
      totalHeadshots: nextProfile.totalHeadshots,
      totalScrap: nextProfile.totalScrap,
      gamesPlayed: nextProfile.gamesPlayed,
      missionsCompleted: nextProfile.missionsCompleted,
      updatedAt: serverTimestamp(),
    });

    await batch.commit();
    return { profile: nextProfile, missions: updatedMissions };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, profilePath);
  }
}

export async function fetchPlayerMissions(uid: string): Promise<Record<string, MissionState>> {
  const path = `players/${uid}/missions`;
  try {
    const q = query(
      collection(db, 'players', uid, 'missions'),
      where('uid', '==', uid),
      limit(20),
    );
    const snap = await getDocs(q);
    const map: Record<string, MissionState> = {};
    snap.forEach((docSnap) => {
      const d = docSnap.data();
      map[docSnap.id] = {
        missionId: String(d.missionId || docSnap.id),
        progress: Number(d.progress || 0),
        target: Number(d.target || 1),
        completed: Boolean(d.completed),
        claimed: Boolean(d.claimed),
      };
    });
    return map;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function submitLeaderboardEntry(
  user: User,
  entry: {
    score: number;
    waveReached: number;
    kills: number;
    headshots: number;
    accuracy: number;
    mode: GameMode;
    difficulty: Difficulty;
    durationSec: number;
  },
): Promise<void> {
  const entryId = `run_${user.uid.slice(0, 12)}_${Date.now()}`;
  const path = `leaderboard/${entryId}`;
  try {
    await setDoc(doc(db, 'leaderboard', entryId), {
      uid: user.uid,
      playerName: sanitizeDisplayName(user.displayName),
      score: Math.max(0, Math.min(10000000, Math.round(entry.score))),
      waveReached: Math.max(1, Math.min(999, Math.round(entry.waveReached))),
      kills: Math.max(0, Math.min(100000, Math.round(entry.kills))),
      headshots: Math.max(0, Math.min(100000, Math.round(entry.headshots))),
      accuracy: Math.max(0, Math.min(100, Math.round(entry.accuracy))),
      mode: entry.mode,
      difficulty: entry.difficulty,
      durationSec: Math.max(0, Math.min(86400, Math.round(entry.durationSec))),
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function fetchLeaderboard(modeFilter: 'all' | GameMode): Promise<LeaderboardRecord[]> {
  const path = 'leaderboard';
  try {
    const constraints =
      modeFilter === 'all'
        ? [
            where('score', '>=', 0),
            where('waveReached', '>=', 1),
            orderBy('score', 'desc'),
            limit(30),
          ]
        : [
            where('mode', '==', modeFilter),
            where('score', '>=', 0),
            where('waveReached', '>=', 1),
            orderBy('score', 'desc'),
            limit(30),
          ];
    const q = query(collection(db, 'leaderboard'), ...constraints);
    const snap = await getDocs(q);
    const results: LeaderboardRecord[] = [];
    snap.forEach((d) => {
      const data = d.data();
      const ts = data.createdAt?.toMillis ? data.createdAt.toMillis() : Date.now();
      results.push({
        id: d.id,
        uid: String(data.uid),
        playerName: String(data.playerName || 'Survivor'),
        score: Number(data.score || 0),
        waveReached: Number(data.waveReached || 1),
        kills: Number(data.kills || 0),
        headshots: Number(data.headshots || 0),
        accuracy: Number(data.accuracy || 0),
        mode: (data.mode === 'coop' ? 'coop' : 'solo') as GameMode,
        difficulty: (data.difficulty || 'normal') as Difficulty,
        durationSec: Number(data.durationSec || 0),
        createdAtMs: ts,
      });
    });
    return results;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

function generateRoomCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = '';
  for (let i = 0; i < 6; i++) {
    out += chars[Math.floor(Math.random() * chars.length)];
  }
  return out;
}

export async function createMultiplayerRoom(
  user: User,
  roomName: string,
  difficulty: Difficulty,
  maxPlayers: number,
  weaponId: WeaponId,
): Promise<RoomRecord> {
  const code = generateRoomCode();
  const roomId = `room_${code}`;
  const cleanName = roomName.trim().slice(0, 40) || `Sector 9 Squad ${code}`;
  const clampedMax = Math.max(2, Math.min(4, Math.round(maxPlayers)));
  const hostName = sanitizeDisplayName(user.displayName);
  const path = `rooms/${roomId}`;

  try {
    const batch = writeBatch(db);
    const roomRef = doc(db, 'rooms', roomId);
    const memberRef = doc(db, 'rooms', roomId, 'members', user.uid);

    batch.set(roomRef, {
      code,
      name: cleanName,
      hostUid: user.uid,
      hostName,
      status: 'waiting',
      difficulty,
      maxPlayers: clampedMax,
      playerCount: 1,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    batch.set(memberRef, {
      uid: user.uid,
      displayName: hostName,
      ready: true,
      weaponId,
      joinedAt: serverTimestamp(),
    });

    await batch.commit();
    return {
      id: roomId,
      code,
      name: cleanName,
      hostUid: user.uid,
      hostName,
      status: 'waiting',
      difficulty,
      maxPlayers: clampedMax,
      playerCount: 1,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function findRoomByCode(code: string): Promise<RoomRecord | null> {
  const cleanCode = code.trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
  if (cleanCode.length !== 6) return null;
  const roomId = `room_${cleanCode}`;
  const path = `rooms/${roomId}`;
  try {
    const snap = await getDoc(doc(db, 'rooms', roomId));
    if (!snap.exists()) return null;
    const d = snap.data();
    return {
      id: snap.id,
      code: String(d.code),
      name: String(d.name),
      hostUid: String(d.hostUid),
      hostName: String(d.hostName),
      status: d.status,
      difficulty: d.difficulty,
      maxPlayers: Number(d.maxPlayers),
      playerCount: Number(d.playerCount),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function joinMultiplayerRoom(
  user: User,
  room: RoomRecord,
  weaponId: WeaponId,
): Promise<void> {
  const path = `rooms/${room.id}`;
  try {
    const memberRef = doc(db, 'rooms', room.id, 'members', user.uid);
    const existingMember = await getDoc(memberRef);
    if (existingMember.exists()) return;

    const batch = writeBatch(db);
    batch.set(memberRef, {
      uid: user.uid,
      displayName: sanitizeDisplayName(user.displayName),
      ready: false,
      weaponId,
      joinedAt: serverTimestamp(),
    });
    batch.update(doc(db, 'rooms', room.id), {
      playerCount: Math.min(room.maxPlayers, room.playerCount + 1),
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function leaveMultiplayerRoom(
  user: User,
  room: RoomRecord,
): Promise<void> {
  const path = `rooms/${room.id}`;
  try {
    if (room.hostUid === user.uid && room.playerCount <= 1) {
      await deleteDoc(doc(db, 'rooms', room.id, 'members', user.uid));
      await deleteDoc(doc(db, 'rooms', room.id));
      return;
    }
    const batch = writeBatch(db);
    batch.delete(doc(db, 'rooms', room.id, 'members', user.uid));
    batch.update(doc(db, 'rooms', room.id), {
      playerCount: Math.max(0, room.playerCount - 1),
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function setMemberReadyState(
  roomId: string,
  user: User,
  ready: boolean,
  weaponId: WeaponId,
): Promise<void> {
  const path = `rooms/${roomId}/members/${user.uid}`;
  try {
    await updateDoc(doc(db, 'rooms', roomId, 'members', user.uid), {
      displayName: sanitizeDisplayName(user.displayName),
      ready,
      weaponId,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function setRoomStatus(
  roomId: string,
  status: 'waiting' | 'playing' | 'finished',
): Promise<void> {
  const path = `rooms/${roomId}`;
  try {
    await updateDoc(doc(db, 'rooms', roomId), {
      status,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export function subscribeOpenRooms(
  onRooms: (rooms: RoomRecord[]) => void,
): Unsubscribe {
  const path = 'rooms';
  const q = query(
    collection(db, 'rooms'),
    where('status', 'in', ['waiting', 'playing']),
    where('maxPlayers', '>=', 2),
    limit(20),
  );
  return onSnapshot(
    q,
    (snap) => {
      const list: RoomRecord[] = [];
      snap.forEach((d) => {
        const data = d.data();
        list.push({
          id: d.id,
          code: String(data.code),
          name: String(data.name),
          hostUid: String(data.hostUid),
          hostName: String(data.hostName),
          status: data.status,
          difficulty: data.difficulty,
          maxPlayers: Number(data.maxPlayers),
          playerCount: Number(data.playerCount),
        });
      });
      onRooms(list);
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, path);
    },
  );
}

export function subscribeRoomDetails(
  roomId: string,
  onRoom: (room: RoomRecord | null) => void,
  onMembers: (members: RoomMemberRecord[]) => void,
): Unsubscribe {
  const roomPath = `rooms/${roomId}`;
  const membersPath = `rooms/${roomId}/members`;

  const unsubRoom = onSnapshot(
    doc(db, 'rooms', roomId),
    (snap) => {
      if (!snap.exists()) {
        onRoom(null);
        return;
      }
      const d = snap.data();
      onRoom({
        id: snap.id,
        code: String(d.code),
        name: String(d.name),
        hostUid: String(d.hostUid),
        hostName: String(d.hostName),
        status: d.status,
        difficulty: d.difficulty,
        maxPlayers: Number(d.maxPlayers),
        playerCount: Number(d.playerCount),
      });
    },
    (error) => {
      handleFirestoreError(error, OperationType.GET, roomPath);
    },
  );

  const mq = query(
    collection(db, 'rooms', roomId, 'members'),
    where('uid', '!=', ''),
    limit(8),
  );
  const unsubMembers = onSnapshot(
    mq,
    (snap) => {
      const members: RoomMemberRecord[] = [];
      snap.forEach((d) => {
        const m = d.data();
        members.push({
          uid: String(m.uid),
          displayName: String(m.displayName || 'Survivor'),
          ready: Boolean(m.ready),
          weaponId: (m.weaponId || 'pistol') as WeaponId,
        });
      });
      onMembers(members);
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, membersPath);
    },
  );

  return () => {
    unsubRoom();
    unsubMembers();
  };
}
