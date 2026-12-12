import type { MissionDef } from './types.ts';

export const MISSIONS: MissionDef[] = [
  {
    id: 'm_first_blood',
    title: 'Perimeter Sweep',
    description: 'Eliminate 25 infected threats inside Sector 9.',
    metric: 'kills',
    target: 25,
    scrapReward: 75,
  },
  {
    id: 'm_sharpshooter',
    title: 'Precision Protocol',
    description: 'Score 12 critical headshots across combat waves.',
    metric: 'headshots',
    target: 12,
    scrapReward: 100,
  },
  {
    id: 'm_wave_5',
    title: 'Hold the Line',
    description: 'Survive through Wave 5 without squad wipe.',
    metric: 'wave',
    target: 5,
    scrapReward: 150,
  },
  {
    id: 'm_scavenger',
    title: 'Salvage Operator',
    description: 'Collect 200 Scrap from infected drops and supply beacons.',
    metric: 'scrap',
    target: 200,
    scrapReward: 90,
  },
  {
    id: 'm_engineer',
    title: 'Automated Defense',
    description: 'Deploy 2 tactical Auto-Turrets during defense waves.',
    metric: 'turrets',
    target: 2,
    scrapReward: 120,
  },
  {
    id: 'm_untouchable',
    title: 'Iron Discipline',
    description: 'Clear an entire active wave without taking any damage.',
    metric: 'no_damage_wave',
    target: 1,
    scrapReward: 160,
  },
];
