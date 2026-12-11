# شبکه و پورت‌ها

## پورت‌های میزبان

| پورت | پروتکل | سرویس | عمومی | یادداشت |
|---|---|---|---|---|
| 22 | TCP | SSH | بله | موجود |
| 80 | TCP | Nginx | بله | موجود؛ ریدایرکت و ACME |
| 443 | TCP | Nginx | بله | موجود؛ بلوک تازه برای `class.` |
| 3002 | TCP | API کلاس | خیر | فقط `127.0.0.1` |
| 7880 | TCP | LiveKit signaling | خیر | فقط `127.0.0.1`، از طریق `/livekit/` |
| 7881 | TCP | LiveKit ICE/TCP | بله | fallback وقتی UDP بسته است |
| 41000–41064 | UDP | LiveKit media | بله | رنج باریک برای ۱۵ نفر |
| 5432 | TCP | PostgreSQL | خیر | فقط شبکهٔ داخلی Docker |

هیچ پورتی از پایگاه داده به میزبان منتشر نمی‌شود. کانتینر `postgres` فقط در شبکهٔ `vc_internal` دیده می‌شود.

## DNS

| نام | نوع | مقدار |
|---|---|---|
| `class.danacollege.ir` | A | IP سرور |

رکورد `www` و دامنهٔ اصلی دست‌نخورده می‌مانند.

## Nginx

ترتیب کار مهم است، چون فایل نهایی به گواهی اشاره می‌کند:

```bash
# ۱. بلوک موقت HTTP فقط برای گرفتن گواهی
sudo mkdir -p /var/www/certbot
sudo cp infra/nginx/class.bootstrap.conf /etc/nginx/sites-available/class.danacollege.ir
sudo ln -s /etc/nginx/sites-available/class.danacollege.ir /etc/nginx/sites-enabled/
sudo nginx -t && sudo systemctl reload nginx

# ۲. صدور گواهی
sudo certbot certonly --webroot -w /var/www/certbot -d class.danacollege.ir

# ۳. جایگزینی با بلوک کامل
sudo cp infra/nginx/class.danacollege.ir.conf /etc/nginx/sites-available/class.danacollege.ir
sudo nginx -t && sudo systemctl reload nginx
```

هیچ فایل موجود Dana ویرایش نمی‌شود. اگر `nginx -t` خطا داد، لینک تازه را حذف کن؛ وضعیت قبلی برمی‌گردد.

## گواهی

اگر certbot از قبل برای دامنهٔ دیگری تنظیم شده، همان را گسترش بده:

```bash
sudo certbot --webroot -w /var/www/certbot --expand \
  -d danacollege.ir -d www.danacollege.ir -d class.danacollege.ir
```

مسیر `/var/www/certbot` و بلوک HTTP را حذف نکن؛ تمدید خودکار به همان‌ها نیاز دارد.

## فایروال

```bash
sudo LIVEKIT_UDP_START=41000 LIVEKIT_UDP_END=41064 bash infra/ufw-ports.sh
```

دو قاعده اضافه می‌شود: `41000:41064/udp` و `7881/tcp`. سیاست `deny incoming` و قواعد موجود دست‌نخورده می‌مانند.

## آزمون اتصال

```bash
curl -i https://class.danacollege.ir/api/healthz
```

باز بودن UDP را از بیرون با `nc -vzu <server-ip> 41000` بررسی کن. اگر دانش‌آموزی تصویر ندارد ولی صدا دارد، اول `41000–41064/udp` و سپس `use_external_ip` را ببین. اگر کلاً وصل نمی‌شود، `7881/tcp` را بررسی کن.

## چرا TURN/TLS روی ۴۴۳ نیست

۴۴۳ در اختیار Nginx دانا است. جابه‌جایی آن یا SNI مشترک یعنی ویرایش پروکسی موجود و ریسک برای سرویس دیگر. TURN روی UDP هم کمکی نمی‌کند: مشکل واقعی شبکه‌هایی است که UDP را می‌بندند و آن‌جا فقط TURN/TLS روی ۴۴۳ یا ICE/TCP جواب می‌دهد. پس در نسخهٔ اول TURN اجرا نمی‌شود و `7881/tcp` نقش مسیر پشتیبان را دارد.

اگر بعداً شبکه‌های سخت‌گیر مشکل ساختند، `turn.danacollege.ir:8443` با گواهی جدا اضافه می‌شود: یک قاعدهٔ UFW و یک بلوک Nginx با `stream`. این کار به فایل‌های Dana دست نمی‌زند.
