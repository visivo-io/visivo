import React, { useState } from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import SeedsEditor, { sourceTypeSupportsSeeds, SEEDLESS_SOURCE_TYPES } from './SeedsEditor';

/** Wrapper that owns the seeds state, so edits round-trip like they do in the form. */
const Harness = ({ initial = [], onChangeSpy }) => {
  const [seeds, setSeeds] = useState(initial);
  return (
    <SeedsEditor
      seeds={seeds}
      onChange={next => {
        onChangeSpy?.(next);
        setSeeds(next);
      }}
    />
  );
};

describe('sourceTypeSupportsSeeds', () => {
  test('database sources support seeds', () => {
    ['duckdb', 'sqlite', 'postgresql', 'mysql', 'snowflake', 'bigquery', 'clickhouse'].forEach(
      type => expect(sourceTypeSupportsSeeds(type)).toBe(true)
    );
  });

  test('file-backed sources do not — they build a throwaway in-memory connection', () => {
    // Mirrors the backend: `seeds` lives on ServerSource, and csv/xls sources
    // inherit only BaseDuckdbSource, so the API rejects the key outright.
    expect(SEEDLESS_SOURCE_TYPES).toEqual(['file', 'csv', 'xls']);
    SEEDLESS_SOURCE_TYPES.forEach(type => expect(sourceTypeSupportsSeeds(type)).toBe(false));
  });

  test('no type selected yet supports nothing', () => {
    expect(sourceTypeSupportsSeeds('')).toBe(false);
    expect(sourceTypeSupportsSeeds(undefined)).toBe(false);
  });
});

describe('SeedsEditor', () => {
  test('renders an empty state when there are no seeds', () => {
    render(<Harness />);
    expect(screen.getByText('No seeds configured.')).toBeInTheDocument();
  });

  test('adding a seed starts it with one blank arg row', () => {
    const onChangeSpy = jest.fn();
    render(<Harness onChangeSpy={onChangeSpy} />);

    fireEvent.click(screen.getByText('Add Seed'));

    expect(onChangeSpy).toHaveBeenCalledWith([{ table_name: '', args: [''] }]);
    expect(screen.getByLabelText('Seed 1 table name')).toBeInTheDocument();
    expect(screen.getByLabelText('Seed 1 argument 1')).toBeInTheDocument();
  });

  test('editing the table name and args updates the seed', () => {
    const onChangeSpy = jest.fn();
    render(<Harness initial={[{ table_name: '', args: [''] }]} onChangeSpy={onChangeSpy} />);

    fireEvent.change(screen.getByLabelText('Seed 1 table name'), {
      target: { value: 'raw_orders' },
    });
    fireEvent.change(screen.getByLabelText('Seed 1 argument 1'), { target: { value: 'cat' } });

    expect(onChangeSpy).toHaveBeenLastCalledWith([{ table_name: 'raw_orders', args: ['cat'] }]);
  });

  test('preserves multi-line arg values (e.g. a CSV piped to echo)', () => {
    const csv = 'a,b,x,y\n1,5,2,3\n2,6,3,4';
    const onChangeSpy = jest.fn();
    render(
      <Harness initial={[{ table_name: 'raw', args: ['echo', csv] }]} onChangeSpy={onChangeSpy} />
    );

    // The multi-line value is shown intact (newlines kept, not collapsed onto one line).
    const argField = screen.getByLabelText('Seed 1 argument 2');
    expect(argField).toHaveValue(csv);

    // Editing to a new multi-line value preserves its newlines.
    const next = 'p,q\n7,8\n9,10';
    fireEvent.change(argField, { target: { value: next } });
    expect(onChangeSpy).toHaveBeenLastCalledWith([{ table_name: 'raw', args: ['echo', next] }]);
  });

  test('args can be added and removed within a seed', () => {
    const onChangeSpy = jest.fn();
    render(<Harness initial={[{ table_name: 't', args: ['cat'] }]} onChangeSpy={onChangeSpy} />);

    fireEvent.click(screen.getByText('Add'));
    expect(onChangeSpy).toHaveBeenLastCalledWith([{ table_name: 't', args: ['cat', ''] }]);

    fireEvent.click(screen.getByLabelText('Remove argument 2 from seed 1'));
    expect(onChangeSpy).toHaveBeenLastCalledWith([{ table_name: 't', args: ['cat'] }]);
  });

  test('the only arg row has no remove button', () => {
    render(<Harness initial={[{ table_name: 't', args: ['cat'] }]} />);
    expect(screen.queryByLabelText('Remove argument 1 from seed 1')).not.toBeInTheDocument();
  });

  test('allow_empty toggles', () => {
    const onChangeSpy = jest.fn();
    render(<Harness initial={[{ table_name: 't', args: ['cat'] }]} onChangeSpy={onChangeSpy} />);

    fireEvent.click(screen.getByLabelText('Allow empty output'));

    expect(onChangeSpy).toHaveBeenLastCalledWith([
      { table_name: 't', args: ['cat'], allow_empty: true },
    ]);
  });

  test('existing_table defaults to skip and updates on select', () => {
    const onChangeSpy = jest.fn();
    render(<Harness initial={[{ table_name: 't', args: ['cat'] }]} onChangeSpy={onChangeSpy} />);

    // Defaults to "skip" (matching the model default) when unset.
    expect(screen.getByLabelText('When table exists')).toHaveValue('skip');

    fireEvent.change(screen.getByLabelText('When table exists'), {
      target: { value: 'append' },
    });

    expect(onChangeSpy).toHaveBeenLastCalledWith([
      { table_name: 't', args: ['cat'], existing_table: 'append' },
    ]);
  });

  test('seeds are independent — editing one leaves the other alone', () => {
    const onChangeSpy = jest.fn();
    render(
      <Harness
        initial={[
          { table_name: 'first', args: ['cat', 'a.csv'] },
          { table_name: 'second', args: ['cat', 'b.csv'] },
        ]}
        onChangeSpy={onChangeSpy}
      />
    );

    fireEvent.change(screen.getByLabelText('Seed 2 table name'), {
      target: { value: 'renamed' },
    });

    expect(onChangeSpy).toHaveBeenLastCalledWith([
      { table_name: 'first', args: ['cat', 'a.csv'] },
      { table_name: 'renamed', args: ['cat', 'b.csv'] },
    ]);
  });

  test('removing a seed drops just that one', () => {
    const onChangeSpy = jest.fn();
    render(
      <Harness
        initial={[
          { table_name: 'first', args: ['cat'] },
          { table_name: 'second', args: ['cat'] },
        ]}
        onChangeSpy={onChangeSpy}
      />
    );

    fireEvent.click(screen.getByLabelText('Remove seed 1'));

    expect(onChangeSpy).toHaveBeenLastCalledWith([{ table_name: 'second', args: ['cat'] }]);
  });

  test('a file seed shows its path instead of command arguments', () => {
    render(<Harness initial={[{ table_name: '', file: 'data/budget.xlsx' }]} />);

    expect(screen.getByLabelText('Seed 1 file')).toHaveValue('data/budget.xlsx');
    expect(screen.queryByText('Command Arguments')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'File' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('Table name (optional)')).toBeInTheDocument();
    expect(screen.getByLabelText('Allow no matching file')).not.toBeChecked();
  });

  test('a glob file seed requires a table name', () => {
    render(<Harness initial={[{ table_name: '', file: 'data/*.csv' }]} />);

    expect(screen.getByText('Table name')).toBeInTheDocument();
    expect(screen.queryByText('Table name (optional)')).not.toBeInTheDocument();
  });

  test('switching a command seed to a file drops its args', () => {
    const onChangeSpy = jest.fn();
    render(
      <Harness
        initial={[{ table_name: 'raw', args: ['cat', 'a.csv'], existing_table: 'append' }]}
        onChangeSpy={onChangeSpy}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: 'File' }));
    fireEvent.change(screen.getByLabelText('Seed 1 file'), { target: { value: 'data/a.csv' } });

    expect(onChangeSpy).toHaveBeenLastCalledWith([
      { table_name: 'raw', existing_table: 'append', file: 'data/a.csv' },
    ]);
  });

  test('switching a file seed to a command drops the file and its format hints', () => {
    const onChangeSpy = jest.fn();
    render(
      <Harness
        initial={[{ table_name: 'budget', file: 'data/budget.xlsx', sheet: 'FY26' }]}
        onChangeSpy={onChangeSpy}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: 'Command' }));

    expect(onChangeSpy).toHaveBeenLastCalledWith([{ table_name: 'budget', args: [''] }]);
    expect(screen.getByLabelText('Seed 1 argument 1')).toBeInTheDocument();
  });
});
