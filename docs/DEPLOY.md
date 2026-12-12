# استقرار

## پیش‌نیاز

- Ubuntu 24.04 با Docker 29 و Compose 2.40
- دسترسی root
- دامنهٔ `class.danacollege.ir` با رکورد A به IP سرور
- Node 22 روی ماشین توسعه (برای ساخت رابط و، در صورت تمایل، ایمیج API)

## ۱. گرفتن کد

```bash
sudo mkdir -p /opt/virtual-classroom
sudo chown "$USER":"$USER" /opt/virtual-classroom
git clone <repo-url> /opt/virtual-classroom/app
cd /opt/virtual-classroom/app
cp .env.example .env
```

## ۲. پر کردن `.env`

حداقل این‌ها را عوض کن:

```bash
openssl rand -hex 32   # LIVEKIT_API_SECRET
openssl rand -hex 32   # POSTGRES_PASSWORD و PGPASSWORD (یکی باشند)
openssl rand -hex 32   # CLASSROOM_TICKET_SECRET (همان مقدار در PHP آکادمی)
```

`LIVEKIT_API_KEY` را هم یک رشتهٔ کوتاه و یکتا بگذار (مثلاً `vcprod2026`).

## ۳. ساخت و راه‌اندازی

```bash
cd /opt/virtual-classroom/app
docker compose up -d --build
docker compose ps
curl -s http://127.0.0.1:3002/api/healthz
```

انتظار: `{"ok":true,"db":true}`

بیلد API روی این سرور قابل قبول است (TypeScript سبک است). **بیلد رابط را روی سرور انجام نده** اگر خواستی مطمئن باشی؛ `vite build` روی ۱ هسته کند است. روی ماشین توسعه یا CI بساز و فقط `dist/` را منتقل کن:

```bash
cd frontend
npm ci
npm run build
```

سپس:

```bash
sudo mkdir -p /opt/virtual-classroom/web
rsync -a --delete frontend/dist/ /opt/virtual-classroom/web/
```

فایل `frontend/.env.production` (یا متغیر محیطی هنگام build) آدرس بازگشت را تعیین می‌کند:

```
VITE_ACADEMY_URL=https://dejgaurd.ir
```

## ۴. Nginx و فایروال

مطابق `docs/NETWORK.md`: اول بلوک HTTP، بعد گواهی، بعد بلوک کامل، و در آخر `infra/ufw-ports.sh`.

## ۵. اتصال به آکادمی

در `.env` سایت آکادمی (PHP) همین سه مقدار را بگذار:

```
CLASSROOM_BASE_URL=https://class.danacollege.ir
CLASSROOM_TICKET_SECRET=<همان مقدار .env کلاس>
CLASSROOM_TICKET_ISSUER=academy
CLASSROOM_TICKET_AUDIENCE=classroom
```

و در بیلد بعدی فرانت آکادمی:

```
NEXT_PUBLIC_CLASSROOM_ENABLED=1
```

بدون این مقدار، دکمهٔ «ورود به کلاس» در صفحهٔ کلاس نمایش داده نمی‌شود؛ بنابراین نیمه‌کاره‌بودن استقرار چیزی را نمی‌شکند.

`CLASSROOM_API_URL` را فقط وقتی پر کن که PHP آکادمی روی همان VPS اجرا شود (مثلاً `http://127.0.0.1:3002`)؛ روی هاست جدا خالی بگذار تا درخواست گزارش حضور از `CLASSROOM_BASE_URL` عبور کند.

## ۶. آزمون بدون آکادمی

```bash
cd api
node --env-file=../.env scripts/dev-ticket.mjs teacher
```

خروجی یک بلیت و یک `curl` آماده است. پاسخ موفق شامل `livekit.token` و `token` است. بلیت دوم به `409` می‌خورد — این یعنی محافظت replay کار می‌کند.

## ۷. آزمون حضور

- دو پنجرهٔ مرورگر با بلیت‌های مختلف (مدرسی و دانش‌آموزی) باز کن.
- دانش‌آموز وارد شود؛ باید با میکروفن بسته وارد شود و «دست بلند» کار کند.
- مدرس از پنل افراد «اجازهٔ صحبت» بدهد؛ میکروفن دانش‌آموز باید فعال شود.
- یک نفر را قطع کند؛ حدود ۲۰ ثانیه بعد `docker logs vc-livekit` رویداد `participant_left` را نشان می‌دهد.
- `GET /api/v1/sessions/<sid>/attendance` با توکن مدرس باید بازه‌ها را برگرداند.
- در پنل آکادمی، صفحهٔ حضور و غیاب همان جلسه باید کارت «پیشنهاد حضور از اتاق آنلاین» را نشان دهد و با `attendance.view` کار کند؛ اگر آکادمی و کلاس به هم نرسند، آکادمی `502` می‌گیرد و همان کارت خطای «سرویس کلاس مجازی پاسخ نداد» را نشان می‌دهد.

## پشتیبان

```bash
docker exec vc-postgres pg_dump -U classroom classroom | gzip > backup-$(date +%F).sql.gz
```

روزانه با cron و ۷ نسخه نگهداری.

## ارتقای ساختار پایگاه داده

`db/001_init.sql` فقط وقتی اجرا می‌شود که حجم `vc_pgdata` خالی باشد. هر تغییر بعدی باید یک فایل تازه در `db/migrations/` باشد و دستی اجرا شود:

```bash
docker exec -i vc-postgres psql -U classroom -d classroom < db/migrations/002_xxx.sql
```

## انتقال به سرور دیگر

کل پلتفرم یک پوشه و سه کانتینر است:

1. `docker compose down`
2. انتقال `/opt/virtual-classroom` و حجم `vc_pgdata`
3. تغییر رکورد A دامنه
4. تکرار بلوک Nginx و دو قاعدهٔ UFW روی میزبان تازه
5. `docker compose up -d`

هیچ وابستگی به کد یا پایگاه دادهٔ آکادمی وجود ندارد. تنها رشتهٔ اتصال، مقدار مشترک `CLASSROOM_TICKET_SECRET` است.

## عیب‌یابی

| نشانه | بررسی |
|---|---|
| `media_unavailable` | `docker logs vc-livekit` و دسترسی API به `host.docker.internal:7880` |
| تصویر نمی‌آید ولی صدا می‌آید | `41000–41064/udp` در UFW و `use_external_ip: true` |
| ورود از موبایل شکست می‌خورد | `7881/tcp`؛ اگر باز بود، شبکهٔ اپراتور UDP را بسته است |
| `ticket_already_used` | بلیت دو بار مصرف شده؛ از آکادمی دکمهٔ ورود را دوباره بزن |
| `class_ended` | جلسه قبلاً بسته شده؛ یک جلسهٔ جدید از آکادمی شروع کن |
| `invalid_ticket` | اختلاف ساعت سرور یا ناهم‌خوانی `CLASSROOM_TICKET_SECRET` |
| حضور ثبت نمی‌شود | `docker logs vc-api` و آدرس webhook در `docker-compose.yml` |
| پیام‌ها نمی‌رسند | `docker logs vc-api`؛ ثبت در پایگاه داده و پخش data packet جدا هستند |
| کندی شدید | `docker stats` و `free -m`؛ سرور در آستانهٔ ظرفیت است |
