import { renderHook } from '@testing-library/react';
import useTextInsertDrop, { dropHighlightClass } from './useTextInsertDrop';

let mockDroppable = { isOver: false, active: null };
jest.mock('@dnd-kit/core', () => ({
  useDroppable: () => ({ setNodeRef: jest.fn(), ...mockDroppable }),
}));

const stateWhile = (isOver, type, disabled = false) => {
  mockDroppable = { isOver, active: type ? { data: { current: { type } } } : null };
  return renderHook(() =>
    useTextInsertDrop({ accepts: ['column'], onInsertText: jest.fn(), disabled })
  ).result.current.dropState;
};

describe('useTextInsertDrop', () => {
  it('shows it can take an accepted item as soon as the drag starts', () => {
    expect(stateWhile(false, 'column')).toBe('available');
  });

  it('changes when the accepted item is over it', () => {
    expect(stateWhile(true, 'column')).toBe('over');
  });

  it('stays quiet while an item it cannot take is dragged elsewhere', () => {
    expect(stateWhile(false, 'chart')).toBeNull();
  });

  it('is invalid while an item it cannot take is over it', () => {
    expect(stateWhile(true, 'chart')).toBe('invalid');
  });

  it('is quiet with no drag, and when disabled', () => {
    expect(stateWhile(false, null)).toBeNull();
    expect(stateWhile(true, 'column', true)).toBeNull();
  });

  it('maps each state to its highlight, as the build rail does', () => {
    expect(dropHighlightClass('available')).toMatch(/outline-dashed/);
    expect(dropHighlightClass('over')).toMatch(/outline-solid/);
    expect(dropHighlightClass('over')).toMatch(/bg-primary-50/);
    expect(dropHighlightClass('invalid')).toMatch(/outline-highlight/);
    expect(dropHighlightClass(null)).toMatch(/outline-transparent/);
    expect(dropHighlightClass(null)).not.toMatch(/outline-(dashed|solid)/);
  });
});
