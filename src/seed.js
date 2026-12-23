// Synthetic demonstration data. Every name, phone, address, price and order here is invented.
// Phones use the 555-0100..0199 range and emails use example.com, both reserved for fiction.
import { tx, getSettings } from './db.js';
import { insertOrder, addEvent, computeTotals } from './orders.js';
import { addDays, localParts } from './time.js';

export const DEMO_ORDERS = 50;

const V = 'vegetarian', G = 'vegetarian,vegan', S = 'spicy';
const MENU = [
  ['Small plates', [
    ['Charred Corn Ribs', 'Corn quarters roasted until they curl, with smoked paprika butter and a lime mayo dip.', 7.5, 'charred-corn-ribs', V, 1, 1],
    ['Hummus & Warm Flatbread', 'Whipped chickpeas, olive oil, whole chickpeas and paprika, with blistered flatbread.', 8, 'hummus-warm-flatbread', G],
    ['Crispy Cauliflower', 'Double-fried florets tossed in hot chilli glaze, sesame and spring onion.', 9, 'crispy-cauliflower', `${V},${S}`],
    ['Skin-On Fries', 'Twice-cooked, flaky salt, house ketchup.', 5, 'skin-on-fries', G],
    ['Market Salad', 'Little gem, tomato, cucumber, pickled onion, feta and toasted seeds.', 9.5, 'market-salad', V],
  ]],
  ['Burgers', [
    ['Urban Smash Burger', 'Two thin beef patties, cheddar, lettuce, tomato and burger sauce on a sesame bun. Comes with fries.', 13.5, 'urban-smash-burger', '', 1, 1],
    ['Crispy Chicken Burger', 'Buttermilk chicken thigh, dill pickles and garlic mayo on a potato bun. Comes with fries.', 13, 'crispy-chicken-burger', ''],
    ['Halloumi Stack', 'Grilled halloumi, roast red pepper and basil mayo on a sesame bun. Comes with fries.', 12.5, 'halloumi-stack', V],
  ]],
  ['Bowls', [
    ['Salmon Rice Bowl', 'Miso-glazed salmon, cucumber, avocado, edamame and sesame over seasoned rice.', 16.5, 'salmon-rice-bowl', '', 1, 1],
    ['Falafel Grain Bowl', 'Herb falafel, bulgur, tomato, pickled cabbage, greens and tahini.', 13.5, 'falafel-grain-bowl', G],
    ['Chicken Shawarma Bowl', 'Spiced chicken, turmeric rice, cucumber, tomato and garlic sauce.', 14.5, 'chicken-shawarma-bowl', ''],
    ['Miso Noodle Bowl', 'Wheat noodles in miso broth with mushrooms, greens, soft egg and chilli oil.', 14, 'miso-noodle-bowl', `${V},${S}`],
  ]],
  ['Pizza', [
    ['Margherita', 'Tomato, fresh mozzarella and basil on a slow-proved base.', 12, 'margherita-pizza', V, 1, 1],
    ['Beef Pepperoni', 'Beef pepperoni, mozzarella, tomato and oregano.', 14.5, 'beef-pepperoni-pizza', ''],
    ['Wild Mushroom', 'White base, roast mushrooms, mozzarella and thyme.', 14, 'wild-mushroom-pizza', V, 0],
  ]],
  ['Mains', [
    ['Steak & Chimichurri', 'Sliced flat iron steak, herb and garlic chimichurri, fries and leaves.', 22, 'steak-chimichurri', ''],
    ['Butter Chicken', 'Charred chicken in a tomato, butter and fenugreek sauce, finished with cream.', 16, 'butter-chicken', S, 1, 1],
    ['Spaghetti Pomodoro', 'Slow-cooked tomato sauce, basil and hard cheese.', 12.5, 'spaghetti-pomodoro', V],
  ]],
  ['Desserts', [
    ['Dark Chocolate Tart', 'Baked chocolate custard, raspberries and whipped cream.', 7.5, 'chocolate-tart', V, 1, 1],
    ['Berry Cheesecake', 'Baked vanilla cheesecake with a warm berry compote.', 7.5, 'berry-cheesecake', V],
    ['Mango Sorbet', 'Three scoops, fresh mango and mint.', 6, 'mango-sorbet', G, 0],
  ]],
  ['Drinks', [
    ['Mint Lemonade', 'Pressed lemon, crushed mint, a little sugar.', 4.5, 'mint-lemonade', G],
    ['Iced Latte', 'Double espresso over cold milk.', 4.75, 'iced-latte', V],
    ['Hibiscus Iced Tea', 'Cold-brewed hibiscus with lemon.', 4.25, 'hibiscus-iced-tea', G],
    ['Sparkling Water', '500 ml, served with lemon.', 3, 'sparkling-water', G],
  ]],
];

const FIRST = ['Avery', 'Jordan', 'Riley', 'Casey', 'Morgan', 'Taylor', 'Quinn', 'Rowan', 'Skyler', 'Jamie', 'Harper', 'Emerson', 'Reese', 'Dakota', 'Finley', 'Parker', 'Sage', 'Kendall', 'Hayden', 'Blake', 'Charlie', 'Drew', 'Elliot', 'Frankie', 'Remy'];
const LAST = ['Sample', 'Example', 'Placeholder', 'Testwell', 'Mockford'];
const STREETS = ['Example Street', 'Placeholder Avenue', 'Sample Lane', 'Fictional Road', 'Demo Square'];
const AREAS = ['Northside (demo)', 'Old Docks (demo)', 'Market Quarter (demo)'];
const NOTES = ['', '', '', '', 'Please ring the bell twice.', 'No cutlery, thanks.', 'Extra napkins please.', 'Leave at the front desk.'];
const LINE_NOTES = ['', '', '', '', '', 'No onion', 'Sauce on the side', 'Extra crispy'];
const REASONS = ['Customer changed their mind', 'Address outside the delivery area', 'Kitchen ran out of an ingredient'];
const FLOW = ['pending', 'accepted', 'preparing', 'ready', 'completed'];

function rng(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
}

/** Instant of a wall-clock time in a zone (good to the minute, away from DST changeovers). */
function zoned(day, hour, minute, tz) {
  let t = Date.parse(`${day}T${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}:00Z`);
  const target = t;
  for (let i = 0; i < 2; i++) {
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
      .formatToParts(new Date(t)).map((x) => [x.type, x.value]));
    t += target - Date.parse(`${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:00Z`);
  }
  return new Date(t);
}

/** Seeds only an empty database. Returns null if there was already a menu. */
export function seedDemo(db, tz, now = new Date()) {
  if (db.prepare('SELECT 1 FROM categories').get()) return null;
  const rand = rng(20240607);
  const pick = (a) => a[Math.floor(rand() * a.length)];
  const between = (a, b) => a + Math.floor(rand() * (b - a + 1));

  return tx(db, () => {
    const iso = now.toISOString();
    const items = [];
    MENU.forEach(([category, dishes], ci) => {
      const cid = Number(db.prepare('INSERT INTO categories (name, slug, sort_order) VALUES (?,?,?)').run(category, category.toLowerCase().replace(/\W+/g, '-'), ci + 1).lastInsertRowid);
      dishes.forEach(([name, desc, price, image, tags, available = 1, featured = 0], i) => {
        const cents = Math.round(price * 100);
        const id = Number(db.prepare('INSERT INTO menu_items (category_id, name, description, price_cents, image, tags, is_available, is_featured, is_demo, sort_order, updated_at) VALUES (?,?,?,?,?,?,?,?,1,?,?)')
          .run(cid, name, desc, cents, `/images/menu/${image}.webp`, tags, available, featured, i + 1, iso).lastInsertRowid);
        items.push({ itemId: id, name, unitPriceCents: cents, side: category === 'Small plates' || category === 'Desserts' || category === 'Drinks' });
      });
    });
    const mains = items.filter((i) => !i.side), sides = items.filter((i) => i.side);
    const settings = getSettings(db);
    const today = localParts(now, tz).date;

    // 8 orders in progress over the last two hours, 42 finished ones over the previous 13 days.
    const live = ['pending', 'pending', 'pending', 'accepted', 'accepted', 'preparing', 'preparing', 'ready'];
    const plan = live.map((status, i) => ({ status, at: new Date(now.getTime() - (4 + i * 13 + between(0, 6)) * 60_000) }));
    const perDay = [4, 3, 3, 5, 4, 2, 3, 3, 3, 4, 3, 2, 3]; // yesterday, the day before, ... = 42
    perDay.forEach((n, d) => {
      for (let i = 0; i < n; i++) {
        const hour = rand() < 0.38 ? between(12, 14) : between(17, 21);
        plan.push({ status: rand() < 0.12 ? 'cancelled' : 'completed', at: zoned(addDays(today, -1 - d), hour, between(0, 59), tz) });
      }
    });
    plan.sort((a, b) => a.at - b.at);

    plan.forEach((p, n) => {
      const type = rand() < 0.6 ? 'delivery' : 'pickup';
      const chosen = new Map();
      for (let i = between(1, 3); i > 0; i--) chosen.set(pick(mains), between(1, 2));
      for (let i = between(0, 3); i > 0; i--) chosen.set(pick(sides), between(1, 2));
      const lines = [...chosen].map(([m, quantity]) => ({ ...m, quantity, note: pick(LINE_NOTES) }));
      if (type === 'delivery') while (computeTotals(lines, type, settings).subtotalCents < settings.minDeliveryCents) lines[0].quantity++;
      const first = FIRST[n % FIRST.length], last = LAST[(n * 2 + Math.floor(n / 25)) % LAST.length];
      const { id } = insertOrder(db, {
        type, lines, isDemo: true, createdAt: p.at, totals: computeTotals(lines, type, settings),
        name: `${first} ${last}`, phone: `+1 202-555-01${String(n).padStart(2, '0')}`,
        email: rand() < 0.6 ? `${first}.${last}${n}@example.com`.toLowerCase() : '',
        address: type === 'delivery' ? `${between(1, 240)} ${pick(STREETS)}` : '', city: type === 'delivery' ? pick(AREAS) : '',
        notes: pick(NOTES), payment: pick(['cash', 'card']),
      }, tz);
      const steps = p.status === 'cancelled' ? ['cancelled'] : FLOW.slice(1, FLOW.indexOf(p.status) + 1);
      let t = p.at.getTime(), room = now.getTime() - t;
      for (const s of steps) {
        const gap = Math.min(between(2, 14) * 60_000, Math.floor(room / (steps.length + 1)));
        t += gap;
        addEvent(db, id, s, 'demo seed', s === 'cancelled' ? pick(REASONS) : '', new Date(t).toISOString());
      }
      db.prepare('UPDATE orders SET status = ?, updated_at = ? WHERE id = ?').run(p.status, new Date(t).toISOString(), id);
    });
    return { items: items.length, orders: plan.length };
  });
}
