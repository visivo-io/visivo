import React from 'react';
import { act, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { futureFlags } from '../../../router-config';
import { fetchRunLog } from '../../../api/runs';
import { AgentEmbedContext, NO_EMBEDS, embeddable } from './AgentEmbedContext';
import EmbedCard from './EmbedCard';
import { Transcript } from '../../AgentPrompt';
import { embedPolicy } from '../../AgentView';

jest.unmock('react-markdown');
jest.mock('../../../api/runs', () => ({ fetchRunLog: jest.fn() }));

const realQuery = jest.requireActual('@tanstack/react-query').useQuery;
const savedObserver = window.IntersectionObserver;

beforeEach(() => {
  useQuery.mockImplementation(realQuery);
  delete window.IntersectionObserver;
});

afterEach(() => {
  window.IntersectionObserver = savedObserver;
});

const chart = { type: 'chart', name: 'revenue_chart', block: true };
const table = { type: 'table', name: 'orders_table', block: true };
const run = { type: 'run', name: 'r1', block: true };
const everything = { embed: () => true, maxLive: 6, exclude: [] };

const renderWith = (ui, policy = NO_EMBEDS) => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter future={futureFlags}>
        <AgentEmbedContext.Provider value={policy}>{ui}</AgentEmbedContext.Provider>
      </MemoryRouter>
    </QueryClientProvider>
  );
};

describe('embeddable', () => {
  it('embeds nothing by default', () => {
    expect(embeddable([chart, run])).toEqual(new Set());
  });

  it('embeds only block references the policy allows', () => {
    const allowed = embeddable([chart, { ...table, block: false }, run], {
      ...everything,
      embed: ref => ref.type !== 'run',
    });
    expect(allowed).toEqual(new Set(['chart:revenue_chart']));
  });

  it('never embeds an excluded object', () => {
    const allowed = embeddable([chart, table], {
      ...everything,
      exclude: [{ type: 'chart', name: 'revenue_chart' }],
    });
    expect(allowed).toEqual(new Set(['table:orders_table']));
  });

  it('stops at maxLive; later references stay pills', () => {
    expect(embeddable([chart, table, run], { ...everything, maxLive: 2 })).toEqual(
      new Set(['chart:revenue_chart', 'table:orders_table'])
    );
  });
});

describe('the Conversations page policy', () => {
  it('shows every kind of object when wide', () => {
    const wide = embedPolicy(false);
    expect(['chart', 'table', 'insight', 'model', 'dashboard', 'run'].every(type => wide.embed({ type }))).toBe(
      true
    );
  });

  it('shows only runs and dashboards when narrow', () => {
    const narrow = embedPolicy(true);
    expect(narrow.embed({ type: 'run' })).toBe(true);
    expect(narrow.embed({ type: 'dashboard' })).toBe(true);
    expect(narrow.embed({ type: 'chart' })).toBe(false);
  });
});

describe('EmbedCard', () => {
  let observed;
  beforeEach(() => {
    observed = [];
    window.IntersectionObserver = jest.fn(callback => ({
      observe: element => observed.push({ element, callback }),
      disconnect: jest.fn(),
    }));
  });
  const scrollIntoView = () =>
    act(() => observed.forEach(({ callback }) => callback([{ isIntersecting: true }])));

  it('loads nothing until it is near the screen', () => {
    const Body = jest.fn(() => <div>the body</div>);
    renderWith(<EmbedCard object={chart} label="Revenue" Body={Body} />);

    expect(screen.getByTestId('agent-embed-skeleton')).toBeInTheDocument();
    expect(Body).not.toHaveBeenCalled();

    scrollIntoView();

    expect(screen.getByText('the body')).toBeInTheDocument();
  });

  it('has a header with the name, the type and an Open link', () => {
    renderWith(<EmbedCard object={chart} label="Revenue" Body={() => null} />);

    const card = screen.getByTestId('agent-embed-chart');
    expect(within(card).getByText('Revenue')).toBeInTheDocument();
    expect(within(card).getByText('Chart')).toBeInTheDocument();
    expect(within(card).getByRole('link', { name: /Open/ })).toHaveAttribute(
      'href',
      '/workspace?edit=chart%3Arevenue_chart'
    );
  });

  it('shows the caption its body reports', () => {
    const Body = ({ onCaption }) => {
      React.useEffect(() => onCaption('40 rows'), [onCaption]);
      return null;
    };
    renderWith(<EmbedCard object={table} Body={Body} />);
    scrollIntoView();

    expect(screen.getByText('40 rows')).toBeInTheDocument();
  });

  it('says it did not load when its body fails', () => {
    jest.spyOn(console, 'error').mockImplementation(() => {});
    const Body = () => {
      throw new Error('boom');
    };
    renderWith(<EmbedCard object={chart} Body={Body} />);
    scrollIntoView();

    expect(screen.getByTestId('agent-embed-error')).toHaveTextContent('did not load');
    console.error.mockRestore();
  });

  it('becomes a pill when the object is no longer in the project', () => {
    const Body = ({ onMissing }) => {
      React.useEffect(() => onMissing(), [onMissing]);
      return null;
    };
    renderWith(<EmbedCard object={chart} label="Revenue" Body={Body} />);
    scrollIntoView();

    const missing = screen.getByTestId('agent-embed-missing');
    expect(missing).toHaveTextContent('no longer in the project');
    expect(within(missing).getByRole('link', { name: /Revenue/ })).toBeInTheDocument();
  });
});

describe('a finished turn with a run', () => {
  const entry = {
    role: 'agent',
    text: 'Done.',
    pending: false,
    actions: [],
    refs: [],
    items: [
      { kind: 'text', text: 'Done.' },
      { kind: 'run', run: { id: 'r1', state: 'running' } },
    ],
  };

  it('shows the run as a pill where the page allows no cards', () => {
    renderWith(<Transcript entries={[entry]} />);

    expect(screen.getByTestId('agent-timeline-run')).toBeInTheDocument();
    expect(fetchRunLog).not.toHaveBeenCalled();
  });

  it('shows the run card where the page allows it, and why it failed', async () => {
    fetchRunLog.mockResolvedValue({
      state: 'failed',
      error_json: { diagnostics: [{ message: "Binder Error: no column 'totl'" }] },
    });
    renderWith(<Transcript entries={[entry]} />, everything);

    const card = await screen.findByTestId('agent-run-card');
    expect(card).toHaveTextContent('The run failed');
    expect(card).toHaveTextContent("no column 'totl'");
    expect(fetchRunLog).toHaveBeenCalledWith('r1');
  });

  it('says a passed run passed', async () => {
    fetchRunLog.mockResolvedValue({ state: 'succeeded' });
    renderWith(<Transcript entries={[entry]} />, everything);

    expect(await screen.findByTestId('agent-run-card')).toHaveTextContent('The run passed');
  });

  it('draws a passed run as one line with no header of its own', async () => {
    fetchRunLog.mockResolvedValue({ state: 'succeeded' });
    renderWith(<Transcript entries={[entry]} />, everything);

    const card = await screen.findByTestId('agent-run-card');
    expect(screen.getByTestId('agent-embed-run')).toHaveTextContent(/^The run passedOpen run$/);
    expect(within(card).getByRole('link', { name: /Open run/ })).toHaveAttribute(
      'href',
      expect.stringContaining('/workspace/runs?run=r1')
    );
  });

  it('turns a block reference into a card only where the page allows it', async () => {
    fetchRunLog.mockResolvedValue({ state: 'running' });
    const linked = {
      ...entry,
      items: [{ kind: 'text', text: 'Started it.\n\n[The run](visivo:run/r2)' }],
      refs: [{ type: 'run', name: 'r2', block: true }],
    };

    renderWith(<Transcript entries={[linked]} />, everything);

    expect(await screen.findByTestId('agent-run-card')).toHaveTextContent('Running…');
  });
});
