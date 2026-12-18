import type { SettingsSchema } from '../../runtime/Settings.js';
import JiveDemons, { SETTINGS as demons } from './JiveDemons.js';

const shared = [
    'bow', 'rangeStyle', 'ammo', 'ammoWithdraw', 'staff', 'spell', 'runesWithdraw', 'loadout',
    'foodWithdraw', 'panicHp', 'retreatHp', 'healTo', 'teleStock'
];

export const SETTINGS: SettingsSchema = {
    combatStyle: { ...demons.combatStyle!, help: 'Attack through the north side of the cage with a bow or an autocast spell.' },
    ...Object.fromEntries(shared.map(key => [key, demons[key]!])),
    runeBuffer: { ...demons.runeBuffer!, help: 'Extra runes per type to carry on each trip.' },
    leaveVia: { ...demons.leaveVia!, optionLabels: { teleport: 'Watchtower teleport', walk: 'Walk out of the Enclave' }, help: 'Walk to Yanille bank if the teleport is unavailable.' },
    logDetail: { ...demons.logDetail!, help: 'Verbose shows safespot and targeting details.' }
};

export default class CagedGreaterDemons extends JiveDemons {
    protected override readonly caged = true;
}
