import { ArravConfig, type ArravGang } from '../../api/ai/quests/defs/shieldofarrav/config.js';
import { ArravHandoffState, type ArravHandoff } from '../../api/ai/quests/defs/shieldofarrav/partner.js';
import { resetHeroHandoffState } from '../../api/ai/quests/defs/heroquest/partner.js';
import { journalGang } from '../../api/ai/quests/defs/heroquest/journal.js';
import { HeroConfig } from '../../api/ai/quests/defs/heroquest/config.js';
import { desktopStorage, type DesktopStorage } from '../../runtime/desktopStorage.js';
import { PARTNER_QUESTS, PartnerCoordinator, type PartnerQuest, type PartnershipMember, type PartnershipSnapshot } from './partnerships.js';

export interface PartnershipChannel {
    onmessage: ((event: MessageEvent<unknown>) => void) | null;
    postMessage(message: unknown): void;
    close(): void;
}
interface PartnershipOptions {
    arravPartner?: string;
    heroPartner?: string;
    read: () => PartnershipSnapshot;
    log?: (message: string) => void;
}
interface PartnershipDependencies {
    exchange?: (message: PartnershipMember | null) => Promise<{ message: unknown; seen: number }[]>;
    channelFactory?: () => PartnershipChannel | null;
    now?: () => number;
    store?: Pick<DesktopStorage, 'getItem' | 'setItem' | 'removeItem'>;
}

function normalize(name: string): string { return name.trim().toLowerCase().replace(/[_\s]+/g, ' '); }

export function establishedQuestGang(id: string, stage: number | undefined): ArravGang | null {
    if (stage === undefined) return null;
    if (id === 'blackarmgang') {
        if (stage >= 8 && stage <= 9) return 'phoenix';
        if (stage >= 21 && stage <= 23) return 'blackarm';
    }
    if (id === 'hero') return journalGang(stage);
    return null;
}

export class QuestPartnerships {
    private readonly coordinator: PartnerCoordinator;
    private readonly now: () => number;
    private readonly channelFactory: () => PartnershipChannel | null;
    private readonly exchange: PartnershipDependencies['exchange'];
    private readonly store: PartnershipDependencies['store'];
    private arravKey = '';
    private savedArrav = false;
    private pendingCertificate = false;
    private assisting?: { partner: string; halvesGiven: number; gaveCert: boolean; expires: number };
    private nextExchange = 0;
    private publishing = false;
    private exchangeId = 0;
    private channel: PartnershipChannel | null = null;
    private timer: ReturnType<typeof setInterval> | null = null;
    private started = false;
    private paused = false;
    private paired: Partial<Record<PartnerQuest, string>> = {};
    private last: Partial<Record<PartnerQuest, string>> = {};

    constructor(private readonly options: PartnershipOptions, dependencies: PartnershipDependencies = {}) {
        this.now = dependencies.now ?? Date.now;
        this.store = dependencies.store ?? desktopStorage ?? globalThis.localStorage;
        this.exchange = dependencies.exchange ?? desktopStorage?.exchangeQuestPeers;
        this.channelFactory = dependencies.channelFactory ?? (() => typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel('rs2b0t:quest-partners:v1'));
        this.coordinator = new PartnerCoordinator(crypto.randomUUID(), {
            blackarmgang: options.arravPartner ?? '', hero: options.heroPartner ?? ''
        }, this.now());
    }

    start(): void {
        if (this.started) return;
        this.started = true;
        ArravHandoffState.onTrade = (partner, handoff) => this.recordArravHandoff(partner, handoff);
        this.paused = false;
        try { this.channel = this.channelFactory(); } catch { this.channel = null; }
        if (this.channel) this.channel.onmessage = event => this.coordinator.receive(event.data, this.now());
        this.refresh();
        this.timer = setInterval(() => this.refresh(), 1000);
    }

    refresh(): void {
        if (!this.started) return;
        const snapshot = this.options.read();
        if (snapshot.name.trim()) this.restoreArrav(snapshot.name);
        if (this.assisting && !snapshot.tradeActive) {
            if (this.waitingForPartner('blackarmgang')) this.assisting.expires = this.now() + 15_000;
            else if (this.now() >= this.assisting.expires) {
                const { partner, halvesGiven, gaveCert } = this.assisting;
                this.assisting = undefined;
                this.coordinator.reserveArrav(partner);
                this.paired.blackarmgang = normalize(partner);
                Object.assign(ArravHandoffState, { halvesGiven, gaveCert });
            }
        }
        const message = this.coordinator.update({ ...snapshot, available: snapshot.available && !this.paused }, this.now());
        this.channel?.postMessage(message);
        this.syncDesktop(message);
        for (const quest of PARTNER_QUESTS) {
            const partner = this.coordinator.partner(quest);
            const progress = this.peer(quest)?.quests[quest];
            if (quest === 'blackarmgang') {
                ArravConfig.partner = partner;
                ArravConfig.awaitingReplacement = (!!this.assisting && !this.waitingForPartner(quest))
                    || (this.pendingCertificate && !partner);
                ArravConfig.partnerStage = progress?.stage;
                ArravConfig.partnerHasKey = progress?.hasKey;
                ArravConfig.partnerCertificates = progress?.certificates;
                ArravConfig.partnerCertTarget = progress?.certTarget;
            } else {
                HeroConfig.partner = partner;
                HeroConfig.partnerStage = progress?.stage;
                HeroConfig.partnerHasKey = progress?.hasKey;
            }
            const identity = normalize(partner);
            if (identity && identity !== this.paired[quest]) {
                if (quest === 'blackarmgang') {
                    ArravHandoffState.halvesGiven = 0;
                    ArravHandoffState.gaveCert = false;
                } else resetHeroHandoffState();
                this.paired[quest] = identity;
            }
            if (partner !== (this.last[quest] ?? '')) {
                const done = this.coordinator.namedPartnerDone(quest) ? 'the named partner has completed the quest, ' : '';
                this.options.log?.(`${quest}: ${done}${partner ? `partner ${partner}` : 'waiting for an opposite-gang partner'}`);
            }
            this.last[quest] = partner;
        }
    }

    private restoreArrav(name: string): void {
        const key = `rs2b0t:aioquester:${normalize(name)}:arrav`;
        if (key === this.arravKey) return;
        this.arravKey = key;
        this.pendingCertificate = false;
        this.assisting = undefined;
        this.savedArrav = false;
        const explicit = this.options.arravPartner?.trim() ?? '';
        this.coordinator.reserveArrav(explicit);
        this.paired.blackarmgang = '';
        ArravHandoffState.halvesGiven = 0;
        ArravHandoffState.gaveCert = false;
        try {
            const raw = this.store?.getItem(key);
            if (!raw) return;
            this.savedArrav = true;
            const saved = JSON.parse(raw);
            if (typeof saved?.partner !== 'string' || !normalize(saved.partner)
                || !Number.isSafeInteger(saved.halvesGiven) || saved.halvesGiven < 0 || typeof saved.gaveCert !== 'boolean'
                || (explicit && normalize(explicit) !== saved.preferred && normalize(explicit) !== normalize(saved.partner))) return;
            this.coordinator.reserveArrav(saved.partner);
            this.pendingCertificate = saved.pendingCertificate === true;
            this.paired.blackarmgang = normalize(saved.partner);
            ArravHandoffState.halvesGiven = saved.halvesGiven;
            ArravHandoffState.gaveCert = saved.gaveCert;
        } catch { this.options.log?.('Unable to restore the Shield of Arrav trade'); }
    }

    recordArravHandoff(partner: string, handoff: ArravHandoff): void {
        if (!this.started || !this.arravKey || !normalize(partner)) return;
        this.assisting = undefined;
        const same = normalize(partner) === this.paired.blackarmgang;
        const halvesGiven = (same ? ArravHandoffState.halvesGiven : 0) + Number(handoff === 'give-half');
        const gaveCert = handoff === 'give-cert' || (same && ArravHandoffState.gaveCert);
        this.savedArrav = true;
        this.coordinator.reserveArrav(partner);
        this.pendingCertificate = handoff === 'give-half' || handoff === 'take-half';
        this.paired.blackarmgang = normalize(partner);
        Object.assign(ArravHandoffState, { halvesGiven, gaveCert });
        try {
            this.store?.setItem(this.arravKey, JSON.stringify({
                partner, halvesGiven, gaveCert, pendingCertificate: this.pendingCertificate, preferred: normalize(this.options.arravPartner ?? '')
            }));
        } catch { this.options.log?.('Unable to save the Shield of Arrav trade'); }
        if (handoff !== 'give-cert' && handoff !== 'take-cert') return;
        const next = this.coordinator.waitingArravRival(partner, this.now());
        if (!next) return;
        this.assisting = { partner, halvesGiven, gaveCert, expires: this.now() + 15_000 };
        this.coordinator.reserveArrav(next);
        this.options.log?.(`Certificates shared with ${partner}. Offering to help ${next} before redeeming.`);
        this.refresh();
    }

    completeArrav(): void {
        if (!this.savedArrav) return;
        this.pendingCertificate = false;
        this.assisting = undefined;
        this.savedArrav = false;
        try { this.store?.removeItem(this.arravKey); } catch { this.options.log?.('Unable to clear the Shield of Arrav trade'); }
        this.coordinator.reserveArrav(this.options.arravPartner?.trim() ?? '');
        this.paired.blackarmgang = '';
    }

    private syncDesktop(message: PartnershipMember): void {
        const now = this.now();
        const active = message.available && PARTNER_QUESTS.some(id => message.activeQuest === id || message.quests[id]?.seeking);
        if (!this.exchange || (active === this.publishing && now < this.nextExchange)) return;
        const publish = active || this.publishing;
        this.publishing = active;
        this.nextExchange = now + (active ? 1000 : 5000);
        const id = ++this.exchangeId;
        this.exchange(publish ? message : null).then(rows => {
            if (this.started && id === this.exchangeId) this.coordinator.receiveDesktop(rows, this.now());
        }).catch(() => {
            this.options.log?.('Desktop quest partners unavailable, continuing with local partners');
        });
    }

    seek(id: string, stalled = false): boolean {
        if (!isPartnerQuest(id) || (id === 'blackarmgang' && this.assisting) || !this.coordinator.seek(id, this.now(), stalled)) return false;
        this.options.log?.(`${id}: looking for another partner in this world`);
        return true;
    }

    partner(id: string): string { return isPartnerQuest(id) ? this.coordinator.partner(id) : ''; }
    invited(id: string): boolean { return isPartnerQuest(id) && this.coordinator.invited(id, this.now()); }
    peer(id: string): PartnershipMember | null { return isPartnerQuest(id) ? this.coordinator.peer(id, this.now()) : null; }
    hasLivePartner(id: string): boolean { return this.peer(id) !== null; }
    waitingForPartner(id: string): boolean { return this.peer(id)?.activeQuest === id; }

    evidence(id: string): Record<string, unknown> | undefined {
        if (!isPartnerQuest(id)) return;
        const peer = this.peer(id);
        if (!peer) {
            const activeQuest = this.coordinator.partnerActivity(id, this.now());
            return { name: this.partner(id) || null, matched: false, ...(activeQuest && { activeQuest }) };
        }
        const { tile, name } = peer;
        const progress = peer.quests[id];
        return {
            name, matched: true, stage: progress?.stage, hasKey: progress?.hasKey,
            ...(id === 'blackarmgang' && { certificates: progress?.certificates, certTarget: progress?.certTarget }),
            tile: tile && { x: tile.x, z: tile.z, level: tile.level }
        };
    }

    pause(): void {
        this.paused = true;
        this.refresh();
        this.clearTimer();
    }

    resume(): void {
        if (!this.started || !this.paused) return;
        this.paused = false;
        this.refresh();
        this.timer = setInterval(() => this.refresh(), 1000);
    }

    stop(): void {
        if (!this.started) return;
        this.pause();
        this.started = false;
        this.channel?.close();
        this.channel = null;
        ArravConfig.partner = this.options.arravPartner?.trim() ?? '';
        HeroConfig.partner = this.options.heroPartner?.trim() ?? '';
        ArravConfig.partnerStage = undefined;
        ArravConfig.partnerHasKey = undefined;
        ArravConfig.awaitingReplacement = false;
        ArravConfig.partnerCertificates = undefined;
        ArravConfig.partnerCertTarget = undefined;
        ArravHandoffState.onTrade = undefined;
        HeroConfig.partnerStage = undefined;
        HeroConfig.partnerHasKey = undefined;
    }

    private clearTimer(): void {
        if (this.timer !== null) clearInterval(this.timer);
        this.timer = null;
    }
}

function isPartnerQuest(id: string): id is PartnerQuest { return id === 'blackarmgang' || id === 'hero'; }
