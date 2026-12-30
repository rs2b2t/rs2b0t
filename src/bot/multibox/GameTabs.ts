import { NEXTGEN_WALL } from '../../client/config/target.js';

export function installGameTabs(rail: HTMLElement, app: HTMLElement, setVisible: (visible: boolean) => void): void {
    if (!NEXTGEN_WALL && process.env.RS2B0T_TARGET !== 'proxy') return;

    const bar = document.createElement('nav');
    bar.id = 'mbx-games';
    bar.setAttribute('aria-label', 'Game');
    const og = document.createElement('button');
    const next = document.createElement('button');
    og.textContent = 'OG';
    next.textContent = 'NextGen';
    const status = document.createElement('span');
    status.setAttribute('role', 'status');
    bar.append(og, next, status);
    rail.prepend(bar);
    const active = NEXTGEN_WALL ? next : og;
    active.setAttribute('aria-current', 'page');
    active.disabled = true;

    if (NEXTGEN_WALL) {
        document.body.classList.add('mbx-nextgen');
        const origin = new URL(document.referrer).origin;
        og.onclick = () => parent.postMessage('wall:og', origin);
        window.addEventListener('message', event => {
            if (event.source !== parent || event.origin !== origin) return;
            if (event.data === 'wall:show' || event.data === 'wall:hide') setVisible(event.data === 'wall:show');
        });
        parent.postMessage('wall:ready', origin);
        return;
    }

    const origin = 'http://' + location.hostname + ':18889';
    let frame: HTMLIFrameElement | undefined;
    let timer: number;
    function select(show: boolean) {
        if (!frame) return;
        clearTimeout(timer);
        next.disabled = false;
        status.textContent = '';
        app.inert = show;
        setVisible(!show);
        frame.hidden = !show;
        frame.contentWindow?.postMessage(show ? 'wall:show' : 'wall:hide', origin);
        history.replaceState(null, '', location.pathname + location.search + (show ? '#nextgen' : ''));
        if (!show) next.focus();
    }

    function failed(message: string) {
        clearTimeout(timer);
        frame?.remove();
        frame = undefined;
        next.disabled = false;
        status.textContent = message;
    }

    window.addEventListener('message', event => {
        if (!frame || event.source !== frame.contentWindow || event.origin !== origin) return;
        if (event.data === 'wall:ready') select(true);
        if (event.data === 'wall:og') select(false);
        if (event.data === 'wall:busy') failed('NextGen is open in another WALL window.');
    });
    next.onclick = async () => {
        if (frame) return select(true);
        next.disabled = true;
        status.textContent = 'Connecting to NextGen…';
        try {
            const response = await fetch('/__rs2b0t/nextgen', {
                method: 'POST', headers: { 'x-wall-nextgen': '1' }, signal: AbortSignal.timeout(120000)
            });
            const result = await response.json();
            if (!response.ok || result.port !== 18889) return failed(result.message || 'NextGen unavailable. Try again.');
            frame = document.createElement('iframe');
            frame.id = 'mbx-nextgen';
            frame.title = 'NextGen WALL';
            frame.allow = 'cross-origin-isolated';
            frame.hidden = true;
            frame.src = origin + '/multibox.html';
            timer = window.setTimeout(() => failed('NextGen did not load. Try again.'), 15000);
            document.body.append(frame);
        } catch {
            failed('Could not reach NextGen. Check the WALL terminal and retry.');
        }
    };
    if (location.hash === '#nextgen') next.click();
}
