import { renderHook } from '@testing-library/react';
import useTextInsertDrop, { dropHighlightClass } from './useTextInsertDrop';

let mockDroppable = { isOver: false, active: null };
jest.mock('@dnd-kit/core', () => ({
  useDroppable: () => ({ setNodeRef: jest.fn(), ...mockDroppable }),
}));

const stateWhile = (isOver, type) => {
  mockDroppable = { isOver, active: type ? { data: { current: { type } } } : null };
  return renderHook(() => useTextInsertDrop({ accepts: ['column'], onInsertText: jest.fn() }))
    .result.current.dropState;
};

describe('useTextInsertDrop', () => {
  it('is valid while an accepted type is over it', () => {
    expect(stateWhile(true, 'column')).toBe('valid');
  });

  it('is invalid while another type is over it', () => {
    expect(stateWhile(true, 'chart')).toBe('invalid');
  });

  it('is quiet when nothing is over it', () => {
    expect(stateWhile(false, 'column')).toBeNull();
  });

  it('maps each state to its highlight', () => {
    expect(dropHighlightClass('valid')).toMatch(/ring-primary/);
    expect(dropHighlightClass('invalid')).toMatch(/ring-highlight/);
    expect(dropHighlightClass(null)).toBe('');
  });
});
