import { afterEach, mock } from 'bun:test';
import AccountLeveler from '#/bot/scripts/AccountLeveler/AccountLeveler.js';

export function setupLeveler() {
    const bots: AccountLeveler[] = [];
    afterEach(() => {
        try {
            for (const bot of bots.splice(0)) bot.onStop();
        } finally {
            mock.restore();
        }
    });
    return () => {
        const bot = new AccountLeveler();
        bots.push(bot);
        return bot;
    };
}
