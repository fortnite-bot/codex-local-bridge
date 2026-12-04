import {HttpError} from './journal.mjs';

export function checkText(text) {
  if (typeof text !== 'string' || !text.trim() || text.length > 50000) throw new HttpError(400, 'Enter a message of 1–50,000 characters.');
  return text;
}
export function checkId(id) {
  if (typeof id !== 'string' || !/^[a-zA-Z0-9_-]{1,120}$/.test(id)) throw new HttpError(400, 'Invalid chat or turn ID.');
  return id;
}

