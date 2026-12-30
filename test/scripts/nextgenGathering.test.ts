import { expect, test } from 'bun:test';

test.each(['nextgen', 'proxy'])('%s gathering respects combat and routes shrimp supplies', async target => {
    const child = Bun.spawn([process.execPath, '--preload', './test/setup-dom.ts', '-e',
        "window.happyDOM.setURL('https://v1.rs2b2t.com/bot.html'); await import('./test/fixtures/nextgen-gathering.ts'); process.exit(0)"], {
        env: { ...process.env, RS2B0T_TARGET: target }, stdout: 'pipe', stderr: 'pipe'
    });
    const [code, errors] = await Promise.all([child.exited, new Response(child.stderr).text()]);
    expect({ code, errors }).toEqual({ code: 0, errors: '' });
});
