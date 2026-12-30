import type { Page } from 'playwright-core';

export async function dismissUi(page: Page): Promise<void> {
    for (let i = 0; i < 6; i++) {
        const walkCancel = page.locator('button.rs2b0t-walkmap-cancel');
        if (await walkCancel.isVisible().catch(() => false)) {
            await walkCancel.click({ timeout: 3_000 }).catch(() => undefined);
            await page.waitForTimeout(150);
            continue;
        }
        const modalClose = page.locator('.rs2b0t-modal-backdrop .rs2b0t-modal-header button').filter({ hasText: '✕' });
        if (await modalClose.first().isVisible().catch(() => false)) {
            await modalClose.first().click({ timeout: 3_000 }).catch(() => undefined);
            await page.waitForTimeout(150);
            continue;
        }
        const backdrop = page.locator('.rs2b0t-modal-backdrop');
        if (await backdrop.isVisible().catch(() => false)) {
            await page.keyboard.press('Escape');
            await page.waitForTimeout(150);
            continue;
        }
        break;
    }
    await page.evaluate(() => {
        document.querySelectorAll('.rs2b0t-modal-backdrop').forEach(el => {
            (el as HTMLElement).style.display = 'none';
        });
        document.querySelectorAll('.rs2b0t-walkmap-overlay').forEach(el => el.remove());
    });
}

export async function setMapPicker(page: Page, key: string, value: string): Promise<void> {
    await page.evaluate(
        ([k, v]) => {
            const g = globalThis as typeof globalThis & {
                __rs2b0t?: { SettingsStore?: { save(n: string, key: string, raw: string): void } };
            };
            if (g.__rs2b0t?.SettingsStore?.save) {
                g.__rs2b0t.SettingsStore.save('MapPicker', k, v);
                return;
            }
            sessionStorage.setItem(`rs2b0t:set:MapPicker:${k}`, v);
            try {
                localStorage.setItem(`rs2b0t:set:MapPicker:${k}`, v);
            } catch {
                /* private mode */
            }
        },
        [key, value] as const
    );
}

export async function openPicker(page: Page, { allowHttpError = false } = {}): Promise<void> {
    await dismissUi(page);
    await page.getByRole('button', { name: /Browse/i }).click({ timeout: 10_000 });
    const search = page.locator('input.rs2b0t-input[placeholder*="search"]');
    await search.waitFor({ state: 'visible', timeout: 10_000 });
    await search.fill('WalkTo');
    await page.waitForTimeout(200);
    await page.locator('.rs2b0t-library-card').filter({ hasText: /WalkTo/i }).first().click();
    await page.waitForTimeout(250);
    await page.locator('button.rs2b0t-param-edit').filter({ hasText: /Edit parameters/i }).click();
    await page.waitForTimeout(250);
    await page.getByRole('button', { name: /Pick on Map/i }).click();
    await page.locator('canvas.rs2b0t-walkmap-canvas').waitFor({ state: 'visible', timeout: 60_000 });
    await page.waitForFunction(
        allowHttpError => {
            const t = document.querySelector('.rs2b0t-walkmap-status')?.textContent ?? '';
            return /zoom /.test(t) && !/loading collision/i.test(t) && (allowHttpError || !/HTTP \d+/.test(t));
        },
        allowHttpError,
        { timeout: 60_000 }
    );
}
