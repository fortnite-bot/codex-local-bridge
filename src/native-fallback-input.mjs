import { HttpError } from './journal.mjs';
import { isDeepStrictEqual } from 'node:util';

const emptyContextArrays = new Set([
  'addedFiles',
  'fileAttachments',
  'pastedTextAttachments',
  'uploadedFileAttachments',
  'commentAttachments',
  'mcpAppModelContextAttachments',
  'selectedTextAttachments',
  'chatGptConversationContexts',
  'threadReferences',
  'appshotContexts'
]);
const rowFields = new Set([
  'id',
  'text',
  'cwd',
  'createdAt',
  'context',
  'submissionOptions',
  'pausedReason',
  'responsesapiClientMetadata'
]);
const optionFields = new Set([
  'clientUserMessageId',
  'executionHostId',
  'collaborationMode',
  'serviceTier',
  'usePermissionSelection',
  'permissionSelection',
  'permissionProfileId',
  'shouldSendPermissionOverrides'
]);
const record = (value) => Boolean(value && typeof value === 'object' && !Array.isArray(value));
const refuse = () => {
  throw new HttpError(
    409,
    'This failed message has unsupported or additional context. Retry it in VS Code to preserve that context.'
  );
};

// This is a preservation contract, not a blacklist of known attachment names.
// New upstream semantic fields must be reviewed before they can be flattened.
export function nativeFallbackInput(row, { collaborationMode, serviceTier } = {}) {
  if (!record(row) || Object.keys(row).some((key) => !rowFields.has(key))) refuse();
  if (
    row.submissionOptions != null &&
    (!record(row.submissionOptions) ||
      Object.keys(row.submissionOptions).some((key) => !optionFields.has(key)))
  )
    refuse();
  if (
    row.submissionOptions?.clientUserMessageId != null &&
    row.submissionOptions.clientUserMessageId !== row.id
  )
    refuse();
  if (
    row.submissionOptions?.executionHostId != null &&
    row.submissionOptions.executionHostId !== 'local'
  )
    refuse();
  if (
    row.submissionOptions?.serviceTier != null &&
    row.submissionOptions.serviceTier !== serviceTier &&
    !(row.submissionOptions.serviceTier === 'default' && serviceTier === null)
  )
    refuse();
  if (
    row.submissionOptions?.collaborationMode != null &&
    !isDeepStrictEqual(row.submissionOptions.collaborationMode, collaborationMode)
  )
    refuse();
  const context = row.context ?? {};
  if (!record(context)) refuse();
  for (const [key, value] of Object.entries(context)) {
    if (emptyContextArrays.has(key)) {
      if (!Array.isArray(value) || value.length) refuse();
    } else if (key === 'prompt') {
      if (value !== row.text) refuse();
    } else if (key === 'ideContext') {
      if (value != null) refuse();
    } else if (key !== 'imageAttachments') refuse();
  }
  if (typeof row.text !== 'string' || row.text.length > 50000)
    throw new HttpError(400, 'Unsupported native queued message.');
  const images = context.imageAttachments ?? [];
  if (!Array.isArray(images) || images.length > 4) refuse();
  const input = row.text ? [{ type: 'text', text: row.text, text_elements: [] }] : [];
  for (const image of images) {
    if (
      !record(image) ||
      Object.keys(image).some((key) => !['id', 'src'].includes(key)) ||
      (image.id != null && typeof image.id !== 'string')
    )
      refuse();
    if (
      typeof image.src !== 'string' ||
      !/^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/=\r\n]+$/.test(image.src)
    )
      throw new HttpError(400, 'A native photo is unavailable. Retry it in VS Code.');
    input.push({ type: 'image', url: image.src });
  }
  if (!input.length) throw new HttpError(400, 'The native queued message is empty.');
  return input;
}
