import { expect, test } from 'bun:test';
import IfType from '#/client/config/IfType.js';
import { Client } from '#/client/shell/Client.js';
import { MarketSearchInput } from '#/client/shell/MarketSearchInput.js';

function layer(id: number, code: number, children: number[] = []) {
    return Object.assign(new IfType(), {
        id,
        type: 0,
        clientCode: code,
        children,
        width: 479,
        height: 96,
        childX: children.map(() => 0),
        childY: children.map(() => 0)
    });
}

test('NextGen draws and selects GE results in chat and releases it after closing', async () => {
    const original = IfType.list;
    const search = layer(1, 30404, [2, 3, 4]);
    search.childY[2] = 19;
    const field = Object.assign(layer(2, 30400), { type: 4, height: 17 });
    const ack = Object.assign(layer(3, 30402), { type: 4, text: '' });
    const results = Object.assign(layer(4, 30405, [5]), { height: 76, scrollHeight: 152 });
    const icon = Object.assign(layer(6, 30440), { type: 4, linkObjType: new Int32Array([1278]) });
    const select = Object.assign(layer(7, 30410), { type: 4, buttonType: 1, buttonText: 'Select item', width: 154, height: 38 });
    const sent: [string, number][] = [];
    const drawn: number[] = [];
    const keys = [98, 13];
    const client = Object.assign(Object.create(Client.prototype), {
        mainModalId: 0,
        chatModalId: 8,
        mouseX: 86,
        mouseY: 393,
        objDragArea: 0,
        splitPrivateChat: 0,
        menuOption: [],
        menuAction: [],
        menuParamA: [],
        menuParamB: [],
        menuParamC: [],
        marketSearchInput: new MarketSearchInput(
            (q, item) => sent.push([q, item]),
            () => {}
        ),
        pollKey: () => keys.shift() ?? -1,
        drawInterface: (com: IfType) => drawn.push(com.id)
    });
    try {
        IfType.list = [layer(0, 0, [1]), search, field, ack, results, layer(5, 0, [6, 7]), icon, select, layer(8, 0)];
        await client.handleInputKey();
        expect(sent).toEqual([['b', 0]]);
        ack.text = 'b';
        client.drawChat();
        expect(drawn).toEqual([1]);
        expect(results.scrollHeight).toBe(76);
        client.buildMinimenu();
        expect(client.menuOption[1]).toBe('Select item');
        expect(client.handleMarketComponent(client.menuParamC[1])).toBe(true);
        expect(sent.at(-1)).toEqual(['b', 1277]);
        keys.push(13);
        await client.handleInputKey();
        expect(sent).toEqual([['b', 0], ['b', 1277], ['b', 1277]]);

        results.scrollPos = 38;
        ack.text = 'br';
        client.drawChat();
        expect(results.scrollPos).toBe(0);
        client.dialogInputOpen = true;
        await client.handleInputKey();
        expect(client.marketChat).toBe(-1);
        expect(client.marketSearchInput.key(49)).toBe(false);
        client.dialogInputOpen = false;
        await client.handleInputKey();
        expect(client.marketChat).toBe(1);
        search.hide = true;
        await client.handleInputKey();
        client.drawChat();
        expect(drawn).toEqual([1, 1, 8]);
        expect(client.marketSearchInput.key(98)).toBe(false);
    } finally {
        IfType.list = original;
    }
});
