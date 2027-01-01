/** The agent endpoints, answered from memory: no model, no key, nothing saved. */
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

/** Answers the agent and the account check for `page`, whoever is signed in here. */
export async function routeAgent(page) {
  await page.route('**/api/auth/status/', route =>
    route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify({ authorized: true, host: 'https://app.visivo.io' }),
    })
  );
  await page.route(AGENT, fakeAgent());
}
