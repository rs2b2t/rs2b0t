import { TRIP_COINS } from '../BrimhavenAgility/BrimhavenAgilityLogic.js';
import { BARCRAWL_CARD, BARCRAWL_GP, GUARD_TILE } from '../../api/ai/quests/barcrawl/BarcrawlLogic.js';
import { xpAtLevel } from '../../paint/levelProgress.js';
import { OUTPOST_MIN_AGILITY } from '../BarbarianAgility/BarbarianAgilityLogic.js';
import { RIDGE_APPROACH, RIDGE_MIN_AGILITY } from '../WildyAgility/WildyAgilityLogic.js';
import { foodFor } from './combat.js';
import { crowdBlocked } from './crowding.js';
import { stockOf, type ActivityPlan, type LevelerSnapshot, type Requirement, type SessionMemory } from './types.js';

// Why: the tour takes about 17 minutes, which the outpost course earns back on the Gnome one within some 5,000 xp; twice that leaves room for a slow one.
/** Xp still to train from which the barcrawl is worth doing for its course. */
const BARCRAWL_WORTH_XP = 10_000;

const COURSE_REST = 60 * 60_000;

interface Course {
    id: string;
    level: number;
    /** Whether the character may enter, its level aside. */
    open(s: LevelerSnapshot): boolean;
    plan(s: LevelerSnapshot, food: string): Pick<ActivityPlan, 'script' | 'settings' | 'needs' | 'travel' | 'wilderness'>;
}

const meals = (item: string, carry: number): Requirement => ({ item, count: 24, carry });

// Why: a character whose gate is not known to be open may still have all ten bars ahead of it, boats included.
const outpostCoins = (s: LevelerSnapshot): number => s.barcrawlDone ? 200 : BARCRAWL_GP * 2;

const GNOME: Course = {
    id: 'gnome-course',
    level: 1,
    open: () => true,
    plan: (_, food) => ({ script: 'GnomeCourse', settings: {}, needs: [meals(food, 12)] })
};

/** Best xp an hour first: about 45,000, 13,000, 11,000 and 7,000 with their bank trips. */
const COURSES: readonly Course[] = [
    {
        id: 'wilderness-course',
        level: RIDGE_MIN_AGILITY,
        open: s => s.wilderness,
        plan: (_, food) => ({
            script: 'WildyAgility', settings: { food, foodWithdraw: 24, minFood: 1, loadout: '' },
            needs: [meals(food, 24)], travel: RIDGE_APPROACH, wilderness: true
        })
    },
    {
        id: 'edgeville-monkey-bars',
        level: 15,
        open: s => s.wilderness,
        plan: (_, food) => ({
            script: 'EdgevilleMonkeyBars', settings: { food, foodAmount: 12, minFood: 1, restockMode: 'Dungeon ladder (out of food)', loadout: '' },
            needs: [meals(food, 12)], wilderness: true
        })
    },
    {
        id: 'barbarian-course',
        level: OUTPOST_MIN_AGILITY,
        open: s => stockOf(s, 'Coins') >= outpostCoins(s)
            && (!!s.barcrawlDone || xpAtLevel(s.target) - xpAtLevel(Math.max(OUTPOST_MIN_AGILITY, s.levels.agility)) >= BARCRAWL_WORTH_XP),
        plan: (s, food) => ({
            script: 'BarbarianAgility', settings: { food, foodWithdraw: 20, loadout: '' }, travel: GUARD_TILE,
            needs: [meals(food, 20), { item: 'Coins', count: outpostCoins(s), carry: outpostCoins(s) },
                // Why: the guard does not replace a card that is in the bank.
                ...(!s.barcrawlDone && stockOf(s, BARCRAWL_CARD) > 0 ? [{ item: BARCRAWL_CARD, count: 1, carry: 1 }] : [])]
        })
    },
    {
        id: 'brimhaven-agility',
        level: 15,
        open: () => true,
        plan: (_, food) => ({
            script: 'BrimhavenAgility', settings: { foodWithdraw: 12, loadout: '' },
            needs: [meals(food, 12), { item: 'Coins', count: TRIP_COINS, carry: TRIP_COINS }]
        })
    },
    GNOME
];

/** Ids of the courses that are left alone after failing. The Gnome course is what they fall back to, so it never is. */
export const RESTING_COURSES: ReadonlySet<string> = new Set(COURSES.filter(course => course !== GNOME && course.id !== 'brimhaven-agility').map(course => course.id));

/** The best course the character may enter, trained until a better one is due. */
export function agilityPlan(s: LevelerSnapshot, objective: string, memory: SessionMemory): ActivityPlan {
    const level = s.levels.agility;
    const food = foodFor(s);
    const draw = (course: Course): ActivityPlan => ({ id: course.id, label: course.id.replaceAll('-', ' '), objective, food, ...course.plan(s, food) });
    const ready = (course: Course): boolean => level >= course.level && !(memory.cooldowns[course.id] > s.now) && !crowdBlocked(draw(course), memory, s.now);

    const open = COURSES.filter(course => course.open(s));
    const chosen = open.find(course => course === GNOME || (course.id === 'brimhaven-agility' && level >= 15) || ready(course))!;
    // Why: a better course that only rests is looked at again on every level.
    const next = Math.min(...open.slice(0, open.indexOf(chosen)).map(course => Math.max(course.level, level + 1)));
    return next < s.target ? { ...draw(chosen), prerequisiteLevels: { agility: next } } : draw(chosen);
}

// Why: an hour outlasts a crowd or a bad spell of lag; a course that fails again after it, or that killed the character, would only cost more.
/** Leaves a failing course alone, for an hour at first and then for the session. False for a plan that is no such course. */
export function restCourse(plan: ActivityPlan, memory: SessionMemory, now: number, forGood = plan.id in memory.cooldowns): boolean {
    if (!RESTING_COURSES.has(plan.id)) return false;
    memory.cooldowns[plan.id] = forGood ? Infinity : now + COURSE_REST;
    return true;
}
