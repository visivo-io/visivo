/**
 * Story: a reply shows the objects it talks about (VIS-1958).
 *
 * The agent endpoints are answered by a fake in this file, with a turn shaped
 * as the server settles one: its timeline, its checked links and the run it
 * started. The objects it links are real ones in the integration project, so
 * the cards load real data. The run's state comes from a faked run log, since
 * the sandbox has no run with this id. That links to unknown objects become
 * text is pinned server-side in tests/agent/test_references.py.
 *
 * Precondition: sandbox running (integration project).
 */

import { test, expect } from '@playwright/test';
import { BASE_URL } from '../helpers/sandbox.mjs';

const AGENT = /\/api\/(projects\/[^/]+\/)?agent\/(.*)$/;
const RUN_LOG = /\/api\/runs\/run-e2e\/logs\/?$/;

const REPLY = [
  'I gave the indicator a title.',
  '',
  '[Indicator](visivo:chart/indicator_chart)',
  '',
  'The rows behind it:',
  '',
  '[New table](visivo:table/new_table)',
  '',
  'It sits on [the KPI dashboard](visivo:dashboard/kpi-dashboard).',
].join('\n');

const action = (id, tool, object) => ({ id, tool, object, outcome: 'ok', error: null, summary: tool });

function fakeAgent() {
  const at = '2026-12-07T09:30:00Z';
  const conversation = {
    id: 'c1',
    title: 'Title the indicator',
    started_on: null,
    owner: null,
    action: null,
    error: null,
    state: 'succeeded',
    created_at: at,
    updated_at: at,
    transcript: [
      { role: 'user', text: 'Title the indicator', at, actions: [], pending: false, items: [], refs: [] },
      {
        role: 'agent',
        text: REPLY,
        at,
        pending: false,
        actions: [action(1, 'get_chart', { type: 'chart', name: 'indicator_chart' })],
        items: [
          { kind: 'text', text: 'Reading the chart first.' },
          { kind: 'action', action: action(1, 'get_chart', { type: 'chart', name: 'indicator_chart' }) },
          { kind: 'text', text: REPLY },
          { kind: 'run', run: { id: 'run-e2e', state: 'failed' } },
        ],
        refs: [
          { type: 'chart', name: 'indicator_chart', block: true },
          { type: 'table', name: 'new_table', block: true },
          { type: 'dashboard', name: 'kpi-dashboard', block: false },
        ],
      },
    ],
  };

  return async route => {
    const request = route.request();
    const [, , rest] = request.url().match(AGENT);
    const id = rest.split('?')[0].replace(/\/$/, '');
    const json = body =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
    if (id === 'actions') return json({ actions: [] });
    if (!id) {
      const { transcript, ...summary } = conversation;
      return json({ sessions: [{ ...summary, turns: transcript.length }], next_cursor: null });
    }
    if (id === 'c1') return json(conversation);
    return route.fulfill({ status: 404, contentType: 'application/json', body: '{}' });
  };
}

async function openConversation(page, viewport) {
  await page.setViewportSize(viewport);
  await page.route(AGENT, fakeAgent());
  await page.route(RUN_LOG, route =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        state: 'failed',
        logs: '',
        error_json: { diagnostics: [{ message: 'Binder Error: column "totl" not found' }] },
      }),
    })
  );
  await page.goto(`${BASE_URL}/agent/c1`);
  await expect(page.getByTestId('agent-turn-agent')).toBeVisible({ timeout: 30000 });
  return page.getByTestId('agent-turn-agent');
}

test.describe('Inline objects in a reply', () => {
  test('a wide page shows the whole turn and its objects in place', async ({ page }) => {
    const turn = await openConversation(page, { width: 1440, height: 900 });

    const said = turn.getByTestId('agent-timeline-text');
    await expect(said).toHaveCount(2);
    await expect(said.first()).toHaveText('Reading the chart first.');

    await expect(turn.getByTestId('agent-embed-chart')).toContainText('Indicator');
    await expect(turn.getByTestId('agent-embed-chart-body')).toBeVisible({ timeout: 30000 });
    await expect(turn.getByTestId('agent-embed-table-body')).toBeVisible({ timeout: 30000 });

    const dashboard = turn.getByRole('link', { name: /the KPI dashboard/ });
    await expect(dashboard).toHaveAttribute('href', /edit=dashboard%3Akpi-dashboard/);

    const run = turn.getByTestId('agent-run-card');
    await expect(run).toContainText('The run failed.');
    await expect(run).toContainText('column "totl" not found');
  });

  test('a narrow page keeps charts and tables as pills', async ({ page }) => {
    const turn = await openConversation(page, { width: 390, height: 844 });

    await expect(turn.getByTestId('agent-run-card')).toContainText('The run failed.');
    await expect(turn.getByTestId('agent-embed-chart')).toHaveCount(0);
    await expect(turn.getByTestId('agent-embed-table')).toHaveCount(0);
    await expect(turn.getByRole('link', { name: /Indicator/ })).toBeVisible();
  });

  test('the run card opens the run on the runs page', async ({ page }) => {
    const turn = await openConversation(page, { width: 1440, height: 900 });

    await turn.getByTestId('agent-embed-run').getByRole('link', { name: /Open/ }).click();

    await expect(page).toHaveURL(/\/runs\?run=run-e2e$/);
  });
});
