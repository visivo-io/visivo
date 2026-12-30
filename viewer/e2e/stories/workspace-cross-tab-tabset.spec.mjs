/**
 * Story: each browser tab keeps its own workspace tab set (e2e-gap-review.md
 * #13, VIS-2018).
 *
 * Workspace.jsx saves the open-tab set in sessionStorage, which belongs to one
 * browser tab. A second browser tab on the same profile can no longer
 * overwrite it, and a parked tab survives a reload of its own browser tab.
 */

import { test, expect } from '@playwright/test';
import { BASE_URL, API } from '../helpers/sandbox.mjs';

async function listExplorationIds(page) {
  const res = await page.request.get(`${API}/api/explorations/`).catch(() => null);
  if (!res || !res.ok()) return [];
  const data = await res.json().catch(() => []);
  return (data || []).map(e => e.id);
}

const savedTabIds = page =>
  page.evaluate(() => {
    const ids = [];
    for (const key of Object.keys(sessionStorage)) {
      if (!key.startsWith('visivo.workspace.tabs.')) continue;
      try {
        for (const t of JSON.parse(sessionStorage.getItem(key))?.tabs || []) ids.push(t.id);
      } catch {
        /* malformed entry */
      }
    }
    return ids;
  });

// Two pages from one manually created context: tracing it alongside the
// unused default context hits a Playwright trace-artifact ENOENT here.
test.use({ trace: 'off', screenshot: 'off' });

test.describe('Workspace tab set is per browser tab (#13)', () => {
  test.setTimeout(60000);

  let idsBeforeTest = [];

  test.beforeEach(async ({ page }) => {
    idsBeforeTest = await listExplorationIds(page);
  });

  test.afterEach(async ({ page }) => {
    const idsAfter = await listExplorationIds(page);
    for (const id of idsAfter.filter(i => !idsBeforeTest.includes(i))) {
      await page.request.delete(`${API}/api/explorations/${id}/`).catch(() => {});
    }
  });

  test("a second browser tab does not overwrite the first tab's parked exploration", async ({
    browser,
  }) => {
    const context = await browser.newContext();

    const pageB = await context.newPage();
    await pageB.goto(`${BASE_URL}/workspace`);
    await pageB.waitForLoadState('networkidle');
    await expect(pageB.getByTestId('workspace-view-switcher')).toBeVisible({ timeout: 15000 });

    const pageA = await context.newPage();
    await pageA.goto(`${BASE_URL}/workspace/exploration`);
    await pageA.waitForLoadState('networkidle');
    await expect(pageA.getByTestId('workspace-middle-explorer')).toBeVisible({ timeout: 15000 });
    await pageA.getByTestId('explorer-home-new-exploration').click();
    await expect(pageA.getByTestId('workspace-middle-exploration')).toBeVisible({ timeout: 15000 });
    await pageA.waitForURL(/\/workspace\/exploration\/exp_/, { timeout: 10000 });
    const explorationId = new URL(pageA.url()).pathname.split('/').pop();
    const tabId = `exploration:${explorationId}`;

    // Park the exploration so a reload from the bare root must restore it
    // from storage (its own deep-link URL would re-open it regardless).
    await pageA.getByTestId('workspace-view-switcher-project').click();
    await expect(pageA.getByTestId(`workspace-tab-${tabId}`)).toHaveAttribute(
      'data-active',
      'false'
    );
    await pageA.waitForFunction(
      () => !window.location.pathname.includes('/workspace/exploration/'),
      { timeout: 10000 }
    );
    await expect.poll(async () => (await savedTabIds(pageA)).includes(tabId)).toBe(true);
    expect(await savedTabIds(pageB)).not.toContain(tabId);

    await pageB.getByTestId('workspace-view-switcher-semantic-layer').click();
    await expect(pageB.getByTestId('workspace-view-switcher-semantic-layer')).toHaveAttribute(
      'data-active',
      'true'
    );
    expect(await savedTabIds(pageA)).toContain(tabId);

    await pageA.reload();
    await pageA.waitForLoadState('networkidle');
    await expect(pageA.getByTestId('workspace-route-root')).toBeVisible({ timeout: 15000 });
    await expect(pageA.getByTestId(`workspace-tab-${tabId}`)).toBeVisible({ timeout: 10000 });

    await context.close();
  });
});
