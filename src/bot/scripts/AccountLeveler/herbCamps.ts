import camps from './herbCamps.json';
import type { CombatCamp } from './combat.js';

export const herbCamps: readonly CombatCamp[] = camps.map(camp => ({ ...camp, herbs: true }));
