import type { ArravGang } from '../../api/ai/quests/defs/shieldofarrav/config.js';
import type { WorldTile } from '../../adapter/ClientAdapter.js';

export type PartnerQuest = 'blackarmgang' | 'hero';
export const PARTNER_QUESTS: readonly PartnerQuest[] = ['blackarmgang', 'hero'];
const FRESH_MS = 15_000;

type QuestMap<T> = Partial<Record<PartnerQuest, T>>;
export interface PartnershipProgress {
    eligible: boolean;
    complete?: boolean;
    stage?: number;
    hasKey?: boolean;
    certificates?: number;
    certTarget?: number;
    candlesticks?: number;
    hasKeyring?: boolean;
    seeking?: boolean;
    stalledSession?: string;
}
export interface PartnershipSnapshot {
    name: string;
    world: string;
    tile?: WorldTile;
    gang: ArravGang | null;
    quests: QuestMap<PartnershipProgress>;
    activeQuest: string | null;
    available: boolean;
    tradeActive: boolean;
}
export interface PartnershipMember extends PartnershipSnapshot {
    session: string;
    startedAt: number;
    claims: QuestMap<string>;
    overrides: QuestMap<string>;
}

function normalize(name: string): string { return name.trim().toLowerCase().replace(/[_\s]+/g, ' '); }
function record(value: unknown): value is Record<string, unknown> { return typeof value === 'object' && value !== null; }

function member(value: unknown): value is PartnershipMember {
    if (!record(value) || typeof value.name !== 'string' || !normalize(value.name)
        || typeof value.session !== 'string' || !value.session || typeof value.world !== 'string'
        || typeof value.startedAt !== 'number' || !Number.isFinite(value.startedAt)
        || value.gang !== null && value.gang !== 'phoenix' && value.gang !== 'blackarm'
        || typeof value.available !== 'boolean' || typeof value.tradeActive !== 'boolean'
        || value.activeQuest !== null && typeof value.activeQuest !== 'string'
        || !record(value.quests) || !record(value.claims) || !record(value.overrides)) return false;
    const { quests, claims, overrides, tile } = value;
    if (tile !== undefined && (!record(tile) || ![tile.x, tile.z, tile.level].every(Number.isInteger))) return false;
    return PARTNER_QUESTS.every(quest => {
        const progress = quests[quest];
        return (progress === undefined || record(progress) && typeof progress.eligible === 'boolean'
            && (progress.stage === undefined || typeof progress.stage === 'number' && Number.isFinite(progress.stage))
            && (progress.stalledSession === undefined || typeof progress.stalledSession === 'string')
            && (progress.seeking === undefined || typeof progress.seeking === 'boolean')
            && (progress.hasKeyring === undefined || typeof progress.hasKeyring === 'boolean')
            && (progress.candlesticks === undefined || typeof progress.candlesticks === 'number' && Number.isSafeInteger(progress.candlesticks) && progress.candlesticks >= 0)
            && (progress.certificates === undefined || typeof progress.certificates === 'number' && Number.isSafeInteger(progress.certificates) && progress.certificates >= 0)
            && (progress.certTarget === undefined || typeof progress.certTarget === 'number' && Number.isSafeInteger(progress.certTarget) && progress.certTarget > 0)
            && (progress.hasKey === undefined || typeof progress.hasKey === 'boolean')
            && (progress.complete === undefined || typeof progress.complete === 'boolean'))
            && (claims[quest] === undefined || typeof claims[quest] === 'string')
            && (overrides[quest] === undefined || typeof overrides[quest] === 'string');
    });
}

function needsPartner(peer: PartnershipMember, quest: PartnerQuest): boolean {
    const stage = peer.quests[quest]?.stage;
    if (stage === undefined) return true;
    return quest === 'hero' ? stage !== 6 && stage < 13 : stage < 30;
}

function eligible(peer: PartnershipMember, quest: PartnerQuest): boolean {
    const progress = peer.quests[quest];
    return needsPartner(peer, quest) && ((peer.activeQuest === quest && !!progress?.eligible)
        || (peer.activeQuest === null && !!progress?.seeking && progress.stage !== undefined));
}

function heroPhaseMatches(a: PartnershipMember, b: PartnershipMember, allowReplacement = false): boolean {
    const phoenix = (a.gang === 'phoenix' ? a : b).quests.hero;
    const black = (a.gang === 'blackarm' ? a : b).quests.hero;
    if (phoenix?.stage === undefined || black?.stage === undefined) return true;
    if (phoenix.stage === 5 && phoenix.candlesticks) return false;
    if (black.stage === 12 && black.candlesticks === 1) return false;
    if (phoenix.stage === 5) return black.stage === 12 || (black.stage === 11 && !!black.hasKeyring);
    if (black.stage === 12) return allowReplacement && phoenix.stage === 4 && !phoenix.candlesticks && (black.candlesticks ?? 0) >= 2;
    return !black.hasKeyring;
}

function rivals(a: PartnershipMember, b: PartnershipMember, quest: PartnerQuest): boolean {
    return a.session !== b.session && normalize(a.name) !== normalize(b.name)
        && a.quests[quest]?.stalledSession !== b.session && b.quests[quest]?.stalledSession !== a.session
        && a.available && b.available && !!a.world && a.world === b.world
        && a.gang !== null && b.gang !== null && a.gang !== b.gang
        && (!a.overrides[quest] || normalize(a.overrides[quest]) === normalize(b.name))
        && (!b.overrides[quest] || normalize(b.overrides[quest]) === normalize(a.name));
}

function compatible(a: PartnershipMember, b: PartnershipMember, quest: PartnerQuest, allowReplacement = false): boolean {
    if (!eligible(a, quest) || !eligible(b, quest) || !rivals(a, b, quest)) return false;
    if (a.claims[quest] === b.session && b.claims[quest] === a.session) return true;
    return !a.tradeActive && !b.tradeActive && (quest !== 'hero' || heroPhaseMatches(a, b, allowReplacement));
}

export class PartnerCoordinator {
    private peers = new Map<string, { value: PartnershipMember; seen: number }>();
    private desktopPeers = new Set<string>();
    private self: PartnershipMember | null = null;
    private partners: QuestMap<string> = {};
    private readonly overrides: QuestMap<string>;
    private readonly cooldown: QuestMap<{ session: string; until: number }> = {};
    /** Names seen to have completed Shield of Arrav; a completed quest stays completed, so they outlive the peer's heartbeat. */
    private readonly arravDone = new Set<string>();

    constructor(readonly session: string, overrides: QuestMap<string> = {}, private readonly startedAt = Date.now()) {
        this.overrides = Object.fromEntries(Object.entries(overrides).map(([key, value]) => [key, value.trim()]));
    }

    reserveArrav(partner: string): void { this.overrides.blackarmgang = partner; }

    waitingArravRival(previous: string, now: number): string | null {
        const self = this.self;
        if (!self?.available || self.activeQuest !== 'blackarmgang') return null;
        const free = { ...self, overrides: { ...self.overrides, blackarmgang: '' } };
        const roster = this.roster(now);
        return roster.find(peer => {
            const progress = peer.quests.blackarmgang;
            return eligible(peer, 'blackarmgang') && progress?.certificates === 0
                && (peer.gang === 'phoenix' ? progress.stage === 9 : progress.stage === 22 || progress.stage === 23)
                && normalize(peer.name) !== normalize(previous) && !peer.tradeActive && !peer.claims.blackarmgang
                && !roster.some(other => other.claims.blackarmgang === peer.session)
                && rivals(free, peer, 'blackarmgang');
        })?.name ?? null;
    }

    seek(quest: PartnerQuest, now: number, stalled = false): boolean {
        const self = this.self;
        if (!self?.available || self.tradeActive || !needsPartner(self, quest)) return false;
        const peer = this.peer(quest, now);
        if (peer && (!stalled || peer.tradeActive)) return false;
        if (peer) {
            this.cooldown[quest] = { session: peer.session, until: now + 60_000 };
            const progress = self.quests[quest];
            if (progress) progress.stalledSession = peer.session;
        }
        delete this.overrides[quest];
        delete self.overrides[quest];
        delete self.claims[quest];
        return true;
    }

    receive(value: unknown, now: number): void {
        if (!member(value) || value.session === this.session) return;
        this.desktopPeers.delete(value.session);
        this.peers.set(value.session, { value: structuredClone(value), seen: now });
        if (value.quests.blackarmgang?.complete) this.arravDone.add(normalize(value.name));
    }

    receiveDesktop(rows: { message: unknown; seen: number }[], now: number): void {
        for (const id of this.desktopPeers) this.peers.delete(id);
        this.desktopPeers.clear();
        for (const { message, seen } of rows) {
            if (!member(message) || message.session === this.session || !Number.isFinite(seen) || seen > now || now - seen > FRESH_MS) continue;
            if ((this.peers.get(message.session)?.seen ?? -Infinity) >= seen) continue;
            this.peers.set(message.session, { value: message, seen });
            if (message.quests.blackarmgang?.complete) this.arravDone.add(normalize(message.name));
            this.desktopPeers.add(message.session);
        }
    }

    // Why: a finished account comes to no Shield of Arrav handoff again, so waiting for the one named in the settings ends in three parks and a given-up quest, with a banked certificate unused.
    // Why: a Heroes' Quest counterpart keeps its name, as a finished one can still open its gang's doors.

    /** Whether the partner named in the settings is known to have completed the quest. */
    namedPartnerDone(quest: PartnerQuest): boolean {
        return quest === 'blackarmgang' && this.arravDone.has(normalize(this.overrides[quest] ?? ''));
    }

    /** The partner named in the settings, for as long as it can still take part. */
    private named(quest: PartnerQuest): string { return this.namedPartnerDone(quest) ? '' : this.overrides[quest] ?? ''; }

    update(snapshot: PartnershipSnapshot, now: number): PartnershipMember {
        const previous = this.self;
        const self: PartnershipMember = { ...structuredClone(snapshot), session: this.session, startedAt: this.startedAt,
            claims: { ...previous?.claims }, overrides: Object.fromEntries(PARTNER_QUESTS.map(quest => [quest, this.named(quest)])) };
        this.self = self;
        for (const [session, peer] of this.peers) if (now - peer.seen > FRESH_MS) this.peers.delete(session);
        const roster = this.roster(now);
        for (const quest of PARTNER_QUESTS) {
            if (self.tradeActive && self.activeQuest === quest && previous?.world === self.world && this.partners[quest]) continue;
            const cooldown = this.cooldown[quest];
            const progress = self.quests[quest];
            if (cooldown && cooldown.until <= now) delete this.cooldown[quest];
            else if (cooldown && progress) progress.stalledSession = cooldown.session;
            const reserved = self.overrides[quest];
            if (quest === 'blackarmgang' && reserved && self.available && self.activeQuest === quest && !self.tradeActive
                && progress?.certificates === 0 && needsPartner(self, quest)) {
                const partner = roster.find(peer => peer.world === self.world && normalize(peer.name) === normalize(reserved));
                if (partner?.available && !partner.tradeActive && !needsPartner(partner, quest)) {
                    delete this.overrides[quest];
                    delete self.overrides[quest];
                    delete self.claims[quest];
                }
            }
            const claims = this.match(roster, quest);
            const claim = claims.get(this.session);
            if (claim) self.claims[quest] = claim;
            else delete self.claims[quest];
            const peer = this.peer(quest, now);
            this.partners[quest] = this.named(quest) || peer?.name || '';
        }
        return structuredClone(self);
    }

    partner(quest: PartnerQuest): string { return this.named(quest) || this.partners[quest] || ''; }

    invited(quest: PartnerQuest, now: number): boolean {
        const self = this.self;
        if (!self || self.tradeActive || !needsPartner(self, quest)) return false;
        return this.roster(now).some(peer => !peer.tradeActive && eligible(peer, quest)
            && (quest !== 'hero' || heroPhaseMatches(self, peer) || this.peer(quest, now)?.session === peer.session)
            && (!peer.claims[quest] || peer.claims[quest] === self.session) && rivals(self, peer, quest));
    }

    peer(quest: PartnerQuest, now: number): PartnershipMember | null {
        const self = this.self;
        if (!self) return null;
        const other = this.roster(now).find(peer => peer.session === self.claims[quest]);
        return other && compatible(self, other, quest) && other.claims[quest] === self.session ? other : null;
    }

    partnerActivity(quest: PartnerQuest, now: number): string | null {
        const name = normalize(this.partner(quest));
        if (!name) return null;
        return this.roster(now).find(peer => peer.available && peer.world === this.self?.world
            && normalize(peer.name) === name && peer.session !== this.session)?.activeQuest ?? null;
    }

    hasLivePartner(quest: PartnerQuest, now: number): boolean { return this.peer(quest, now) !== null; }

    private roster(now: number): PartnershipMember[] {
        const self = this.self;
        if (!self) return [];
        const peers = [self, ...[...this.peers.values()].filter(peer => now - peer.seen <= FRESH_MS).map(peer => peer.value)]
            .sort((a, b) => b.startedAt - a.startedAt || a.session.localeCompare(b.session));
        const names = new Set<string>();
        return peers.filter(peer => {
            const key = `${peer.world}:${normalize(peer.name)}`;
            if (names.has(key)) return false;
            names.add(key);
            return true;
        }).sort((a, b) => normalize(a.name).localeCompare(normalize(b.name)) || a.session.localeCompare(b.session));
    }

    private match(roster: PartnershipMember[], quest: PartnerQuest): Map<string, string> {
        const matches = new Map<string, string>();
        const pair = (a: PartnershipMember, b: PartnershipMember): void => {
            matches.set(a.session, b.session);
            matches.set(b.session, a.session);
        };
        for (const a of roster) {
            const b = roster.find(peer => peer.session === a.claims[quest]);
            if (b && b.claims[quest] === a.session && compatible(a, b, quest)) pair(a, b);
        }
        for (const a of roster) {
            if (matches.has(a.session)) continue;
            const b = roster.find(peer => !matches.has(peer.session) && compatible(a, peer, quest)
                && (a.claims[quest] === peer.session || peer.claims[quest] === a.session));
            if (b) pair(a, b);
        }
        for (const a of roster) {
            if (matches.has(a.session)) continue;
            const b = roster.find(peer => !matches.has(peer.session) && compatible(a, peer, quest));
            if (b) pair(a, b);
        }
        if (quest === 'hero') {
            for (const a of roster) {
                if (matches.has(a.session)) continue;
                const b = roster.find(peer => !matches.has(peer.session) && compatible(a, peer, quest, true));
                if (b) pair(a, b);
            }
        }
        return matches;
    }
}
