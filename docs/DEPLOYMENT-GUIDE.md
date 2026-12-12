# راهنمای کامل کلاس مجازی آکادمی

> **نسخهٔ ۱.۰ — آذر ۱۴۰۵**
>
> این سند مستقل و کامل است: هر چیزی که برای راه‌اندازی، اتصال، تست و نگهداری «کلاس مجازی آکادمی» لازم است، همین‌جا آمده. هیچ بخشی از این راهنما به دانش قبلی از کد نیاز ندارد و می‌توان آن را مستقل به اشتراک گذاشت.

---

## ۰. در یک نگاه

کلاس مجازی یک **برنامهٔ مستقل** است، نه بخشی از سایت آکادمی.

| | سایت آکادمی | کلاس مجازی |
|---|---|---|
| میزبان | هاست cPanel (فعلی) | VPS لینوکسی (همان سرور Dana) |
| فناوری | Next.js (خروجی استاتیک) + PHP + MySQL | Vite/React + Fastify + PostgreSQL + LiveKit |
| دامنه | `danacollege.ir` | `class.danacollege.ir` |
| ارتباط با دیگری | امضای بلیت ورود، و خواندن گزارش حضور | تأیید بلیت، و ارائهٔ گزارش حضور |

**قاعدهٔ اصلی: هیچ‌کدام به پایگاه داده یا کد دیگری دسترسی ندارد.** تنها رشتهٔ اتصال، یک کلید مشترک (`CLASSROOM_TICKET_SECRET`) و دو فراخوانی HTTP است.

پس **دو محل تغییر** وجود دارد:

1. **هاست cPanel** — آپلود دو فایل PHP، پنج متغیر محیطی `CLASSROOM_*` به‌علاوهٔ پرچم `NEXT_PUBLIC_CLASSROOM_ENABLED`، و یک rebuild فرانت استاتیک (دکمهٔ ورود در زمان build داخل جاوااسکریپت پخته می‌شود، پس بدون rebuild ظاهر نمی‌شود).
2. **VPS لینوکسی** — رکورد DNS، یک استک سه‌کانتینری، یک بلوک Nginx، دو قاعدهٔ UFW، و کپی کردن فایل‌های ساخته‌شدهٔ رابط.

**پروژهٔ Dana دست‌نخورده می‌ماند.** نه کد آن عوض می‌شود، نه پایگاه داده‌اش، نه کانفیگ Nginx آن. تنها چیزی که روی همان سرور اضافه می‌شود، یک فایل تازه در `sites-available` است که دامنهٔ `class.` را جدا سرو می‌کند.

---

## ۱. معماری

```
مرورگر معلم/دانش‌آموز
   │
   │ ۱) کلیک «ورود به کلاس» در آکادمی  →  POST /api/classroom/launch
   ▼
PHP آکادمی ── بلیت ۶۰ ثانیه‌ای HS256 (jti یکتا) ──▶ مرورگر
   │
   │ ۲) ناوبری سطح‌بالا به  https://class.danacollege.ir/join?t=…
   ▼
رابط کلاس (استاتیک، Vite + React)
   │ ۳) POST /api/v1/launch/exchange
   ▼
API کلاس (Fastify روی 127.0.0.1:3002)
   ├── تأیید امضا/iss/aud/exp و مصرف‌کردن jti
   ├── ساخت/به‌روزرسانی کاربر، جلسه و شرکت‌کننده در PostgreSQL خودش
   ├── ساخت اتاق LiveKit با سقف ظرفیت
   └── صدور توکن LiveKit + توکن کوتاه‌عمر خودِ API
   ▼
LiveKit SFU  ── صدا، تصویر، اشتراک صفحه ──▶ شرکت‌کنندگان
   │
   └── webhook ──▶ API کلاس ──▶ بازه‌های حضور در PostgreSQL

گزارش حضور (مسیر برگشت):
PHP آکادمی (توکن سرویس ۶۰ ثانیه‌ای) ──▶ GET /api/v1/sessions/:sid/attendance
      └─▶ نگاشت به دانش‌آموزان با User.studentId ──▶ کارت «پیشنهاد حضور» در صفحهٔ حضور و غیاب
```

### اجزا

| جزء | نقش | اجرا |
|---|---|---|
| `frontend` | رابط اتاق (RTL، فارسی، فونت وزیر) | خروجی استاتیک در `/opt/virtual-classroom/web` |
| `api` | توکن، چت، مدیریت صدا، حضور | کانتینر `vc-api` روی `127.0.0.1:3002` |
| `livekit` | SFU صدا/تصویر/اشتراک صفحه | کانتینر `vc-livekit` با `network_mode: host` |
| `postgres` | پایگاه مستقل کلاس | کانتینر `vc-postgres` در شبکهٔ داخلی |
| Nginx میزبان | TLS، فایل استاتیک، پروکسی `/api` و `/livekit` | روی خود سرور |

---

## ۲. تصمیم‌های ثابت (و دلیلشان)

| موضوع | تصمیم | دلیل |
|---|---|---|
| محل اجرا | VPS کنار Dana | هاست آکادمی هیچ پروسهٔ Node دائمی ندارد؛ فقط فایل استاتیک و PHP |
| موتور رسانه | LiveKit خودمیزبان | رایگان، بدون SaaS، WebRTC استاندارد، SDK خوب برای React |
| پایگاه داده | PostgreSQL 17 مستقل | هیچ کوئری مستقیم از آکادمی به آن زده نمی‌شود |
| احراز هویت | بلیت یک‌بارمصرف از PHP آکادمی | کوکی آکادمی روی `class.` فرستاده نمی‌شود؛ حساب دوم هم ساخته نمی‌شود |
| نقش | از `ClassTeacher` / `ClassTA` / `Enrollment` فعال مشتق می‌شود | نقش سراسری مثل «God» یا «Teacher» تصمیم درست را نمی‌دهد |
| مجوز `classroom.*` | در نسخهٔ ۱ لازم نیست | رابطهٔ کلاسی خودش پاسخ می‌دهد؛ مجوز تازه همه را قفل می‌کرد |
| دانش‌آموز | با میکروفن بسته وارد می‌شود، اجازهٔ صحبت را مدرس می‌دهد | کلاس مدیریت‌شده، نه هرج‌ومرج |
| ظرفیت | ۱۵ نفر (شامل مدرس) | ۱ هسته / ۲GB مشترک با Dana |
| کیفیت | دوربین ۳۶۰p@24 با simulcast، اشتراک صفحه تا ۷۲۰p | پهنای باند و CPU محدود است |
| TURN | در نسخهٔ ۱ وجود ندارد | پورت ۴۴۳ در اختیار Nginx است؛ `7881/tcp` جایگزین fallback است |
| ضبط جلسه | ندارد | CPU و دیسک کافی نیست |
| وایت‌برد | نسخهٔ ۲ | `excalidraw-room` روی Socket.IO |
| چند دستگاه | مجاز؛ هویت `<userId>:<deviceId>` | تب دوم یا گوشی نباید تب اول را قطع کند |
| حضور | پیشنهاد خودکار + تأیید معلم | ثبت نهایی از همان مسیر `POST /attendance` با گزارش تغییرات |

---

## ۳. پیش‌نیازها

**سرور (VPS):**
- Ubuntu 24.04، Docker 29 + Compose 2.40
- دسترسی `sudo`
- ۱ هسته، ۲GB RAM (توصیه: ۱GB swap)
- Nginx نصب‌شده و فعال (برای Dana هم استفاده می‌شود)

**دامنه:**
- دسترسی به DNS دامنهٔ `danacollege.ir` برای ساخت رکورد A

**هاست آکادمی (cPanel):**
- PHP 8 با افزونه‌های `curl` و `openssl`
- امکان اجرای دستور build سایت استاتیک (معمولاً روی سیستم خودت یا CI، نه روی cPanel)
- امکان درخواست خروجی HTTPS به بیرون (برای خواندن گزارش حضور)

**ماشین توسعه:**
- Node 22 برای build رابط کلاس و سایت آکادمی

> ⚠️ قبل از شروع، ساعت سرور را تنظیم کن: `sudo timedatectl set-ntp true && timedatectl`. بلیت ۶۰ ثانیه اعتبار دارد؛ اختلاف ساعت بیشتر از یک دقیقه بین cPanel و VPS ورود را می‌شکند.

---

## ۴. پورت‌ها و فایروال

| پورت | پروتکل | سرویس | دسترسی | کاربرد |
|---|---|---|---|---|
| 22 | TCP | SSH | عمومی | مدیریت |
| 80 | TCP | Nginx | عمومی | ریدایرکت به HTTPS و ACME |
| 443 | TCP | Nginx | عمومی | سایت کلاس، `/api`، `/livekit` |
| 3002 | TCP | API کلاس | فقط `127.0.0.1` | پشت Nginx |
| 7880 | TCP | LiveKit signaling | فقط `127.0.0.1` | از طریق `/livekit/` |
| 7881 | TCP | LiveKit ICE/TCP | عمومی | fallback وقتی UDP بسته است |
| 41000–41064 | UDP | رسانهٔ LiveKit | عمومی | صدای اصلی WebRTC |
| 5432 | TCP | PostgreSQL | داخلی Docker | فقط `vc-api` |

**فقط دو قاعدهٔ تازه در UFW:**

```bash
sudo ufw allow 41000:41064/udp comment 'virtual-classroom media'
sudo ufw allow 7881/tcp           comment 'virtual-classroom ice/tcp'
sudo ufw status verbose
```

یا با اسکریپت آماده:

```bash
sudo LIVEKIT_UDP_START=41000 LIVEKIT_UDP_END=41064 bash infra/ufw-ports.sh
```

هیچ قاعدهٔ موجودی تغییر نمی‌کند و `deny incoming` سر جایش می‌ماند. پورت‌های ۷۸۸۰، ۳۰۰۲ و ۵۴۳۲ **هرگز** باز نمی‌شوند.

**چرا TURN نداریم؟** TURN/TLS به پورت ۴۴۳ binds نیاز دارد و آن پورت در اختیار Nginx است (دامنهٔ Dana). راه‌حل نسخهٔ ۱: `41000–41064/udp` برای اکثر شبکه‌ها و `7881/tcp` برای شبکه‌هایی که UDP را می‌بندند (بعضی اپراتورهای موبایل). اگر بعداً لازم شد، `turn.danacollege.ir:8443` با بلوک `stream` در Nginx اضافه می‌شود — تغییر در کانفیگ Dana لازم نیست.

---

## ۵. متغیرهای محیطی

### ۵.۱ کلاس مجازی — `.env` در `/opt/virtual-classroom/app`

| کلید | نمونه | توضیح |
|---|---|---|
| `PUBLIC_HOST` | `class.danacollege.ir` | فقط برای مستندسازی |
| `CLASSROOM_API_PORT` | `3002` | پورت loopback سرویس API |
| `CLASSROOM_WEB_DIR` | `/opt/virtual-classroom/web` | مسیر فایل‌های استاتیک |
| `LIVEKIT_API_KEY` | `vcprod2026` | رشتهٔ کوتاه و یکتا |
| `LIVEKIT_API_SECRET` | `<openssl rand -hex 32>` | راز؛ هرگز به مرورگر نمی‌رود |
| `LIVEKIT_SIGNAL_PORT` | `7880` | |
| `LIVEKIT_TCP_PORT` | `7881` | |
| `LIVEKIT_UDP_START` / `END` | `41000` / `41064` | |
| `LIVEKIT_WS_URL` | `wss://class.danacollege.ir/livekit` | همان چیزی که مرورگر می‌بیند |
| `LIVEKIT_API_URL` | `http://host.docker.internal:7880` | از داخل کانتینر API |
| `POSTGRES_DB` / `USER` | `classroom` | |
| `POSTGRES_PASSWORD` | `<openssl rand -hex 32>` | |
| `PGHOST` / `PGPORT` / `PGDATABASE` / `PGUSER` / `PGPASSWORD` | `postgres` / `5432` / `classroom` / `classroom` / همان رمز | |
| `CLASSROOM_TICKET_SECRET` | `<openssl rand -hex 32>` | **باید با آکادمی یکی باشد** |
| `CLASSROOM_TICKET_ISSUER` | `academy` | |
| `CLASSROOM_TICKET_AUDIENCE` | `classroom` | |
| `CLASSROOM_TICKET_TTL_SECONDS` | `60` | |
| `ROOM_MAX_PARTICIPANTS` | `15` | سقف واقعی در ساخت اتاق اعمال می‌شود |
| `ROOM_EMPTY_TIMEOUT` | `300` | بستن اتاق خالی بعد از ۵ دقیقه |

`PGPASSWORD` و `POSTGRES_PASSWORD` باید **عیناً** یکی باشند.

### ۵.۲ آکادمی — `.env` روی cPanel

| کلید | مقدار | توضیح |
|---|---|---|
| `CLASSROOM_BASE_URL` | `https://class.danacollege.ir` | خالی = کلاس مجازی خاموش |
| `CLASSROOM_API_URL` | **خالی** | فقط وقتی PHP و کلاس روی یک ماشین‌اند پر می‌شود |
| `CLASSROOM_TICKET_SECRET` | همان مقدار کلاس | |
| `CLASSROOM_TICKET_ISSUER` | `academy` | |
| `CLASSROOM_TICKET_AUDIENCE` | `classroom` | |
| `NEXT_PUBLIC_CLASSROOM_ENABLED` | `1` | در زمان build خوانده می‌شود |

### ۵.۳ تطابق‌هایی که اگر غلط باشند، همه‌چیز خطا می‌دهد

| مقدار | سمت کلاس | سمت آکادمی |
|---|---|---|
| راز مشترک | `CLASSROOM_TICKET_SECRET` | `CLASSROOM_TICKET_SECRET` (بایت‌به‌بایت) |
| Issuer | `CLASSROOM_TICKET_ISSUER` | `CLASSROOM_TICKET_ISSUER` |
| Audience بلیت | `CLASSROOM_TICKET_AUDIENCE` | `CLASSROOM_TICKET_AUDIENCE` |
| Audience توکن سرویس | `classroom-service` (ثابت در کد) | `classroom-service` (ثابت در کد) |

---

## ۶. اجرا روی VPS — قدم به قدم

### قدم ۱ — DNS

در پنل DNS دامنه:

```
class    A    <IP همان VPS>      TTL: 300
```

اگر سرور IPv6 ندارد، رکورد AAAA نساز. تا انتشار DNS صبر کن:

```bash
dig +short class.danacollege.ir
```

### قدم ۲ — پوشه‌ها و کد

```bash
sudo mkdir -p /opt/virtual-classroom/{web,backups}
sudo chown "$USER":"$USER" /opt/virtual-classroom
git clone <repo-url> /opt/virtual-classroom/app
cd /opt/virtual-classroom/app
cp .env.example .env
```

### قدم ۳ — پر کردن `.env`

```bash
openssl rand -hex 32   # → LIVEKIT_API_SECRET
openssl rand -hex 32   # → POSTGRES_PASSWORD و PGPASSWORD (یکی)
openssl rand -hex 32   # → CLASSROOM_TICKET_SECRET (همان را در آکادمی هم بگذار)
```

`LIVEKIT_API_KEY` را یک رشتهٔ کوتاه و یکتا بگذار، مثلاً `vcprod2026`.

### قدم ۴ — بالا آوردن استک

```bash
cd /opt/virtual-classroom/app
docker compose up -d --build
docker compose ps
curl -s http://127.0.0.1:3002/api/healthz
```

انتظار: `{"ok":true,"db":true}`

اگر `db:false` بود، یعنی API به Postgres نرسیده: `docker compose logs postgres` و مطابقت `PGPASSWORD` / `POSTGRES_PASSWORD` را چک کن.

### قدم ۵ — Nginx: اول HTTP، بعد گواهی، بعد بلوک کامل

**۵.۱ بلوک موقت HTTP** (فقط برای گرفتن گواهی)

```bash
sudo mkdir -p /var/www/certbot
sudo cp infra/nginx/class.bootstrap.conf /etc/nginx/sites-available/class.danacollege.ir
sudo ln -s /etc/nginx/sites-available/class.danacollege.ir /etc/nginx/sites-enabled/
sudo nginx -t && sudo systemctl reload nginx
```

**۵.۲ گواهی**

```bash
sudo certbot certonly --webroot -w /var/www/certbot -d class.danacollege.ir
```

**۵.۳ بلوک کامل**

```bash
sudo cp infra/nginx/class.danacollege.ir.conf /etc/nginx/sites-available/class.danacollege.ir
sudo nginx -t && sudo systemctl reload nginx
curl -i https://class.danacollege.ir/api/healthz
```

این بلوک سه کار می‌کند: فایل استاتیک از `/opt/virtual-classroom/web`، پروکسی `/api/` به `127.0.0.1:3002`، و پروکسی WebSocket `/livekit/` به `127.0.0.1:7880`.

> ⚠️ **تک نکتهٔ مهم:** اگر Nginx روی این سرور داخل کانتینر Docker اجرا می‌شود (نه روی خود سیستم)، مسیر `/etc/nginx/sites-enabled` روی میزبان ممکن است همان مسیر کانتینر نباشد. در آن حالت فایل را در مسیر mount‌شدهٔ کانتینر بگذار. این تنها جایی است که باید قبل از شروع بررسی شود. تنظیمات خود Dana در هر حالت دست‌نخورده می‌ماند.

### قدم ۶ — فایل‌های رابط

**روی VPS build نکن** (۱ هسته، OOM می‌دهد). روی ماشین خودت:

```bash
cd frontend
npm ci
VITE_ACADEMY_URL=https://dejgaurd.ir npm run build
rsync -a --delete frontend/dist/ user@vps:/opt/virtual-classroom/web/
```

### قدم ۷ — فایروال

```bash
sudo ufw allow 41000:41064/udp comment 'virtual-classroom media'
sudo ufw allow 7881/tcp           comment 'virtual-classroom ice/tcp'
sudo ufw status verbose
```

### قدم ۸ — سواپ (توصیهٔ جدی)

```bash
sudo fallocate -l 1G /swapfile
sudo chmod 600 /swapfile
sudo mkswap /swapfile
sudo swapon /swapfile
echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
free -m
```

بودجهٔ حافظه: OS ۲۰۰–۴۰۰MB، Nginx ۳۰–۶۰MB، API ۲۵۶MB، Postgres ۲۵۶MB، LiveKit ۵۱۲MB. با Dana روی همان ۲GB، بدون سواپ لبهٔ تیغ حرکت می‌کنی.

---

## ۷. اجرا روی cPanel — قدم به قدم

### قدم ۱ — آپلود فایل‌های PHP

کل پوشهٔ `php-api/classroom/` (قبلاً وجود ندارد):

```
php-api/classroom/launch.php
php-api/classroom/attendance.php
```

### قدم ۲ — متغیرهای محیطی

در همان `.env` که `AUTH_SECRET` و اطلاعات MySQL را داری:

```dotenv
CLASSROOM_BASE_URL=https://class.danacollege.ir
CLASSROOM_TICKET_SECRET=<همان مقدار .env کلاس>
CLASSROOM_TICKET_ISSUER=academy
CLASSROOM_TICKET_AUDIENCE=classroom
NEXT_PUBLIC_CLASSROOM_ENABLED=1
```

`CLASSROOM_API_URL` را **خالی** بگذار. پرکردنش با `127.0.0.1:3002` روی cPanel یعنی ارسال درخواست به خود cPanel و شکست قطعی.

### قدم ۳ — rebuild و آپلود فرانت

این تلهٔ اصلی است: `NEXT_PUBLIC_*` در زمان **build** داخل جاوااسکریپت پخته می‌شود. آپلود فقط فایل‌های PHP باعث می‌شود دکمهٔ ورود هرگز ظاهر نشود.

```bash
# روی ماشین توسعه، در ریشهٔ مخزن آکادمی
npm run build
# سپس محتوای out/ را روی public_html آپلود/همگام کن
```

### قدم ۴ — تست دسترسی خروجی

روی خود cPanel (یا با یک فایل PHP موقت):

```bash
curl -s https://class.danacollege.ir/api/healthz
```

اگر `{"ok":true,"db":true}` آمد، همهٔ مسیرها باز است. اگر تایم‌اوت شد، خروجی HTTPS روی هاست بسته است؛ مشکل شبکه است نه کد.

---

## ۸. قرارداد بین دو طرف

### ۸.۱ بلیت ورود

`POST /api/classroom/launch` با بدنهٔ `{ "sessionId": "…" }`

پاسخ موفق:

```json
{
  "url": "https://class.danacollege.ir/join?t=…",
  "expiresIn": 60,
  "role": "teacher"
}
```

| فیلد بلیت | معنا |
|---|---|
| `sub` | شناسهٔ `User` آکادمی |
| `name` | نام نمایشی |
| `role` | `teacher` / `assistant` / `student` / `observer` |
| `sid` | شناسهٔ `Session` آکادمی |
| `cid` | شناسهٔ `Class` آکادمی |
| `title` | نام کلاس |
| `jti` | یکتا؛ مصرف دوم `409` می‌گیرد |
| `exp` | ۶۰ ثانیه بعد از صدور |

نقش از دادهٔ کلاسی مشتق می‌شود، نه از نام نقش سراسری:

| نشانه در آکادمی | نقش در کلاس | اجازهٔ صدا/تصویر | مدیریت |
|---|---|---|---|
| `ClassTeacher` | `teacher` | همیشه | بله |
| `ClassTA` | `assistant` | همیشه | بله |
| `Enrollment` فعال | `student` | فقط با اجازهٔ مدرس | خیر |
| `classes.view` روی همان کلاس | `observer` | خیر | خیر |

کدهای خطا: `400` بدون `sessionId`، `403` بدون رابطهٔ کلاسی، `404` جلسهٔ ناموجود، `409` جلسهٔ لغوشده، `503` پیکربندی ناقص.

### ۸.۲ توکن سرویس (برای گزارش حضور)

`GET /api/classroom/attendance?sessionId=…`

1. آکادمی `attendance.view` را روی همان کلاس بررسی می‌کند.
2. یک JWT ۶۰ ثانیه‌ای با `aud=classroom-service` و `scope=attendance` با همان راز مشترک می‌سازد.
3. همان‌جا سمت سرور آن را در هدر `Authorization: Bearer` می‌فرستد. **مرورگر این توکن را هرگز نمی‌بیند** و با توکن نشست کاربر یکی نیست.
4. API کلاس این توکن را فقط روی همین مسیر می‌پذیرد و شرط می‌کند `sid` توکن با `sid` مسیر یکی باشد.

پاسخ: یک ردیف برای هر دانش‌آموز فعالِ ثبت‌نام‌شده — شامل کسانی که کلاس هرگز ندیده (پیشنهاد «غایب»).

نگاشت با `User.studentId` انجام می‌شود، نه با نام؛ تغییر نام نباید حضور را جابه‌جا کند.

**هیچ نوشتنی در پایگاه آکادمی انجام نمی‌شود.** ثبت نهایی با دکمهٔ «اعمال» و از مسیر `POST /attendance` انجام می‌شود تا گزارش تغییرات و مجوزها دست‌نخورده بماند.

### ۸.۳ قانون پیشنهاد حضور

| وضعیت در کلاس | پیشنهاد در آکادمی |
|---|---|
| ≥ ۵۰٪ زمان جلسه | `present` |
| اولین ورود بیش از ۱۰ دقیقه بعد از شروع | `late` |
| وارد شده ولی کمتر از نیم جلسه | `absent` + نشان «کمتر از نیمی از جلسه» |
| هیچ بازه‌ای ندارد | `absent` |

آکادمی وضعیت `partial` ندارد؛ به همین دلیل «کمتر از نیم جلسه» به‌صورت غایب با نشان هشدار پیشنهاد می‌شود و تصمیم نهایی با معلم است.

ثانیه‌های حضور به `ended_at` جلسه محدود می‌شوند، بنابراین بعد از پایان کلاس دیگر بالا نمی‌روند.

---

## ۹. تست پذیرش

| # | سناریو | انتظار |
|---|---|---|
| ۱ | `curl https://class.danacollege.ir/api/healthz` | `{"ok":true,"db":true}` |
| ۲ | ورود مدرس از صفحهٔ کلاس | اتاق باز می‌شود، عنوان کلاس درست است |
| ۳ | ورود دانش‌آموز | با میکروفن بسته وارد می‌شود؛ دکمهٔ اشتراک صفحه ندارد |
| ۴ | کلیک «اجازهٔ صحبت به همه» | میکروفن دانش‌آموز فعال می‌شود |
| ۵ | کلیک «اجازهٔ صحبت» برای یک نفر | فقط همان دستگاه اجازه می‌گیرد |
| ۶ | سلب اجازه | ترک منتشرشده از سمت سرور قطع می‌شود |
| ۷ | چت دوطرفهٔ فارسی | پیام‌ها با متن صحیح می‌رسند و در تاریخچه می‌مانند |
| ۸ | دست بلند کردن | در پنل افراد مدرس دیده می‌شود |
| ۹ | بستن مرورگر یکی از دو نفر | ~۲۰ ثانیه بعد `participant_left` در `docker logs vc-livekit` |
| ۱۰ | لینک ورود را دوباره باز کن | `409` / پیام «این لینک قبلاً استفاده شده» |
| ۱۱ | جلسهٔ برگزارنشده در آکادمی | کارت: «پیشنهاد برای ثبت وجود ندارد» (نه خطا) |
| ۱۲ | جلسهٔ برگزارشده | کارت با آمار حاضر/تأخیر/غایب و دقیقهٔ هر نفر |
| ۱۳ | دکمهٔ «اعمال N پیشنهاد» | تأیید → ثبت → خلاصهٔ بالا به‌روز، دکمه «اعمال ۰ پیشنهاد» |
| ۱۴ | ورود با کاربر بدون مجوز | `403` و پیام مناسب |
| ۱۵ | قطع سرویس کلاس | کارت: «سرویس کلاس مجازی پاسخ نداد» (بقیهٔ صفحه سالم) |

---

## ۱۰. عیب‌یابی

| نشانه | علت محتمل | راه‌حل |
|---|---|---|
| دکمهٔ «ورود به کلاس» نیست | `NEXT_PUBLIC_CLASSROOM_ENABLED` در build نبوده | با `=1` دوباره build و `out/` را آپلود کن |
| `503 کلاس مجازی پیکربندی نشده` | `CLASSROOM_TICKET_SECRET` یا `CLASSROOM_BASE_URL` خالی است | `.env` آکادمی را کامل کن |
| `401 invalid_ticket` | اختلاف ساعت یا ناهم‌خوانی راز | `timedatectl` روی هر دو سرور؛ رازها را بایت‌به‌بایت مقایسه کن |
| `409 ticket_already_used` | بلیت دو بار مصرف شده | طبیعی است؛ از آکادمی دوباره دکمهٔ ورود را بزن |
| `409 class_ended` | جلسه با «بستن کلاس برای همه» پایان یافته | جلسهٔ جدید را از آکادمی شروع کن؛ بلیت قبلی را باز نکن |
| `media_unavailable` | API به LiveKit نرسیده | `docker logs vc-livekit` و `host.docker.internal:7880` |
| صدا می‌آید، تصویر نه | UDP بسته است یا `use_external_ip` غلط | `41000–41064/udp` در UFW و `use_external_ip: true` |
| ورود از موبایل شکست می‌خورد | شبکهٔ اپراتور UDP را بسته | `7881/tcp` را باز کن |
| کارت: «سرویس کلاس مجازی پاسخ نداد» | cPanel به `class.` نمی‌رسد یا رازها فرق دارند | `curl` از cPanel؛ سپس راز و `classroom-service` |
| کارت: «پیکربندی نشده» | `.env` آکادمی ناقص | همان ۵ کلید را کامل کن |
| کارت خالی / همه غایب | دانش‌آموزان به `User.studentId` وصل نیستند | `linked:false` را در پاسخ endpoint ببین و حساب دانش‌آموز را بساز |
| حضور ثبت نمی‌شود | webhook به API نرسیده | آدرس `webhook.urls` در `docker-compose.yml` و `docker logs vc-api` |
| پیام‌ها نمی‌رسند | خطای مسیر پیام | `docker logs vc-api`؛ ذخیره در پایگاه و پخش data packet جدا هستند |
| کندی شدید / OOM | سرور در آستانهٔ ظرفیت | `docker stats`، `free -m`، تعداد نفرات و سواپ |
| کل صفحه ۵۰۲ از Nginx | پروکسی به سرویس مرده | `docker compose ps` و `curl 127.0.0.1:3002/api/healthz` |

---

## ۱۱. نگهداری

**پشتیبان روزانه:**

```bash
docker exec vc-postgres pg_dump -U classroom classroom | gzip > /opt/virtual-classroom/backups/backup-$(date +%F).sql.gz
```

با cron روزانه و نگهداری ۷ نسخهٔ آخر.

**بازگردانی:**

```bash
gunzip -c backup-2026-12-11.sql.gz | docker exec -i vc-postgres psql -U classroom -d classroom
```

**به‌روزرسانی کد:**

```bash
cd /opt/virtual-classroom/app
git pull
docker compose up -d --build
curl -s http://127.0.0.1:3002/api/healthz
```

**تغییر ساختار پایگاه داده:** `db/001_init.sql` فقط وقتی اجرا می‌شود که حجم داده خالی باشد. هر تغییر بعدی باید فایل تازه در `db/migrations/` باشد و دستی اجرا شود:

```bash
docker exec -i vc-postgres psql -U classroom -d classroom < db/migrations/002_xxx.sql
```

**گواهی TLS:** certbot خودش تمدید می‌کند؛ `sudo certbot renew --dry-run` را یک بار تست کن.

**چرخش رازها:** `CLASSROOM_TICKET_SECRET` را همزمان در دو طرف عوض کن. بلیت‌های در جریان باطل می‌شوند (حداکثر ۶۰ ثانیه)، بقیهٔ سیستم دست‌نخورده می‌ماند.

---

## ۱۲. امنیت

| موضوع | وضعیت |
|---|---|
| راز LiveKit | فقط در `.env` سرور؛ هرگز به مرورگر نمی‌رسد |
| راز بلیت | فقط در PHP آکادمی و API کلاس |
| توکن مرورگر | توکن LiveKit محدود به همان اتاق و همان هویت |
| توکن گزارش | ۶۰ ثانیه، `aud` جدا، فقط مسیر حضور، فقط server-side |
| عمر بلیت | ۶۰ ثانیه، یک‌بارمصرف با `jti` |
| دسترسی مستقیم به پایگاه | ندارد؛ نه از آکادمی، نه از مرورگر |
| دادهٔ شخصی | ایمیل/تلفن/کد ملی ذخیره نمی‌شود؛ فقط شناسه، نام نمایشی و بازه‌های حضور |
| پورت‌های عمومی | فقط ۲۲/۸۰/۴۴۳ + دو قاعدهٔ صریح رسانه |
| مجوزها | در آکادمی و در سرور کلاس هر دو بررسی می‌شود؛ مرورگر تصمیم‌گیرنده نیست |
| سقف ظرفیت | در `createRoom` اعمال می‌شود، نه فقط در رابط |

نکته: هیچ‌چیز در این معماری به مرورگر اجازهٔ «خودش تصمیم بگیرد» نمی‌دهد. نقش، عضویت و ظرفیت همه سمت سرور تعیین می‌شوند.

---

## ۱۳. ظرفیت و محدودیت‌ها

| منبع | سقف |
|---|---|
| شرکت‌کننده در اتاق | ۱۵ (شامل مدرس) |
| دوربین | ۳۶۰p@24fps با simulcast |
| اشتراک صفحه | تا ۷۲۰p |
| خروجی شبکه | ~۳۰Mbps |
| ضبط جلسه | ندارد |
| وایت‌برد | ندارد (نسخهٔ ۲) |
| پنل نظارت مدیر | ندارد (نسخهٔ ۲) |
| مواد آموزشی PDF | جدول آماده، آپلود در نسخهٔ ۲ |

این اعداد برای ۱ هسته و ۲GB مشترک با Dana تنظیم شده‌اند. اگر سرور ارتقا پیدا کرد، `ROOM_MAX_PARTICIPANTS` و کیفیت دوربین قابل افزایش است.

---

## ۱۴. نسخهٔ بعد

- **TURN روی TLS** — `turn.danacollege.ir:8443` با بلوک `stream` در Nginx؛ برای شبکه‌هایی که هم UDP و هم ۷۸۸۱ را می‌بندند.
- **وایت‌برد اشتراکی** — `excalidraw-room` روی Socket.IO.
- **ضبط جلسه** — نیازمند CPU و دیسک اضافه؛ روی این سرور ممکن نیست.
- **مواد آموزشی و PDF** — آپلود روی دیسک سرور (بدون MinIO) و نمایش در اتاق؛ جدول `classroom_materials` از قبل هست.
- **پنل نظارت مدیر** — مشاهدهٔ زندهٔ اتاق‌های فعال.

---

## ۱۵. انتقال به سرور دیگر

کل پلتفرم یک پوشه و سه کانتینر است:

1. `docker compose down`
2. انتقال `/opt/virtual-classroom` و حجم `vc_pgdata`
3. تغییر رکورد A دامنه
4. تکرار بلوک Nginx و دو قاعدهٔ UFW روی میزبان تازه
5. `docker compose up -d`

هیچ وابستگی به کد یا پایگاه دادهٔ آکادمی وجود ندارد. تنها رشتهٔ اتصال، همان راز مشترک است. اگر دامنهٔ کلاس هم عوض شود، `CLASSROOM_BASE_URL` در آکادمی و یک rebuild لازم است.

---

## ۱۶. ساختار مخزن

```
virtual-classroom/
├── api/                  # Fastify + TypeScript
│   ├── src/server.ts     # مسیرها، مدیریت LiveKit، حضور
│   ├── src/session-token.ts
│   └── Dockerfile
├── db/001_init.sql       # ۹ جدول: users, sessions, participants, intervals,
│                         #         messages, tickets, webhook_events, state, materials
├── frontend/             # Vite + React 19 + TypeScript
│   └── src/components/   # Lobby, RoomView, ChatPanel, PeoplePanel, …
├── infra/nginx/          # bootstrap + بلوک کامل
├── infra/ufw-ports.sh
├── docker-compose.yml
├── .env.example
└── docs/
    ├── ARCHITECTURE.md
    ├── NETWORK.md
    ├── DEPLOY.md
    └── DEPLOYMENT-GUIDE.md   ← همین سند
```

**هرگز commit یا آپلود نشوند:** `.env`، `node_modules/`، `dist/`، هر فایل حاوی راز.

---

## ۱۷. چک‌لیست نهایی

**قبل از شروع**
- [ ] ساعت VPS و هاست آکادمی تنظیم است (`timedatectl`)
- [ ] مشخص شد Nginx روی VPS روی میزبان است یا داخل کانتینر
- [ ] یک نسخه پشتیبان از `.env` فعلی آکادمی گرفته شد

**DNS و شبکه**
- [ ] رکورد A `class` → IP VPS
- [ ] `41000:41064/udp` در UFW
- [ ] `7881/tcp` در UFW

**کلاس مجازی روی VPS**
- [ ] `/opt/virtual-classroom/{app,web,backups}` ساخته شد
- [ ] `.env` کامل شد و سه راز تولید شد
- [ ] `docker compose up -d --build` سبز
- [ ] `curl 127.0.0.1:3002/api/healthz` → `{"ok":true,"db":true}`
- [ ] بلوک Nginx موقت + certbot + بلوک کامل
- [ ] `curl https://class.danacollege.ir/api/healthz` → `{"ok":true,"db":true}`
- [ ] `frontend/dist` در `/opt/virtual-classroom/web`
- [ ] سواپ ۱GB فعال

**آکادمی روی cPanel**
- [ ] `php-api/classroom/launch.php` و `attendance.php` آپلود شد
- [ ] پنج کلید `CLASSROOM_*` + `NEXT_PUBLIC_CLASSROOM_ENABLED=1` در `.env`
- [ ] `CLASSROOM_API_URL` خالی است
- [ ] سایت با env تازه build و `out/` آپلود شد
- [ ] `curl https://class.danacollege.ir/api/healthz` از هاست آکادمی کار می‌کند

**پذیرش**
- [ ] ورود مدرس و دانش‌آموز
- [ ] اجازهٔ صحبت همگانی و تکی
- [ ] چت، دست بلند، اشتراک صفحه
- [ ] کارت پیشنهاد حضور و دکمهٔ «اعمال»
- [ ] ثبت در گزارش تغییرات آکادمی دیده می‌شود
- [ ] پشتیبان پایگاه کلاس گرفته شد

---

*این سند راهنمای نسخهٔ ۱ کلاس مجازی است و با کد فعلی هم‌خوان نوشته شده. اگر پورت‌ها، دامنه یا مقادیر `.env` عوض شدند، همین سند را به‌روز کن.*
