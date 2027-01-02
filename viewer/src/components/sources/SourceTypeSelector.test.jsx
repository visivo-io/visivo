import React from 'react';
import { render, screen, fireEvent, within } from '@testing-library/react';
import SourceTypeSelector, { SOURCE_TYPES, sourceTypeOptions } from './SourceTypeSelector';

const openMenu = () => {
  const combo = within(screen.getByTestId('source-type-select')).getByRole('combobox');
  fireEvent.mouseDown(combo);
  return combo;
};

describe('SourceTypeSelector', () => {
  it('renders the floating "Source Type" label and placeholder', () => {
    render(<SourceTypeSelector value="" onChange={jest.fn()} />);
    expect(screen.getByText('Source Type')).toBeInTheDocument();
    expect(screen.getByText('Select source type...')).toBeInTheDocument();
  });

  it('lists every supported source type when opened', () => {
    render(<SourceTypeSelector value="" onChange={jest.fn()} />);
    openMenu();
    const optionLabels = screen.getAllByRole('option').map(o => o.textContent);
    SOURCE_TYPES.forEach(({ label }) => {
      expect(optionLabels).toContain(label);
    });
  });

  it('calls onChange with the bare type value when an option is picked', () => {
    const onChange = jest.fn();
    render(<SourceTypeSelector value="" onChange={onChange} />);
    openMenu();
    fireEvent.click(screen.getAllByRole('option').find(o => o.textContent === 'PostgreSQL'));
    expect(onChange).toHaveBeenCalledWith('postgresql');
  });

  it('shows the label of the currently selected value', () => {
    render(<SourceTypeSelector value="snowflake" onChange={jest.fn()} />);
    expect(screen.getByText('Snowflake')).toBeInTheDocument();
  });

  it('disables the select when disabled', () => {
    render(<SourceTypeSelector value="duckdb" onChange={jest.fn()} disabled />);
    expect(screen.getByTestId('source-type-select')).toHaveClass('vis-select--is-disabled');
  });

  it('filters options as you type and Enter picks the match', () => {
    const onChange = jest.fn();
    render(<SourceTypeSelector value="" onChange={onChange} />);
    const combo = openMenu();
    fireEvent.change(combo, { target: { value: 'File' } });
    expect(screen.getAllByRole('option').map(o => o.textContent)).toEqual(['File']);
    fireEvent.keyDown(combo, { key: 'Enter', keyCode: 13 });
    expect(onChange).toHaveBeenCalledWith('file');
  });

  it.each([
    ['csv', 'CSV (deprecated)'],
    ['xls', 'Excel (deprecated)'],
  ])('offers %s only to a source that already has it', (value, label) => {
    expect(sourceTypeOptions('').map(o => o.label)).not.toContain(label);
    render(<SourceTypeSelector value={value} onChange={jest.fn()} />);
    expect(screen.getByText(label)).toBeInTheDocument();
  });
});
