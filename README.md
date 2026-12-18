# 🚕 m-taxi

Qashqadaryo viloyati, Koson tumani **Mudin–Esaboy** qishloqlari aholisi uchun taksi xizmati.

| Qism | Kim uchun | Manzil |
|---|---|---|
| **Mijoz ilovasi** | Qishloq aholisi | Telegram bot ichidagi Mini App (`https://<sayt>/app/`) |
| **Haydovchi sayti** | Taksi haydovchilari | `https://<sayt>/driver` |
| **Admin sayti** | Dispetcher / park egasi | `https://<sayt>/admin` |
| Bosh sahifa | Hamma | `https://<sayt>/` |

**Yo'nalishlar:** Mudin ichida · Mudin → Qarshi · Qarshi → Mudin · Mudin → Koson · Koson → Mudin

**Texnologiyalar:** GitHub → Vercel (sayt + serverless API) · Supabase (Postgres) · Telegram Bot API (webhook) · Telegram Mini App · Yandex Maps JS API v3 (3D, marshrut)

---

## Qanday ishlaydi

1. **Mijoz** botda «🚕 Taksi chaqirish» tugmasini bosadi — Yandex Go'ga o'xshash **Mini App** ochiladi.
   Birinchi marta ism-familiya, telefon kiritadi va xaritada **uyini belgilaydi**.
2. Uy belgisi 🏠 barcha haydovchilar va admin xaritasida mijoz ismi bilan ko'rinadi. Mijozlar faqat **o'z uyini** ko'radi.
3. Mijoz chiqish joyini (uyim / turgan joyim / xaritadagi pin) va manzilni (xaritadan, bekatlar ro'yxatidan yoki pastdagi yo'nalish kartochkasidan) tanlaydi.
   Marshrut chizig'i va narx darhol ko'rinadi → **«Haydovchi qidirish»**.
4. Signal mijozdan **radius** ichidagi (standart 8 km) barcha bo'sh haydovchilarga boradi; radiusda hech kim bo'lmasa — eng yaqin N tasiga.
   Belgilangan vaqtdan keyin (standart 60 soniya) buyurtma shu yo'nalishdagi **barcha** haydovchilarga ko'rinadi.
5. **Haydovchi** saytida to'liq ekranli ovozli signal (xarita, manzil, narx) chiqadi → «Qabul qilish».
   Boshqa haydovchilarga «#ID buyurtmani *Ism (raqam)* qabul qildi» degan xabar chiqadi.
6. Mijoz ilovasida haydovchi, mashina, raqam, **yetib kelish vaqti** ko'rinadi, xaritada haydovchi jonli harakatlanadi va marshrut chiziladi.
7. Haydovchi: *Yetib keldim* → *Safarni boshlash* → *Yakunlash*. Mijoz ilovada (va botda) 1–5 yulduz bilan baholaydi.
8. Haydovchi topilmasa (standart 20 daqiqa), buyurtma yopiladi va mijozga xabar beriladi.

Barcha xaritalarda **3D** tugmasi (qiya ko'rinish) va Yandex marshrut tuzish bor.

### Admin bo'limlari
- **Boshqaruv paneli** — liniyadagi haydovchilar, bugungi buyurtmalar va aylanma, 7 kunlik grafik, faol buyurtmalar
- **Jonli xarita** — haydovchilar, kutayotgan buyurtmalar, mijozlar uylari, bekatlar (qatlamlarni yoqish/o'chirish, 3D)
- **Bekatlar va manzillar** — xaritani bosib bekat, bozor, shifoxona va h.k. qo'shish (Koson, Qarshi bekatlari). Ular barcha haydovchi va mijoz xaritasida ko'rinadi, mijozlar ularni manzil sifatida tanlaydi
- **Taksilar** — haydovchi qo'shish (login + parol beriladi), tahrirlash, bloklash, parolni almashtirish
- **Buyurtmalar** — filtr, bekor qilish (mijozga xabar boradi)
- **Mijozlar** — ilova foydalanuvchilari, uy manzili, bloklash
- **Mijoz boti** — bot tokenini ulash (webhook va Mini App menyu tugmasi avtomatik), dispetcher kontaktlari, barcha mijozlarga xabar yuborish
- **Masofa narxlari** — har yo'nalish uchun boshlang'ich narx, 1 km narxi, eng kam narx; narx kalkulyatori; markaz nuqtalari; tarqatish sozlamalari
- **Abonent taksi** — haydovchilar to'laydigan abonent tariflari (kunlik/haftalik/oylik), to'lov qabul qilish, muddati tugaganlar. Muddati tugagan haydovchi liniyaga chiqa olmaydi. Yangi haydovchiga sinov muddati beriladi.

### Qo'shimcha funksiyalar (Yandex Go uslubida)
- **Oldindan buyurtma** — mijoz vaqtni tanlaydi (15 daqiqadan 7 kungacha); vaqtidan 10 daqiqa oldin haydovchilarga signal boradi.
- **Pochta yuborish** — yo'lovchisiz, qabul qiluvchining ismi va telefoni bilan; haydovchi 📦 belgisini ko'radi.
- **Boshqa odamga taksi** — yo'lovchining ismi va telefoni; haydovchi yo'lovchiga qo'ng'iroq qila oladi.
- **Chat** — mijoz va haydovchi ilova ichida yozishadi; haydovchi xabari mijozga Telegram orqali ham boradi.
- **Saqlangan manzillar** («Ish», «Bozor»…) va «🔁 Oxirgi safar» tugmasi.
- **Kutish to'lovi** — haydovchi yetib kelgach N daqiqa bepul, keyin har daqiqa uchun narx (Masofa narxlari bo'limida sozlanadi). Safar boshlanganda narxga qo'shiladi.
- **Promokodlar** — admin «Promokodlar» bo'limida so'mda yoki foizda chegirma yaratadi; mijoz buyurtmada kiritadi.
- **Baho sababi va SOS** — past baho qo'yilsa sabab so'raladi (admin «Past baholar» filtrida ko'radi); safar paytida mijoz SOS bosa oladi — admin saytida ovozli ogohlantirish chiqadi.

### Narx formulasi
```
narx = max(eng_kam_narx, yaxlitlash_1000(boshlang'ich + 1km_narxi × masofa))
```
- Shaharlararo: masofa = chiqish joyidan tanlangan manzilgacha (manzil tanlanmasa — shahar markazigacha) (to'g'ri chiziq × 1.25 yo'l koeffitsienti)
- Mudin ichida: masofa = mijozdan ko'rsatgan manzilgacha; manzil yuborilmasa — eng kam narx

---

## O'rnatish (bir martalik)

### 1. Supabase — baza
1. [supabase.com](https://supabase.com) → loyihangiz → **SQL Editor** → **New query**
2. [`supabase/schema.sql`](supabase/schema.sql) faylini to'liq nusxalab qo'ying → **Run**
3. Jadvallar va boshlang'ich ma'lumotlar (yo'nalishlar, taxminiy narxlar, abonent tariflari) yaratiladi.

> Barcha jadvallarda RLS yoqilgan va siyosat yo'q — ya'ni **anon kalit bilan bazaga kirib bo'lmaydi**.
> Bazaga faqat server (Vercel) **service role** kaliti orqali murojaat qiladi. Anon kalit bu loyihada ishlatilmaydi.

### 2. Vercel — sayt
1. [vercel.com](https://vercel.com) → **Add New → Project** → GitHub'dagi `m-taxi` reposini tanlang
2. Framework Preset: **Other** (boshqa hech narsani o'zgartirmang)
3. **Environment Variables** ga qo'shing:

| Nomi | Qiymati |
|---|---|
| `SUPABASE_URL` | Supabase project URL |
| `SUPABASE_SERVICE_ROLE_KEY` | Supabase **service_role** kaliti (maxfiy!) |
| `ADMIN_LOGIN` | admin logini, masalan `admin` |
| `ADMIN_PASSWORD` | kuchli parol |
| `YANDEX_MAPS_API_KEY` | Yandex xarita kaliti (pastga qarang) |
| `AUTH_SECRET` | *(ixtiyoriy)* uzun tasodifiy matn |

4. **Deploy**. Tayyor bo'lgach `https://<loyiha>.vercel.app/admin` ga kiring.

### 3. Telegram bot
1. Telegram'da [@BotFather](https://t.me/BotFather) → `/newbot` → nom va username bering
2. Admin sayti → **Mijoz boti** → tokenni qo'ying → **Ulash**. Webhook va bot menyusidagi **Mini App** tugmasi avtomatik o'rnatiladi.
   Sayt manzili o'zgarsa, shu bo'limdagi **«Qayta sozlash»** tugmasini bosing.
3. Shu bo'limda dispetcher telefonini kiriting (mijozga «☎️ Aloqa» tugmasida ko'rinadi).

### 4. Yandex xarita kaliti
1. [developer.tech.yandex.ru](https://developer.tech.yandex.ru) → **Подключить API** → **JavaScript API и HTTP Геокодер**
2. Kalit sozlamalarida **HTTP Referer** cheklovi qo'ying: `<loyiha>.vercel.app` (va keyinchalik o'z domeningiz)
3. Kalitni Vercel'da `YANDEX_MAPS_API_KEY` ga kiriting va qayta deploy qiling.

> Kalitning bepul tarifi shartlarini o'qib chiqing — tijorat xizmatlari uchun pullik litsenziya talab qilinishi mumkin.

### 5. Haydovchilar
Admin → **Taksilar** → **Haydovchi qo'shish**. Saqlangandan so'ng login/parol oynada chiqadi — haydovchiga bering.
Haydovchi telefonda `https://<sayt>/driver` ni ochadi, kiradi, joylashuvga ruxsat beradi, yo'nalishlarini tanlaydi va **liniyaga chiqadi**.
Brauzer menyusidagi «Bosh ekranga qo'shish» orqali ilova kabi o'rnatsa bo'ladi.

---

## Loyiha tuzilmasi
```
api/
  admin.js        admin sayti API (/api/admin/*)
  driver.js       haydovchi sayti API (/api/driver/*)
  bot.js          Telegram webhook (/api/bot)
  app.js          mijoz Mini App API (/api/app/*, Telegram initData bilan)
  config.js       ochiq sozlamalar (xarita kaliti, yo'nalishlar)
  _lib/           umumiy kod: baza, avtorizatsiya, narx, dispetcherlik, Telegram
public/
  index.html      bosh sahifa
  admin/          admin sayti
  driver/         haydovchi sayti (PWA)
  app/            mijoz Telegram Mini App
  assets/         dizayn (CSS), skriptlar, ikonkalar
supabase/
  schema.sql      baza sxemasi + boshlang'ich ma'lumotlar
dev/server.js     lokal ishga tushirish
vercel.json       marshrutlar va sozlamalar
```

## Lokal ishga tushirish
```bash
npm install
cp .env.example .env    # qiymatlarni to'ldiring
npm run dev             # http://localhost:3000
```
Telegram webhook faqat HTTPS manzilga ulanadi, shuning uchun botni sinash uchun Vercel'dagi preview/production manzildan foydalaning.

## Xavfsizlik
- `SUPABASE_SERVICE_ROLE_KEY` faqat Vercel muhit o'zgaruvchilarida saqlanadi, brauzerga hech qachon yuborilmaydi.
- Haydovchi parollari `scrypt` bilan xeshlanadi; kirish tokenlari HMAC bilan imzolanadi.
- Telegram webhook maxfiy token (`X-Telegram-Bot-Api-Secret-Token`) bilan tekshiriladi.
- Buyurtmani ikki haydovchi bir vaqtda qabul qila olmaydi (atomik yangilash).
