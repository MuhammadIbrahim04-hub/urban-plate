import { $, html, render } from './ui.js';
import { bus, dishCard, start } from './cart.js';

const box = $('#menu'), tabs = $('#tabs');
try {
  const { cfg, menu } = await start();
  const tags = new Set();
  let q = '';
  const draw = () => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    const hits = menu.items.filter((i) => [...tags].every((t) => i.tags.includes(t)) && words.every((w) => `${i.name} ${i.description}`.toLowerCase().includes(w)));
    const cats = menu.categories.filter((c) => hits.some((i) => i.categoryId === c.id));
    render(tabs, cats.map((c) => html`<a href="#${c.slug}">${c.name}</a>`));
    render(box, html`${!cfg.acceptingOrders && html`<p class="notice">The kitchen is not taking orders right now. You can still look around and fill your cart.</p>`}
      ${cats.length ? cats.map((c) => html`<section class="cat-section" id="${c.slug}"><h2 class="sign">${c.name}</h2><div class="dishes">${hits.filter((i) => i.categoryId === c.id).map(dishCard)}</div></section>`)
        : html`<div class="empty"><p>No dishes match. Try fewer filters or another word.</p><button class="btn btn-quiet" type="button" id="clear">Clear search and filters</button></div>`}`);
    spy();
  };
  const spy = () => {
    const secs = [...box.querySelectorAll('.cat-section')];
    let cur = secs[0];
    for (const s of secs) if (s.getBoundingClientRect().top < 160) cur = s;
    if (innerHeight + scrollY >= document.documentElement.scrollHeight - 4) cur = secs.at(-1);
    for (const a of tabs.children) {
      const on = !!cur && a.hash === `#${cur.id}`;
      if (on === (a.getAttribute('aria-current') === 'true')) continue;
      if (on) { a.setAttribute('aria-current', 'true'); tabs.scrollTo({ left: a.offsetLeft - 40, behavior: 'smooth' }); } else a.removeAttribute('aria-current');
    }
  };
  draw();
  if (location.hash) document.getElementById(location.hash.slice(1))?.scrollIntoView({ behavior: 'instant' });
  bus.addEventListener('change', draw);
  addEventListener('scroll', spy, { passive: true });
  $('#q').addEventListener('input', (e) => { q = e.target.value; draw(); });
  document.addEventListener('click', (e) => {
    const t = e.target.closest('[data-tag]');
    if (t) {
      const on = !tags.has(t.dataset.tag);
      on ? tags.add(t.dataset.tag) : tags.delete(t.dataset.tag);
      t.setAttribute('aria-pressed', on);
      draw();
    } else if (e.target.id === 'clear') {
      tags.clear(); q = ''; $('#q').value = '';
      document.querySelectorAll('[data-tag]').forEach((b) => b.setAttribute('aria-pressed', 'false'));
      draw(); $('#q').focus();
    }
  });
} catch (e) {
  render(box, html`<p class="notice">${e.message}</p>`);
}
