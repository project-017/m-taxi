// Ochiq sozlamalar: xarita kaliti, bot nomi, yo'nalishlar va narxlar (bosh sahifa uchun)
const { getSetting } = require('./_lib/db');
const { handler, REGION, estimateFrom } = require('./_lib/util');
const { refs } = require('./_lib/orders');

module.exports = handler(async (req, res) => {
  const out = { yandexKey: process.env.YANDEX_MAPS_API_KEY || '', region: REGION, bot: null, routes: [], places: [] };
  try {
    const [bot, general, { routes, places }] = await Promise.all([getSetting('bot'), getSetting('general'), refs()]);
    out.bot = bot.username || null;
    out.support = general;
    out.places = places;
    out.routes = routes.filter((r) => r.active).map((r) => ({
      id: r.id, name: r.name, from_place: r.from_place, to_place: r.to_place,
      from_price: r.from_place === r.to_place ? r.min_price : estimateFrom(r, places).price,
      km: r.from_place === r.to_place ? null : estimateFrom(r, places).km
    }));
  } catch (e) {
    out.dbError = e.message;
  }
  res.setHeader('Cache-Control', out.dbError ? 'no-store' : 'public, max-age=60');
  return out;
});
