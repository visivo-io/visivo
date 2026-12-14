/**
 * Story: the Conversations page (VIS-1946).
 *
 * The agent endpoints are answered by a small fake in this file, so the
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

const AGENT = /\/api\/(projects\/[^/]+\/)?agent\/(.*)$/;

function fakeAgent() {
  const conversations = new Map();
  let clock = Date.parse('2026-12-01T09:00:00Z');
  const tick = () => new Date((clock += 60_000)).toISOString();
  const summary = ({ transcript, ...rest }) => ({ ...rest, turns: transcript.length });

  return async route => {
    const request = route.request();
    const [, , rest] = request.url().match(AGENT);
    const [path, query = ''] = rest.split('?');
    const id = path.replace(/\/$/, '');
    const method = request.method();
    const json = (body, status = 200) =>
      route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

    if (id === 'actions') return json({ actions: [] });

    if (!id && method === 'GET') {
      const q = new URLSearchParams(query).get('q')?.toLowerCase();
      const listed = [...conversations.values()]
        .filter(
          c =>
            !q ||
            c.title.toLowerCase().includes(q) ||
            c.transcript.some(e => e.role === 'user' && e.text.toLowerCase().includes(q))
        )
        .sort((a, b) => b.updated_at.localeCompare(a.updated_at))
        .map(summary);
      return json({ sessions: listed, next_cursor: null });
    }

    if (!id && method === 'POST') {
      const body = request.postDataJSON();
      let conversation = conversations.get(body.session_id);
      if (!conversation) {
        conversation = {
          id: `c${conversations.size + 1}`,
          title: body.prompt.split('\n')[0].slice(0, 60),
          started_on: body.started_on || null,
          owner: null,
          action: null,
          error: null,
          created_at: tick(),
          transcript: [],
        };
        conversations.set(conversation.id, conversation);
      }
      const at = tick();
      const asked = conversation.transcript.filter(e => e.role === 'user').map(e => e.text);
      conversation.transcript.push({
        role: 'user',
        text: body.prompt,
        at,
        actions: [],
        pending: false,
        items: [],
      });
      const reply = `I have seen: ${[...asked, body.prompt].join(' | ')}`;
      conversation.transcript.push({
        role: 'agent',
        text: reply,
        at,
        actions: [],
        pending: false,
        items: [],
      });
      Object.assign(conversation, {
        state: 'succeeded',
        prompt: body.prompt,
        output: reply,
        updated_at: at,
      });
      return json({ ...conversation, model_source: 'byo_key' }, 201);
    }

    const conversation = conversations.get(id);
    if (!conversation) return json({ error: 'Session not found' }, 404);
    if (method === 'GET') return json(conversation);
    if (method === 'PATCH') {
      conversation.title = request.postDataJSON().title.trim();
      return json(summary(conversation));
    }
    if (method === 'DELETE') {
      conversations.delete(id);
      return route.fulfill({ status: 204, body: '' });
    }
    return json({ error: 'unexpected' }, 400);
  };
}

async function openPage(page, viewport = { width: 1440, height: 900 }) {
  await page.setViewportSize(viewport);
  await page.route(AGENT, fakeAgent());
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
