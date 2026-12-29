import { describe, expect, test } from 'bun:test';
import { PartnerCoordinator, type PartnershipSnapshot, type PartnerQuest } from '#/bot/scripts/AIOQuester/partnerships.js';

function snapshot(name: string, gang: 'phoenix' | 'blackarm', extra: Partial<PartnershipSnapshot> = {}): PartnershipSnapshot {
    return { name, gang, world: '1', available: true, tradeActive: false, activeQuest: 'blackarmgang',
        quests: { blackarmgang: { eligible: true, stage: 9 }, hero: { eligible: true, stage: 1 } }, ...extra };
}

function fleet(...states: PartnershipSnapshot[]) {
    const bots = states.map((_, index) => new PartnerCoordinator(`session-${index}`, {}, 0));
    const cycle = (now = 0, times = 5) => {
        for (let pass = 0; pass < times; pass++) {
            const messages = bots.map((bot, i) => bot.update(states[i], now));
            for (const bot of bots) for (const message of messages) bot.receive(message, now);
        }
    };
    return { bots, states, cycle };
}

const quests: PartnerQuest[] = ['blackarmgang', 'hero'];

describe('automatic quest partnerships', () => {
    test('a delayed desktop reply cannot undo a local pause', () => {
        const bot = new PartnerCoordinator('one');
        const other = new PartnerCoordinator('two');
        bot.update(snapshot('Arizona', 'blackarm'), 0);
        const message = other.update(snapshot('Phoenix', 'phoenix'), 1);
        const rows = [{ message, seen: 1 }];
        bot.receiveDesktop(rows, 1);
        expect(bot.invited('blackarmgang', 1)).toBe(true);
        bot.receive({ ...message, available: false }, 2);
        bot.receiveDesktop(rows, 3);
        expect(bot.invited('blackarmgang', 3)).toBe(false);
    });

    test('a Phoenix account that already earned its armband ignores further Heroes invitations', () => {
        const self = new PartnerCoordinator('phoenix');
        const rival = new PartnerCoordinator('blackarm');
        self.receive(rival.update(snapshot('Black arm', 'blackarm', {
            activeQuest: 'hero', quests: { hero: { eligible: true, stage: 11 } }
        }), 0), 0);
        for (const stage of [4, 6]) {
            self.update(snapshot('Phoenix', 'phoenix', { activeQuest: 'cook', quests: { hero: { eligible: false, stage } } }), 0);
            expect(self.invited('hero', 0)).toBe(stage === 4);
        }
    });

    test('a waiting compatible rival can invite a queued quest without taking a trade claim', () => {
        const self = new PartnerCoordinator('ny', { blackarmgang: 'jive0020' }, 0);
        const rival = new PartnerCoordinator('j', { blackarmgang: 'New York' }, 0);
        self.update(snapshot('New York', 'phoenix', { activeQuest: 'cook', quests: {} }), 0);
        const waiting = rival.update(snapshot('jive0020', 'blackarm', { quests: { blackarmgang: { eligible: true, stage: 22 } } }), 0);
        self.receive(waiting, 0);
        expect(self.invited('blackarmgang', 0)).toBe(true);
        expect(self.hasLivePartner('blackarmgang', 0)).toBe(false);
        expect(self.invited('blackarmgang', 15001)).toBe(false);
        for (const change of [{ world: '3' }, { gang: 'phoenix' }, { available: false }, { tradeActive: true },
            { activeQuest: 'cook' }, { overrides: { blackarmgang: 'someone else' } }, { claims: { blackarmgang: 'busy' } }]) {
            self.receive({ ...waiting, ...change }, 1);
            expect(self.invited('blackarmgang', 1)).toBe(false);
        }
    });

    test('does not expose a proposal before both sides claim each other', () => {
        const a = new PartnerCoordinator('a', {}, 0);
        const b = new PartnerCoordinator('b', {}, 0);
        a.update(snapshot('Phoenix', 'phoenix'), 0);
        a.receive(b.update(snapshot('Black arm', 'blackarm'), 0), 0);
        a.update(snapshot('Phoenix', 'phoenix'), 1);
        expect(a.partner('blackarmgang')).toBe('');
        b.receive(a.update(snapshot('Phoenix', 'phoenix'), 2), 2);
        a.receive(b.update(snapshot('Black arm', 'blackarm'), 2), 2);
        a.update(snapshot('Phoenix', 'phoenix'), 3);
        expect(a.partner('blackarmgang')).toBe('Black arm');
        expect(b.partner('blackarmgang')).toBe('Phoenix');
    });

    test('pairs four clients without duplicate claims for either quest', () => {
        const team = fleet(snapshot('Phoenix A', 'phoenix'), snapshot('Phoenix B', 'phoenix'), snapshot('Black A', 'blackarm'), snapshot('Black B', 'blackarm'));
        for (const quest of quests) {
            for (const state of team.states) state.activeQuest = quest;
            team.cycle();
            expect(team.bots.map(bot => bot.partner(quest))).toEqual(['Black A', 'Black B', 'Phoenix A', 'Phoenix B']);
        }
    });

    test('an inactive eligible peer cannot capture a bot from an active counterpart', () => {
        const team = fleet(snapshot('Phoenix', 'phoenix'), snapshot('Black A', 'blackarm', { activeQuest: 'cook' }), snapshot('Black B', 'blackarm'));
        team.cycle();
        expect(team.bots[0].partner('blackarmgang')).toBe('Black B');
    });

    test('keeps established pairs when an alphabetically earlier client arrives', () => {
        const team = fleet(snapshot('Phoenix Z', 'phoenix'), snapshot('Black Z', 'blackarm'));
        team.cycle();
        team.bots.push(new PartnerCoordinator('new', {}, 1));
        team.states.push(snapshot('Phoenix A', 'phoenix'));
        team.cycle(2);
        expect(team.bots.map(bot => bot.partner('blackarmgang'))).toEqual(['Black Z', 'Phoenix Z', '']);
    });

    test('excludes other worlds, same gangs, unavailable clients and unselected quests', () => {
        const team = fleet(snapshot('Phoenix', 'phoenix'), snapshot('Elsewhere', 'blackarm', { world: '2' }),
            snapshot('Same gang', 'phoenix'), snapshot('Paused', 'blackarm', { available: false }),
            snapshot('Done', 'blackarm', { quests: { blackarmgang: { eligible: false, stage: 30 } } }));
        team.cycle();
        expect(team.bots[0].partner('blackarmgang')).toBe('');
        expect(team.bots[0].partner('hero')).toBe('');
    });

    test('a hero who already earned the armband cannot strand another rival', () => {
        const team = fleet(snapshot('Phoenix A', 'phoenix', { activeQuest: 'hero', quests: { hero: { eligible: true, stage: 6 } } }),
            snapshot('Black', 'blackarm', { activeQuest: 'hero', quests: { hero: { eligible: true, stage: 11 } } }),
            snapshot('Phoenix B', 'phoenix', { activeQuest: 'hero', quests: { hero: { eligible: true, stage: 4 } } }));
        team.cycle();
        expect(team.bots.map(bot => bot.partner('hero'))).toEqual(['', 'Phoenix B', 'Black']);
    });

    test('retains manual names while reserving those bots for their named counterparts', () => {
        const team = fleet(snapshot('Phoenix', 'phoenix'), snapshot('Black A', 'blackarm'), snapshot('Black B', 'blackarm'));
        team.bots[0] = new PartnerCoordinator('session-0', { blackarmgang: ' Black_B ', hero: 'Offline friend' }, 0);
        team.cycle();
        expect(team.bots.map(bot => bot.partner('blackarmgang'))).toEqual(['Black_B', '', 'Phoenix']);
        expect(team.bots[0].partner('hero')).toBe('Offline friend');
        expect(team.bots[0].hasLivePartner('hero', 0)).toBe(false);
    });

    test('expires a vanished peer and releases it to another running client', () => {
        const team = fleet(snapshot('Phoenix A', 'phoenix'), snapshot('Black', 'blackarm'), snapshot('Phoenix B', 'phoenix'));
        team.cycle();
        team.bots.splice(0, 1);
        team.states.splice(0, 1);
        team.cycle(60_000);
        expect(team.bots.map(bot => bot.partner('blackarmgang'))).toEqual(['Phoenix B', 'Black']);
    });

    test('a death or pause immediately clears the pair before its heartbeat expires', () => {
        const team = fleet(snapshot('Phoenix', 'phoenix'), snapshot('Black', 'blackarm'));
        team.cycle();
        team.states[1].available = false;
        team.cycle(1);
        expect(team.bots.map(bot => bot.partner('blackarmgang'))).toEqual(['', '']);
    });

    test('never changes the configured partner while its trade screen is active', () => {
        const team = fleet(snapshot('Phoenix', 'phoenix'), snapshot('Black', 'blackarm'));
        team.cycle();
        team.states[0].tradeActive = true;
        team.bots[0].update(team.states[0], 60_000);
        expect(team.bots[0].partner('blackarmgang')).toBe('Black');
        expect(team.bots[0].hasLivePartner('blackarmgang', 60_000)).toBe(false);
        team.states[0].tradeActive = false;
        team.bots[0].update(team.states[0], 60_001);
        expect(team.bots[0].partner('blackarmgang')).toBe('');
    });

    test('publishes progress so a waiting counterpart can observe preparation', () => {
        const team = fleet(snapshot('Phoenix', 'phoenix'), snapshot('Black', 'blackarm'));
        team.cycle();
        team.states[1].quests.blackarmgang = { eligible: true, stage: 22 };
        team.cycle(1);
        expect(team.bots[0].peer('blackarmgang', 1)?.quests.blackarmgang?.stage).toBe(22);
        expect(team.bots[0].hasLivePartner('blackarmgang', 1)).toBe(true);
    });

    test('rejects a claimed key receipt with a non-boolean value', () => {
        const a = new PartnerCoordinator('a', {}, 0);
        const b = new PartnerCoordinator('b', {}, 0);
        a.update(snapshot('Phoenix', 'phoenix'), 0);
        a.receive({ ...b.update(snapshot('Black', 'blackarm'), 0), claims: { blackarmgang: 'a' },
            quests: { blackarmgang: { eligible: true, stage: 22, hasKey: 'yes' } } }, 0);
        a.update(snapshot('Phoenix', 'phoenix'), 0);
        expect(a.partner('blackarmgang')).toBe('');
    });

    test('ignores malformed channel messages and self echoes', () => {
        const bot = new PartnerCoordinator('a', {}, 0);
        bot.update(snapshot('Phoenix', 'phoenix'), 0);
        for (const message of [null, {}, { session: 'oops', name: 'Black' }, { ...snapshot('Black', 'blackarm'), session: 'a', startedAt: 0, claims: {}, overrides: {} }]) bot.receive(message, 0);
        bot.update(snapshot('Phoenix', 'phoenix'), 1);
        expect(bot.partner('blackarmgang')).toBe('');
    });
});

test('a stalled named Arrav pair can find a different partner without taking a busy one', () => {
    const team = fleet(snapshot('Arizona', 'blackarm', { quests: { blackarmgang: { stage: 22, eligible: true } } }),
        snapshot('Alaska', 'phoenix', { activeQuest: 'hero' }), snapshot('Phoenix', 'phoenix'), snapshot('Black', 'blackarm'));
    team.bots[0] = new PartnerCoordinator('session-0', { blackarmgang: 'Alaska', hero: 'Alaska' }, 0);
    team.cycle();
    team.bots[0].seek('blackarmgang', 0);
    team.cycle();
    expect(team.bots[0].hasLivePartner('blackarmgang', 0)).toBe(false);
    expect(team.bots[0].partner('hero')).toBe('Alaska');
    team.states[3].available = false;
    team.cycle();
    expect(team.bots[0].peer('blackarmgang', 0)?.name).toBe('Phoenix');
    expect(team.bots[2].peer('blackarmgang', 0)?.name).toBe('Arizona');
});

test('two waiting queues can wake one another without claiming a client doing other work', () => {
    const waiting = { activeQuest: null, quests: { blackarmgang: { stage: 9, eligible: false, seeking: true } } };
    const team = fleet(snapshot('Black', 'blackarm', { activeQuest: null, quests: { blackarmgang: { stage: 22, eligible: false, seeking: true } } }),
        snapshot('Busy', 'phoenix', { ...waiting, activeQuest: 'cook' }), snapshot('Idle', 'phoenix', waiting));
    team.cycle();
    expect(team.bots[0].invited('blackarmgang', 0)).toBe(true);
    expect(team.bots[2].invited('blackarmgang', 0)).toBe(true);
    expect(team.bots[0].peer('blackarmgang', 0)?.name).toBe('Idle');
    expect(team.bots[1].hasLivePartner('blackarmgang', 0)).toBe(false);
    team.states[2].tradeActive = true;
    team.cycle();
    expect(team.bots[0].invited('blackarmgang', 0)).toBe(false);
});

test('rescued Heroes partners match the key phase separately from the candlestick phase', () => {
    const state = (name: string, gang: 'blackarm' | 'phoenix', stage: number, candlesticks = 0) => snapshot(name, gang, {
        activeQuest: 'hero', quests: { hero: { eligible: true, stage, candlesticks } }
    });
    const team = fleet(state('Alaska', 'phoenix', 4), state('Black A', 'blackarm', 12, 2),
        state('Phoenix', 'phoenix', 5), state('Black B', 'blackarm', 11));
    team.cycle();
    expect(team.bots.map(bot => bot.partner('hero'))).toEqual(['Black B', 'Phoenix', 'Black A', 'Alaska']);
});

test('a Phoenix sniper with a banked candlestick can still find a Grip lure', () => {
    const team = fleet(
        snapshot('Sniper', 'phoenix', { activeQuest: null, quests: {
            hero: { stage: 4, eligible: false, seeking: true, hasKey: true, candlesticks: 1 }
        } }),
        snapshot('Lure', 'blackarm', { activeQuest: 'hero', quests: { hero: { stage: 11, eligible: true } } })
    );
    team.cycle();
    expect(team.bots[0].invited('hero', 0)).toBe(true);
    expect(team.bots[0].peer('hero', 0)?.name).toBe('Lure');
    expect(team.bots[1].peer('hero', 0)?.name).toBe('Sniper');
});

test('after killing Grip a Phoenix with a candlestick needs no second trade', () => {
    const team = fleet(
        snapshot('Sniper', 'phoenix', { activeQuest: 'hero', quests: { hero: { stage: 5, eligible: true, candlesticks: 1 } } }),
        snapshot('Donor', 'blackarm', { activeQuest: 'hero', quests: { hero: { stage: 12, eligible: true, candlesticks: 2 } } })
    );
    team.cycle();
    expect(team.bots[0].invited('hero', 0)).toBe(false);
    expect(team.bots[1].hasLivePartner('hero', 0)).toBe(false);
});

test('a matched or trading client cannot be released by a rescue request', () => {
    const team = fleet(snapshot('Phoenix', 'phoenix'), snapshot('Black', 'blackarm'));
    team.cycle();
    expect(team.bots[0].seek('blackarmgang', 0)).toBe(false);
    team.states[0].tradeActive = true;
    team.states[1].available = false;
    team.cycle();
    expect(team.bots[0].seek('blackarmgang', 0)).toBe(false);
    expect(team.bots[0].partner('blackarmgang')).toBe('Black');
});

test('a claimed handoff that outlives the heartbeat cannot be assigned to a newcomer mid-trade', () => {
    const team = fleet(snapshot('A', 'phoenix'), snapshot('B', 'blackarm'));
    team.states[1].tradeActive = true;
    team.cycle();
    expect(team.bots.map(bot => bot.partner('blackarmgang'))).toEqual(['', '']);
});

test('an unstarted Hero cannot reserve a partner who has already looted the chest', () => {
    const team = fleet(snapshot('Stranded', 'blackarm', { activeQuest: 'hero', quests: { hero: { stage: 12, eligible: true, candlesticks: 2 } } }),
        snapshot('Newcomer', 'phoenix', { activeQuest: 'hero', quests: { hero: { stage: 0, eligible: true } } }));
    team.cycle();
    expect(team.bots[0].partner('hero')).toBe('');
});

test('a verified stall gives another partner a turn before retrying the old one', () => {
    const team = fleet(snapshot('Arizona', 'blackarm'), snapshot('Alaska', 'phoenix'), snapshot('Other', 'phoenix'));
    team.cycle();
    expect(team.bots[0].partner('blackarmgang')).toBe('Alaska');
    expect(team.bots[0].seek('blackarmgang', 0, true)).toBe(true);
    team.cycle(1000);
    expect(team.bots[0].partner('blackarmgang')).toBe('Other');
    team.states[2].available = false;
    team.cycle(2000);
    expect(team.bots[0].invited('blackarmgang', 2000)).toBe(false);
    team.cycle(65_000);
    expect(team.bots[0].partner('blackarmgang')).toBe('Alaska');
});

test('even a verified stall cannot break an open trade on the other client', () => {
    const team = fleet(snapshot('A', 'phoenix'), snapshot('B', 'blackarm'));
    team.cycle();
    team.states[1].tradeActive = true;
    team.cycle();
    expect(team.bots[0].seek('blackarmgang', 0, true)).toBe(false);
});

test('a confirmed Arrav completion frees a named partner for another match after trading', () => {
    const black = new PartnerCoordinator('black', { blackarmgang: 'Old Partner', hero: 'Old Partner' });
    const former = new PartnerCoordinator('old');
    const next = new PartnerCoordinator('new');
    const self = snapshot('Black', 'blackarm', { quests: { blackarmgang: { stage: 22, eligible: true, certificates: 0 } } });
    const old = snapshot('Old_Partner', 'phoenix', { activeQuest: 'hero', quests: { blackarmgang: { eligible: false } } });
    black.receive(former.update(old, 0), 0);
    expect(black.update(self, 0).overrides.blackarmgang).toBe('Old Partner');
    old.quests.blackarmgang!.stage = 30;
    black.receive(former.update(old, 1), 1);
    expect(black.update({ ...self, tradeActive: true }, 1).overrides.blackarmgang).toBe('Old Partner');
    const phoenix = snapshot('Next', 'phoenix');
    black.receive(next.update(phoenix, 2), 2);
    const free = black.update(self, 2);
    expect(free.overrides.blackarmgang).toBeUndefined();
    expect(free.overrides.hero).toBe('Old Partner');
    next.receive(free, 2);
    black.receive(next.update(phoenix, 3), 3);
    black.update(self, 3);
    expect(black.partner('blackarmgang')).toBe('Next');
});

test('a paid helper can find an unclaimed rival still actively waiting for its first trade', () => {
    const helper = new PartnerCoordinator('helper', { blackarmgang: 'Original' });
    helper.update(snapshot('Helper', 'blackarm'), 0);
    const extra = new PartnerCoordinator('extra');
    const waiting = snapshot('Waiting', 'phoenix', { quests: { blackarmgang: { stage: 9, eligible: true, certificates: 0 } } });
    helper.receive(extra.update(waiting, 1), 1);
    expect(helper.waitingArravRival('Original', 1)).toBe('Waiting');
    helper.receive(extra.update({ ...waiting, tradeActive: true }, 2), 2);
    expect(helper.waitingArravRival('Original', 2)).toBeNull();
});

test('a stranded Black Arm with two candlesticks can help one waiting Phoenix return to Grip', () => {
    const helper = snapshot('Jive0039', 'blackarm', { activeQuest: null, quests: {
        hero: { stage: 12, eligible: false, seeking: true, hasKeyring: true, hasKey: true, candlesticks: 2 }
    } });
    const waiting = (name: string) => snapshot(name, 'phoenix', { activeQuest: null, quests: {
        hero: { stage: 4, eligible: false, seeking: true, hasKey: false, candlesticks: 0 }
    } });
    const team = fleet(helper, waiting('New York'), waiting('Jive0030'));
    team.cycle();
    const partner = team.bots[0].peer('hero', 0);
    expect(partner).not.toBeNull();
    expect(team.bots.filter(bot => bot.invited('hero', 0))).toHaveLength(2);
    expect(team.bots.filter(bot => bot.hasLivePartner('hero', 0))).toHaveLength(2);
    const sniper = team.states.find(s => s.name === partner!.name)!;
    helper.activeQuest = sniper.activeQuest = 'hero';
    helper.quests.hero!.eligible = sniper.quests.hero!.eligible = true;
    sniper.quests.hero!.stage = 5;
    team.cycle();
    expect(team.bots[0].partner('hero')).toBe(sniper.name);
    const alone = fleet({ ...helper, quests: { hero: { stage: 12, eligible: true, candlesticks: 1 } } }, waiting('Phoenix'));
    alone.cycle();
    expect(alone.bots[0].partner('hero')).toBe('');
});
