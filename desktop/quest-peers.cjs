const fs = require('node:fs');
const { join } = require('node:path');
const { randomUUID } = require('node:crypto');

function questPeers(directory) {
    const file = join(directory, randomUUID() + '.json');
    const local = new Map();
    let written = -Infinity;
    let read = -Infinity;
    let peers = [];
    fs.mkdirSync(directory, { recursive: true, mode: 0o700 });

    function close() {
        local.clear();
        fs.rmSync(file, { force: true });
    }

    function exchange(message, now = Date.now()) {
        let removed = false;
        if (message && typeof message.session === 'string' && JSON.stringify(message).length <= 2048) {
            if (message.available && ['blackarmgang', 'hero'].some(id => message.activeQuest === id || message.quests?.[id]?.seeking === true)) {
                local.set(message.session, { message, seen: now });
            } else removed = local.delete(message.session);
        }
        for (const [id, row] of local) {
            if (now - row.seen > 15000) {
                local.delete(id);
                removed = true;
            }
        }
        if (removed || (local.size && now - written >= 500)) {
            if (local.size) {
                const tmp = file + '.tmp';
                fs.writeFileSync(tmp, JSON.stringify([...local.values()]), { mode: 0o600 });
                fs.renameSync(tmp, file);
            } else close();
            written = now;
        }
        if (now - read >= 500) {
            peers = [];
            for (const name of fs.readdirSync(directory)) {
                if (!/^[0-9a-f-]{36}\.json$/.test(name)) continue;
                const path = join(directory, name);
                if (path === file) continue;
                try {
                    const rows = JSON.parse(fs.readFileSync(path, 'utf8'));
                    if (!Array.isArray(rows)) continue;
                    for (const row of rows) {
                        if (Number.isFinite(row?.seen) && row.seen <= now && now - row.seen <= 15000) peers.push(row);
                    }
                } catch { continue; }
            }
            read = now;
        }
        return peers.concat([...local.values()].filter(row => row.message.session !== message?.session));
    }

    return { exchange, close };
}

module.exports = { questPeers };
