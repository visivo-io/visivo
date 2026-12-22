import React from 'react';
import { render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import AgentReply from './AgentReply';
import { Transcript } from './AgentPrompt';
import { parseRef, refPath } from './agent/agentRefs';
import { futureFlags } from '../router-config';

jest.unmock('react-markdown');

const inRouter = ui => render(<MemoryRouter future={futureFlags}>{ui}</MemoryRouter>);

describe('parseRef', () => {
  it('reads a type and a decoded name', () => {
    expect(parseRef('visivo:dashboard/Sales%20Overview')).toEqual({
      type: 'dashboard',
      name: 'Sales Overview',
    });
  });

  it('ignores other links and malformed ones', () => {
    expect(parseRef('https://visivo.io')).toBeNull();
    expect(parseRef('visivo:chart')).toBeNull();
    expect(parseRef('visivo:chart/')).toBeNull();
    expect(parseRef(undefined)).toBeNull();
  });

  it('sends a run to its row on the runs page and an object to its editor', () => {
    expect(refPath({ type: 'run', name: 'r1' })).toBe('/workspace/runs?run=r1');
    expect(refPath({ type: 'chart', name: 'a b' })).toBe('/workspace?edit=chart%3Aa%20b');
  });
});

describe('AgentReply references', () => {
  it('renders a link in a sentence as an inline pill with its label', () => {
    inRouter(<AgentReply text="See [Revenue](visivo:chart/revenue_chart) for the trend." />);

    const pill = screen.getByRole('link', { name: /Revenue/ });
    expect(pill).toHaveAttribute('href', '/workspace?edit=chart%3Arevenue_chart');
    expect(screen.queryByTestId('agent-ref-block')).not.toBeInTheDocument();
  });

  it('renders a link alone in its paragraph as a block', () => {
    inRouter(<AgentReply text={'The drop starts in October.\n\n[Revenue](visivo:chart/revenue_chart)'} />);

    const block = screen.getByTestId('agent-ref-block');
    expect(within(block).getByRole('link', { name: /Revenue/ })).toBeInTheDocument();
  });

  it('links a run to its row', () => {
    inRouter(<AgentReply text="[The run](visivo:run/r7) passed." />);

    expect(screen.getByRole('link', { name: /The run/ })).toHaveAttribute('href', '/workspace/runs?run=r7');
  });

  it('leaves ordinary links as links that open a new tab', () => {
    inRouter(<AgentReply text="Read [the docs](https://docs.visivo.io)." />);

    const link = screen.getByRole('link', { name: 'the docs' });
    expect(link).toHaveAttribute('href', 'https://docs.visivo.io');
    expect(link).toHaveAttribute('target', '_blank');
  });

  it('still drops unsafe protocols', () => {
    const unsafe = ['javascript', 'alert(1)'].join(':');
    inRouter(<AgentReply text={`[click](${unsafe})`} />);

    expect(screen.getByText('click')).not.toHaveAttribute('href', unsafe);
  });
});

describe('Transcript of a finished turn', () => {
  const finished = {
    role: 'agent',
    text: 'All done.',
    pending: false,
    actions: [{ id: 1, tool: 'write_chart', outcome: 'ok' }],
    items: [
      { kind: 'text', text: 'Looking at the orders first.' },
      { kind: 'action', action: { id: 1, tool: 'write_chart', outcome: 'ok' } },
      { kind: 'text', text: 'All done.' },
      { kind: 'run', run: { id: 'r3', state: 'succeeded' } },
    ],
  };

  it('shows everything the agent said, in order, not only the last text', () => {
    inRouter(<Transcript entries={[finished]} />);

    const said = screen.getAllByTestId('agent-timeline-text').map(node => node.textContent);
    expect(said).toEqual(['Looking at the orders first.', 'All done.']);
  });

  it('folds its tool calls once it has finished', () => {
    inRouter(<Transcript entries={[finished]} />);

    expect(screen.getByTestId('agent-timeline-group')).not.toHaveAttribute('open');
  });

  it('ends with the run it started', () => {
    inRouter(<Transcript entries={[finished]} />);

    const run = screen.getByTestId('agent-timeline-run');
    expect(run).toHaveTextContent('Run passed');
    expect(within(run).getByRole('link')).toHaveAttribute('href', '/workspace/runs?run=r3');
  });

  it('shows an older turn without a timeline as before', () => {
    inRouter(<Transcript entries={[{ ...finished, items: [] }]} />);

    expect(screen.getByTestId('agent-reply')).toHaveTextContent('All done.');
    expect(screen.queryByTestId('agent-timeline')).not.toBeInTheDocument();
  });
});
