/**
 * Story: the View | Edit top bar.
 *
 * Precondition: sandbox running (integration project).
 */
import { test, expect } from '@playwright/test';

const PHONE = { width: 390, height: 844 };
const DASHBOARD = 'simple-dashboard';

const current = page => page.locator('[data-testid^="mode-"][aria-current="page"]');

const overflow = page =>
  page.evaluate(() => {
    const bar = document.querySelector('nav.sticky');
    const controls = [...bar.querySelectorAll('a, button')]
      .map(el => el.getBoundingClientRect())
      .filter(box => box.width > 0);
    const collides = controls.some((a, i) =>
      controls
        .slice(i + 1)
        .some(b => a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom && b.top < a.bottom)
    );
    return {
      collides,
      page: document.documentElement.scrollWidth - window.innerWidth,
      bar: bar.scrollWidth - bar.clientWidth,
    };
  });

test.describe('View | Edit bar', () => {
  test('the root opens View, and the mode follows the dashboard both ways', async ({ page }) => {
    await page.goto('/');
    await page.waitForURL('**/project');
    await expect(current(page)).toHaveText('View');

    await page.goto(`/project/${DASHBOARD}`);
    await page.getByRole('link', { name: 'Edit', exact: true }).click();
    await page.waitForURL(`**/workspace/dashboard/${DASHBOARD}`);
    await expect(current(page)).toHaveText('Edit');

    await page.getByRole('link', { name: 'View', exact: true }).click();
    await page.waitForURL(`**/project/${DASHBOARD}`);
    await expect(current(page)).toHaveText('View');
  });

  test('the Agent button is pressed on the agent page, where neither mode is', async ({ page }) => {
    await page.goto('/project');
    await page.getByTestId('top-nav-agent').click();
    await page.waitForURL('**/agent**');
    await expect(page.getByTestId('top-nav-agent')).toHaveAttribute('aria-current', 'page');
    await expect(current(page)).toHaveCount(0);
  });

  test('an old runs link opens Runs beside the Library and keeps its run', async ({ page }) => {
    await page.goto('/runs?run=abc');
    await page.waitForURL('**/workspace/runs?run=abc');
    await expect(page.getByTestId('runs-view')).toBeVisible();
    await expect(page.getByTestId('workspace-view-switcher-runs')).toHaveAttribute(
      'data-active',
      'true'
    );
    await expect(current(page)).toHaveText('Edit');
    await expect(page.getByTestId('workspace-right-rail')).toHaveCount(0);
  });

  test('leaving Runs for another view keeps the soft reload on', async ({ page }) => {
    await page.goto('/workspace/runs');
    await expect(page.getByTestId('runs-view')).toBeVisible();
    await page.getByTestId('workspace-view-switcher-project').click();
    await expect(page.getByTestId('workspace-middle-project')).toBeVisible();
    await expect(page.getByTestId('workspace-right-rail')).toBeVisible();
    await expect.poll(() => page.evaluate(() => window.__VISIVO_SOFT_RELOAD__)).toBe(true);
  });

  for (const width of [1440, 1024, 820, PHONE.width]) {
    test(`the bar fits at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 844 });
      for (const path of ['/project', '/workspace', '/workspace/runs', '/agent']) {
        await page.goto(path);
        await expect(page.getByTestId('top-nav-agent')).toBeVisible();
        expect(await overflow(page)).toEqual({ collides: false, page: 0, bar: 0 });
      }
    });
  }

  test('a phone is for viewing', async ({ page }) => {
    await page.setViewportSize(PHONE);
    await page.goto('/project');
    await expect(page.getByTestId('top-nav-agent')).toBeVisible();
    await expect(page.getByTestId('mode-switch')).toHaveCount(0);

    await page.goto('/agent');
    await page.getByRole('link', { name: 'View', exact: true }).click();
    await page.waitForURL('**/project');
  });
});
