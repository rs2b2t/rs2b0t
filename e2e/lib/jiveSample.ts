import type { Page } from 'playwright-core';
import type { KbdDose } from '../jivekbd-dose-trace.js';

export interface Point { x: number; z: number; level: number }
export interface Box { minX: number; maxX: number; minZ: number; maxZ: number; level: number }

export function inBox(t: Point | null, b: Box): boolean {
    return t !== null && t.level === b.level && t.x >= b.minX && t.x <= b.maxX && t.z >= b.minZ && t.z <= b.maxZ;
}

export function samePoint(a: Point | null, b: Point): boolean {
    return a !== null && a.x === b.x && a.z === b.z && a.level === b.level;
}

interface Probe { food: string; law: string; target: string }
interface KeyProbe extends Probe { dustyId: number; jailKeyId: number }
export interface DemonProbe extends KeyProbe { blue: string }
export interface DragonProbe extends KeyProbe {
    baby: string | null;
    filler: string | null;
    superanti: readonly (readonly [number, number])[];
    casketId: number;
    wizard: string | null;
}
export interface KbdProbe extends Probe { doses: string[]; poison: string }

interface Npc {
    name: string | null;
    id: number;
    index: number;
    distance(): number;
    targetsMe(): boolean;
    health: number;
    totalHealth: number;
}

export interface CombatApi {
    __jiveKbdDoseTrace?: { events: KbdDose[] };
    __rs2b0t: {
        Bank: { isOpen(): boolean };
        Equipment: { items(): { name: string | null }[]; contains(name: string): boolean; equip(name: string): Promise<boolean> };
        Game: { tile(): Point | null };
        Inventory: { count(name: string): number; countById(id: number): number };
        Npcs: { all(): Npc[] };
        Players: { query(): { results(): { distance(): number }[] } };
        Skills: { effective(name: string): number; level(name: string): number; xp(name: string): number };
        reader: { chat(n: number): { text: string }[] };
    };
    rs2b0t: {
        host: { tickCount: number };
        runner: { state: string; bot: Record<string, unknown> | null; ctx: { log: { time: number; level: string; msg: string }[]; watchdogHold?: string | null } | null };
    };
}

type CombatProbe = DemonProbe | DragonProbe | KbdProbe;

export function readCombat(p: CombatProbe, g: CombatApi = globalThis as typeof globalThis & CombatApi) {
    const a = g.__rs2b0t;
    const { bot, ctx, state } = g.rs2b0t.runner;
    const num = (key: string): number => Number(bot?.[key] ?? 0);
    const npcs = a.Npcs.all();
    const targets = npcs.filter(n => n.name === p.target);
    const common = {
        at: Date.now(),
        tick: g.rs2b0t.host.tickCount,
        tile: a.Game.tile(),
        hp: a.Skills.effective('hitpoints'),
        maxHp: a.Skills.level('hitpoints'),
        runner: state,
        status: String(bot?.status ?? ''),
        parked: bot?.parked === true,
        parkReason: String(bot?.parkReason ?? ''),
        died: bot?.died === true,
        kills: num('killsTotal'),
        trips: num('bankTrips'),
        looted: num('looted'),
        spotIdx: num('safespotIdx'),
        bankOpen: a.Bank.isOpen(),
        food: a.Inventory.count(p.food),
        law: a.Inventory.count(p.law),
        worn: a.Equipment.items().map(i => i.name ?? '?'),
        logs: (ctx?.log ?? []).slice(-500).map(({ time, level, msg }) => ({ time, level, msg }))
    };
    if ('doses' in p) {
        const poison = new RegExp(p.poison, 'i');
        return {
            ...common,
            dosesDrunk: num('dosesDrunk'),
            confirmedDoses: g.__jiveKbdDoseTrace?.events ?? [],
            doses: p.doses.reduce((n, name) => n + a.Inventory.count(name), 0),
            dragons: targets.length,
            dragonDist: targets.length === 0 ? -1 : Math.min(...targets.map(d => d.distance())),
            dragonHealth: targets[0]?.health ?? -1,
            dragonTotal: targets[0]?.totalHealth ?? -1,
            magicXp: a.Skills.xp('magic'),
            players: a.Players.query().results().filter(pl => pl.distance() > 0 && pl.distance() <= 15).length,
            poisonChat: a.reader.chat(40).filter(l => poison.test(l.text)).length
        };
    }

    const dungeon = {
        ...common,
        keyState: String(bot?.keyState ?? ''),
        dusty: a.Inventory.countById(p.dustyId),
        jailKey: a.Inventory.countById(p.jailKeyId),
        adults: targets.length
    };
    const named = (name: string | null) => name === null ? [] : npcs.filter(n => n.name === name);
    const facing = (name: string | null) => named(name).map(n => ({ index: n.index, dist: n.distance(), aims: n.targetsMe() }));
    if ('blue' in p) {
        const hold = ctx?.watchdogHold;
        return {
            ...dungeon,
            randomEvent: hold?.startsWith('random event:') ? hold : null,
            nonTargetAttackers: npcs.filter(n => n.name !== p.target && n.targetsMe())
                .map(n => ({ id: n.id, index: n.index, name: n.name, distance: n.distance() })),
            blues: facing(p.blue)
        };
    }
    const nearby = (name: string | null) => {
        const matches = named(name);
        return { count: matches.length, near: matches.length === 0 ? -1 : Math.min(...matches.map(n => n.distance())) };
    };
    return {
        ...dungeon,
        cluesSolved: num('cluesSolved'),
        clueStatus: String((bot?.solveClue as { clueStatus?(): string } | undefined)?.clueStatus?.() ?? ''),
        superanti: p.superanti.reduce((sum, [id, doses]) => sum + a.Inventory.countById(id) * doses, 0),
        wizards: nearby(p.wizard),
        casket: p.casketId === 0 ? 0 : a.Inventory.countById(p.casketId),
        scrolls: a.Inventory.count('Clue scroll'),
        filler: nearby(p.filler),
        babies: facing(p.baby)
    };
}

export type CombatSample = ReturnType<typeof readCombat>;
export type DemonSample = Extract<CombatSample, { blues: unknown }>;
export type DragonSample = Extract<CombatSample, { babies: unknown }>;
export type KbdSample = Extract<CombatSample, { dragons: number }>;

export function sample(page: Page, probe: DemonProbe): Promise<DemonSample>;
export function sample(page: Page, probe: DragonProbe): Promise<DragonSample>;
export function sample(page: Page, probe: KbdProbe): Promise<KbdSample>;
export function sample(page: Page, probe: CombatProbe): Promise<CombatSample> {
    return page.evaluate(readCombat, probe);
}
