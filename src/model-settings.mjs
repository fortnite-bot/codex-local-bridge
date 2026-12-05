import crypto from 'node:crypto';
import { HttpError } from './journal.mjs';
import { checkId } from './validation.mjs';

export function currentModelSettings(settings) {
  const mode = settings?.collaborationMode;
  return {
    model: mode?.settings?.model || settings?.model || null,
    effort:
      mode?.settings?.reasoning_effort !== undefined
        ? mode.settings.reasoning_effort
        : (settings?.effort ?? null)
  };
}

export function modelSettingsRevision(settings) {
  return crypto
    .createHash('sha256')
    .update(
      JSON.stringify({
        ...currentModelSettings(settings),
        mode: settings?.collaborationMode || null
      })
    )
    .digest('hex');
}

// Read the catalogue from the same native owner that will accept the change.
// Never attach/resume a writer just to populate a picker.
export async function nativeModels(rpc, threadId) {
  if (threadId) checkId(threadId);
  const owner = threadId && rpc.hub?.routes.get(threadId);
  const request = (params) =>
    owner
      ? rpc.hub.request(owner, 'model/list', params, 10000)
      : rpc.request('model/list', params, 10000);
  const rows = new Map(),
    cursors = new Set();
  let cursor;
  for (let page = 0; page < 10; page++) {
    const result = await request({
      limit: 100,
      includeHidden: false,
      ...(cursor ? { cursor } : {})
    });
    if (!Array.isArray(result?.data))
      throw new HttpError(503, 'Codex model options could not be loaded.');
    for (const row of result.data) {
      if (row.hidden || typeof row.model !== 'string' || !row.model || row.model.length > 200)
        continue;
      rows.set(row.model, {
        id: row.id,
        model: row.model,
        displayName: row.displayName || row.model,
        supportedReasoningEfforts: (row.supportedReasoningEfforts || [])
          .filter(
            (option) =>
              typeof option.reasoningEffort === 'string' && option.reasoningEffort.length <= 64
          )
          .map((option) => ({
            reasoningEffort: option.reasoningEffort,
            description: option.description || ''
          })),
        defaultReasoningEffort: row.defaultReasoningEffort,
        isDefault: row.isDefault === true
      });
    }
    if (!result.nextCursor) return { data: [...rows.values()], nextCursor: null };
    if (cursors.has(result.nextCursor)) break;
    cursors.add(result.nextCursor);
    cursor = result.nextCursor;
  }
  throw new HttpError(503, 'Codex model options did not finish loading. Try again.');
}

export function selectedModelSettings(body, settings, catalogue) {
  if (
    !body ||
    typeof body !== 'object' ||
    Array.isArray(body) ||
    Object.keys(body).some(
      (key) => !['requestId', 'model', 'effort', 'expectedRevision'].includes(key)
    ) ||
    typeof body.model !== 'string' ||
    body.model.length > 200 ||
    typeof body.effort !== 'string' ||
    body.effort.length > 64 ||
    typeof body.expectedRevision !== 'string' ||
    !/^[a-f0-9]{64}$/.test(body.expectedRevision)
  )
    throw new HttpError(400, 'Choose a model and reasoning effort from the current Codex list.');
  if (body.expectedRevision !== modelSettingsRevision(settings))
    throw new HttpError(
      409,
      'Model settings changed in Codex. Reopen the picker to use the latest settings.',
      'settings_conflict'
    );
  const model = catalogue.data.find((row) => row.model === body.model);
  if (
    !model ||
    !model.supportedReasoningEfforts.some((option) => option.reasoningEffort === body.effort)
  )
    throw new HttpError(
      400,
      'That model or reasoning effort is no longer available. Reopen the picker.'
    );
  const mode = settings?.collaborationMode;
  if (mode && !['default', 'plan'].includes(mode.mode))
    throw new HttpError(
      409,
      'This collaboration mode cannot be edited here. Keep its settings in Codex.'
    );
  return {
    model: body.model,
    effort: body.effort,
    ...(mode
      ? {
          collaborationMode: {
            ...mode,
            settings: {
              ...mode.settings,
              model: body.model,
              reasoning_effort: body.effort
            }
          }
        }
      : {})
  };
}
