import { settingOptionLabel, type SettingDef, type SettingsSchema } from '../runtime/Settings.js';
import { selectedOptions } from '../runtime/optionSelection.js';
import { el } from './dom.js';
import { WorldMapPicker } from './WorldMapPicker';

interface SettingGroup {
    name: string;
    keys: string[];
}

export function groupSchema(schema: SettingsSchema): SettingGroup[] {
    const byName = new Map<string, string[]>([['', []]]);
    for (const [key, def] of Object.entries(schema)) {
        const name = def.group ?? '';
        const keys = byName.get(name);
        if (keys) {
            keys.push(key);
        } else {
            byName.set(name, [key]);
        }
    }
    return [...byName.entries()].filter(([, keys]) => keys.length > 0).map(([name, keys]) => ({ name, keys }));
}

export function isVisible(def: SettingDef, valueOf: (key: string) => string): boolean {
    return conditions(def).every(test => {
        const ticked = new Set(valueOf(test.key).split(',').map(v => v.trim().toLowerCase()));
        return test.anyOf.some(v => ticked.has(v.toLowerCase()));
    });
}

function conditions(def: SettingDef) {
    return def.showIf ? [def.showIf, ...(def.showIfAll ?? [])] : def.showIfAll ?? [];
}

export function visibilityDeps(schema: SettingsSchema): Set<string> {
    const deps = new Set<string>();
    for (const def of Object.values(schema)) {
        for (const test of conditions(def)) deps.add(test.key);
    }
    return deps;
}

/** Keys whose change must re-render the panel: visibility deps plus any setting that drives another setting's control (csvToggle). */
export function refreshDeps(schema: SettingsSchema): Set<string> {
    const deps = visibilityDeps(schema);
    for (const def of Object.values(schema)) {
        if (def.csvToggle) {
            deps.add(def.csvToggle);
        }
    }
    return deps;
}

type ControlKind =
    | 'checkbox' | 'slider' | 'number' | 'dropdown' | 'text' | 'color' | 'multiselect' | 'choices' | 'taglist' | 'tile' | 'csv';

export function resolveControl(def: SettingDef, valueOf?: (key: string) => string): ControlKind {
    switch (def.type) {
        case 'boolean':
            return 'checkbox';
        case 'number':
            return def.min !== undefined && def.max !== undefined ? 'slider' : 'number';
        case 'tile':
            return 'tile';
        case 'string':
            if (def.color) {
                return 'color';
            }
            return def.options && def.options.length > 0 ? 'dropdown' : 'text';
        case 'string[]':
            if (def.selectionMode === 'includeExclude') return 'choices';
            if (def.csvToggle && valueOf && valueOf(def.csvToggle) === 'csv') {
                return 'csv';
            }
            return def.options && def.options.length > 0 ? 'multiselect' : 'taglist';
    }
}

function numberStep(def: SettingDef): string {
    if (def.step !== undefined && Number.isFinite(def.step) && def.step > 0) {
        return String(def.step);
    }
    // Fractional ranges need a fractional step; integers keep step=1.
    if (
        def.min !== undefined &&
        def.max !== undefined &&
        (def.min % 1 !== 0 || def.max % 1 !== 0 || (typeof def.default === 'number' && def.default % 1 !== 0))
    ) {
        return '0.01';
    }
    return '1';
}

/** Normalize #RGB / #RRGGBB for <input type="color"> (needs #rrggbb). */
function toColorInputValue(raw: string, fallback = '#000000'): string {
    const t = raw.trim().replace(/^#/, '');
    if (/^[0-9a-fA-F]{6}$/.test(t)) {
        return `#${t.toLowerCase()}`;
    }
    if (/^[0-9a-fA-F]{3}$/.test(t)) {
        return `#${t[0]}${t[0]}${t[1]}${t[1]}${t[2]}${t[2]}`.toLowerCase();
    }
    const fb = fallback.replace(/^#/, '');
    if (/^[0-9a-fA-F]{6}$/.test(fb)) {
        return `#${fb.toLowerCase()}`;
    }
    return '#000000';
}

function listItems(value: string): string[] {
    return value.split(',').map(s => s.trim()).filter(s => s.length > 0);
}

function isTruthy(value: string): boolean {
    const normalized = value.trim().toLowerCase();
    return normalized === 'true' || normalized === '1' || normalized === 'yes';
}

export function summarize(def: SettingDef, value: string, valueOf?: (key: string) => string): string {
    switch (resolveControl(def, valueOf)) {
        case 'checkbox':
            return isTruthy(value) ? 'on' : 'off';
        case 'choices': {
            const options = def.options ?? [];
            const count = selectedOptions(listItems(value), options).length;
            return `${count} do, ${options.length - count} skip`;
        }
        case 'multiselect':
        case 'taglist':
        case 'csv': {
            const items = listItems(value);
            return items.length > 0 ? items.map(item => settingOptionLabel(def, item)).join(', ') : '(none)';
        }
        case 'dropdown':
            return settingOptionLabel(def, value);
        case 'tile': {
            const [x, z] = value.split(',').map(s => s.trim());
            return x && z ? `${x}, ${z}` : value;
        }
        case 'text':
            return value.trim().length > 0 ? value.trim() : '(empty)';
        case 'color': {
            const t = value.trim();
            return t.length > 0 ? t : '(empty)';
        }
        default:
            return value;
    }
}

interface ControlOptions {
    disabled: boolean;
    registerRefresh?: (refresh: () => void) => void;
}

interface ParamControl {
    edit(def: SettingDef, current: string, onChange: (raw: string) => void, opts: ControlOptions): HTMLElement;
}

const CONTROLS: Record<ControlKind, ParamControl> = {
    checkbox: {
        edit(_def, current, onChange, { disabled }) {
            const box = el('input', 'rs2b0t-param-cb');
            box.type = 'checkbox';
            box.disabled = disabled;
            box.checked = isTruthy(current);
            box.addEventListener('change', () => onChange(box.checked ? 'true' : 'false'));
            const wrap = el('div', 'rs2b0t-ctl-checkbox');
            wrap.appendChild(box);
            return wrap;
        }
    },
    slider: {
        edit(def, current, onChange, { disabled }) {
            const wrap = el('div', 'rs2b0t-ctl-slider');
            const step = numberStep(def);
            const range = el('input', 'rs2b0t-param-range');
            range.type = 'range';
            range.min = String(def.min ?? 0);
            range.max = String(def.max ?? 100);
            range.step = step;
            range.value = current;
            range.disabled = disabled;
            const num = el('input', 'rs2b0t-param-num');
            num.type = 'number';
            num.min = range.min;
            num.max = range.max;
            num.step = step;
            num.value = current;
            num.disabled = disabled;
            const rng = el('span', 'rs2b0t-param-rangelbl');
            rng.textContent = `${range.min}–${range.max}`;
            range.addEventListener('input', () => {
                num.value = range.value;
                onChange(range.value);
            });
            num.addEventListener('input', () => {
                range.value = num.value;
                onChange(num.value);
            });
            num.addEventListener('change', () => {
                range.value = num.value;
                onChange(num.value);
            });
            wrap.appendChild(range);
            wrap.appendChild(num);
            wrap.appendChild(rng);
            return wrap;
        }
    },
    number: {
        edit(def, current, onChange, { disabled }) {
            const num = el('input', 'rs2b0t-param-num');
            num.type = 'number';
            if (def.min !== undefined) num.min = String(def.min);
            if (def.max !== undefined) num.max = String(def.max);
            num.step = numberStep(def);
            num.value = current;
            num.disabled = disabled;
            num.addEventListener('change', () => onChange(num.value.trim()));
            const wrap = el('div', 'rs2b0t-ctl-number');
            wrap.appendChild(num);
            return wrap;
        }
    },
    color: {
        edit(def, current, onChange, { disabled }) {
            const wrap = el('div', 'rs2b0t-ctl-color');
            Object.assign(wrap.style, { display: 'flex', alignItems: 'center', gap: '8px' });
            const fallback = typeof def.default === 'string' ? def.default : '#000000';
            const pick = document.createElement('input');
            pick.type = 'color';
            pick.className = 'rs2b0t-param-color';
            pick.value = toColorInputValue(current, fallback);
            pick.disabled = disabled;
            pick.title = 'Pick colour';
            Object.assign(pick.style, {
                width: '36px',
                height: '28px',
                padding: '0',
                border: '1px solid #333',
                background: '#111',
                cursor: disabled ? 'default' : 'pointer'
            });
            const hex = el('input', 'rs2b0t-param-text');
            hex.type = 'text';
            hex.value = current.startsWith('#') ? current : (current ? `#${current}` : fallback);
            hex.disabled = disabled;
            hex.placeholder = '#RRGGBB';
            hex.spellcheck = false;
            Object.assign(hex.style, { width: '7.5em', fontFamily: 'monospace' });
            pick.addEventListener('input', () => {
                hex.value = pick.value;
                onChange(pick.value);
            });
            hex.addEventListener('change', () => {
                const raw = hex.value.trim();
                const normalized = toColorInputValue(raw, fallback);
                pick.value = normalized;
                // Persist what the user typed if it was already a valid hex; else normalized.
                onChange(/^#?[0-9a-fA-F]{3}([0-9a-fA-F]{3})?$/.test(raw) ? (raw.startsWith('#') ? raw : `#${raw}`) : normalized);
            });
            wrap.appendChild(pick);
            wrap.appendChild(hex);
            return wrap;
        }
    },
    dropdown: {
        edit(def, current, onChange, { disabled }) {
            const sel = el('select', 'rs2b0t-param-select');
            sel.disabled = disabled;
            const options = [...(def.options ?? [])];
            const value = current.trim();
            const match = options.find(o => o.toLowerCase() === value.toLowerCase());
            if (def.allowCustomOption && match === undefined) options.push(value);
            for (const opt of options) {
                const o = document.createElement('option');
                o.value = opt;
                o.textContent = settingOptionLabel(def, opt);
                sel.appendChild(o);
            }
            sel.value = match ?? (def.allowCustomOption ? value : String(def.default));
            sel.addEventListener('change', () => onChange(sel.value));
            const wrap = el('div', 'rs2b0t-ctl-dropdown');
            wrap.appendChild(sel);
            return wrap;
        }
    },
    text: {
        edit(_def, current, onChange, { disabled }) {
            const input = el('input', 'rs2b0t-param-text');
            input.type = 'text';
            input.value = current;
            input.disabled = disabled;
            input.addEventListener('change', () => onChange(input.value.trim()));
            const wrap = el('div', 'rs2b0t-ctl-text');
            wrap.appendChild(input);
            return wrap;
        }
    },
    choices: {
        edit(def, current, onChange, { disabled, registerRefresh }) {
            const wrap = el('div', 'rs2b0t-ctl-choices');
            const options = def.options ?? [];
            const selected = new Set(selectedOptions(listItems(current), options));
            const controls: Array<{ option: string; row: HTMLElement; status: HTMLElement; yes: HTMLButtonElement; no: HTMLButtonElement }> = [];
            const updateChoices = () => {
                for (const { option, yes, no } of controls) {
                    yes.setAttribute('aria-pressed', String(selected.has(option)));
                    no.setAttribute('aria-pressed', String(!selected.has(option)));
                }
            };
            const save = () => {
                updateChoices();
                onChange(options.map(option => `${selected.has(option) ? '+' : '-'}${option}`).join(', '));
            };
            const button = (text: string, label: string, click: () => void) => {
                const control = el('button', 'rs2b0t-button');
                control.type = 'button';
                control.textContent = text;
                control.setAttribute('aria-label', label);
                control.disabled = disabled;
                control.addEventListener('click', click);
                return control;
            };
            const bulk = el('div', 'rs2b0t-param-choice-actions');
            bulk.append(
                button('+ Do all', 'Do all', () => { options.forEach(option => selected.add(option)); save(); }),
                button('- Skip all', 'Skip all', () => { selected.clear(); save(); })
            );
            wrap.appendChild(bulk);
            for (const option of options) {
                const row = el('div', 'rs2b0t-param-choice');
                const label = settingOptionLabel(def, option);
                const name = el('span', 'rs2b0t-param-choice-name');
                name.textContent = label;
                const status = el('span', 'rs2b0t-param-choice-status');
                const yes = button('+', `Do ${label}`, () => { selected.add(option); save(); });
                const no = button('-', `Skip ${label}`, () => { selected.delete(option); save(); });
                row.append(yes, no, name, status);
                wrap.appendChild(row);
                controls.push({ option, row, status, yes, no });
            }
            updateChoices();
            if (def.optionStatuses) {
                const refresh = () => {
                    const statuses = def.optionStatuses!();
                    for (const { option, row, status } of controls) {
                        const state = statuses[option] ?? 'unknown';
                        row.classList.toggle('is-complete', state === 'complete');
                        status.textContent = state === 'complete' ? '✓ Complete' : state === 'unknown' ? 'Status unknown' : '';
                    }
                };
                refresh();
                registerRefresh?.(refresh);
            }
            return wrap;
        }
    },
    multiselect: {
        edit(def, current, onChange, { disabled }) {
            const wrap = el('div', 'rs2b0t-ctl-chips');
            const selected = new Set(listItems(current).map(s => s.toLowerCase()));
            const opts = def.options ?? [];
            const boxes: HTMLInputElement[] = [];
            opts.forEach(opt => {
                const chip = el('label', 'rs2b0t-param-chip');
                const box = el('input', 'rs2b0t-param-chipbox');
                box.type = 'checkbox';
                box.disabled = disabled;
                box.checked = selected.has(opt.toLowerCase());
                box.addEventListener('change', () => {
                    const chosen = opts.filter((_, i) => boxes[i].checked);
                    onChange(chosen.join(', '));
                });
                boxes.push(box);
                chip.appendChild(box);
                chip.appendChild(document.createTextNode(settingOptionLabel(def, opt)));
                wrap.appendChild(chip);
            });
            return wrap;
        }
    },
    taglist: {
        edit(_def, current, onChange, { disabled }) {
            const wrap = el('div', 'rs2b0t-ctl-chips');
            const items = listItems(current);
            const commit = () => onChange(items.join(', '));
            const rebuild = () => {
                wrap.replaceChildren();
                items.forEach((item, i) => {
                    const chip = el('span', 'rs2b0t-param-tag');
                    chip.appendChild(document.createTextNode(item));
                    if (!disabled) {
                        const x = el('button', 'rs2b0t-param-tagx');
                        x.type = 'button';
                        x.textContent = '✕';
                        x.addEventListener('click', () => { items.splice(i, 1); commit(); rebuild(); });
                        chip.appendChild(x);
                    }
                    wrap.appendChild(chip);
                });
                if (!disabled) {
                    const add = el('input', 'rs2b0t-param-tagadd');
                    add.type = 'text';
                    add.placeholder = '+ add';
                    add.addEventListener('keydown', e => {
                        if (e.key === 'Enter' && add.value.trim()) {
                            items.push(add.value.trim());
                            commit();
                            rebuild();
                        }
                    });
                    wrap.appendChild(add);
                }
            };
            rebuild();
            return wrap;
        }
    },
    csv: {
        edit(_def, current, onChange, { disabled }) {
            const wrap = el('div', 'rs2b0t-ctl-csv');
            Object.assign(wrap.style, { display: 'flex', flexDirection: 'column', gap: '6px' });

            const ta = document.createElement('textarea');
            ta.className = 'rs2b0t-param-text rs2b0t-param-csvtext';
            ta.value = current;
            ta.rows = 3;
            ta.disabled = disabled;
            ta.spellcheck = false;
            ta.placeholder = 'comma-separated values, e.g. Bones, Ashes, Coins';
            Object.assign(ta.style, { width: '100%', resize: 'vertical', fontFamily: 'monospace', fontSize: '12px' });
            ta.addEventListener('change', () => onChange(ta.value.trim()));

            const btnRow = el('div', 'rs2b0t-ctl-csvbtns');
            Object.assign(btnRow.style, { display: 'flex', gap: '6px' });

            const copy = el('button', 'rs2b0t-button');
            copy.type = 'button';
            copy.textContent = 'Copy';
            copy.disabled = disabled;
            copy.addEventListener('click', async () => {
                try {
                    await navigator.clipboard.writeText(ta.value);
                    copy.textContent = 'Copied!';
                    setTimeout(() => { copy.textContent = 'Copy'; }, 1000);
                } catch {
                    // clipboard may be blocked by permissions policy
                }
            });

            const paste = el('button', 'rs2b0t-button');
            paste.type = 'button';
            paste.textContent = 'Paste';
            paste.disabled = disabled;
            paste.addEventListener('click', async () => {
                try {
                    const text = await navigator.clipboard.readText();
                    if (text) {
                        ta.value = text.trim();
                        onChange(ta.value);
                    }
                } catch {
                    // clipboard read may be denied by permissions policy
                }
            });

            btnRow.appendChild(copy);
            btnRow.appendChild(paste);
            wrap.appendChild(ta);
            wrap.appendChild(btnRow);
            return wrap;
        }
    },
    tile: {
        edit(_def, current, onChange, { disabled }) {
            const wrap = el('div', 'rs2b0t-ctl-tile');
            const parts = current.split(',').map(s => s.trim());
            const fields: HTMLInputElement[] = [];

            (['x', 'z', 'lvl'] as const).forEach((name, i) => {
                const f = el('label', 'rs2b0t-param-tilef');
                f.appendChild(document.createTextNode(name));
                const inp = el('input', 'rs2b0t-param-tilein');
                inp.type = 'number';
                inp.value = parts[i] ?? '0';
                inp.disabled = disabled;
                inp.addEventListener('change', () => onChange(fields.map(x => x.value.trim() || '0').join(',')));
                fields.push(inp);
                f.appendChild(inp);
                wrap.appendChild(f);
            });

            if (!disabled) {
                const pickBtn = document.createElement('button');
                pickBtn.className = 'rs2b0t-button';
                pickBtn.type = 'button';
                pickBtn.textContent = 'Pick on Map';
                pickBtn.style.marginLeft = '8px';
                pickBtn.style.alignSelf = 'flex-end';

                pickBtn.addEventListener('click', async () => {
                    const result = await WorldMapPicker.open();
                    if (result) {
                        const { x, z, level } = result;
                        fields[0].value = String(x);
                        fields[1].value = String(z);
                        fields[2].value = String(level);
                        onChange(`${x},${z},${level}`);
                    }
                });

                wrap.appendChild(pickBtn);
            }

            return wrap;
        }
    }
};

export function renderControl(def: SettingDef, current: string, onChange: (raw: string) => void, opts: ControlOptions, valueOf?: (key: string) => string): HTMLElement {
    return CONTROLS[resolveControl(def, valueOf)].edit(def, current, onChange, opts);
}
