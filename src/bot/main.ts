const update = typeof history !== 'undefined' ? history.state?.wallUpdate : null;
const release = update?.release;
const useRelease = release && /^wall-host-[\w-]+\.js$/.test(release.host) && /^wall-builtins-[\w-]+\.js$/.test(release.file);
const file = useRelease ? release.file : process.env.WALL_CATALOG_FILE ?? 'scripts/builtins.js';
const hostPath = useRelease ? './' + release.host : process.env.WALL_HOST_MODULE ?? './host.js';
const host: typeof import('./host.js') = await import(hostPath);
const { builtins }: typeof import('./scripts/builtins.js') = await import('./' + file);

export const { BotClient, BotHost } = host;
host.startWall(builtins, file, useRelease ? release.runtime : process.env.WALL_SHARED_HASH ?? '');
