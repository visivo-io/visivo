import React, { useCallback, useEffect, useRef, useState } from 'react';
import Editor from '@monaco-editor/react';
import { useSourceSchema } from '../../hooks/useSourceSchema';
import { createSQLCompletionProvider, disposeCompletionProvider } from '../../utils/sqlAutocomplete';

const BASE_OPTIONS = {
  minimap: { enabled: false },
  scrollBeyondLastLine: false,
  fontSize: 13,
  automaticLayout: true,
  quickSuggestions: true,
  wordWrap: 'on',
  padding: { top: 12, bottom: 12 },
  lineNumbers: 'on',
  glyphMargin: false,
  folding: true,
  lineDecorationsWidth: 8,
  lineNumbersMinChars: 3,
  scrollbar: { vertical: 'auto', horizontal: 'auto' },
  suggestOnTriggerCharacters: true,
  acceptSuggestionOnEnter: 'on',
  tabCompletion: 'on',
  fixedOverflowWidgets: true,
};

const SqlMonacoEditor = ({
  value,
  onChange,
  sourceName,
  height = '100%',
  readOnly = false,
  options,
  onMount,
  onSchemaLoadingChange,
}) => {
  const editorRef = useRef(null);
  const [monaco, setMonaco] = useState(null);
  const { tables, tableColumns, isLoading } = useSourceSchema(sourceName);

  useEffect(() => {
    onSchemaLoadingChange?.(isLoading);
  }, [isLoading, onSchemaLoadingChange]);

  useEffect(() => {
    if (!monaco || (tables.length === 0 && Object.keys(tableColumns).length === 0)) return;
    const ownsModel = model => {
      const own = editorRef.current?.getModel?.();
      return !own || own === model;
    };
    const registration = monaco.languages.registerCompletionItemProvider(
      'sql',
      createSQLCompletionProvider({ tables, tableColumns }, monaco, { ownsModel })
    );
    return () => disposeCompletionProvider(registration);
  }, [monaco, tables, tableColumns]);

  const handleMount = useCallback(
    (editor, monacoInstance) => {
      if (editorRef.current === editor) return;
      editorRef.current = editor;
      setMonaco(monacoInstance);
      onMount?.(editor, monacoInstance);
    },
    [onMount]
  );

  return (
    <Editor
      height={height}
      language="sql"
      theme="vs-dark"
      value={value}
      onChange={next => onChange?.(next || '')}
      onMount={handleMount}
      options={{ ...BASE_OPTIONS, ...options, readOnly }}
    />
  );
};

export default SqlMonacoEditor;
