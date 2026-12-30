import type { SearchComponent } from './MarketSearchInput.js';

type Action = 'cancel' | 'collect';
type Offer = { id: number; slot: number; state: string; items: number; coins: number };
type State = {
    session: number;
    actionRevision: number;
    screen: string;
    offers: Offer[];
    selectedOffer: number | null;
    input?: string;
    controls: Record<string, number>;
};

function state(list: SearchComponent[], root: number): State | undefined {
    for (const layer of list[root]?.children ?? []) {
        if (!list[layer]?.hide) continue;
        for (const id of list[layer].children ?? []) {
            const child = list[id];
            if (child?.clientCode !== 30403 || !child.text) continue;
            try {
                const data = JSON.parse(child.text);
                if (Array.isArray(data?.offers) && data.controls) return data;
            } catch {
                return;
            }
        }
    }
}

function available(offer: Offer, action: Action) {
    return action === 'cancel' ? offer.state === 'open' : offer.items > 0 || offer.coins > 0;
}

export class MarketOfferMenu {
    private pending?: { session: number; id: number; action: Action; revision: number; expires: number };

    prompt(list: SearchComponent[], root: number) {
        const data = state(list, root);
        if (data?.screen !== 'draft') return;
        if (data.input === 'quantity') return 'How many would you like to trade?';
        if (data.input === 'price') return 'Set a price for each item:';
    }

    options(list: SearchComponent[], root: number, component: number) {
        const data = state(list, root);
        if (data?.screen !== 'home') return [];
        const offer = data.offers.find(o => data.controls['view' + o.slot] === component);
        if (!offer) return [];
        return (['cancel', 'collect'] as const).filter(action => available(offer, action)).map(action => ({ action, session: data.session, id: offer.id }));
    }

    start(list: SearchComponent[], root: number, component: number, session: number, id: number, action: Action) {
        const data = state(list, root);
        if (this.pending || data?.screen !== 'home' || data.session !== session) return false;
        const offer = data.offers.find(o => o.id === id && data.controls['view' + o.slot] === component);
        if (!offer || !available(offer, action)) return false;
        this.pending = { session, id, action, revision: data.actionRevision + 1, expires: Date.now() + 5000 };
        return true;
    }

    poll(list: SearchComponent[], root: number, now = Date.now()): number | undefined {
        const request = this.pending;
        if (!request) return;
        const data = state(list, root);
        this.pending = undefined;
        if (!data || now >= request.expires || data.session !== request.session) return;
        if (data.screen === 'home' && data.actionRevision === request.revision - 1) {
            this.pending = request;
            return;
        }
        if (data.screen !== 'offer' || data.actionRevision !== request.revision || data.selectedOffer !== request.id) return;
        const offer = data.offers.find(o => o.id === request.id);
        if (offer && available(offer, request.action)) return data.controls[request.action];
    }
}
