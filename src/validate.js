export class HttpError extends Error {
  constructor(status, message, extra = {}) {
    super(message);
    this.status = status;
    this.extra = extra;
  }
}

/** Collects per-field messages so a form can show every problem at once. */
export class Checker {
  constructor(input) {
    if (input === null || typeof input !== 'object' || Array.isArray(input)) throw new HttpError(400, 'Expected a JSON object.');
    this.input = input;
    this.fields = {};
  }
  fail(name, msg) { this.fields[name] ??= msg; }
  text(name, { label, min = 0, max, multiline = false, pattern, message }) {
    const raw = this.input[name];
    if (raw !== undefined && raw !== null && typeof raw !== 'string') { this.fail(name, `${label} must be text.`); return ''; }
    let v = (raw ?? '').normalize('NFC');
    v = multiline
      ? v.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000B-\u001F\u007F]/g, ' ').trim()
      : v.replace(/[\u0000-\u001F\u007F]/g, ' ').replace(/\s+/g, ' ').trim();
    if (!v && min > 0) this.fail(name, `Enter ${label.toLowerCase()}.`);
    else if (v.length < min) this.fail(name, `${label} must be at least ${min} characters.`);
    else if (v.length > max) this.fail(name, `${label} must be ${max} characters or fewer.`);
    else if (v && pattern && !pattern.test(v)) this.fail(name, message);
    return v;
  }
  oneOf(name, options, message) {
    const v = this.input[name];
    if (!options.includes(v)) this.fail(name, message);
    return v;
  }
  int(name, { label, min, max }) {
    const v = this.input[name];
    if (!Number.isSafeInteger(v) || v < min || v > max) { this.fail(name, `${label} must be a whole number from ${min} to ${max}.`); return min; }
    return v;
  }
  bool(name, label) {
    const v = this.input[name];
    if (typeof v !== 'boolean') { this.fail(name, `${label} must be true or false.`); return false; }
    return v;
  }
  done() {
    if (Object.keys(this.fields).length) throw new HttpError(422, 'Some details need fixing.', { code: 'validation', fields: this.fields });
  }
}

export const EMAIL = /^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>".]{2,}$/;
export const PHONE = { test: (v) => /^\+?[\d\s().-]+$/.test(v) && /^\d{7,15}$/.test(v.replace(/\D/g, '')) };

export function idParam(v) {
  if (!/^\d{1,15}$/.test(v)) throw new HttpError(404, 'Not found.');
  return Number(v);
}
