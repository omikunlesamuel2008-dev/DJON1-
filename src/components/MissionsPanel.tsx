import React from 'react';
import type { User } from 'firebase/auth';
import { CheckCircle2, LogIn, Target } from 'lucide-react';
import { MISSIONS } from '../shared/missions.ts';
import type { MissionState } from '../shared/types.ts';

interface MissionsPanelProps {
  user: User | null;
  missionProgress: Record<string, MissionState>;
  onSignIn: () => void;
}

export const MissionsPanel: React.FC<MissionsPanelProps> = ({
  user,
  missionProgress,
  onSignIn,
}) => {
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="font-display text-2xl font-bold text-slate-100">
            Field Contracts & Missions
          </h2>
          <p className="text-sm text-slate-400">
            Complete tactical objectives during Solo or Co-op deployments to track career progression.
          </p>
        </div>
        {!user && (
          <button
            type="button"
            onClick={onSignIn}
            className="px-4 py-2 bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-semibold rounded-lg inline-flex items-center gap-2 transition-colors whitespace-nowrap"
          >
            <LogIn className="w-4 h-4" />
            <span>Sign in to Sync Progress</span>
          </button>
        )}
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {MISSIONS.map((m) => {
          const st = missionProgress[m.id];
          const progress = st ? st.progress : 0;
          const pct = Math.min(100, Math.round((progress / m.target) * 100));
          const completed = st?.completed ?? false;

          return (
            <div
              key={m.id}
              className="bg-slate-900 border border-slate-800 rounded-xl p-5 flex flex-col justify-between gap-4"
            >
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-display text-base font-bold text-slate-100">
                    {m.title}
                  </span>
                  {completed ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                  ) : (
                    <Target className="w-4 h-4 text-amber-400 shrink-0" />
                  )}
                </div>
                <p className="text-xs text-slate-400 leading-relaxed">{m.description}</p>
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className={completed ? 'text-emerald-400 font-semibold' : 'text-slate-300'}>
                    {completed ? 'Completed' : 'In Progress'}
                  </span>
                  <span className="font-mono-tabular text-slate-300">
                    {progress} / {m.target} · +{m.scrapReward} Scrap
                  </span>
                </div>
                <div className="h-1.5 bg-slate-800 rounded overflow-hidden">
                  <div
                    className={`h-full ${completed ? 'bg-emerald-500' : 'bg-amber-500'}`}
                    style={{ width: `${pct}%` }}
                  />
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
