import { expect, test } from 'bun:test';
import { MarketSearchInput } from '../../src/client/shell/MarketSearchInput.js';
import { MarketOfferMenu } from '../../src/client/shell/MarketOfferMenu.js';

function component(id: number, clientCode = 0, children: number[] = []) {
    return { id, clientCode, children, text: '', hide: false, type: 0, linkObjType: [0] };
}

test('GE typing consumes chat keys and selects only the acknowledged result', () => {
    const list = [component(0, 0, [1, 2, 3, 4, 5]), component(1, 30400), component(2, 30402), component(3, 30410), component(4, 30440), component(5, 30401)];
    list[4].linkObjType[0] = 1278;
    const sent: [string, number][] = [];
    const search = new MarketSearchInput(
        (q, id) => sent.push([q, id]),
        () => {}
    );
    search.sync(list, 0);
    expect(search.click(1)).toBe(true);
    expect(list[1].text).toBe('*');
    for (const char of 'bronze sword') expect(search.key(char.charCodeAt(0), 0)).toBe(true);
    search.sync(list, 0, false, 181);
    search.click(3);
    expect(sent).toEqual([['bronze sword', 0]]);
    list[2].text = 'bronze sword';
    search.click(3);
    expect(sent.at(-1)).toEqual(['bronze sword', 1277]);
    search.click(5);
    expect(sent.at(-1)).toEqual(['', 0]);
    list[0].hide = true;
    search.sync(list, 0);
    expect(search.key(97)).toBe(false);
});

function grid() {
    const list = [component(0, 0, [1]), component(1, 0, [2]), component(2, 30403)];
    list[1].hide = true;
    const offer = { slot: 9, id: 15, state: 'open', items: 0, coins: 0 };
    const state = { screen: 'home', session: 7, actionRevision: 2, selectedOffer: 0, controls: { view9: 23, cancel: 54, collect: 56 }, offers: [offer] };
    function render() {
        list[2].text = JSON.stringify(state);
        return list;
    }
    return { render, state, offer, menu: new MarketOfferMenu() };
}

test('GE offers only expose applicable shortcuts on their visible page', () => {
    const { menu, render, offer } = grid();
    expect(menu.options(render(), 0, 24)).toEqual([]);
    expect(menu.options(render(), 0, 23).map(o => o.action)).toEqual(['cancel']);
    offer.items++;
    expect(
        menu
            .options(render(), 0, 23)
            .map(o => o.action)
            .sort()
    ).toEqual(['cancel', 'collect']);
    offer.state = 'completed';
    expect(menu.options(render(), 0, 23).map(o => o.action)).toEqual(['collect']);
    offer.items = 0;
    offer.coins = 1;
    offer.state = 'cancelled';
    expect(menu.options(render(), 0, 23).map(o => o.action)).toEqual(['collect']);
});

test('GE waits for the same offer and sends a shortcut once', () => {
    for (const action of ['cancel', 'collect'] as const) {
        const { menu, render, offer, state } = grid();
        offer.coins = 5;
        expect(menu.start(render(), 0, 23, 7, 15, action)).toBe(true);
        expect(menu.poll(render(), 0)).toBeUndefined();
        state.screen = 'offer';
        state.actionRevision++;
        state.selectedOffer = 15;
        expect(menu.poll(render(), 0)).toBe(state.controls[action]);
        expect(menu.poll(render(), 0)).toBeUndefined();
    }
});

test('GE discards stale menu entries and interrupted requests', () => {
    for (const change of ['close', 'session', 'offer', 'other action', 'fill', 'timeout']) {
        const { menu, render, state, offer } = grid();
        expect(menu.start(render(), 0, 23, 7, 16, 'cancel')).toBe(false);
        expect(menu.start(render(), 0, 23, 7, 15, 'cancel')).toBe(true);
        state.screen = 'offer';
        state.actionRevision += change === 'other action' ? 2 : 1;
        state.selectedOffer = change === 'offer' ? 16 : 15;
        if (change === 'session') state.session++;
        if (change === 'fill') offer.state = 'completed';
        expect(menu.poll(render(), change === 'close' ? -1 : 0, Date.now() + (change === 'timeout' ? 6000 : 0))).toBeUndefined();
        expect(menu.poll(render(), 0)).toBeUndefined();
    }
});
