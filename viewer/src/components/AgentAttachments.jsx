import React from 'react';
import { FiFileText, FiImage, FiX } from 'react-icons/fi';

export const MAX_ATTACHMENTS = 5;
export const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;
export const ACCEPTED_EXTENSIONS = [
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.webp',
  '.csv',
  '.tsv',
  '.json',
  '.yaml',
  '.yml',
  '.sql',
  '.md',
  '.txt',
  '.log',
];

export const extensionOf = name => {
  const dot = (name || '').lastIndexOf('.');
  return dot === -1 ? '' : name.slice(dot).toLowerCase();
};

/** Why `file` cannot be attached, or null. The server checks again. */
export const refusalFor = file => {
  if (!ACCEPTED_EXTENSIONS.includes(extensionOf(file.name))) {
    return `${file.name} is not a supported file type.`;
  }
  if (file.size > MAX_ATTACHMENT_BYTES) return `${file.name} is larger than 10 MB.`;
  if (file.size === 0) return `${file.name} is empty.`;
  return null;
};

const formatSize = size => {
  if (!size && size !== 0) return '';
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${Math.round(size / 1024)} KB`;
  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
};

/** The files on a message. With `onRemove`, each chip can be taken off. */
export function AttachmentChips({ items, onRemove }) {
  if (!items?.length) return null;
  return (
    <ul className="flex flex-wrap gap-2 my-1" data-testid="agent-attachments">
      {items.map((item, index) => {
        const Icon = (item.content_type || '').startsWith('image/') ? FiImage : FiFileText;
        return (
          <li
            key={item.id || item.key || index}
            className="inline-flex items-center gap-1 rounded border border-gray-200 bg-white px-2 py-1 text-xs text-gray-700"
            data-testid="agent-attachment"
          >
            <Icon size={12} aria-hidden="true" />
            <span className="max-w-[12rem] truncate" title={item.name}>
              {item.name}
            </span>
            <span className="text-gray-400">
              {item.uploading ? 'uploading…' : formatSize(item.size)}
            </span>
            {onRemove && (
              <button
                type="button"
                onClick={() => onRemove(item)}
                className="ml-1 text-gray-400 hover:text-gray-700"
                aria-label={`Remove ${item.name}`}
                data-testid="agent-attachment-remove"
              >
                <FiX size={12} />
              </button>
            )}
          </li>
        );
      })}
    </ul>
  );
}
