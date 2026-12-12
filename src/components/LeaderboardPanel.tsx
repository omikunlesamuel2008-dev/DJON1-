import React, { useEffect, useState } from 'react';
import type { User } from 'firebase/auth';
import { LogIn, RefreshCw, Trophy } from 'lucide-react';
import { fetchLeaderboard } from '../firebase/service.ts';
import type { GameMode, LeaderboardRecord } from '../shared/types.ts';

interface LeaderboardPanelProps {
  user: User | null;
  onSignIn: () => void;
}

export const LeaderboardPanel: React.FC<LeaderboardPanelProps> = ({ user, onSignIn }) => {
  const [filter, setFilter] = useState<'all' | GameMode>('all');
  const [entries, setEntries] = useState<LeaderboardRecord[]>([]);
  const [loading, setLoading] = useState(false);

  const load = async (modeFilter: 'all' | GameMode) => {
    if (!user) return;
    setLoading(true);
    try {
      const list = await fetchLeaderboard(modeFilter);
      setEntries(list);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (user) {
      void load(filter);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user, filter]);

  if (!user) {
    return (
      <div className="bg-slate-900 border border-slate-800 rounded-xl p-8 max-w-xl mx-auto text-center space-y-4">
        <Trophy className="w-10 h-10 text-amber-400 mx-auto" />
        <h2 className="font-display text-2xl font-bold text-slate-100">
          Global Survival Leaderboard
        </h2>
        <p className="text-sm text-slate-300 leading-relaxed">
          Sign in with Google to view top Sector 9 operators worldwide and record your verified wave runs.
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

  return (
    <div className="bg-slate-900 border border-slate-800 rounded-xl p-6 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="font-display text-2xl font-bold text-slate-100">
            Global Leaderboards
          </h2>
          <p className="text-xs text-slate-400">
            Top verified runs ranked by combat score across Solo and Co-op deployments.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <div className="flex items-center gap-1 p-1 bg-slate-950 border border-slate-800 rounded-lg">
            {(['all', 'solo', 'coop'] as const).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setFilter(m)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  filter === m
                    ? 'bg-amber-500 text-slate-950 font-semibold'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                {m === 'all' ? 'All Runs' : m === 'solo' ? 'Solo' : 'Co-op'}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={() => load(filter)}
            disabled={loading}
            className="p-2 bg-slate-950 hover:bg-slate-800 border border-slate-800 rounded-lg text-slate-300 transition-colors"
            title="Refresh Leaderboard"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="border-b border-slate-800 text-xs text-slate-400">
              <th className="py-2.5 px-3 font-medium">Rank</th>
              <th className="py-2.5 px-3 font-medium">Operator</th>
              <th className="py-2.5 px-3 font-medium">Mode</th>
              <th className="py-2.5 px-3 font-medium">Difficulty</th>
              <th className="py-2.5 px-3 font-medium text-right">Wave</th>
              <th className="py-2.5 px-3 font-medium text-right">Kills</th>
              <th className="py-2.5 px-3 font-medium text-right">Accuracy</th>
              <th className="py-2.5 px-3 font-medium text-right">Score</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800/70 text-sm">
            {loading ? (
              <tr>
                <td colSpan={8} className="py-8 text-center text-slate-400 text-xs">
                  Loading global standings...
                </td>
              </tr>
            ) : entries.length === 0 ? (
              <tr>
                <td colSpan={8} className="py-8 text-center text-slate-400 text-xs">
                  No runs recorded yet for this filter. Complete a deployment to claim first place.
                </td>
              </tr>
            ) : (
              entries.map((row, idx) => (
                <tr
                  key={row.id}
                  className={row.uid === user.uid ? 'bg-amber-500/5' : 'hover:bg-slate-950/50'}
                >
                  <td className="py-3 px-3 font-mono-tabular text-xs font-bold text-amber-400">
                    #{idx + 1}
                  </td>
                  <td className="py-3 px-3 font-medium text-slate-100">
                    {row.playerName}
                    {row.uid === user.uid && (
                      <span className="ml-2 text-xs text-amber-400 font-normal">(You)</span>
                    )}
                  </td>
                  <td className="py-3 px-3 text-xs text-slate-300 uppercase">{row.mode}</td>
                  <td className="py-3 px-3 text-xs text-slate-400 capitalize">{row.difficulty}</td>
                  <td className="py-3 px-3 text-right font-mono-tabular text-slate-200">
                    {row.waveReached}
                  </td>
                  <td className="py-3 px-3 text-right font-mono-tabular text-slate-200">
                    {row.kills}
                  </td>
                  <td className="py-3 px-3 text-right font-mono-tabular text-slate-300">
                    {row.accuracy}%
                  </td>
                  <td className="py-3 px-3 text-right font-mono-tabular font-bold text-amber-400">
                    {row.score.toLocaleString()}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
};
