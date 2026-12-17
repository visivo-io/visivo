import { dropTargetClass, dropTargetState } from './dropTargetStyles';

const columnsOnly = type => type === 'column';

describe('dropTargetState', () => {
  it('is available while an accepted item is dragged anywhere', () => {
    expect(dropTargetState({ isOver: false, draggedType: 'column', accepts: columnsOnly })).toBe('available');
  });

  it('is over while the accepted item is over the target', () => {
    expect(dropTargetState({ isOver: true, draggedType: 'column', accepts: columnsOnly })).toBe('over');
  });

  it('is invalid only while an item it cannot take is over it', () => {
    expect(dropTargetState({ isOver: true, draggedType: 'chart', accepts: columnsOnly })).toBe('invalid');
    expect(dropTargetState({ isOver: false, draggedType: 'chart', accepts: columnsOnly })).toBeNull();
  });

  it('is quiet with no drag or when disabled', () => {
    expect(dropTargetState({ isOver: true, draggedType: null, accepts: columnsOnly })).toBeNull();
    expect(
      dropTargetState({ isOver: true, draggedType: 'column', accepts: columnsOnly, enabled: false })
    ).toBeNull();
  });
});

describe('dropTargetClass', () => {
  it('keeps the same outline width and inset offset in every state, so only colour changes', () => {
    for (const state of [null, 'available', 'over', 'invalid']) {
      const cls = dropTargetClass(state);
      expect(cls).toMatch(/outline-2/);
      expect(cls).toMatch(/-outline-offset-2/);
      expect(cls).toMatch(/transition-\[outline-color,background-color\]/);
    }
  });

  it('is transparent at rest, dashed when available and solid with a tint when over', () => {
    expect(dropTargetClass(null)).toMatch(/outline-transparent/);
    expect(dropTargetClass('available')).toMatch(/outline-dashed/);
    expect(dropTargetClass('over')).toMatch(/outline-solid.*bg-primary-50/);
    for (const state of ['available', 'over', 'invalid']) {
      expect(dropTargetClass(state)).not.toMatch(/outline-transparent/);
    }
  });
});
