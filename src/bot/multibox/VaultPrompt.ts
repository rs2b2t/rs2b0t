import type { ProfileVault } from './ProfileVault.js';

function div(className: string, text: string): HTMLDivElement {
    const d = document.createElement('div');
    d.className = className;
    d.textContent = text;
    return d;
}

function passInput(id: string, placeholder: string): HTMLInputElement {
    const i = document.createElement('input');
    i.id = id;
    i.type = 'password';
    i.placeholder = placeholder;
    return i;
}

export function profileUnlockHelp(id: string): HTMLElement {
    const help = document.createElement('span');
    help.className = 'mbx-unlock-help';
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = 'About profile unlock';
    button.setAttribute('aria-describedby', id);
    const tip = div('mbx-unlock-tip', 'Anyone using this device account or browser profile can open remembered WALL profiles. Choose “Ask every time” on a shared device. Your WALL passphrase is separate from your game password.');
    tip.id = id;
    tip.setAttribute('role', 'tooltip');
    button.addEventListener('click', () => button.focus());
    button.addEventListener('keydown', event => {
        if (event.key === 'Escape') {
            event.stopPropagation();
            button.blur();
            help.classList.add('dismissed');
        }
    });
    help.addEventListener('pointerenter', () => help.classList.remove('dismissed'));
    button.addEventListener('focus', () => help.classList.remove('dismissed'));
    help.append(button, tip);
    return help;
}

export class VaultPrompt {
    readonly el: HTMLDivElement;

    private box: HTMLDivElement;
    private resolvePending: ((ok: boolean) => void) | null = null;
    private pendingPromise: Promise<boolean> | null = null;

    constructor(private vault: ProfileVault) {
        this.el = document.createElement('div');
        this.el.id = 'mbx-vault';
        this.el.className = 'mbx-chooser-overlay';
        this.el.hidden = true;
        this.el.addEventListener('click', ev => {
            if (ev.target === this.el) {
                this.finish(false);
            }
        });
        this.box = document.createElement('div');
        this.box.className = 'mbx-chooser';
        this.el.appendChild(this.box);
    }

    ensureUnlocked(): Promise<boolean> {
        if (this.vault.status() === 'unlocked') {
            return Promise.resolve(true);
        }
        if (this.pendingPromise) {
            return this.pendingPromise;
        }
        const pending = this.waitForInput();
        this.tryDevice(pending);
        return pending;
    }

    private tryDevice(pending: Promise<boolean>): void {
        void this.vault.openOnDevice().then(opened => {
            if (this.pendingPromise !== pending) return;
            if (opened) this.finish(true);
            else this.show();
        }).catch(error => {
            if (this.pendingPromise !== pending) return;
            this.show();
            this.error(error);
        });
    }

    async askEveryTime(): Promise<boolean> {
        if (this.pendingPromise) return false;
        if (this.vault.status() === 'locked' && !await this.ensureUnlocked()) return false;
        if (this.vault.status() === 'unlocked' && !this.vault.deviceOnly) {
            await this.vault.forgetKey();
            return true;
        }
        const pending = this.waitForInput();
        this.box.textContent = '';
        this.el.hidden = false;
        this.renderSet(true);
        return pending;
    }

    private waitForInput(): Promise<boolean> {
        this.pendingPromise = new Promise<boolean>(resolve => { this.resolvePending = resolve; });
        return this.pendingPromise;
    }

    private error(error: unknown): void {
        const message = this.box.querySelector('.mbx-vault-error');
        if (message) message.textContent = error instanceof Error ? error.message : String(error);
    }

    private show(): void {
        this.el.hidden = false;
        this.render();
    }

    private finish(ok: boolean): void {
        this.el.hidden = true;
        this.box.textContent = '';
        const resolve = this.resolvePending;
        this.resolvePending = null;
        this.pendingPromise = null;
        resolve?.(ok);
    }

    private render(): void {
        this.box.textContent = '';
        if (this.vault.status() === 'locked') {
            this.renderUnlock();
        } else {
            this.renderSet();
        }
    }

    private renderSet(requested = false): void {
        const title = div('mbx-chooser-title', 'Set a WALL passphrase');
        const reason = div('mbx-unlock-note', requested ? 'Enter this passphrase each time you reopen profiles.' : 'This device could not remember an unlock key. Set a WALL passphrase to keep your profiles accessible.');
        const form = document.createElement('form');
        form.className = 'mbx-chooser-form';
        const pass = passInput('mbx-vault-pass', 'passphrase');
        const confirm = passInput('mbx-vault-confirm', 'confirm passphrase');
        const go = document.createElement('button');
        go.id = 'mbx-vault-go';
        go.type = 'submit';
        go.textContent = 'encrypt';
        form.append(pass, confirm, go);
        const err = div('mbx-vault-error', '');
        form.addEventListener('submit', ev => {
            ev.preventDefault();
            if (pass.value.length === 0) {
                err.textContent = 'passphrase required';
                return;
            }
            if (pass.value !== confirm.value) {
                err.textContent = 'passphrases do not match';
                return;
            }
            go.disabled = true;
            void (this.vault.status() === 'unlocked' ? this.vault.requirePassphrase(pass.value) : this.vault.setup(pass.value, requested))
                .then(() => this.finish(true))
                .catch(error => {
                    go.disabled = false;
                    this.error(error);
                });
        });
        this.box.append(title, reason, form, err, profileUnlockHelp('mbx-setup-tip'));
        pass.focus();
    }

    private renderUnlock(): void {
        const title = div('mbx-chooser-title', 'Open saved profiles');
        const reason = div('mbx-unlock-note', this.vault.askEveryTime ? 'Enter your WALL passphrase to open profiles.' : 'Enter your existing WALL passphrase once to open profiles automatically on this device.');
        const form = document.createElement('form');
        form.className = 'mbx-chooser-form';
        const pass = passInput('mbx-vault-pass', 'passphrase');
        const go = document.createElement('button');
        go.id = 'mbx-vault-go';
        go.type = 'submit';
        go.textContent = 'unlock';
        const label = document.createElement('label');
        const ask = document.createElement('input');
        ask.type = 'checkbox';
        ask.checked = this.vault.askEveryTime;
        label.append(ask, ' Ask every time');
        form.append(pass, label, go);
        const err = div('mbx-vault-error', '');
        form.addEventListener('submit', ev => {
            ev.preventDefault();
            go.disabled = true;
            void this.vault.unlock(pass.value, !ask.checked).then(ok => {
                if (ok && !ask.checked && !this.vault.openedAutomatically) {
                    reason.textContent = 'Profiles are open for this session. This device could not remember the unlock key, so keep your WALL passphrase for next time.';
                    const next = document.createElement('button');
                    next.type = 'button';
                    next.textContent = 'Continue';
                    next.addEventListener('click', () => this.finish(true));
                    this.box.replaceChildren(title, reason, next);
                    next.focus();
                } else if (ok) {
                    this.finish(true);
                } else {
                    err.textContent = 'wrong passphrase';
                    pass.value = '';
                    pass.focus();
                }
            }).catch(error => this.error(error)).finally(() => { go.disabled = false; });
        });
        const reset = div('mbx-vault-reset', 'forgot? start over');
        reset.id = 'mbx-vault-reset';
        let armed = false;
        reset.addEventListener('click', () => {
            if (!armed) {
                armed = true;
                reset.textContent = 'really wipe all saved profiles?';
                return;
            }
            this.vault.reset();
            this.el.hidden = true;
            this.box.textContent = '';
            this.tryDevice(this.pendingPromise!);
        });
        if (this.vault.deviceOnly) {
            reason.textContent = 'The saved device key is unavailable. Restore access to your device key store and reopen profiles. If you have a profile export, you can start over and import it.';
            this.box.append(title, reason, reset);
        } else {
            this.box.append(title, reason, form, err, profileUnlockHelp('mbx-migration-tip'), reset);
            pass.focus();
        }
    }
}
