import React, { useState, useRef, useMemo, useCallback, useEffect, useId } from 'react';
import { useDroppable } from '@dnd-kit/core';
import { dropTargetClass, dropTargetState } from './dropTargetStyles';
import { createPortal } from 'react-dom';
import { renderToStaticMarkup } from 'react-dom/server';
import useStore from '../../../stores/store';
import { getTypeByValue, DEFAULT_COLORS } from './objectTypeConfigs';
import { createRefTokenElement } from './refTokenElement';
import PillMenu, { CHIP_SECTIONS } from './PillMenu';
import { parseTextWithRefs } from '../../../utils/contextString';
import { serializeContentEditableToRefString } from '../../../utils/contextString';
import { formatRefExpression } from '../../../utils/refString';
import useEscapeToClose from '../../../hooks/useEscapeToClose';

/**
 * RefTextArea - Inline contentEditable editor for expressions with ref() syntax
 *
 * Features:
 * - Always-editable field with pills rendered inline (no mode switching)
 * - Pills are atomic (contentEditable="false") colored spans
 * - Type @ to insert references via filtered dropdown
 * - DnD drops insert at cursor position (or replace if no cursor)
 * - Accessor dropdown for input pill properties
 *
 * Props:
 * - value: Current text value (raw ref string)
 * - onChange: Callback when value changes
 * - allowedTypes: Array of object types that can be referenced
 * - label: Label for the field
 * - error: Error message to display
 * - required: Whether the field is required
 * - disabled: Whether the field is disabled
 * - rows: Number of rows (approximate height)
 * - helperText: Helper text shown below the editor
 * - hideAddButton: legacy no-op. There has never been an add-ref BUTTON in this
 *   component — references are inserted by typing `@` (the mention dropdown) or
 *   by dropping one in. Helper copy across the app told users to "use the +
 *   button", describing a control that does not exist. Kept only so existing
 *   call sites don't break; it gates nothing.
 * - restrictBrackets: Block typing/pasting `[` and `]`. Only for chip-body
 *   editors where slices are authored separately (SchemaEditor PropertyRow +
 *   SliceBadge); free-form SQL fields must keep brackets (array indexing,
 *   quoted identifiers, json access).
 */
/**
 * How a reference actually gets into one of these editors — the same wording
 * this component's own docs use ("Type @ to insert references"), so the help
 * text and the feature description can't drift apart. Exported so every surface
 * says the same true thing instead of each inventing its own copy.
 *
 * Notably it does NOT mention a "+ button": several fields told users to use
 * one, and no such control has ever existed here.
 */
export const REF_INSERT_HINT = 'Type @ to insert references, or drag them in from the library.';

const RefTextArea = ({
  value = '',
  onChange,
  // VIS-1254: `source` was in this default and nowhere else. A source has no
  // value to reference from inside an expression — it names a connection, not a
  // column — so offering it produced a ref that can never resolve. Surfaces
  // that pass nothing (SQLEditor, RequiredFieldsSection) inherited it silently.
  // Callers with a declared field type should pass `refKindsFor(...)` instead
  // of relying on this at all.
  allowedTypes = ['model', 'dimension', 'metric'],
  label,
  error,
  required = false,
  disabled = false,
  rows = 4,
  helperText,
  hideAddButton = false,
  restrictBrackets = false,
  acceptDrops = false,
  plainRefs = false,
  // VIS-1243: make each ref chip configurable in place — click it to re-point
  // the ref instead of deleting and retyping. Opt-in, since 8+ surfaces share
  // this component.
  configurableChips = false,
}) => {
  const editableRef = useRef(null);
  const containerRef = useRef(null);
  const isFocusedRef = useRef(false);
  const savedCursorOffsetRef = useRef(null);
  const isComposingRef = useRef(false);

  // Store access for objects and inputs
  const sources = useStore(state => state.sources);
  const models = useStore(state => state.models);
  const dimensions = useStore(state => state.dimensions);
  const metrics = useStore(state => state.metrics);
  const relations = useStore(state => state.relations);
  const inputs = useStore(state => state.inputs);
  const modelStates = useStore(state => state.explorerModelStates);

  // Build list of available objects based on allowed types
  // For models: show columns as "model.column" entries instead of raw model names
  const availableObjects = useMemo(() => {
    const objects = [];
    if (allowedTypes.includes('source')) {
      (sources || []).forEach(obj => objects.push({ name: obj.name, type: 'source', config: obj.config }));
    }
    if (allowedTypes.includes('model')) {
      (models || []).forEach(obj => {
        // Get columns from the model's query result or enriched result
        const modelState = modelStates?.[obj.name];
        const enriched = modelState?.enrichedResult;
        const queryResult = modelState?.queryResult;
        const columns = enriched?.columns || queryResult?.columns || [];

        if (columns.length > 0) {
          // Show each column as a "model.column" entry
          columns.forEach(colName => {
            objects.push({
              name: obj.name,
              type: 'model',
              property: colName,
              displayName: `${obj.name}.${colName}`,
              config: obj.config,
            });
          });
        } else {
          // No columns available — show model as-is (fallback for API-loaded models)
          objects.push({ name: obj.name, type: 'model', config: obj.config });
        }
      });
    }
    if (allowedTypes.includes('dimension')) {
      (dimensions || []).forEach(obj => objects.push({ name: obj.name, type: 'dimension', config: obj.config }));
    }
    if (allowedTypes.includes('metric')) {
      (metrics || []).forEach(obj => objects.push({ name: obj.name, type: 'metric', config: obj.config }));
    }
    if (allowedTypes.includes('relation')) {
      (relations || []).forEach(obj => objects.push({ name: obj.name, type: 'relation', config: obj.config }));
    }
    if (allowedTypes.includes('input')) {
      (inputs || []).forEach(obj => {
        // Show inputs with their default accessor (single-select → .value, multi-select → .values)
        const inputType = obj.config?.type;
        const defaultAccessor = inputType === 'multi-select' ? 'values' : 'value';
        objects.push({
          name: obj.name,
          type: 'input',
          property: defaultAccessor,
          displayName: `${obj.name}.${defaultAccessor}`,
          config: obj.config,
        });
      });
    }
    return objects;
  }, [allowedTypes, sources, models, dimensions, metrics, relations, inputs, modelStates]);

  const getObjectTypeByName = useCallback(
    name => {
      const obj = availableObjects.find(o => o.name === name);
      return obj?.type || null;
    },
    [availableObjects]
  );

  // Accessor dropdown for input pills
  const [accessorDropdown, setAccessorDropdown] = useState(null);
  const accessorAnchorRef = useRef(null);
  useEscapeToClose(!!accessorDropdown, () => setAccessorDropdown(null));
  // The chip whose menu is open. Held by INDEX, not by node: opening the menu
  // re-renders, and the value->DOM sync rebuilds every chip, so a captured node
  // is detached by the time Apply runs. The index identifies THIS chip rather
  // than the first textually-identical one — the same lesson the accessor
  // dropdown learned.
  const showWorkspaceToast = useStore(state => state.showWorkspaceToast);
  const [chipMenu, setChipMenu] = useState(null);
  const chipMenuRef = useRef(null);

  const getInputAccessors = useCallback((refName) => {
    const input = (inputs || []).find(i => i.name === refName);
    if (!input) return null;
    const inputType = input.config?.type;
    if (inputType === 'multi-select') return ['values', 'first', 'last', 'min', 'max'];
    return ['value'];
  }, [inputs]);

  // @ mention state
  const [mentionState, setMentionState] = useState({ active: false, query: '', rect: null, selectedIndex: 0 });

  // Filtered objects for @ mention — search against displayName or name
  const mentionFilteredObjects = useMemo(() => {
    if (!mentionState.active) return [];
    const query = mentionState.query.toLowerCase();
    return availableObjects.filter(obj => {
      const searchTarget = (obj.displayName || obj.name).toLowerCase();
      return !query || searchTarget.includes(query);
    });
  }, [mentionState.active, mentionState.query, availableObjects]);

  // Group mention objects by type
  const mentionGroupedObjects = useMemo(() => {
    const groups = {};
    mentionFilteredObjects.forEach(obj => {
      if (!groups[obj.type]) groups[obj.type] = [];
      groups[obj.type].push(obj);
    });
    return groups;
  }, [mentionFilteredObjects]);

  // Flat list for keyboard navigation
  const mentionFlatList = useMemo(() => {
    const list = [];
    Object.entries(mentionGroupedObjects).forEach(([, objects]) => {
      objects.forEach(obj => list.push(obj));
    });
    return list;
  }, [mentionGroupedObjects]);

  // --- DOM Building ---

  const getPillTypeConfig = useCallback((name, property) => {
    const type = property
      ? (getObjectTypeByName(property) || getObjectTypeByName(name))
      : getObjectTypeByName(name);
    return type ? getTypeByValue(type) : null;
  }, [getObjectTypeByName]);

  const createPillElement = useCallback((name, property) => {
    const typeConfig = getPillTypeConfig(name, property);
    const colors = typeConfig?.colors || DEFAULT_COLORS;
    const IconComponent = typeConfig?.icon;
    const inputAccessors = property ? getInputAccessors(name) : null;
    const isAccessorClickable = inputAccessors && inputAccessors.length > 1;

    const pill = document.createElement('span');
    pill.setAttribute('contenteditable', 'false');
    pill.setAttribute('data-ref-name', name);
    if (property) pill.setAttribute('data-ref-property', property);
    pill.className = `inline-flex items-center gap-0.5 px-1.5 py-0.5 mx-0.5 rounded text-xs font-medium cursor-text align-middle ${colors.bg} ${colors.text}`;

    // Render MUI icon via renderToStaticMarkup for parity with left nav pills
    if (IconComponent) {
      const iconSpan = document.createElement('span');
      iconSpan.className = 'flex items-center';
      iconSpan.innerHTML = renderToStaticMarkup(
        React.createElement(IconComponent, { style: { fontSize: 12 } })
      );
      pill.appendChild(iconSpan);
    }

    const nameSpan = document.createElement('span');
    nameSpan.textContent = name;
    pill.appendChild(nameSpan);

    if (property) {
      const propSpan = document.createElement('span');
      propSpan.textContent = `.${property}`;
      propSpan.className = `${isAccessorClickable ? 'cursor-pointer hover:underline' : ''} opacity-70`;
      if (isAccessorClickable) {
        propSpan.setAttribute('data-testid', `accessor-${name}`);
        propSpan.setAttribute('data-accessor-name', name);
        propSpan.setAttribute('data-accessor-property', property);
      }
      pill.appendChild(propSpan);
    }

    return pill;
  }, [getPillTypeConfig, getInputAccessors]);

  // Plain-text refs (see refTokenElement.js) — the pill/plain decision lives
  // in this one place rather than at all four insertion sites below.
  const createRefNode = useCallback(
    (name, property) =>
      plainRefs
        ? createRefTokenElement(name, property, getPillTypeConfig(name, property))
        : createPillElement(name, property),
    [plainRefs, getPillTypeConfig, createPillElement]
  );

  const buildDOMFromValue = useCallback((val) => {
    const el = editableRef.current;
    if (!el) return;

    // Clear existing content
    while (el.firstChild) el.removeChild(el.firstChild);

    if (!val) return;

    const segments = parseTextWithRefs(val);
    // Use zero-width space (\u200B) for cursor positioning around pills
    const ZWS = '\u200B';

    // Cursor-parking ZWS exists because a chip is `contenteditable=false` and
    // otherwise has no place to put the caret beside it. A plain token is
    // editable text, so it needs none — and they would show up as stray
    // characters mid-expression.
    if (!plainRefs && segments.length > 0 && segments[0].type === 'ref') {
      el.appendChild(document.createTextNode(ZWS));
    }

    segments.forEach((segment, i) => {
      if (segment.type === 'ref') {
        el.appendChild(createRefNode(segment.name, segment.property));
        const next = segments[i + 1];
        if (!plainRefs && (!next || next.type === 'ref')) {
          el.appendChild(document.createTextNode(ZWS));
        }
      } else {
        const textNode = document.createTextNode(segment.content);
        el.appendChild(textNode);
      }
    });
  }, [createRefNode, plainRefs]);

  // Sync DOM from value prop when not focused
  useEffect(() => {
    if (!isFocusedRef.current) {
      buildDOMFromValue(value);
    }
  }, [value, buildDOMFromValue]);

  // --- Serialization ---

  const serializeAndUpdate = useCallback(() => {
    const el = editableRef.current;
    if (!el) return;
    const serialized = serializeContentEditableToRefString(el);
    onChange(serialized);
  }, [onChange]);

  const handleAccessorChange = useCallback((refName, oldAccessor, newAccessor) => {
    if (oldAccessor === newAccessor) {
      setAccessorDropdown(null);
      return;
    }
    // Force DOM rebuild since clicking the accessor may have focused the contentEditable
    isFocusedRef.current = false;
    // Update the CLICKED pill in place — a string replace would rewrite the
    // FIRST matching occurrence, which is the wrong pill when the same ref +
    // accessor appears more than once in the expression.
    const pill = accessorAnchorRef.current?.closest?.('[data-ref-name]');
    if (pill && editableRef.current?.contains(pill)) {
      pill.setAttribute('data-ref-property', newAccessor);
      serializeAndUpdate();
    } else {
      // Fallback (no anchored pill): first-occurrence string replace.
      const oldRef = formatRefExpression(refName, oldAccessor);
      const newRef = formatRefExpression(refName, newAccessor);
      onChange((value || '').replace(oldRef, newRef));
    }
    setAccessorDropdown(null);
  }, [value, onChange, serializeAndUpdate]);

  // --- Event Handlers ---

  const handleInput = useCallback(() => {
    if (isComposingRef.current) return;

    // Check for @ mention trigger
    const sel = window.getSelection();
    if (sel && sel.rangeCount > 0) {
      const range = sel.getRangeAt(0);
      const node = range.startContainer;
      if (node.nodeType === Node.TEXT_NODE) {
        const text = node.textContent;
        const offset = range.startOffset;
        // Walk backward to find @
        let atIndex = -1;
        for (let i = offset - 1; i >= 0; i--) {
          const ch = text[i];
          if (ch === '@') {
            atIndex = i;
            break;
          }
          if (ch === ' ' || ch === '\n') break;
        }
        if (atIndex >= 0) {
          const query = text.slice(atIndex + 1, offset);
          // Get position for dropdown
          const tempRange = document.createRange();
          tempRange.setStart(node, atIndex);
          tempRange.setEnd(node, atIndex + 1);
          const rect = tempRange.getBoundingClientRect();
          setMentionState({ active: true, query, rect, selectedIndex: 0 });
          serializeAndUpdate();
          return;
        }
      }
    }

    // Close mention if open and no @ found
    if (mentionState.active) {
      setMentionState({ active: false, query: '', rect: null, selectedIndex: 0 });
    }

    serializeAndUpdate();
  }, [serializeAndUpdate, mentionState.active]);

  // Ref to hold insertMentionItem so handleKeyDown can call it without circular deps
  const insertMentionItemRef = useRef(null);

  const handleKeyDown = useCallback((e) => {
    // Handle @ mention keyboard navigation
    if (mentionState.active) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setMentionState(prev => ({
          ...prev,
          selectedIndex: Math.min(prev.selectedIndex + 1, mentionFlatList.length - 1),
        }));
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setMentionState(prev => ({
          ...prev,
          selectedIndex: Math.max(prev.selectedIndex - 1, 0),
        }));
        return;
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault();
        const selected = mentionFlatList[mentionState.selectedIndex];
        if (selected && insertMentionItemRef.current) {
          insertMentionItemRef.current(selected);
        }
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        setMentionState({ active: false, query: '', rect: null, selectedIndex: 0 });
        return;
      }
    }

    // Handle backspace at pill boundary
    if (e.key === 'Backspace') {
      const sel = window.getSelection();
      if (sel && sel.rangeCount > 0 && sel.isCollapsed) {
        const range = sel.getRangeAt(0);
        const node = range.startContainer;
        const offset = range.startOffset;

        // Check if cursor is at the start of a text node that follows a pill
        if (node.nodeType === Node.TEXT_NODE && offset === 0) {
          const prev = node.previousSibling;
          if (prev && prev.nodeType === Node.ELEMENT_NODE && prev.hasAttribute('data-ref-name')) {
            e.preventDefault();
            prev.remove();
            serializeAndUpdate();
            return;
          }
        }

        // Check if cursor is in the container and the previous child is a pill
        if (node === editableRef.current) {
          const childAtOffset = node.childNodes[offset - 1];
          if (childAtOffset && childAtOffset.nodeType === Node.ELEMENT_NODE && childAtOffset.hasAttribute('data-ref-name')) {
            e.preventDefault();
            childAtOffset.remove();
            serializeAndUpdate();
            return;
          }
        }
      }
    }

    // Prevent Enter for single-line fields
    if (e.key === 'Enter' && rows <= 2) {
      e.preventDefault();
    }
  }, [mentionState, mentionFlatList, rows, serializeAndUpdate]);

  const handleFocus = useCallback(() => {
    isFocusedRef.current = true;
    savedCursorOffsetRef.current = null;
  }, []);

  const handleBlur = useCallback(() => {
    isFocusedRef.current = false;

    // Save cursor offset for potential DnD insertion
    const el = editableRef.current;
    if (el) {
      const sel = window.getSelection();
      if (sel && sel.rangeCount > 0) {
        const range = sel.getRangeAt(0);
        if (el.contains(range.startContainer)) {
          // Compute character offset by serializing up to cursor
          let offset = 0;
          const walkForOffset = (node) => {
            if (node === range.startContainer) {
              if (node.nodeType === Node.TEXT_NODE) {
                offset += range.startOffset;
              }
              return true;
            }
            if (node.nodeType === Node.TEXT_NODE) {
              offset += node.textContent.length;
            } else if (node.nodeType === Node.ELEMENT_NODE && node.hasAttribute('data-ref-name')) {
              const refName = node.getAttribute('data-ref-name');
              const refProp = node.getAttribute('data-ref-property');
              offset += refProp ? `\${ref(${refName}).${refProp}}`.length : `\${ref(${refName})}`.length;
            } else if (node.nodeType === Node.ELEMENT_NODE) {
              for (const child of node.childNodes) {
                if (walkForOffset(child)) return true;
              }
            }
            return false;
          };
          for (const child of el.childNodes) {
            if (walkForOffset(child)) break;
          }
          savedCursorOffsetRef.current = offset;
        }
      }
    }

    // Serialize final state
    serializeAndUpdate();

    // Close mention dropdown on blur (with delay for click events)
    setTimeout(() => {
      if (!isFocusedRef.current) {
        setMentionState({ active: false, query: '', rect: null, selectedIndex: 0 });
      }
    }, 200);
  }, [serializeAndUpdate]);

  const handleCompositionStart = useCallback(() => {
    isComposingRef.current = true;
  }, []);

  const handleCompositionEnd = useCallback(() => {
    isComposingRef.current = false;
    handleInput();
  }, [handleInput]);

  // Handle paste - parse for refs and render as pills
  const handlePaste = useCallback((e) => {
    e.preventDefault();
    const raw = e.clipboardData.getData('text/plain');
    if (!raw) return;

    // In chip-body editors (restrictBrackets) slicing is authored separately
    // via the SliceBadge component (see PropertyRow), so strip `[` and `]`
    // from pasted content so a stray `[0]` in clipboard text never lands
    // inside the chip body — that was the failure mode B13 fixed. Free-form
    // SQL fields keep brackets (array indexing, quoted identifiers, …).
    const text = restrictBrackets ? raw.replace(/[[\]]/g, '') : raw;
    if (!text) return;

    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0) return;

    const range = sel.getRangeAt(0);
    range.deleteContents();

    // Parse pasted text for refs
    const segments = parseTextWithRefs(text);
    segments.forEach(segment => {
      if (segment.type === 'ref') {
        const pill = createRefNode(segment.name, segment.property);
        range.insertNode(pill);
        range.setStartAfter(pill);
      } else {
        const textNode = document.createTextNode(segment.content);
        range.insertNode(textNode);
        range.setStartAfter(textNode);
      }
    });

    range.collapse(false);
    sel.removeAllRanges();
    sel.addRange(range);

    serializeAndUpdate();
  }, [createRefNode, serializeAndUpdate, restrictBrackets]);

  // In restrictBrackets mode the editor is chip-body-only — bracket
  // characters are reserved for the SliceBadge's authored slice suffix.
  // Block typed `[` and `]` at the input layer so the user has exactly one
  // path to author a slice (the badge popover), matching the design call in
  // ~/.claude/plans/warm-tickling-quail.md. Everywhere else (free-form SQL
  // expressions) brackets are legitimate input and pass through.
  const handleBeforeInput = useCallback((e) => {
    if (!restrictBrackets) return;
    // Gate on the inserted data alone: React 18 synthesizes onBeforeInput from
    // keypress/textInput, so nativeEvent.inputType is absent in real browsers —
    // an inputType === 'insertText' requirement never matches and the gate
    // goes inert. Multi-character insertions (paste) are stripped in
    // handlePaste, which strips brackets from the pasted string itself.
    const data = e.nativeEvent?.data ?? e.data;
    if (typeof data === 'string' && (data === '[' || data === ']')) {
      e.preventDefault();
    }
  }, [restrictBrackets]);

  // Handle copy - serialize pills as ref strings
  const handleCopy = useCallback((e) => {
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0) return;

    const range = sel.getRangeAt(0);
    const fragment = range.cloneContents();

    // Serialize the selected fragment
    const tempDiv = document.createElement('div');
    tempDiv.appendChild(fragment);
    const serialized = serializeContentEditableToRefString(tempDiv);

    e.preventDefault();
    e.clipboardData.setData('text/plain', serialized);
  }, []);

  // Handle click for accessor dropdown / chip menu
  const handleClick = useCallback((e) => {
    const target = e.target;
    const accessorName = target.getAttribute('data-accessor-name');
    if (accessorName) {
      e.stopPropagation();
      accessorAnchorRef.current = target;
      const property = target.getAttribute('data-accessor-property');
      const isOpen = accessorDropdown?.name === accessorName;
      setAccessorDropdown(isOpen ? null : { name: accessorName, property });
      return;
    }

    if (!configurableChips) return;
    // The click can land on the chip's icon or label span, so walk up to the
    // chip itself. An input accessor is handled above and keeps its own menu.
    const chip = target.closest?.('[data-ref-name]');
    if (chip && editableRef.current?.contains(chip)) {
      e.stopPropagation();
      const chips = [...editableRef.current.querySelectorAll('[data-ref-name]')];
      setChipMenu({
        index: chips.indexOf(chip),
        name: chip.getAttribute('data-ref-name'),
        property: chip.getAttribute('data-ref-property') || null,
        rect: chip.getBoundingClientRect(),
      });
    }
  }, [accessorDropdown, configurableChips]);

  // After any click, if the browser selected a pill as a block or placed the caret
  // at a container-level offset, resolve it to a text node position so the caret is visible.
  useEffect(() => {
    const el = editableRef.current;
    if (!el) return;

    const resolveCursorToTextNode = (clickX) => {
      const sel = window.getSelection();
      if (!sel || sel.rangeCount === 0) return;
      const range = sel.getRangeAt(0);
      const anchor = range.startContainer;

      // Already in a text node outside any pill — browser handled it correctly
      if (anchor.nodeType === Node.TEXT_NODE && el.contains(anchor)) {
        const insidePill = anchor.parentElement?.closest?.('[data-ref-name]');
        if (!insidePill) return; // Valid position in editable text
        // Cursor landed inside a pill's text — fall through to relocate
      }

      // Find the nearest pill to the click and place cursor beside it
      const pills = el.querySelectorAll('[data-ref-name]');
      if (pills.length === 0) return;

      let nearestPill = null;
      let nearestDist = Infinity;
      let nearestSide = 'after';

      pills.forEach(p => {
        const rect = p.getBoundingClientRect();
        const midX = rect.left + rect.width / 2;
        const dist = Math.abs(clickX - midX);
        if (dist < nearestDist) {
          nearestDist = dist;
          nearestPill = p;
          nearestSide = clickX < midX ? 'before' : 'after';
        }
      });

      if (nearestPill) {
        const sibling = nearestSide === 'before'
          ? nearestPill.previousSibling
          : nearestPill.nextSibling;
        if (sibling && sibling.nodeType === Node.TEXT_NODE) {
          const newRange = document.createRange();
          const pos = nearestSide === 'after' && sibling.textContent.startsWith('\u200B') ? 1 : sibling.textContent.length;
          newRange.setStart(sibling, Math.min(pos, sibling.textContent.length));
          newRange.collapse(true);
          sel.removeAllRanges();
          sel.addRange(newRange);
        }
      }
    };

    const handler = (e) => {
      if (e.target.getAttribute?.('data-accessor-name')) return;
      // Microtask to run after browser finalizes selection
      const clickX = e.clientX;
      Promise.resolve().then(() => resolveCursorToTextNode(clickX));
    };

    el.addEventListener('click', handler);
    return () => el.removeEventListener('click', handler);
  }, []);

  // Close accessor dropdown on outside click
  useEffect(() => {
    if (!accessorDropdown) return;
    const handler = (e) => {
      if (accessorAnchorRef.current && !accessorAnchorRef.current.contains(e.target)) {
        setAccessorDropdown(null);
      }
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [accessorDropdown]);

  // --- @ Mention Insertion ---

  const insertMentionItem = useCallback((item) => {
    const el = editableRef.current;
    if (!el) return;

    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0) return;

    const range = sel.getRangeAt(0);
    const node = range.startContainer;

    if (node.nodeType === Node.TEXT_NODE) {
      const text = node.textContent;
      const offset = range.startOffset;

      // Find the @ trigger
      let atIndex = -1;
      for (let i = offset - 1; i >= 0; i--) {
        if (text[i] === '@') { atIndex = i; break; }
        if (text[i] === ' ' || text[i] === '\n') break;
      }

      if (atIndex >= 0) {
        // Remove @query text
        const before = text.slice(0, atIndex);
        const after = text.slice(offset);

        // Build pill
        const pill = createRefNode(item.name, item.property || null);

        // Replace text node content
        node.textContent = before;

        // Insert pill after the remaining text
        if (node.nextSibling) {
          el.insertBefore(pill, node.nextSibling);
        } else {
          el.appendChild(pill);
        }

        // Insert remaining text after pill (use ZWS for cursor positioning)
        const ZWS = '\u200B';
        const afterContent = after || ZWS;
        const afterNode = document.createTextNode(afterContent);
        if (pill.nextSibling) {
          el.insertBefore(afterNode, pill.nextSibling);
        } else {
          el.appendChild(afterNode);
        }
        // Place cursor after ZWS (or at start of after text)
        const cursorPos = after ? 0 : 1;
        const newRange = document.createRange();
        newRange.setStart(afterNode, cursorPos);
        newRange.collapse(true);
        sel.removeAllRanges();
        sel.addRange(newRange);

        // Clean up: if before was empty, also add ZWS before pill for cursor placement
        if (!before) {
          node.textContent = ZWS;
        }
      }
    }

    setMentionState({ active: false, query: '', rect: null, selectedIndex: 0 });
    serializeAndUpdate();
  }, [createRefNode, serializeAndUpdate]);

  // Keep ref in sync with latest insertMentionItem
  insertMentionItemRef.current = insertMentionItem;

  // --- DnD Cursor-Aware Insertion ---

  // Extracted from the `ref-insert-at-cursor` listener below so a dnd-kit drop
  // can reuse the identical caret-aware insertion instead of replacing the
  // whole value (which is what every non-RefTextArea drop target does).
  const insertRefExpr = useCallback(
    refExpr => {
      if (!refExpr || !editableRef.current) return;

      // Parse the ref expression to get name and property
      const segments = parseTextWithRefs(refExpr);
      const refSegment = segments.find(s => s.type === 'ref');
      if (!refSegment) return;

      const pill = createRefNode(refSegment.name, refSegment.property);
      const editable = editableRef.current;

      if (savedCursorOffsetRef.current !== null) {
        // Insert at saved cursor position
        const targetOffset = savedCursorOffsetRef.current;
        let currentOffset = 0;
        let inserted = false;

        for (const child of [...editable.childNodes]) {
          if (inserted) break;

          if (child.nodeType === Node.TEXT_NODE) {
            const len = child.textContent.length;
            if (currentOffset + len >= targetOffset) {
              const splitAt = targetOffset - currentOffset;
              if (splitAt < len) {
                const afterText = child.splitText(splitAt);
                editable.insertBefore(pill, afterText);
              } else {
                if (child.nextSibling) {
                  editable.insertBefore(pill, child.nextSibling);
                } else {
                  editable.appendChild(pill);
                }
              }
              inserted = true;
            }
            currentOffset += len;
          } else if (child.nodeType === Node.ELEMENT_NODE) {
            // A chip's serialized length comes from its attributes; anything
            // else (a plain ref token, a wrapper) already reads as its own
            // text. Counting only chips skipped plain tokens entirely and
            // landed the insert short of where it was dropped.
            const refName = child.getAttribute('data-ref-name');
            const refProp = child.getAttribute('data-ref-property');
            const refLen = refName
              ? (refProp ? `\${ref(${refName}).${refProp}}` : `\${ref(${refName})}`).length
              : child.textContent.length;
            if (currentOffset + refLen >= targetOffset) {
              if (child.nextSibling) {
                editable.insertBefore(pill, child.nextSibling);
              } else {
                editable.appendChild(pill);
              }
              inserted = true;
            }
            currentOffset += refLen;
          }
        }

        if (!inserted) {
          editable.appendChild(pill);
        }

        savedCursorOffsetRef.current = null;
      } else {
        // No cursor — append to end
        editable.appendChild(pill);
      }

      serializeAndUpdate();
    },
    [createRefNode, serializeAndUpdate]
  );

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const handler = e => insertRefExpr(e.detail?.refExpr);
    el.addEventListener('ref-insert-at-cursor', handler);
    return () => el.removeEventListener('ref-insert-at-cursor', handler);
  }, [insertRefExpr]);

  // VIS-1243: a RefTextArea was never a drop target — dragging a model onto a
  // dimension/metric expression, a relation condition, or a slot switched to
  // "Manually edit field…" simply did nothing. Only `PropertyRow`'s row wrapper
  // accepted drops, and only in the Build rail (`droppable`). Opt-in so the 8+
  // other surfaces that share this component keep their current behaviour.
  const dropId = useId();
  const { isOver, setNodeRef: setDropRef, active: dropActive } = useDroppable({
    id: `ref-text-${dropId}`,
    data: {
      kind: 'ref-text',
      allowedTypes,
      onInsertRef: insertRefExpr,
      // A drop this zone won't accept has to SAY so. The property-zone branch
      // has had a rejection toast since VIS-1242, but that allowlist only runs
      // on rows that are themselves droppable — so on every other surface an
      // unacceptable drop was a silent no-op: no pill, no error, no animation,
      // which `InsightBuildSection` rightly calls the most trust-destroying
      // moment in the flow. The zone that refuses is the zone that must speak.
      onReject: type =>
        showWorkspaceToast?.(
          type ? `Can't use a ${type} as a reference here.` : "Can't use that here."
        ),
    },
    disabled: !acceptDrops || disabled,
  });
  const dropState = dropTargetState({
    isOver,
    draggedType: dropActive?.data?.current?.type,
    accepts: type => allowedTypes.includes(type),
    enabled: acceptDrops && !disabled,
  });
  const setContainerRef = useCallback(
    node => {
      containerRef.current = node;
      if (acceptDrops && !disabled) setDropRef(node);
    },
    [acceptDrops, disabled, setDropRef]
  );

  // Re-point the open chip. Mutating the node's attributes (rather than a
  // string replace on the value) is what makes this correct when the same ref
  // appears more than once — the accessor dropdown learned the same lesson.
  const chipAt = index => {
    if (index == null || index < 0 || !editableRef.current) return null;
    return editableRef.current.querySelectorAll('[data-ref-name]')[index] || null;
  };

  const handleChipApply = useCallback(
    draft => {
      const chip = chipAt(chipMenu?.index);
      setChipMenu(null);
      if (!chip) return;
      const nextProperty = (draft?.column || '').trim();
      if (!nextProperty) return;
      const nextName = (draft?.ref || '').trim() || chip.getAttribute('data-ref-name');
      // REBUILT, not patched: the menu can now re-point the reference itself,
      // and a different object may be a different type — so the icon and
      // colours have to be re-derived, not just the trailing `.property`.
      chip.replaceWith(createRefNode(nextName, nextProperty));
      serializeAndUpdate();
    },
    [chipMenu, createRefNode, serializeAndUpdate]
  );

  const handleChipRemove = useCallback(() => {
    const chip = chipAt(chipMenu?.index);
    setChipMenu(null);
    if (!chip) return;
    chip.remove();
    serializeAndUpdate();
  }, [chipMenu, serializeAndUpdate]);

  // Auto-open on mount: the anchor is an invisible zero-size span placed over
  // the chip, so PillMenu's own positioning works unchanged.
  useEffect(() => {
    if (chipMenu && chipMenuRef.current) chipMenuRef.current.open();
  }, [chipMenu]);

  const chipMenuPortal =
    chipMenu &&
    createPortal(
      <span
        style={{
          position: 'fixed',
          top: chipMenu.rect.top,
          left: chipMenu.rect.right,
          width: 0,
          height: chipMenu.rect.height,
          opacity: 0,
        }}
        data-testid="chip-menu-anchor"
      >
        <PillMenu
          ref={chipMenuRef}
          state={{ kind: 'dimension', ref: chipMenu.name, column: chipMenu.property }}
          sections={CHIP_SECTIONS}
          onApply={handleChipApply}
          onRemove={handleChipRemove}
          returnFocusRef={editableRef}
        />
      </span>,
      document.body
    );

  // --- Render ---

  const editorMinHeight = Math.max(40, rows * 20);
  const hasCursor = isFocusedRef.current || savedCursorOffsetRef.current !== null;

  // Accessor dropdown portal
  const accessorDropdownPortal = accessorDropdown && accessorAnchorRef.current
    ? createPortal(
        <div
          className="fixed bg-white border border-gray-200 rounded shadow-lg min-w-[100px]"
          style={{
            zIndex: 9999,
            top: accessorAnchorRef.current.getBoundingClientRect().bottom + 2,
            left: accessorAnchorRef.current.getBoundingClientRect().left,
          }}
          data-testid={`accessor-dropdown-${accessorDropdown.name}`}
          onMouseDown={(e) => { e.preventDefault(); e.stopPropagation(); }}
        >
          {(getInputAccessors(accessorDropdown.name) || []).map(acc => (
            <button
              key={acc}
              type="button"
              className={`block w-full text-left px-3 py-1.5 text-xs hover:bg-gray-100 ${acc === accessorDropdown.property ? 'font-bold bg-gray-50' : ''}`}
              onClick={(e) => {
                e.stopPropagation();
                handleAccessorChange(accessorDropdown.name, accessorDropdown.property, acc);
              }}
              data-testid={`accessor-option-${acc}`}
            >
              .{acc}
            </button>
          ))}
        </div>,
        document.body
      )
    : null;

  // @ mention dropdown portal
  const mentionDropdownPortal = mentionState.active && mentionState.rect
    ? createPortal(
        <div
          className="fixed bg-white border border-gray-200 rounded-lg shadow-lg w-72 max-h-80 overflow-y-auto"
          style={{
            zIndex: 9999,
            top: mentionState.rect.bottom + 4,
            left: mentionState.rect.left,
          }}
          data-testid="mention-dropdown"
          onMouseDown={(e) => e.preventDefault()}
        >
          {mentionFlatList.length === 0 ? (
            <div className="p-3 text-center text-sm text-gray-500">No matching objects</div>
          ) : (
            Object.entries(mentionGroupedObjects).map(([type, objects]) => {
              const typeConfig = getTypeByValue(type);
              const colors = typeConfig?.colors || DEFAULT_COLORS;

              return (
                <div key={type}>
                  <div className={`px-3 py-1.5 text-xs font-medium uppercase tracking-wide sticky top-0 ${colors.bg} ${colors.text}`}>
                    {typeConfig?.label || type}
                  </div>
                  {objects.map(obj => {
                    const flatIdx = mentionFlatList.indexOf(obj);
                    const isSelected = flatIdx === mentionState.selectedIndex;
                    const itemKey = obj.displayName || obj.name;
                    return (
                      <button
                        key={`${type}-${itemKey}`}
                        type="button"
                        onClick={() => insertMentionItem(obj)}
                        className={`w-full px-3 py-2 flex items-center gap-2 text-left transition-colors border-b border-gray-100 last:border-b-0 ${
                          isSelected ? 'bg-primary-50' : 'hover:bg-gray-50'
                        }`}
                        data-testid={`mention-item-${itemKey}`}
                      >
                        <div className="flex-1 min-w-0">
                          <div className="text-sm font-medium text-gray-900 truncate">
                            {obj.property ? (
                              <><span className="text-gray-500">{obj.name}.</span>{obj.property}</>
                            ) : obj.name}
                          </div>
                          {obj.config?.description && (
                            <div className="text-xs text-gray-500 truncate">{obj.config.description}</div>
                          )}
                        </div>
                      </button>
                    );
                  })}
                </div>
              );
            })
          )}
        </div>,
        document.body
      )
    : null;

  return (
    <div
      className={`space-y-1 rounded-md ${dropTargetClass(dropState)}`}
      data-drop-state={dropState || undefined}
      ref={setContainerRef}
      data-has-cursor={hasCursor ? 'true' : 'false'}
      data-drop-target={acceptDrops ? 'ref-text' : undefined}
    >
      {/* Label */}
      {label && (
        <div className="flex items-center justify-between h-6">
          <label className="block text-sm font-medium text-gray-700">
            {label}
            {required && <span className="text-red-500 ml-0.5">*</span>}
          </label>
        </div>
      )}

      {/* Editable area */}
      <div className="relative">
        <div
          ref={editableRef}
          contentEditable={!disabled}
          suppressContentEditableWarning
          role="textbox"
          aria-label={label || 'expression editor'}
          onClick={handleClick}
          onInput={handleInput}
          onKeyDown={handleKeyDown}
          onBeforeInput={handleBeforeInput}
          onFocus={handleFocus}
          onBlur={handleBlur}
          onPaste={handlePaste}
          onCopy={handleCopy}
          onCompositionStart={handleCompositionStart}
          onCompositionEnd={handleCompositionEnd}
          className={`
            p-3 rounded-md font-mono text-sm leading-7
            border ${error ? 'border-red-500' : 'border-gray-300'}
            bg-gray-50 hover:bg-gray-100 transition-colors
            focus:ring-2 focus:ring-primary-500 focus:border-primary-500 focus:bg-white
            outline-none
            ${disabled ? 'opacity-50 cursor-not-allowed' : 'cursor-text'}
          `}
          style={{
            minHeight: editorMinHeight,
            whiteSpace: 'pre-wrap',
            wordBreak: 'break-word',
          }}
          data-testid="ref-textarea-editable"
          data-placeholder={!value ? 'Type @ to insert a reference' : undefined}
        />

        {/* Empty placeholder */}
        {!value && (
          <div
            className="absolute top-3 left-3 text-gray-400 italic text-sm pointer-events-none"
            aria-hidden="true"
          >
            Type @ to insert a reference
          </div>
        )}
      </div>

      {/* Accessor dropdown */}
      {accessorDropdownPortal}

      {/* Chip re-point menu (VIS-1243) */}
      {chipMenuPortal}

      {/* @ mention dropdown */}
      {mentionDropdownPortal}

      {/* Helper Text */}
      {helperText && !error && <p className="text-xs text-gray-500">{helperText}</p>}

      {/* Error Message */}
      {error && <p className="text-xs text-red-500">{error}</p>}
    </div>
  );
};

export default RefTextArea;
