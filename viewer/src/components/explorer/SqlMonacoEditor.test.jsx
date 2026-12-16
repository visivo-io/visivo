import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import SqlMonacoEditor from './SqlMonacoEditor';

const textModel = id => ({
  id,
  getWordUntilPosition: () => ({ startColumn: 1, endColumn: 1 }),
});
const ownModel = textModel('own');
const otherModel = textModel('other');
const mockEditor = { getModel: () => ownModel };
const mockMonaco = {
  languages: {
    registerCompletionItemProvider: jest.fn(() => ({ dispose: jest.fn() })),
    CompletionItemKind: { Keyword: 14, Class: 5, Field: 4 },
  },
};

jest.mock('@monaco-editor/react', () => {
  const { useEffect } = jest.requireActual('react');
  const MockEditor = ({ value, onChange, onMount }) => {
    useEffect(() => {
      onMount?.(mockEditor, mockMonaco);
    }, []); // eslint-disable-line react-hooks/exhaustive-deps
    return <textarea aria-label="code" value={value} onChange={e => onChange?.(e.target.value)} />;
  };
  return { __esModule: true, default: MockEditor };
});

const mockUseSourceSchema = jest.fn();
jest.mock('../../hooks/useSourceSchema', () => ({
  useSourceSchema: (...args) => mockUseSourceSchema(...args),
}));

const position = { lineNumber: 1, column: 1 };

beforeEach(() => {
  jest.clearAllMocks();
  mockUseSourceSchema.mockReturnValue({
    tables: [{ name: 'orders' }],
    tableColumns: { orders: [{ name: 'amount' }] },
    isLoading: false,
  });
});

describe('SqlMonacoEditor', () => {
  it('fetches the schema of the given source', () => {
    render(<SqlMonacoEditor value="" sourceName="warehouse" />);

    expect(mockUseSourceSchema).toHaveBeenCalledWith('warehouse');
  });

  it('suggests the source columns in its own editor only', async () => {
    render(<SqlMonacoEditor value="" sourceName="warehouse" />);
    await waitFor(() =>
      expect(mockMonaco.languages.registerCompletionItemProvider).toHaveBeenCalledWith(
        'sql',
        expect.anything()
      )
    );
    const provider = mockMonaco.languages.registerCompletionItemProvider.mock.calls[0][1];

    const own = provider.provideCompletionItems(ownModel, position).suggestions;
    const other = provider.provideCompletionItems(otherModel, position).suggestions;

    expect(own.map(s => s.label)).toContain('amount');
    expect(other).toEqual([]);
  });

  it('registers nothing while the schema is empty', async () => {
    mockUseSourceSchema.mockReturnValue({ tables: [], tableColumns: {}, isLoading: true });
    const onSchemaLoadingChange = jest.fn();

    render(
      <SqlMonacoEditor value="" sourceName="warehouse" onSchemaLoadingChange={onSchemaLoadingChange} />
    );

    await waitFor(() => expect(onSchemaLoadingChange).toHaveBeenCalledWith(true));
    expect(mockMonaco.languages.registerCompletionItemProvider).not.toHaveBeenCalled();
  });

  it('reports edits as plain strings', () => {
    const onChange = jest.fn();
    render(<SqlMonacoEditor value="" onChange={onChange} sourceName="warehouse" />);

    fireEvent.change(screen.getByLabelText('code'), { target: { value: 'select 1' } });

    expect(onChange).toHaveBeenCalledWith('select 1');
  });
});
