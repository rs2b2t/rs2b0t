export const browserBundles = {
    'botclient.js': 'src/bot/main.ts',
    'multibox.js': 'src/bot/multibox/main.ts',
    'ondemandworker.js': 'src/client/io/OnDemandWorker.ts',
    'navworker.js': 'src/bot/event/webwalk/NavWorker.ts'
} as const;

export const browserBundleArtifacts = [
    ...Object.keys(browserBundles).flatMap(output => [output, `${output}.map`]),
    'scripts.json', 'wall-host-test.js', 'wall-shared-test.js.map', 'wall-builtins-test.js'
];

export async function writeWallEntries(root: string): Promise<void> {
    await Bun.write(root + '/src/bot/shared.ts', 'export const shared = {};');
    await Bun.write(root + '/src/bot/host.ts', "export { shared as host } from './shared.js';");
    await Bun.write(root + '/src/bot/scripts/builtins.ts', "export { shared as builtins } from '../shared.js';");
}
