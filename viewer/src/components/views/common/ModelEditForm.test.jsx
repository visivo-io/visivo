import React from 'react';
import { render, screen, fireEvent, waitFor, act, within } from '@testing-library/react';
import ModelEditForm from './ModelEditForm';
import { FIELD_VALIDATION_DEBOUNCE_MS } from './FieldExpressionEditor';
import { fetchRenameImpact, renameResource } from '../../../api/rename';

jest.mock('../../../api/rename', () => ({
  ...jest.requireActual('../../../api/rename'),
  fetchRenameImpact: jest.fn(),
  renameResource: jest.fn(),
}));

// Selector-aware store mock: ModelEditForm pulls individual actions via
// useStore(state => state.x), so the default export must apply selectors.
const mockState = {
  deleteModel: jest.fn(),
  checkCommitStatus: jest.fn(),
  fetchSources: jest.fn(),
  setWorkspaceLiveValues: jest.fn(),
  clearWorkspaceLiveValues: jest.fn(),
  fetchDefaults: jest.fn(),
  sources: [{ name: 'warehouse' }, { name: 'lake' }],
  defaults: { source_name: 'lake' },
};
jest.mock('../../../stores/store', () => ({
  __esModule: true,
  ObjectStatus: { NEW: 'new', MODIFIED: 'modified', PUBLISHED: 'published', DELETED: 'deleted' },
  default: selector => (typeof selector === 'function' ? selector(mockState) : mockState),
}));

// Monaco doesn't render in jsdom — swap in a plain textarea with the same contract.
const mockEditor = { focus: jest.fn(), trigger: jest.fn() };
jest.mock('@monaco-editor/react', () => {
  const { useEffect } = jest.requireActual('react');
  const MockEditor = ({ value, onChange, onMount }) => {
    useEffect(() => {
      onMount?.(mockEditor, {});
    }, [onMount]);
    return (
      <textarea aria-label="code" value={value || ''} onChange={e => onChange?.(e.target.value)} />
    );
  };
  return { __esModule: true, default: MockEditor };
});

const mockDroppables = [];
let mockActiveDrag = null;
jest.mock('@dnd-kit/core', () => ({
  ...jest.requireActual('@dnd-kit/core'),
  useDroppable: args => {
    mockDroppables.push(args);
    return { setNodeRef: () => {}, isOver: false, active: mockActiveDrag };
  },
}));
const lastDroppable = predicate =>
  [...mockDroppables].reverse().find(d => !d.disabled && predicate(d.data));

const mockUseSourceSchema = jest.fn(() => ({ tables: [], tableColumns: {}, isLoading: false }));
jest.mock('../../../hooks/useSourceSchema', () => ({
  useSourceSchema: (...args) => mockUseSourceSchema(...args),
}));

// Functional RefSelector stub: exposes value + onChange so tests can pick a source ref.
jest.mock('./RefSelector', () => ({
  __esModule: true,
  default: ({ label, value, onChange }) => (
    <input
      data-testid="ref-selector"
      aria-label={label || 'ref-selector'}
      value={value || ''}
      onChange={e => onChange(e.target.value || null)}
    />
  ),
}));

const setName = value =>
  fireEvent.change(screen.getByLabelText(/Model Name/), { target: { value } });
const setSql = value =>
  fireEvent.change(screen.getByLabelText('code'), { target: { value } });
const clickSave = () => fireEvent.click(screen.getByRole('button', { name: 'Save' }));

const editModel = () => ({
  name: 'orders',
  status: 'published',
  config: {
    name: 'orders',
    sql: 'select * from orders',
    source: 'ref(warehouse)',
    dimensions: [{ name: 'region', expression: 'region' }],
    metrics: [{ name: 'revenue', expression: 'sum(amount)' }],
  },
});

const embeddedModel = () => ({
  name: 'orders',
  status: 'published',
  config: {
    name: 'orders',
    sql: 'select 1',
    source: { type: 'duckdb', database: 'local.db' },
  },
});

beforeEach(() => {
  jest.clearAllMocks();
  mockState.deleteModel.mockResolvedValue({ success: true });
  mockState.checkCommitStatus.mockResolvedValue({ success: true });
});

// VIS-1133: Save is disabled on an untouched edit-mode form. The model NAME is
// disabled in edit mode, so SQL is the lever — assertions move with it rather
// than being weakened.
const makeDirty = (value = 'select * from orders where region is not null') =>
  fireEvent.change(screen.getByLabelText('code'), { target: { value } });

describe('ModelEditForm — create mode', () => {
  it('fetches sources on mount and disables Save until name and sql are provided', () => {
    render(<ModelEditForm model={null} onSave={jest.fn()} onCancel={jest.fn()} />);
    expect(mockState.fetchSources).toHaveBeenCalledTimes(1);

    const save = screen.getByRole('button', { name: 'Save' });
    expect(save).toBeDisabled();
    setName('orders_model');
    expect(save).toBeDisabled();
    setSql('select 1');
    expect(save).toBeEnabled();
    setName('   ');
    expect(save).toBeDisabled();
  });

  it('hides the fields section in create mode', () => {
    render(<ModelEditForm model={null} onSave={jest.fn()} onCancel={jest.fn()} />);
    expect(screen.queryByText('Metrics / Dimensions')).not.toBeInTheDocument();
  });

  it('saves a trimmed config omitting source, dimensions, and metrics when unset', async () => {
    const onSave = jest.fn(async () => ({ success: true }));
    render(<ModelEditForm model={null} onSave={onSave} onCancel={jest.fn()} />);
    setName('  orders_model  ');
    setSql('  select 1  ');
    clickSave();

    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    expect(onSave).toHaveBeenCalledWith('model', 'orders_model', {
      name: 'orders_model',
      sql: 'select 1',
    });
    // Saving state recovers to the idle label.
    expect(await screen.findByRole('button', { name: 'Save' })).toBeInTheDocument();
  });

  it('includes the selected ref source in the saved config', async () => {
    const onSave = jest.fn(async () => ({ success: true }));
    render(<ModelEditForm model={null} onSave={onSave} onCancel={jest.fn()} />);
    setName('m1');
    setSql('select 1');
    fireEvent.change(screen.getByTestId('ref-selector'), { target: { value: 'ref(pg)' } });
    clickSave();

    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    expect(onSave.mock.calls[0][2].source).toBe('ref(pg)');
  });

  it('surfaces the error returned by a failed save', async () => {
    const onSave = jest.fn(async () => ({ success: false, error: 'name already taken' }));
    render(<ModelEditForm model={null} onSave={onSave} onCancel={jest.fn()} />);
    setName('m1');
    setSql('select 1');
    clickSave();
    expect(await screen.findByText('name already taken')).toBeInTheDocument();
  });

  it('falls back to a generic message when save resolves with nothing', async () => {
    const onSave = jest.fn(async () => undefined);
    render(<ModelEditForm model={null} onSave={onSave} onCancel={jest.fn()} />);
    setName('m1');
    setSql('select 1');
    clickSave();
    expect(await screen.findByText('Failed to save model')).toBeInTheDocument();
  });
});

describe('ModelEditForm — edit mode initialization and save', () => {
  it('initializes fields from the model and locks the name', () => {
    render(<ModelEditForm model={editModel()} onSave={jest.fn()} onCancel={jest.fn()} />);
    expect(screen.getByLabelText(/Model Name/)).toHaveValue('orders');
    // Editable in edit mode now that a rename carries the `${ref()}` rewrite
    // with it (VIS-1209); a server without the endpoint keeps it locked.
    expect(screen.getByLabelText(/Model Name/)).toBeEnabled();
    expect(screen.getByLabelText('code')).toHaveValue('select * from orders');
    expect(screen.getByTestId('ref-selector')).toHaveValue('ref(warehouse)');
    expect(screen.getByTestId('field-card-0')).toHaveTextContent('revenue');
    expect(screen.getByTestId('field-card-1')).toHaveTextContent('region');
  });

  it('round-trips ref source, dimensions, and metrics through save', async () => {
    const model = editModel();
    const onSave = jest.fn(async () => ({ success: true }));
    render(<ModelEditForm model={model} onSave={onSave} onCancel={jest.fn()} />);
    makeDirty();
    clickSave();

    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    expect(onSave).toHaveBeenCalledWith('model', 'orders', {
      name: 'orders',
      sql: 'select * from orders where region is not null',
      source: 'ref(warehouse)',
      dimensions: [{ name: 'region', expression: 'region' }],
      metrics: [{ name: 'revenue', expression: 'sum(amount)' }],
    });
  });

  it('resets the form when the model prop is cleared', () => {
    const { rerender } = render(
      <ModelEditForm model={editModel()} onSave={jest.fn()} onCancel={jest.fn()} />
    );
    expect(screen.getByLabelText(/Model Name/)).toHaveValue('orders');

    rerender(<ModelEditForm model={null} onSave={jest.fn()} onCancel={jest.fn()} />);
    expect(screen.getByLabelText(/Model Name/)).toHaveValue('');
    expect(screen.getByLabelText(/Model Name/)).toBeEnabled();
    expect(screen.getByLabelText('code')).toHaveValue('');
  });
});

describe('ModelEditForm — live values', () => {
  it('publishes the unsaved SQL, source and fields so the canvas runs them', () => {
    render(<ModelEditForm model={editModel()} onSave={jest.fn()} onCancel={jest.fn()} />);
    fireEvent.change(screen.getByLabelText('code'), { target: { value: 'SELECT 42 AS len' } });
    expect(mockState.setWorkspaceLiveValues).toHaveBeenLastCalledWith(
      'model',
      'orders',
      expect.objectContaining({
        sql: 'SELECT 42 AS len',
        dimensions: [{ name: 'region', expression: 'region' }],
        metrics: [{ name: 'revenue', expression: 'sum(amount)' }],
      })
    );
  });

  it('clears its live values when the editor unmounts', () => {
    const { unmount } = render(
      <ModelEditForm model={editModel()} onSave={jest.fn()} onCancel={jest.fn()} />
    );
    unmount();
    expect(mockState.clearWorkspaceLiveValues).toHaveBeenCalledWith('model', 'orders');
  });

  it('publishes nothing in create mode', () => {
    render(<ModelEditForm model={null} onSave={jest.fn()} onCancel={jest.fn()} />);
    expect(mockState.setWorkspaceLiveValues).not.toHaveBeenCalled();
  });
});

describe('ModelEditForm — embedded source', () => {
  it('renders the embedded source as a navigation button with a database hint', () => {
    render(<ModelEditForm model={embeddedModel()} onSave={jest.fn()} onCancel={jest.fn()} />);
    expect(screen.getByText('Source: duckdb')).toBeInTheDocument();
    expect(screen.getByText('Database: local.db')).toBeInTheDocument();
    // The ref selector is replaced by the embedded button.
    expect(screen.queryByTestId('ref-selector')).not.toBeInTheDocument();
  });

  it('falls back to an "embedded" label and hides the database hint when absent', () => {
    const model = embeddedModel();
    model.config.source = {};
    render(<ModelEditForm model={model} onSave={jest.fn()} onCancel={jest.fn()} />);
    expect(screen.getByText('Source: embedded')).toBeInTheDocument();
    expect(screen.queryByText(/Database:/)).not.toBeInTheDocument();
  });

  it('hides the database hint when the database is a DuckLake object', () => {
    const model = embeddedModel();
    model.config.source = {
      type: 'duckdb',
      database: { catalog: 'ducklake:sqlite:local/catalog.sqlite' },
    };
    render(<ModelEditForm model={model} onSave={jest.fn()} onCancel={jest.fn()} />);
    expect(screen.getByText('Source: duckdb')).toBeInTheDocument();
    expect(screen.queryByText(/Database:/)).not.toBeInTheDocument();
  });

  it('navigates to the embedded source with an applyToParent that swaps the source', () => {
    const onNavigateToEmbedded = jest.fn();
    render(
      <ModelEditForm
        model={embeddedModel()}
        onSave={jest.fn()}
        onCancel={jest.fn()}
        onNavigateToEmbedded={onNavigateToEmbedded}
      />
    );
    fireEvent.click(screen.getByText('Source: duckdb'));

    expect(onNavigateToEmbedded).toHaveBeenCalledWith(
      'source',
      {
        name: '(embedded in orders)',
        config: { type: 'duckdb', database: 'local.db' },
        _embedded: { parentType: 'model', parentName: 'orders', path: 'source' },
      },
      { applyToParent: expect.any(Function) }
    );

    const { applyToParent } = onNavigateToEmbedded.mock.calls[0][2];
    expect(
      applyToParent(
        { name: 'orders', sql: 'select 1', source: { type: 'duckdb' } },
        { type: 'postgresql', host: 'db' }
      )
    ).toEqual({ name: 'orders', sql: 'select 1', source: { type: 'postgresql', host: 'db' } });
  });

  it('does not crash when clicked without an onNavigateToEmbedded handler', () => {
    render(<ModelEditForm model={embeddedModel()} onSave={jest.fn()} onCancel={jest.fn()} />);
    fireEvent.click(screen.getByText('Source: duckdb'));
    expect(screen.getByText('Source: duckdb')).toBeInTheDocument();
  });

  it('preserves the embedded source object on save', async () => {
    const model = embeddedModel();
    const onSave = jest.fn(async () => ({ success: true }));
    render(<ModelEditForm model={model} onSave={onSave} onCancel={jest.fn()} />);
    makeDirty();
    clickSave();

    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    expect(onSave.mock.calls[0][2].source).toEqual({ type: 'duckdb', database: 'local.db' });
  });
});

const addField = () => fireEvent.click(screen.getByRole('button', { name: 'Add field' }));
const card = index => screen.getByTestId(`field-card-${index}`);
const inCard = (index, testId) => within(card(index)).getByTestId(testId);
const typeExpression = (index, value) =>
  fireEvent.change(inCard(index, 'computed-col-expression'), { target: { value } });

describe('ModelEditForm — fields', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    mockState.validateExplorerExpression = jest.fn(async expression => ({
      valid: true,
      detectedType: /sum\(|count\(/i.test(expression) ? 'metric' : 'dimension',
    }));
  });
  afterEach(() => {
    jest.useRealTimers();
    delete mockState.validateExplorerExpression;
  });

  const settleValidation = async () => {
    await act(async () => {
      jest.advanceTimersByTime(FIELD_VALIDATION_DEBOUNCE_MS);
    });
  };

  it('shows each field as a card with its type badge and inputs', () => {
    render(<ModelEditForm model={editModel()} onSave={jest.fn()} onCancel={jest.fn()} />);

    expect(screen.getByText('Metrics / Dimensions')).toBeInTheDocument();
    expect(card(0)).toHaveTextContent(/revenue.*Metric/);
    expect(card(1)).toHaveTextContent(/region.*Dimension/);
    expect(inCard(0, 'computed-col-expression')).toHaveValue('sum(amount)');
    expect(inCard(1, 'computed-col-name')).toHaveValue('region');
  });

  it('Add field adds an empty card', () => {
    render(<ModelEditForm model={editModel()} onSave={jest.fn()} onCancel={jest.fn()} />);

    addField();

    expect(card(2)).toHaveTextContent('Field 3');
    expect(inCard(2, 'computed-col-name')).toHaveValue('');
  });

  it('an aggregate expression is classified and saved as a metric', async () => {
    const onSave = jest.fn().mockResolvedValue({ success: true });
    render(<ModelEditForm model={editModel()} onSave={onSave} onCancel={jest.fn()} />);

    addField();
    fireEvent.change(inCard(2, 'computed-col-name'), { target: { value: 'total_revenue' } });
    typeExpression(2, 'SUM(amount)');
    await settleValidation();

    expect(mockState.validateExplorerExpression).toHaveBeenCalledWith('SUM(amount)', null);
    expect(card(2)).toHaveTextContent(/total_revenue.*Metric/);

    clickSave();
    await waitFor(() => expect(onSave).toHaveBeenCalled());
    const config = onSave.mock.calls[0][2];
    expect(config.metrics).toContainEqual({ name: 'total_revenue', expression: 'SUM(amount)' });
    expect(config.dimensions).toEqual([{ name: 'region', expression: 'region' }]);
  });

  it('a row expression is saved as a dimension', async () => {
    const onSave = jest.fn().mockResolvedValue({ success: true });
    render(<ModelEditForm model={editModel()} onSave={onSave} onCancel={jest.fn()} />);

    addField();
    fireEvent.change(inCard(2, 'computed-col-name'), { target: { value: 'order_month' } });
    typeExpression(2, "DATE_TRUNC('month', order_date)");
    await settleValidation();
    clickSave();

    await waitFor(() => expect(onSave).toHaveBeenCalled());
    expect(onSave.mock.calls[0][2].dimensions).toContainEqual({
      name: 'order_month',
      expression: "DATE_TRUNC('month', order_date)",
    });
  });

  it('a field whose type changes keeps its card and saves under the new type', async () => {
    const onSave = jest.fn().mockResolvedValue({ success: true });
    render(<ModelEditForm model={editModel()} onSave={onSave} onCancel={jest.fn()} />);

    const expressionInput = inCard(1, 'computed-col-expression');
    typeExpression(1, 'count(region)');
    await settleValidation();

    expect(card(1)).toHaveTextContent(/region.*Metric/);
    expect(inCard(1, 'computed-col-expression')).toBe(expressionInput);

    clickSave();
    await waitFor(() => expect(onSave).toHaveBeenCalled());
    const config = onSave.mock.calls[0][2];
    expect(config.dimensions).toBeUndefined();
    expect(config.metrics).toEqual([
      { name: 'revenue', expression: 'sum(amount)' },
      { name: 'region', expression: 'count(region)' },
    ]);
  });

  it('a card added but never filled in is not saved', async () => {
    const onSave = jest.fn().mockResolvedValue({ success: true });
    render(<ModelEditForm model={editModel()} onSave={onSave} onCancel={jest.fn()} />);

    addField();
    clickSave();

    await waitFor(() => expect(onSave).toHaveBeenCalled());
    const saved = onSave.mock.calls[0][2].dimensions || [];
    expect(saved.every(d => d.name || d.expression)).toBe(true);
  });

  it('saves a description typed on a card', async () => {
    const onSave = jest.fn().mockResolvedValue({ success: true });
    render(<ModelEditForm model={editModel()} onSave={onSave} onCancel={jest.fn()} />);

    fireEvent.change(inCard(1, 'field-description'), { target: { value: 'Sales region' } });
    clickSave();

    await waitFor(() => expect(onSave).toHaveBeenCalled());
    expect(onSave.mock.calls[0][2].dimensions).toEqual([
      { name: 'region', expression: 'region', description: 'Sales region' },
    ]);
  });

  it('Remove drops the field and the next save drops an emptied key', async () => {
    const onSave = jest.fn(async () => ({ success: true }));
    render(<ModelEditForm model={editModel()} onSave={onSave} onCancel={jest.fn()} />);
    fireEvent.click(within(card(0)).getByTitle('Remove field'));

    expect(screen.queryByText('revenue')).not.toBeInTheDocument();

    clickSave();
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    const config = onSave.mock.calls[0][2];
    expect(config.metrics).toBeUndefined();
    expect(config.dimensions).toEqual([{ name: 'region', expression: 'region' }]);
  });
});

describe('ModelEditForm — delete flow', () => {
  it('shows the published-model confirmation and can be cancelled', () => {
    render(<ModelEditForm model={editModel()} onSave={jest.fn()} onCancel={jest.fn()} />);
    fireEvent.click(screen.getByTitle('Delete'));
    expect(
      screen.getByText(/mark it for deletion and remove it from YAML/)
    ).toBeInTheDocument();

    // The confirmation's Cancel renders before the footer Cancel.
    fireEvent.click(screen.getAllByRole('button', { name: 'Cancel' })[0]);
    expect(screen.queryByRole('button', { name: 'Confirm Delete' })).not.toBeInTheDocument();
    expect(mockState.deleteModel).not.toHaveBeenCalled();
  });

  it('confirming a delete does not also submit the form', async () => {
    // This form is the only one that wraps FormFooter in a <form>, and a
    // <button> with no type inside a form defaults to submit — so Confirm
    // Delete fired the save path too, and the panel showed "Failed to save
    // model" on top of the delete.
    const onSave = jest.fn();
    mockState.deleteModel.mockResolvedValue({ success: true });
    render(<ModelEditForm model={editModel()} onSave={onSave} onCancel={jest.fn()} />);

    fireEvent.click(screen.getByTitle('Delete'));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm Delete' }));

    await waitFor(() => expect(mockState.deleteModel).toHaveBeenCalled());
    expect(onSave).not.toHaveBeenCalled();
  });

  it('cancelling a delete does not submit either', () => {
    const onSave = jest.fn();
    render(<ModelEditForm model={editModel()} onSave={onSave} onCancel={jest.fn()} />);

    fireEvent.click(screen.getByTitle('Delete'));
    fireEvent.click(screen.getAllByRole('button', { name: 'Cancel' })[0]);

    expect(onSave).not.toHaveBeenCalled();
  });

  it('shows the discard-changes confirmation for a new model', () => {
    const model = editModel();
    model.status = 'new';
    render(<ModelEditForm model={model} onSave={jest.fn()} onCancel={jest.fn()} />);
    fireEvent.click(screen.getByTitle('Delete'));
    expect(screen.getByText(/discard your unsaved changes/)).toBeInTheDocument();
  });

  it('deletes the model, refreshes commit status, and closes on success', async () => {
    const onCancel = jest.fn();
    render(<ModelEditForm model={editModel()} onSave={jest.fn()} onCancel={onCancel} />);
    fireEvent.click(screen.getByTitle('Delete'));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm Delete' }));

    await waitFor(() => expect(mockState.deleteModel).toHaveBeenCalledWith('orders'));
    await waitFor(() => expect(mockState.checkCommitStatus).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(onCancel).toHaveBeenCalledTimes(1));
  });

  it('surfaces a failed delete and hides the confirmation', async () => {
    mockState.deleteModel.mockResolvedValueOnce({ success: false, error: 'model in use' });
    const onCancel = jest.fn();
    render(<ModelEditForm model={editModel()} onSave={jest.fn()} onCancel={onCancel} />);
    fireEvent.click(screen.getByTitle('Delete'));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm Delete' }));

    expect(await screen.findByText('model in use')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Confirm Delete' })).not.toBeInTheDocument();
    expect(onCancel).not.toHaveBeenCalled();
    expect(mockState.checkCommitStatus).not.toHaveBeenCalled();
  });

  it('surfaces a thrown delete error', async () => {
    mockState.deleteModel.mockRejectedValueOnce(new Error('network down'));
    render(<ModelEditForm model={editModel()} onSave={jest.fn()} onCancel={jest.fn()} />);
    fireEvent.click(screen.getByTitle('Delete'));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm Delete' }));

    expect(await screen.findByText('network down')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Confirm Delete' })).not.toBeInTheDocument();
  });

  it('does not offer delete in create mode', () => {
    render(<ModelEditForm model={null} onSave={jest.fn()} onCancel={jest.fn()} />);
    expect(screen.queryByTitle('Delete')).not.toBeInTheDocument();
  });
});

describe('ModelEditForm — cancel', () => {
  it('invokes onCancel from the footer button', () => {
    const onCancel = jest.fn();
    render(<ModelEditForm model={null} onSave={jest.fn()} onCancel={onCancel} />);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });
});

// VIS-1133. In the persistent rail there is no modal to close, so the footer's
// left button reverts instead — and both buttons stay inert until something
// actually changed. Create mode (a modal host) keeps a real Cancel.
describe('ModelEditForm — Discard (edit mode)', () => {
  it('labels the button Discard in edit mode and Cancel in create mode', () => {
    const { unmount } = render(
      <ModelEditForm model={editModel()} onSave={jest.fn()} onCancel={jest.fn()} />
    );
    expect(screen.getByTestId('form-footer-cancel')).toHaveTextContent('Discard');
    unmount();

    render(<ModelEditForm model={null} onSave={jest.fn()} onCancel={jest.fn()} />);
    expect(screen.getByTestId('form-footer-cancel')).toHaveTextContent('Cancel');
  });

  it('disables Save and Discard on an untouched form', () => {
    render(<ModelEditForm model={editModel()} onSave={jest.fn()} onCancel={jest.fn()} />);
    expect(screen.getByTestId('form-footer-cancel')).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
  });

  it('enables both once a field changes, and Discard puts it back', () => {
    render(<ModelEditForm model={editModel()} onSave={jest.fn()} onCancel={jest.fn()} />);

    makeDirty('select 1');
    expect(screen.getByLabelText('code')).toHaveValue('select 1');
    expect(screen.getByTestId('form-footer-cancel')).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled();

    fireEvent.click(screen.getByTestId('form-footer-cancel'));

    expect(screen.getByLabelText('code')).toHaveValue('select * from orders');
    // Back to clean, so both go inert again.
    expect(screen.getByTestId('form-footer-cancel')).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
  });

  it('restores inline dimensions and metrics too, not just scalar fields', () => {
    // These are arrays rebuilt on every render — reference comparison would
    // have reported the form permanently dirty and made Discard a no-op.
    render(<ModelEditForm model={editModel()} onSave={jest.fn()} onCancel={jest.fn()} />);
    expect(screen.getByTestId('field-card-1')).toHaveTextContent('region');

    fireEvent.click(screen.getByRole('button', { name: 'Add field' }));
    expect(screen.getByTestId('field-card-2')).toBeInTheDocument();
    expect(screen.getByTestId('form-footer-cancel')).toBeEnabled();

    fireEvent.click(screen.getByTestId('form-footer-cancel'));

    expect(screen.queryByTestId('field-card-2')).not.toBeInTheDocument();
    expect(screen.getByTestId('field-card-1')).toHaveTextContent('region');
  });

  it('a saved edit clears dirty — the form does not stay stuck', () => {
    // The baseline advances when the record prop changes identity, which is
    // exactly what useRecordSave's optimistic write does after a save. Without
    // it, Save would light up forever and Discard would offer to undo
    // already-committed work.
    const { rerender } = render(
      <ModelEditForm model={editModel()} onSave={jest.fn()} onCancel={jest.fn()} />
    );
    makeDirty('select 1');
    expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled();

    const saved = editModel();
    saved.config.sql = 'select 1';
    rerender(<ModelEditForm model={saved} onSave={jest.fn()} onCancel={jest.fn()} />);

    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    expect(screen.getByTestId('form-footer-cancel')).toBeDisabled();
  });

  it('reports dirtiness upward so the tab strip can show its unsaved dot', () => {
    const onDirtyChange = jest.fn();
    render(
      <ModelEditForm
        model={editModel()}
        onSave={jest.fn()}
        onCancel={jest.fn()}
        onDirtyChange={onDirtyChange}
      />
    );
    expect(onDirtyChange).toHaveBeenLastCalledWith(false);

    makeDirty('select 1');
    expect(onDirtyChange).toHaveBeenLastCalledWith(true);

    fireEvent.click(screen.getByTestId('form-footer-cancel'));
    expect(onDirtyChange).toHaveBeenLastCalledWith(false);
  });
});

describe('ModelEditForm — a Save that renames and edits (VIS-1538)', () => {
  it('saves the edited SQL under the current name, then renames', async () => {
    fetchRenameImpact.mockResolvedValue({
      target: { type: 'models', name: 'orders', new_name: 'purchases', status: 'published' },
      references: [],
    });
    renameResource.mockResolvedValue({ renamed: true, references: [] });
    const onSave = jest.fn(async () => ({ success: true }));
    render(<ModelEditForm model={editModel()} onSave={onSave} onCancel={jest.fn()} />);

    setName('purchases');
    makeDirty('select 2 as two');
    clickSave();
    fireEvent.click(await screen.findByTestId('rename-impact-confirm'));

    await waitFor(() =>
      expect(renameResource).toHaveBeenCalledWith('models', 'orders', 'purchases', expect.anything())
    );
    expect(onSave).toHaveBeenCalledWith(
      'model',
      'orders',
      expect.objectContaining({ name: 'orders', sql: 'select 2 as two' })
    );
  });
});

describe('SQL completion source', () => {
  const lastSchemaSource = () => mockUseSourceSchema.mock.calls.at(-1)[0];

  it('completes against the model source', () => {
    render(<ModelEditForm model={editModel()} onSave={jest.fn()} onCancel={jest.fn()} />);

    expect(lastSchemaSource()).toBe('warehouse');
  });

  it('follows the source dropdown', () => {
    render(<ModelEditForm model={editModel()} onSave={jest.fn()} onCancel={jest.fn()} />);

    fireEvent.change(screen.getByTestId('ref-selector'), { target: { value: 'ref(lake)' } });

    expect(lastSchemaSource()).toBe('lake');
  });

  it('uses the project default source when none is selected', () => {
    render(<ModelEditForm model={null} onSave={jest.fn()} onCancel={jest.fn()} />);

    expect(lastSchemaSource()).toBe('lake');
  });
});

describe("the preview table's add-field button", () => {
  afterEach(() => {
    delete mockState.workspaceModelFieldRequests;
    delete mockState.takeWorkspaceModelFieldRequests;
  });

  it('opens a new, empty field in this form', () => {
    mockState.workspaceModelFieldRequests = { orders: 1 };
    mockState.takeWorkspaceModelFieldRequests = jest.fn().mockReturnValueOnce(1).mockReturnValue(0);

    render(<ModelEditForm model={editModel()} onSave={jest.fn()} onCancel={jest.fn()} />);

    expect(mockState.takeWorkspaceModelFieldRequests).toHaveBeenCalledWith('orders');
    expect(within(screen.getByTestId('field-card-2')).getByTestId('computed-col-name')).toHaveValue(
      ''
    );
    expect(within(screen.getByTestId('field-card-2')).getByTestId('computed-col-name')).toHaveFocus();
  });

  it('ignores a request for another model', () => {
    mockState.workspaceModelFieldRequests = { other: 1 };
    mockState.takeWorkspaceModelFieldRequests = jest.fn(() => 1);

    render(<ModelEditForm model={editModel()} onSave={jest.fn()} onCancel={jest.fn()} />);

    expect(mockState.takeWorkspaceModelFieldRequests).not.toHaveBeenCalled();
    expect(screen.queryByTestId('field-card-2')).not.toBeInTheDocument();
  });
});

describe('drop targets', () => {
  beforeEach(() => {
    mockDroppables.length = 0;
    mockActiveDrag = null;
  });

  const dragging = type => {
    mockActiveDrag = { data: { current: { type, name: 'x' } } };
  };
  const expressionOf = index =>
    within(screen.getByTestId(`field-card-${index}`)).getByTestId('computed-col-expression');

  it('nothing highlights before a drag starts', () => {
    render(<ModelEditForm model={editModel()} onSave={jest.fn()} onCancel={jest.fn()} />);
    expect(screen.getByTestId('model-sql-drop-zone')).not.toHaveAttribute('data-drop-state');
    expect(screen.queryByTestId('model-sql-drop-overlay')).not.toBeInTheDocument();
    expect(expressionOf(0)).not.toHaveAttribute('data-drop-state');
  });

  it('a dragged column lights up the SQL editor and every field expression', () => {
    dragging('column');
    render(<ModelEditForm model={editModel()} onSave={jest.fn()} onCancel={jest.fn()} />);
    expect(screen.getByTestId('model-sql-drop-zone')).toHaveAttribute('data-drop-state', 'available');
    expect(screen.getByTestId('model-sql-drop-overlay')).toHaveAttribute('data-drop-state', 'available');
    expect(expressionOf(0)).toHaveAttribute('data-drop-state', 'available');
    expect(expressionOf(1)).toHaveAttribute('data-drop-state', 'available');
  });

  it('a dragged table lights up only the SQL editor', () => {
    dragging('sourceTable');
    render(<ModelEditForm model={editModel()} onSave={jest.fn()} onCancel={jest.fn()} />);
    expect(screen.getByTestId('model-sql-drop-zone')).toHaveAttribute('data-drop-state', 'available');
    expect(expressionOf(0)).not.toHaveAttribute('data-drop-state');
  });

  it('the SQL editor takes a dragged table or column at its cursor', () => {
    render(<ModelEditForm model={editModel()} onSave={jest.fn()} onCancel={jest.fn()} />);
    const sqlDrop = lastDroppable(d => d.accepts.includes('sourceTable'));

    expect(sqlDrop.data.accepts).toEqual(['sourceTable', 'sourceColumn', 'column']);
    act(() => sqlDrop.data.onInsertText('orders'));
    expect(mockEditor.trigger).toHaveBeenCalledWith('drop', 'type', { text: 'orders' });
  });

  it("a field's expression takes a dragged column at its cursor", () => {
    render(<ModelEditForm model={editModel()} onSave={jest.fn()} onCancel={jest.fn()} />);
    const expression = within(screen.getByTestId('field-card-1')).getByTestId(
      'computed-col-expression'
    );
    expression.focus();
    expression.setSelectionRange(0, 0);
    const fieldDrops = mockDroppables.filter(
      d => !d.disabled && d.data.accepts.includes('column') && !d.data.accepts.includes('sourceTable')
    );

    act(() => fieldDrops.at(-1).data.onInsertText('upper_'));

    expect(expression).toHaveValue('upper_region');
  });

  it('a column dropped on an expression that has no cursor goes at the end', () => {
    render(<ModelEditForm model={editModel()} onSave={jest.fn()} onCancel={jest.fn()} />);
    const expression = within(screen.getByTestId('field-card-1')).getByTestId(
      'computed-col-expression'
    );
    const fieldDrops = mockDroppables.filter(
      d => !d.disabled && d.data.accepts.includes('column') && !d.data.accepts.includes('sourceTable')
    );

    act(() => fieldDrops.at(-1).data.onInsertText(' || amount'));

    expect(expression).toHaveValue('region || amount');
  });
});
