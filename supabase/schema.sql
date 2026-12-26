-- =====================================================================
-- m-taxi — Supabase ma'lumotlar bazasi sxemasi
-- Supabase → SQL Editor → New query → shu faylni to'liq qo'yib "Run" bosing.
-- Qayta ishga tushirish xavfsiz (mavjud jadvallarni buzmaydi).
-- =====================================================================

-- Sozlamalar (bot tokeni, abonent tariflari, dispetcherlik va h.k.)
create table if not exists settings (
  key        text primary key,
  value      jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

-- Manzil nuqtalari (qishloq / shahar markazlari)
create table if not exists places (
  id   text primary key,
  name text not null,
  lat  double precision not null,
  lng  double precision not null
);

-- Yo'nalishlar va masofa narxlari
create table if not exists routes (
  id          text primary key,
  name        text not null,
  from_place  text not null references places(id),
  to_place    text not null references places(id),
  base_price  integer not null default 0,     -- boshlang'ich narx (so'm)
  per_km      integer not null default 0,     -- har km uchun (so'm)
  min_price   integer not null default 0,     -- eng kam narx (so'm)
  sort        integer not null default 0,
  active      boolean not null default true
);

-- Haydovchilar (admin paneldan yaratiladi)
create table if not exists drivers (
  id                 uuid primary key default gen_random_uuid(),
  full_name          text not null,
  phone              text not null,
  login              text not null unique,
  password_hash      text not null,
  car_model          text not null,
  car_color          text not null default '',
  car_number         text not null,
  seats              integer not null default 4,
  status             text not null default 'offline' check (status in ('offline','online','busy')),
  route_ids          text[] not null default '{}',
  lat                double precision,
  lng                double precision,
  location_at        timestamptz,
  subscription_until timestamptz,
  blocked            boolean not null default false,
  rating             numeric(3,2) not null default 5,
  trips              integer not null default 0,
  note               text not null default '',
  created_at         timestamptz not null default now()
);

-- Mijozlar (Telegram bot foydalanuvchilari)
create table if not exists clients (
  id          bigint primary key,           -- Telegram user id
  username    text,
  full_name   text,
  phone       text,
  lat         double precision,
  lng         double precision,
  state       text not null default 'reg_phone',
  state_data  jsonb not null default '{}'::jsonb,
  blocked     boolean not null default false,
  created_at  timestamptz not null default now(),
  last_seen   timestamptz not null default now()
);

-- Buyurtmalar
create table if not exists orders (
  id            bigserial primary key,
  client_id     bigint not null references clients(id) on delete cascade,
  route_id      text not null references routes(id),
  status        text not null default 'searching'
                check (status in ('searching','accepted','arrived','ontrip','done','cancelled','expired')),
  pickup_lat    double precision not null,
  pickup_lng    double precision not null,
  dest_lat      double precision,
  dest_lng      double precision,
  distance_km   numeric(7,2) not null default 0,
  price         integer not null default 0,
  passengers    integer not null default 1,
  comment       text not null default '',
  driver_id     uuid references drivers(id) on delete set null,
  cancelled_by  text,
  rating        integer check (rating between 1 and 5),
  created_at    timestamptz not null default now(),
  accepted_at   timestamptz,
  arrived_at    timestamptz,
  started_at    timestamptz,
  finished_at   timestamptz,
  cancelled_at  timestamptz
);
create index if not exists orders_status_idx on orders(status, created_at desc);
create index if not exists orders_driver_idx on orders(driver_id, created_at desc);
create index if not exists orders_client_idx on orders(client_id, created_at desc);

-- Qaysi buyurtma qaysi haydovchiga taklif qilingani
create table if not exists order_offers (
  order_id     bigint not null references orders(id) on delete cascade,
  driver_id    uuid not null references drivers(id) on delete cascade,
  distance_km  numeric(7,2),
  rejected     boolean not null default false,
  created_at   timestamptz not null default now(),
  primary key (order_id, driver_id)
);

-- Abonent to'lovlari
create table if not exists subscription_payments (
  id           bigserial primary key,
  driver_id    uuid not null references drivers(id) on delete cascade,
  plan_name    text not null,
  amount       integer not null,
  days         integer not null,
  period_from  timestamptz not null,
  period_to    timestamptz not null,
  created_at   timestamptz not null default now()
);
create index if not exists subpay_driver_idx on subscription_payments(driver_id, created_at desc);

-- ---------------------------------------------------------------------
-- 2-versiya: Telegram Mini App, mijoz uylari, bekatlar va manzillar
-- ---------------------------------------------------------------------
-- Mijozning uyi (haydovchilar va admin xaritasida uy belgisi bilan ko'rinadi)
alter table clients add column if not exists home_lat  double precision;
alter table clients add column if not exists home_lng  double precision;
alter table clients add column if not exists home_note text not null default '';
alter table clients add column if not exists home_at   timestamptz;

-- Buyurtmada chiqish va borish joyi nomi (masalan: "Uyim", "Qarshi avtovokzali")
alter table orders add column if not exists pickup_name text not null default '';
alter table orders add column if not exists dest_name   text not null default '';
alter table orders add column if not exists source      text not null default 'bot';

-- Admin xaritadan belgilagan bekatlar va manzillar (hammaga ko'rinadi, marshrutda ishlatiladi)
create table if not exists points (
  id         bigserial primary key,
  name       text not null,
  kind       text not null default 'bekat' check (kind in ('bekat','manzil','bozor','shifoxona','maktab','boshqa')),
  place_id   text references places(id) on delete set null,
  lat        double precision not null,
  lng        double precision not null,
  note       text not null default '',
  active     boolean not null default true,
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------
-- 3-versiya: oldindan buyurtma, pochta, boshqa odamga taksi, chat,
-- saqlangan manzillar, kutish to'lovi, promokod, baho sababi va SOS
-- ---------------------------------------------------------------------
alter table orders drop constraint if exists orders_status_check;
alter table orders add constraint orders_status_check
  check (status in ('scheduled','searching','queued','accepted','arrived','ontrip','done','cancelled','expired'));
alter table orders add column if not exists kind            text not null default 'ride';  -- ride | parcel
alter table orders add column if not exists passenger_name  text not null default '';      -- boshqa odam uchun taksi
alter table orders add column if not exists passenger_phone text not null default '';
alter table orders add column if not exists recipient_name  text not null default '';      -- pochta qabul qiluvchisi
alter table orders add column if not exists recipient_phone text not null default '';
alter table orders add column if not exists scheduled_at    timestamptz;                   -- oldindan buyurtma vaqti
alter table orders add column if not exists wait_fee        integer not null default 0;    -- kutish to'lovi (narxga qo'shilgan)
alter table orders add column if not exists promo_code      text;
alter table orders add column if not exists discount        integer not null default 0;    -- chegirma (narxdan ayirilgan)
alter table orders add column if not exists rating_reasons  text[] not null default '{}';
alter table orders add column if not exists rating_comment  text not null default '';
alter table orders add column if not exists sos_at          timestamptz;
alter table orders add column if not exists sos_resolved_at timestamptz;
create index if not exists orders_scheduled_idx on orders(scheduled_at) where status = 'scheduled';

-- Mijozning saqlangan manzillari: [{id, name, lat, lng}]
alter table clients add column if not exists places jsonb not null default '[]'::jsonb;

-- Mijoz va haydovchi o'rtasidagi chat
create table if not exists order_messages (
  id          bigserial primary key,
  order_id    bigint not null references orders(id) on delete cascade,
  sender      text not null check (sender in ('client','driver')),
  text        text not null,
  created_at  timestamptz not null default now()
);
create index if not exists order_messages_idx on order_messages(order_id, id);

-- Promokodlar
create table if not exists promos (
  code        text primary key,               -- katta harflarda, masalan YANGI
  amount      integer not null default 0,     -- so'mda chegirma
  percent     integer not null default 0,     -- yoki foizda (0-100)
  max_uses    integer,                        -- jami necha marta (bo'sh = cheksiz)
  per_client  integer not null default 1,     -- bitta mijoz necha marta
  expires_at  timestamptz,
  active      boolean not null default true,
  note        text not null default '',
  created_at  timestamptz not null default now()
);

alter table order_messages enable row level security;
alter table promos         enable row level security;

-- ---------------------------------------------------------------------
-- Xavfsizlik: barcha jadvallarda RLS yoqiladi va siyosat qo'shilmaydi.
-- Natijada anon kalit bilan hech narsa o'qib/yozib bo'lmaydi;
-- faqat server (service role kaliti, Vercel'da) ishlaydi.
-- ---------------------------------------------------------------------
alter table settings              enable row level security;
alter table places                enable row level security;
alter table routes                enable row level security;
alter table drivers               enable row level security;
alter table clients               enable row level security;
alter table orders                enable row level security;
alter table order_offers          enable row level security;
alter table subscription_payments enable row level security;
alter table points                enable row level security;

-- ---------------------------------------------------------------------
-- Boshlang'ich ma'lumotlar (taxminiy narxlar — admin paneldan o'zgartiriladi)
-- ---------------------------------------------------------------------
insert into places (id, name, lat, lng) values
  ('mudin',  'Mudin',  38.98770, 65.69157),
  ('qarshi', 'Qarshi', 38.83982, 65.79278),
  ('koson',  'Koson',  39.04068, 65.58590)
on conflict (id) do nothing;

insert into routes (id, name, from_place, to_place, base_price, per_km, min_price, sort) values
  ('mudin_ichida', 'Mudin ichida',    'mudin',  'mudin',  5000, 1500, 7000,  1),
  ('mudin_qarshi', 'Mudin → Qarshi',  'mudin',  'qarshi', 10000, 1500, 30000, 2),
  ('qarshi_mudin', 'Qarshi → Mudin',  'qarshi', 'mudin',  10000, 1500, 30000, 3),
  ('mudin_koson',  'Mudin → Koson',   'mudin',  'koson',  8000, 1500, 20000, 4),
  ('koson_mudin',  'Koson → Mudin',   'koson',  'mudin',  8000, 1500, 20000, 5)
on conflict (id) do nothing;

insert into settings (key, value) values
  ('subscription', '{"trial_days": 3, "plans": [
      {"id": "kunlik",   "name": "1 kunlik",  "days": 1,  "price": 10000},
      {"id": "haftalik", "name": "1 haftalik","days": 7,  "price": 50000},
      {"id": "oylik",    "name": "1 oylik",   "days": 30, "price": 150000}]}'),
  ('dispatch', '{"radius_km": 8, "nearest_count": 5, "open_after_seconds": 60, "expire_minutes": 20, "location_fresh_minutes": 30}'),
  ('general',  '{"support_phone": "", "support_username": ""}'),
  ('waiting',  '{"free_min": 3, "per_min": 500}')
on conflict (key) do nothing;

-- Yangi Supabase loyihalarida jadvallar avtomatik API'ga ochilmaydi.
-- Faqat server (service_role) ga ruxsat beramiz; anon/authenticated hech narsa ko'rmaydi.
grant usage on schema public to service_role;
grant select, insert, update, delete on all tables in schema public to service_role;
grant usage, select, update on all sequences in schema public to service_role;
alter default privileges in schema public grant select, insert, update, delete on tables to service_role;
alter default privileges in schema public grant usage, select, update on sequences to service_role;
notify pgrst, 'reload schema';

-- ---------------------------------------------------------------------
-- Do'stni taklif qilish (referal)
-- ---------------------------------------------------------------------
alter table clients add column if not exists referred_by  bigint;                           -- kim taklif qilgan
alter table clients add column if not exists ref_rewarded boolean not null default false;   -- taklif qilganga bonus berildimi
alter table promos  add column if not exists client_id    bigint;                           -- shaxsiy promokod egasi (bo'sh = umumiy)
create index if not exists clients_referred_by_idx on clients(referred_by);
create index if not exists promos_client_idx on promos(client_id);

-- ---------------------------------------------------------------------
-- 5-versiya: qaytish bekatlarida navbat tizimi (Qarshi → Mudin, Koson → Mudin)
-- ---------------------------------------------------------------------
-- Yo'nalishning qaytish bekati: shu bekatda mashinalar navbat bilan yo'lovchi oladi
alter table routes add column if not exists queue_point_id bigint references points(id) on delete set null;

create table if not exists queue_entries (
  id          bigserial primary key,
  route_id    text not null references routes(id) on delete cascade,
  driver_id   uuid not null references drivers(id) on delete cascade,
  status      text not null default 'waiting' check (status in ('waiting','departed','done','left')),
  extra_pax   integer not null default 0,           -- ilovasiz (bekatga o'zi kelgan) yo'lovchilar
  joined_at   timestamptz not null default now(),
  departed_at timestamptz,
  finished_at timestamptz,
  left_at     timestamptz
);
create unique index if not exists queue_one_live_idx on queue_entries(driver_id) where status in ('waiting','departed');
create index if not exists queue_route_idx on queue_entries(route_id, status, joined_at);
alter table queue_entries enable row level security;

-- Joy band qilingan mashina (navbat yozuvi)
alter table orders add column if not exists queue_id bigint references queue_entries(id) on delete set null;
create index if not exists orders_queue_idx on orders(queue_id) where queue_id is not null;

-- Mavjud bekatlarni yo'nalishlarga biriktirish (faqat hali biriktirilmagan bo'lsa)
update routes set queue_point_id = (select id from points where active and kind = 'bekat' and name ilike 'Qarshi%Mudin%' order by id limit 1)
  where id = 'qarshi_mudin' and queue_point_id is null;
update routes set queue_point_id = (select id from points where active and kind = 'bekat' and name ilike 'Koson%Mudin%' order by id limit 1)
  where id = 'koson_mudin' and queue_point_id is null;

-- ---------------------------------------------------------------------
-- 6-versiya: haydovchilarga Web Push bildirishnomalari (sayt yopiq bo'lsa ham)
-- ---------------------------------------------------------------------
create table if not exists push_subs (
  endpoint   text primary key,
  driver_id  uuid not null references drivers(id) on delete cascade,
  p256dh     text not null,
  auth       text not null,
  ua         text,
  created_at timestamptz not null default now()
);
create index if not exists push_subs_driver_idx on push_subs(driver_id);
alter table push_subs enable row level security;
