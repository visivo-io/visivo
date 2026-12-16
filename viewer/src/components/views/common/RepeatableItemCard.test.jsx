import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import RepeatableItemCard from './RepeatableItemCard';

describe('RepeatableItemCard', () => {
  it('shows its title, header extra and inputs', () => {
    render(
      <RepeatableItemCard title="Field 1" headerExtra={<span>Metric</span>} data-testid="card">
        <input aria-label="name" />
      </RepeatableItemCard>
    );
    expect(screen.getByTestId('card')).toHaveTextContent('Field 1');
    expect(screen.getByText('Metric')).toBeInTheDocument();
    expect(screen.getByLabelText('name')).toBeInTheDocument();
  });

  it('calls onRemove from its remove button', () => {
    const onRemove = jest.fn();
    render(<RepeatableItemCard title="x" onRemove={onRemove} removeTitle="Remove field" />);
    fireEvent.click(screen.getByTitle('Remove field'));
    expect(onRemove).toHaveBeenCalled();
  });

  it('has no remove button without onRemove', () => {
    render(<RepeatableItemCard title="x" />);
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });
});
