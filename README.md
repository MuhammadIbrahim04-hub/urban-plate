# Urban Plate

Digital menu, ordering and restaurant admin for a **fictional** restaurant. Every dish, price, customer
and order in it is synthetic demonstration data. No payment is taken.

## Run it

Needs Node.js 22.13 or newer. There is no separate database to install.

```bash
npm install
```

```bash
npm start
```

Open http://127.0.0.1:3000. The first start creates the database, 25 menu items and 50 demo orders, and
**prints the admin password once**. Sign in at `/admin` as `admin`.

| Command | What it does |
|---|---|
| `npm run admin:password` | Creates a new admin password and signs everyone out |
| `npm run seed:reset -- --yes` | Deletes the menu and all orders, then re-creates the demo data |
| `npm test` | API tests on throwaway databases |
| `npm run test:e2e` | Full ordering flow in a real browser (run `npx playwright install chromium` once first) |
| `npm run images` | Redraws the dish pictures |

Settings live in `.env`; copy `.env.example` to start.

## What is where

- **Customer:** `/` homepage, `/menu`, `/checkout`, and `/order/<private token>` for confirmation and live progress.
- **Admin:** `/admin` with Orders, Menu, Reports and Settings (ordering on/off, delivery fee, minimum, tax, password).
- **Data:** SQLite at `data/urban-plate.db`; uploaded pictures in `data/uploads`. Back up the whole `data` folder
  with the server stopped.
- **Code:** `src/` server, `public/` browser code (no build step), `pages/` HTML, `test/` and `e2e/` tests.

### How orders behave

Pending → Accepted → Preparing → Ready → Completed. Any order that is not finished can be Cancelled, with a
reason the customer sees. Steps cannot be skipped or undone. If two people act on the same order, the second is
shown the latest version instead of overwriting it.

The server works out every total. If a price, fee or availability changed while someone was checking out, they see
the new total and must confirm again. Orders keep the names and prices they were placed with.

### How reports count

**Sales** is the total, including tax and delivery fees, of every order that was not cancelled. "From completed
orders" is the part of that already completed. Days follow `RESTAURANT_TZ`, and weeks run Monday to Sunday. The date
is fixed when an order is placed, so changing the time zone later does not move old orders.

## Demonstration data

- A yellow banner labels every page, seeded orders and dishes carry a "demo" badge, and CSV exports say so in the first row.
- Phone numbers use the 555-01xx range and emails use example.com, both reserved for fiction.
- Demo orders are dated relative to the first start: 8 in progress from the last two hours, and 42 finished over the
  previous 13 days.
- Dish pictures are original illustrations drawn by `scripts/generate-images.js`, not photographs. No third-party images
  are used. To use your own photos, upload them under Admin → Menu → Edit.
- The Barlow typeface is under the SIL Open Font License (`public/fonts/OFL-LICENSE.txt`).
- The menu carries no allergy information. Do not use it as such.

## WhatsApp (optional, off by default)

Ordering never depends on WhatsApp. There are two separate features.

**1. Customer link.** Set `WHATSAPP_CHAT_NUMBER`. The confirmation page then offers "Open WhatsApp", which opens the
customer's own app with their order filled in. They decide whether to send it. The app cannot see whether they did, so
it never says a message was sent.

**2. Automatic message to the restaurant** through Meta's WhatsApp Cloud API:

1. In Meta's developer dashboard, create an app with WhatsApp and note the **phone number ID** and a permanent **access token**.
2. Create a message template and wait for approval. Its body needs exactly four variables, in this order: order number,
   delivery or pickup, items, total. For example: `New order {{1}} ({{2}}): {{3}}. Total {{4}}.`
3. Fill in `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_NOTIFY_TO` (the restaurant phone),
   `WHATSAPP_TEMPLATE_NAME` and `WHATSAPP_TEMPLATE_LANG`, then restart.
4. In Admin → Settings, press **Send a test message** and check that it arrives on the phone.

No order goes to WhatsApp until that test is accepted, and changing any of those values requires a new test. Customer
names, phones and addresses are not included in the message.

To confirm delivery as well, set `WHATSAPP_APP_SECRET` and `WHATSAPP_WEBHOOK_VERIFY_TOKEN`, and subscribe
`https://your-domain/webhooks/whatsapp` to the `messages` field.

| Shown in admin | Meaning |
|---|---|
| Accepted by WhatsApp, delivery not confirmed | Meta took the request. Nothing more is known. |
| Sent / Delivered / Read | Reported by a signed Meta webhook |
| Failed | Meta refused it or could not be reached. The order itself is unaffected, and the message is not retried. |

**Testing status:** this integration has only been tested against a mock of Meta's API. It has **not** been run with a real
WhatsApp account.

## Security

- Passwords are hashed with scrypt. Sessions last 8 hours, use an HttpOnly SameSite=Strict cookie, and are stored only as hashes.
- Repeated failed sign-ins are blocked for 15 minutes. Cross-site writes are refused.
- Every input is validated on the server, SQL is parameterised, and a content security policy blocks inline scripts.
- Uploaded pictures are checked by their content, not their name.
- Anyone with an order's private link can see its name, address and items (not the phone or email).

Before real use: put it behind HTTPS with `NODE_ENV=production` and `TRUST_PROXY` set, schedule backups, and replace the
demo content. There is one admin role, no online payment, and rate limits are held in memory, so run a single process.
Node 22 still labels its built-in SQLite module experimental.
