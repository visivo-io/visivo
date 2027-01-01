/**
 * Story: the Conversations page (VIS-1946).
 *
 * The agent endpoints are answered by a small fake (helpers/fakeAgent), so the
 * story needs no model and no key, and runs read-only against the shared
 * sandbox. The fake keeps each conversation's own messages and its reply
 * names what that conversation has seen, so the page can show whether
 * two conversations kept separate contexts. Whether the real backend does is
 * pinned in tests/agent/test_conversation.py and the restart in
 * tests/agent/test_conversation_list.py.
 *
 * Precondition: sandbox running (integration project).
 */

import { test, expect } from '@playwright/test';
import { BASE_URL } from '../helpers/sandbox.mjs';
import { routeAgent } from '../helpers/fakeAgent.mjs';

async function openPage(page, viewport = { width: 1440, height: 900 }) {
  await page.setViewportSize(viewport);
  await routeAgent(page);
  await page.goto(`${BASE_URL}/agent`);
  await expect(page.getByTestId('conversations-page')).toBeVisible({ timeout: 30000 });
}

async function ask(page, text) {
  await page.getByLabel('What should the agent do?').fill(text);
  await page.getByTestId('agent-send').click();
  await expect(page.getByTestId('agent-turn-agent').last()).toContainText(text);
}

const rows = page => page.getByTestId('conversation-row');

test.describe('Conversations', () => {
  test('each turn shows when it was sent, in its top right', async ({ page }) => {
    await openPage(page);
    await ask(page, 'when was this');

    for (const role of ['user', 'agent']) {
      const turn = page.getByTestId(`agent-turn-${role}`).last();
      const time = turn.getByTestId('agent-turn-time');
      await expect(time).toHaveAttribute('datetime', /^2026-12-01T09:0/);
      await expect(time).toHaveText(/Dec 1, .*\d:\d\d/);
      const turnBox = await turn.boundingBox();
      const timeBox = await time.boundingBox();
      expect(turnBox.x + turnBox.width - (timeBox.x + timeBox.width)).toBeLessThan(24);
      expect(timeBox.y - turnBox.y).toBeLessThan(24);
    }
  });

  test('two conversations keep separate contexts', async ({ page }) => {
    await openPage(page);

    await ask(page, 'remember platypus');
    await expect(page).toHaveURL(/\/agent\/c1$/);

    await page.getByTestId('conversation-new').click();
    await expect(page).toHaveURL(/\/agent$/);
    await expect(page.getByTestId('conversation-title')).toHaveText('New conversation');
    await ask(page, 'what animal?');
    await expect(page).toHaveURL(/\/agent\/c2$/);
    await expect(page.getByTestId('agent-turn-agent').last()).not.toContainText('platypus');

    await rows(page).filter({ hasText: 'remember platypus' }).getByRole('button').first().click();
    await expect(page).toHaveURL(/\/agent\/c1$/);
    await ask(page, 'and now?');
    await expect(page.getByTestId('agent-turn-agent').last()).toContainText('remember platypus');
    await expect(rows(page)).toHaveCount(2);
  });

  test('rename, search and delete', async ({ page }) => {
    await openPage(page);
    await ask(page, 'chart revenue');
    await page.getByTestId('conversation-new').click();
    await ask(page, 'model costs');

    await rows(page).filter({ hasText: 'chart revenue' }).hover();
    await page.getByRole('button', { name: 'Rename chart revenue' }).click();
    await page.getByLabel('Conversation title').fill('Revenue work');
    await page.getByLabel('Conversation title').press('Enter');
    await expect(rows(page).filter({ hasText: 'Revenue work' })).toHaveCount(1);

    await page.getByPlaceholder('Search conversations').fill('costs');
    await expect(rows(page)).toHaveCount(1);
    await expect(rows(page)).toContainText('model costs');
    await page.getByPlaceholder('Search conversations').fill('');
    await expect(rows(page)).toHaveCount(2);

    await rows(page).filter({ hasText: 'model costs' }).hover();
    await page.getByRole('button', { name: 'Delete model costs' }).click();
    await page
      .getByTestId('conversation-delete-confirm')
      .getByRole('button', { name: 'Delete' })
      .click();
    await expect(rows(page)).toHaveCount(1);
    await expect(page).toHaveURL(/\/agent$/);
  });

  test('the bare URL opens the newest conversation', async ({ page }) => {
    await openPage(page);
    await ask(page, 'older');
    await page.getByTestId('conversation-new').click();
    await ask(page, 'newest');

    await page.goto(`${BASE_URL}/agent`);

    await expect(page).toHaveURL(/\/agent\/c2$/);
    await expect(page.getByTestId('conversation-title')).toHaveText('newest');
  });

  test('a reload keeps the open conversation', async ({ page }) => {
    await openPage(page);
    await ask(page, 'keep me');

    await page.reload();

    await expect(page.getByTestId('conversation-title')).toHaveText('keep me');
    await expect(page.getByTestId('agent-turn-user')).toContainText('keep me');
  });

  test('at phone width the list hides behind the back arrow', async ({ page }) => {
    await openPage(page, { width: 390, height: 844 });
    await ask(page, 'first');
    await page.getByTestId('conversations-back').click();

    await expect(page.getByRole('navigation', { name: 'Conversations' })).toBeVisible();
    await expect(page.getByTestId('agent-prompt')).toHaveCount(0);

    await page.getByTestId('conversation-new').click();
    await expect(page.getByTestId('conversation-title')).toHaveText('New conversation');
    await expect(page.getByRole('navigation', { name: 'Conversations' })).toHaveCount(0);
  });
});
