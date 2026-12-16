import React from 'react';
import { render, screen } from '@testing-library/react';
import DropTargetOverlay from './DropTargetOverlay';

describe('DropTargetOverlay', () => {
  it('renders nothing when no drag concerns the target', () => {
    render(<DropTargetOverlay state={null} label="Insert" />);
    expect(screen.queryByTestId('drop-target-overlay')).not.toBeInTheDocument();
  });

  it('is a dashed frame while available, with no label', () => {
    render(<DropTargetOverlay state="available" label="Insert" />);
    expect(screen.getByTestId('drop-target-overlay').className).toMatch(/border-dashed/);
    expect(screen.queryByTestId('drop-target-overlay-label')).not.toBeInTheDocument();
  });

  it('is a solid tinted frame with its label while over', () => {
    render(<DropTargetOverlay state="over" label="Insert" />);
    expect(screen.getByTestId('drop-target-overlay').className).toMatch(/border-solid.*bg-primary-500\/10/);
    expect(screen.getByTestId('drop-target-overlay-label')).toHaveTextContent('Insert');
  });

  it('uses lighter colours on a dark target', () => {
    render(<DropTargetOverlay state="over" tone="dark" label="Insert" />);
    expect(screen.getByTestId('drop-target-overlay').className).toMatch(/border-primary-200/);
  });
});
