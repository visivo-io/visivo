const DATA_FILE_TYPES = ['file', 'csv', 'xls'];

/** The form values that still apply after a type change: only the path of a data file. */
export const valuesForNewType = (from, to, values) =>
  values.file && DATA_FILE_TYPES.includes(from) && DATA_FILE_TYPES.includes(to)
    ? { file: values.file }
    : {};
