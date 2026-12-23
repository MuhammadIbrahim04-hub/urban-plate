/**
 * Optional WhatsApp integration. Two independent levels, both off by default:
 *
 *  1. Click-to-chat (WHATSAPP_CHAT_NUMBER). The confirmation page offers a link that opens the
 *     customer's own WhatsApp with a prefilled message. The app cannot know whether they press
 *     send, so it never records or claims that anything was sent.
 *  2. Cloud API (the other WHATSAPP_* variables). The server sends the restaurant a template
 *     message per order, but only after an admin's test message has been accepted by Meta using
 *     the exact configuration now in use. "accepted" means Meta took the request; "sent",
 *     "delivered" and "read" are recorded only from Meta's signed webhooks.
 */
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { getSetting, setSetting } from './db.js';
import { HttpError } from './validate.js';

const REQUIRED = { phoneNumberId: 'WHATSAPP_PHONE_NUMBER_ID', accessToken: 'WHATSAPP_ACCESS_TOKEN', recipient: 'WHATSAPP_NOTIFY_TO', template: 'WHATSAPP_TEMPLATE_NAME' };
const RANK = { attempting: 0, accepted: 1, sent: 2, delivered: 3, read: 4, failed: 9 };

export function createWhatsApp(db, cfg, log = console) {
  const w = cfg.whatsapp;
  const missing = Object.entries(REQUIRED).filter(([k]) => !w[k]).map(([, env]) => env);
  const configured = missing.length === 0;
  const fingerprint = createHash('sha256').update([w.phoneNumberId, w.accessToken, w.recipient, w.template, w.templateLang, w.apiVersion, w.apiBase].join('|')).digest('hex');
  const tested = () => configured && getSetting(db, 'whatsapp_tested') === fingerprint;
  const setStatus = (id, status, error = '', providerId = null) =>
    db.prepare('UPDATE whatsapp_messages SET status = ?, error = ?, provider_id = COALESCE(?, provider_id), updated_at = ? WHERE id = ?')
      .run(status, error, providerId, new Date().toISOString(), id);

  async function send(kind, orderId, params) {
    const now = new Date().toISOString();
    const id = Number(db.prepare("INSERT INTO whatsapp_messages (order_id, kind, status, created_at, updated_at) VALUES (?,?,'attempting',?,?)").run(orderId, kind, now, now).lastInsertRowid);
    try {
      const res = await fetch(`${w.apiBase}/${w.apiVersion}/${w.phoneNumberId}/messages`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${w.accessToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          messaging_product: 'whatsapp', to: w.recipient, type: 'template',
          template: {
            name: w.template, language: { code: w.templateLang },
            components: [{ type: 'body', parameters: params.map((p) => ({ type: 'text', text: String(p).replace(/\s+/g, ' ').slice(0, 500) })) }],
          },
        }),
        signal: AbortSignal.timeout(10_000),
      });
      const data = await res.json().catch(() => ({}));
      const providerId = data.messages?.[0]?.id;
      if (!res.ok || !providerId) throw new Error(data.error?.message || `WhatsApp API answered HTTP ${res.status} without a message id`);
      setStatus(id, 'accepted', '', providerId);
      return { status: 'accepted' };
    } catch (e) {
      const error = String(e.message).replaceAll(w.accessToken, '[token]').slice(0, 300);
      setStatus(id, 'failed', error);
      log.error(`WhatsApp ${kind} message failed: ${error}`);
      return { status: 'failed', error };
    }
  }

  return {
    chatNumber: /^\d{7,15}$/.test(w.chatNumber) ? w.chatNumber : null,
    status() {
      return {
        clickToChat: /^\d{7,15}$/.test(w.chatNumber),
        api: !configured ? 'off' : tested() ? 'active' : 'untested',
        missing, webhooks: !!(w.appSecret && w.verifyToken),
        recent: db.prepare(`SELECT kind, order_id AS orderId, status, error, updated_at AS at FROM whatsapp_messages ORDER BY id DESC LIMIT 5`).all(),
      };
    },
    async test() {
      if (!configured) throw new HttpError(409, `WhatsApp is not configured. Missing: ${missing.join(', ')}.`);
      const r = await send('test', null, ['TEST', 'test message', 'No real order', 'n/a']);
      setSetting(db, 'whatsapp_tested', r.status === 'accepted' ? fingerprint : '');
      return r;
    },
    /** Fire and forget: a WhatsApp problem must never affect the order itself. */
    async notifyOrder(o, total) {
      if (!tested()) return null;
      return send('order', o.id, [o.number, o.type, o.items.map((i) => `${i.quantity}x ${i.name}`).join(', '), total]);
    },
    verifyWebhook(q) {
      return w.verifyToken && q['hub.mode'] === 'subscribe' && q['hub.verify_token'] === w.verifyToken ? String(q['hub.challenge']) : null;
    },
    receiveWebhook(raw, signature) {
      if (!w.appSecret || !Buffer.isBuffer(raw)) return false;
      const want = Buffer.from('sha256=' + createHmac('sha256', w.appSecret).update(raw).digest('hex'));
      const got = Buffer.from(String(signature ?? ''));
      if (want.length !== got.length || !timingSafeEqual(want, got)) return false;
      let body;
      try { body = JSON.parse(raw.toString('utf8')); } catch { return false; }
      for (const s of (body?.entry ?? []).flatMap((e) => e?.changes ?? []).flatMap((c) => c?.value?.statuses ?? [])) {
        if (typeof s?.id !== 'string' || !Object.hasOwn(RANK, s.status)) continue;
        const row = db.prepare('SELECT id, status FROM whatsapp_messages WHERE provider_id = ?').get(s.id);
        if (row && RANK[s.status] > RANK[row.status]) setStatus(row.id, s.status, s.status === 'failed' ? String(s.errors?.[0]?.title ?? 'Delivery failed') : '');
      }
      return true;
    },
  };
}
