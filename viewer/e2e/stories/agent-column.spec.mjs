/**
 * Story: the agent column beside every project page (VIS-2036).
 *
 * The agent endpoints are answered by helpers/fakeAgent, so this needs no model
 * and writes nothing.
 *
 * Precondition: sandbox running (integration project).
 */
import { test, expect } from '@playwright/test';
import { routeAgent } from '../helpers/fakeAgent.mjs';

const DASHBOARD = 'simple-dashboard';
const column = page => page.getByTestId('agent-column');
const agentButton = page => page.getByTestId('top-nav-agent');
const overflow = page =>
  page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);

async function open(page, path, viewport = { width: 1440, height: 900 }) {
  await page.setViewportSize(viewport);
  await routeAgent(page);
  await page.goto(path);
  await agentButton(page).click();
  await expect(column(page)).toBeVisible({ timeout: 30000 });
}

async function ask(page, text) {
  await page.getByLabel('What should the agent do?').fill(text);
  await page.getByTestId('agent-send').click();
  await expect(page.getByTestId('agent-turn-agent').last()).toContainText(text);
}

test.describe('Agent column', () => {
  test('one conversation from View to Edit to the Conversations page and back', async ({ page }) => {
    await open(page, `/project/${DASHBOARD}`);
    await ask(page, 'explain this dashboard');
    await expect(page).toHaveURL(new RegExp(`/project/${DASHBOARD}$`));

    await page.getByTestId('mode-edit').click();
    await page.waitForURL(`**/workspace/dashboard/${DASHBOARD}`);
    await expect(page.getByTestId('agent-turn-agent')).toContainText('explain this dashboard');

    await column(page).getByRole('link', { name: 'Conversations' }).click();
    await page.waitForURL('**/agent/c1');
    await expect(column(page)).toHaveCount(0);
    await expect(page.getByTestId('conversation-row')).toContainText(DASHBOARD);

    await agentButton(page).click();
    await page.waitForURL(`**/workspace/dashboard/${DASHBOARD}`);
    await expect(column(page)).toBeVisible();
  });

  test('in Edit at 1440 the Library folds and the canvas keeps its room', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await routeAgent(page);
    await page.goto(`/workspace/dashboard/${DASHBOARD}`);
    const rail = page.getByTestId('workspace-left-rail-container');
    const width = async locator => (await locator.boundingBox()).width;
    await expect.poll(() => width(rail)).toBeGreaterThan(200);

    await page.keyboard.press('ControlOrMeta+j');
    await expect(column(page)).toBeVisible();
    await expect.poll(() => width(rail)).toBe(48);
    expect(await width(page.getByTestId('workspace-middle-container'))).toBeGreaterThanOrEqual(480);

    await page.keyboard.press('ControlOrMeta+j');
    await expect(column(page)).toHaveCount(0);
    await expect.poll(() => width(rail)).toBeGreaterThan(200);
  });

  test('it stays in view, below the bar, while the page scrolls', async ({ page }) => {
    await open(page, `/project/${DASHBOARD}`);
    await page.evaluate(() => window.scrollTo(0, 600));
    await expect.poll(async () => (await column(page).boundingBox()).y).toBe(56);
  });

  for (const width of [1440, 1024, 820, 390]) {
    test(`nothing overflows sideways at ${width}px`, async ({ page }) => {
      test.slow();
      await open(page, '/project', { width, height: 844 });
      for (const path of ['/project', `/project/${DASHBOARD}`, '/workspace', '/workspace/runs']) {
        await page.goto(path);
        await expect(column(page)).toBeVisible();
        expect(await overflow(page), path).toBeLessThanOrEqual(0);
      }
    });
  }

  test('on a phone it covers the page, and closing gives the page back', async ({ page }) => {
    await open(page, `/project/${DASHBOARD}`, { width: 390, height: 844 });
    const box = await column(page).boundingBox();
    expect(box.width).toBe(390);
    expect(box.y + box.height).toBe(844);
    await page.keyboard.press('Escape');
    await expect(column(page)).toHaveCount(0);
    await expect(agentButton(page)).toBeFocused();
  });
});
