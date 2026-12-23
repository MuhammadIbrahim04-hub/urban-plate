import { $, html, money, render } from './ui.js';
import { bus, dishCard, imageOf, start } from './cart.js';

try {
  const { cfg, menu } = await start();
  const draw = () => {
    const picks = menu.items.filter((i) => i.featured && i.available);
    render($('#featured'), picks.length ? picks.map(dishCard) : html`<p class="muted">See the full menu for today’s dishes.</p>`);
  };
  draw();
  bus.addEventListener('change', draw);
  render($('#cats'), menu.categories.map((c) => {
    const inCat = menu.items.filter((i) => i.categoryId === c.id);
    return inCat.length ? html`<a href="/menu#${c.slug}"><img src="${imageOf(inCat.at(-1))}" alt="" width="72" height="72" loading="lazy">${c.name}</a>` : '';
  }));
  $('[data-fact=delivery]').textContent = `${money(cfg.deliveryFeeCents)} within the demo area, on food orders of ${money(cfg.minDeliveryCents)} or more.`;
} catch (e) {
  render($('#featured'), html`<p class="notice">${e.message}</p>`);
}
