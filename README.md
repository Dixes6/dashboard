# Manicure Dashboard

<p align="center">
  <img src="docs/screenshots/01-home.png" width="220" alt="Главная">
  <img src="docs/screenshots/02-appointment-form.png" width="220" alt="Форма записи">
  <img src="docs/screenshots/03-appointment-card.png" width="220" alt="Карточка записи">
</p>
<p align="center">
  <img src="docs/screenshots/04-finance.png" width="220" alt="Учёт">
  <img src="docs/screenshots/05-clients.png" width="220" alt="Клиенты">
</p>

Веб-приложение (dashboard) для мастера маникюра, рассчитанное на персональное использование с мобильных устройств (mobile-first), а также клиентский **Telegram Mini App** для онлайн-записи. Система позволяет планировать визиты в календаре, настраивать рабочие окна, вести клиентскую базу с историей посещений и прайс-лист услуг (с генерацией картинки прайса). В приложении реализован раздельный учёт доходов от визитов, прочих поступлений и расходов, обработка клиентских заявок, уведомления в интерфейсе, Web Push и через Telegram-бота.

## Возможности

- **Календарь и рабочее время:** просмотр расписания по дням и месяцам, гибкая настройка рабочих окон мастера на выбранные даты, проверка пересечения слотов и предупреждение о записи вне рабочего графика.
- **Управление записями:** оформление, перенос и отмена визитов; выбор клиента и перечня услуг (для услуг с флагом `allow_multiple` поддерживается добавление нескольких штук со сгруппированным отображением `Услуга × N`); статусы записи (`scheduled`, `completed`, `cancelled`, `no_show`), включая создание записи сразу с нужным статусом (для будущего времени — только `scheduled` и `cancelled`); автоматический расчёт длительности и стоимости по прайсу с возможностью ручной корректировки финальной цены.
- **Клиентская база:** хранение контактов и заметок (телефон необязателен), быстрый поиск по имени или номеру, предупреждение о потенциальных дубликатах по имени или телефону с подтверждением создания, отображение привязанного Telegram-аккаунта и ссылка на чат, просмотр истории визитов, мягкое удаление.
- **Каталог услуг и прайс-лист:** настройка списка процедур с ценой, длительностью, порядком сортировки и флагом `allow_multiple`; архивирование (деактивация) без влияния на исторические записи; генерация изображения прайс-листа в PNG (`1080×1350+`) со скачиванием и системной отправкой (Web Share API).
- **Учёт финансов и статистика:** раздельный учёт выручки от визитов, прочих доходов и расходов; расчёт чистой прибыли за месяц, среднего дохода за рабочий день, выявление самых прибыльных дней и наиболее востребованных услуг.
- **Онлайн-запись (Telegram Mini App, `/book`):** изолированный клиентский портал для записи через Telegram; вход по `initData`; просмотр активных услуг и свободных слотов (с учётом цепочек смежных рабочих окон, блокировкой записи «день в день», шагом по умолчанию 2 часа и ограничением на количество повторяемой услуги); создание и отмена заявок (лимит активных `pending`-заявок на аккаунт); просмотр и отмена своих записей; контакты мастера (Telegram, WhatsApp, MAX).
- **Заявки и уведомления мастера:** шторка уведомлений со счётчиком непрочитанных; подтверждение заявок с проверкой конфликтов/пересечений и автоматическим созданием записи либо отклонение с необязательной причиной; уведомления об отмене записей клиентами; Web Push-уведомления на устройство через Service Worker и VAPID.
- **Telegram-бот:** обработка команды `/start` с кнопкой открытия Mini App, настройка кнопки меню чата, автоматические уведомления клиентам о подтверждении/отклонении заявки и о будущей записи, созданной мастером вручную (если к клиенту привязан Telegram-аккаунт).
- **Настройки мастера:** выбор часового пояса (с безопасным пересчётом существующих записей и заявок в одной транзакции без сдвига локального времени), указание контактов для Mini App (`master_telegram`, `master_whatsapp`, `master_max`) и управление подпиской на Web Push. Название студии не захардкожено.
- **PWA и установка на смартфон:** веб-манифест (`manifest.webmanifest`), мета-теги установки и Service Worker (`sw.js`) для приёма push-уведомлений.
- **Демо-режим:** безопасное наполнение базы реалистичными тестовыми данными через CLI-команду для демонстрации интерфейса и скриншотов без риска перезаписи боевых данных.

## Стек технологий

- **Backend:** Python 3.12, FastAPI, SQLAlchemy 2.x (asyncio), asyncpg, Alembic, PostgreSQL 16, Pydantic v2, pydantic-settings, Argon2 (argon2-cffi), PyJWT, httpx (вызовы Telegram Bot API), pywebpush (Web Push / VAPID).
- **Frontend:** React 19, TypeScript, Vite, Tailwind CSS v4, @tanstack/react-query, React Router v7, Lucide React, date-fns, html-to-image (экспорт прайс-листа в PNG), @fontsource (шрифты Cormorant, Manrope), Telegram Web App API (скрипт подключается динамически только внутри Telegram).
- **Инфраструктура и DevOps:** Docker, Docker Compose, Caddy 2 (обратный прокси с автоматическим HTTPS, изоляцией поддомена онлайн-записи и security-заголовками), Bash.
- **Тестирование и линтинг:** pytest, httpx, psycopg, ruff (backend); Vitest, testing-library, oxlint (frontend).

## Архитектура

### Структура репозитория

- `backend/` — REST API на FastAPI:
  - `app/api/` — роуты приложения, сгруппированные по доменам (включая `client_portal`, `booking_requests`, `notifications`, `push`, `telegram_webhook`, `settings`);
  - `app/models/` — декларативные модели SQLAlchemy;
  - `app/schemas/` — схемы валидации и сериализации Pydantic;
  - `app/services/` — слой чистой бизнес-логики (расчёты, проверка пересечений, слоты онлайн-записи, Telegram-бот, Web Push, сидирование);
  - `app/core/` — конфигурация окружения, подключение к БД, безопасность, валидация Telegram `initData`, нормализация телефонов и утилиты времени;
  - `app/cli.py` — CLI-утилиты (`create-owner`, `seed-demo`, `setup-telegram`);
  - `alembic/` — миграции схемы базы данных;
  - `tests/` — модульные и интеграционные тесты бэкенда.
- `frontend/` — одностраничное приложение (SPA / PWA):
  - `public/` — `manifest.webmanifest`, `sw.js`, иконки;
  - `src/pages/` — экраны мастера (`HomePage`, `FinancePage`, `ClientsPage`, `ServicesPage`, `LoginPage`) и клиентский портал (`ClientMiniAppPage` на `/book/*`);
  - `src/components/` — UI-кит и шторки (`appointments/`, `client/`, `finance/`, `notifications/`, `services/`, `settings/`);
  - `src/api/` — HTTP-клиенты (отдельно для мастера и клиентского портала), интеграция с TanStack Query и сгенерированная типизация;
  - `src/lib/` — утилиты форматирования валюты, дат и телефонов, работа с Telegram Web App и Web Push.
- `docs/` — дизайн-система (`DESIGN.md`), скриншоты (`screenshots/`) и отчёты ревью кода (`reviews/`).
- `deploy/` — конфигурация Caddy (`Caddyfile`, `caddy.Dockerfile`).
- `scripts/` — скрипты резервного копирования и инструкции восстановления (`backup.sh`, `RESTORE.md`).

### База данных

Схема данных PostgreSQL состоит из 14 таблиц:

| Таблица | Назначение |
|---|---|
| `users` | Учётная запись владельца (логин и хеш пароля). |
| `settings` | Настройки салона (singleton `id = 1`: название, часовой пояс, шаг сетки календаря, контакты `master_telegram`, `master_whatsapp`, `master_max`). |
| `services` | Справочник услуг (название, базовая цена в рублях, длительность, порядок, признаки `is_active` и `allow_multiple`). |
| `clients` | Карточки клиентов (имя, необязательный телефон, заметки, метка мягкого удаления). |
| `work_windows` | Окна доступного рабочего времени мастера на конкретные даты. |
| `appointments` | Записи клиентов (клиент, временной интервал, источник, статус, итоговая стоимость, флаг ручной цены). |
| `appointment_services` | Состав услуг визита со снимками цен и длительности на момент записи. |
| `income_entries` | Прочие доходы салона, не связанные напрямую с визитами (дата, сумма, источник). |
| `expense_entries` | Расходы на материалы и содержание кабинета (дата, сумма, категория, описание). |
| `telegram_accounts` | Аккаунты клиентов из Telegram Mini App (`telegram_user_id`, username, имя, телефон, связь с `clients`). |
| `booking_requests` | Заявки на онлайн-запись (`pending`, `approved`, `rejected`, `cancelled`), снимок суммы, причина отклонения и ссылка на созданную запись. |
| `booking_request_services` | Состав услуг заявки со снимками названия, цены и длительности. |
| `master_notifications` | Внутренние уведомления мастера (новая заявка, отмена записи клиентом) с флагом прочтения. |
| `push_subscriptions` | Подписки мастера на Web Push (`endpoint`, ключи `p256dh`/`auth`, `user_agent`). |

### Ключевые архитектурные решения

- **Деньги — только целые числа:** все суммы хранятся в целых рублях (`int`), исключая ошибки округления чисел с плавающей точкой.
- **Временные метки в UTC:** время хранится в формате `timestamptz` в UTC. Конвертация в локальное время мастера происходит при отображении и агрегации отчётов на основе таймзоны из `settings`. При смене часового пояса `starts_at` и `ends_at` в `appointments` и `booking_requests` пересчитываются в одной транзакции под `pg_advisory_xact_lock` с сохранением локальных даты и времени; технические метки (`created_at`, `updated_at`, `deleted_at`, `reviewed_at`) не сдвигаются.
- **Мягкое удаление (soft delete):** записи и клиенты снабжаются полем `deleted_at`. Физически строки не удаляются для сохранения целостности финансовых отчётов (исключения — рабочие окна `work_windows` и перезапись состава `appointment_services` при редактировании услуг записи).
- **Снимки услуг (snapshots):** при создании записи или заявки сохраняются копии цены (`price_snapshot`) и длительности (`duration_snapshot`). Последующее изменение прайс-листа не меняет финансовые показатели прошлых периодов.
- **Advisory-блокировки PostgreSQL:** создание, редактирование записей и перенос часового пояса защищены транзакционной блокировкой `pg_advisory_xact_lock`, предотвращающей состояние гонки (race conditions) при одновременной записи на один интервал.
- **Расчёт свободных слотов:** для Mini App смежные и перекрывающиеся рабочие окна объединяются в непрерывные интервалы, из которых вычитаются активные записи (`scheduled`, `completed`) и заявки `pending`; запись «день в день» заблокирована, шаг сетки задаётся `CLIENT_SLOT_STEP_MINUTES` (по умолчанию 120 минут).
- **Изоляция клиентского портала:** маршруты `/book/*` вынесены за пределы `AuthProvider` мастера; используется отдельный HTTP-клиент (`clientPortalClient.ts`), отдельная кука (`CLIENT_COOKIE_NAME`) и отдельный тип JWT (`token_type: "client"`). На уровне Caddy поддомен `BOOKING_DOMAIN` проксирует только `/api/client/*` и `/api/health`, закрывая остальной `/api/*` ответом `404`.
- **Строгая генерация типов фронтенда:** типы TypeScript генерируются утилитой `openapi-typescript` напрямую из схемы OpenAPI работающего бэкенда (`npm run gen:api`), устраняя рассинхронизацию интерфейсов.

## Безопасность

- **Хеширование паролей:** используется алгоритм Argon2 (через `argon2-cffi`).
- **Раздельные JWT в HttpOnly-куках:** токен мастера (`token_type: "master"`, кука `access_token`) и клиентский токен (`token_type: "client"`, кука `client_access_token`) проверяются независимо; флаг `Secure` принудительно включён в production-режиме (а также для клиентской куки при `CLIENT_COOKIE_SAMESITE=none`).
- **Проверка Telegram `initData`:** аутентификация в Mini App выполняется через HMAC-SHA256 с ключом из `TELEGRAM_BOT_TOKEN`, проверкой срока жизни `TELEGRAM_INIT_DATA_MAX_AGE_SECONDS` (по умолчанию 86400 с), защитой от дублирующихся параметров и меток времени из будущего (> 300 с).
- **Защита webhook и Web Push:** эндпоинт `/api/telegram/webhook` проверяет заголовок `X-Telegram-Bot-Api-Secret-Token` через `hmac.compare_digest`. В Service Worker (`sw.js`) при клике по push-уведомлению проверяется совпадение origin перед навигацией; устаревшие подписки (`404`/`410`) автоматически удаляются, действует лимит до 10 подписок на пользователя.
- **Защита от перебора:** встроенные in-memory rate limiter'ы блокируют IP на 60 секунд после 5 неудачных попыток на `/api/auth/login` и после 15 неудачных попыток на `/api/client/auth/telegram`.
- **Авторизация эндпоинтов:** все бизнес-роуты мастера закрыты `get_current_user`, клиентские роуты (кроме `/api/client/config` и `/api/client/auth/*`) — `get_current_client_account`. Публичными остаются `/api/health`, `/api/client/config`, формы входа и защищённый секретным токеном `/api/telegram/webhook`.
- **Изоляция в продакшене:** при `APP_ENV=production` генерация и раздача Swagger UI (`/docs`), ReDoc (`/redoc`) и схемы OpenAPI (`/openapi.json`) полностью отключены. Для `DOMAIN` в Caddy задан `X-Frame-Options: DENY`, для `BOOKING_DOMAIN` — `Content-Security-Policy: frame-ancestors 'self' https://web.telegram.org https://*.telegram.org` и блокировка всех `/api/*`, кроме клиентских.

## Запуск для разработки

### 1. Запуск PostgreSQL

```bash
docker compose up -d db
```

### 2. Настройка и запуск бэкенда

```bash
cp .env.example .env  # заполните параметры подключения (в т.ч. POSTGRES_PORT) и JWT_SECRET_KEY

cd backend
python -m venv .venv
# Активация окружения:
# Windows (PowerShell): .\.venv\Scripts\Activate.ps1
# Linux/macOS: source .venv/bin/activate

pip install -r requirements-dev.txt

# Применение миграций и создание пользователя
alembic upgrade head
python -m app.cli create-owner

# (Опционально) Заполнение демо-данными при DEMO_MODE=true в .env
# python -m app.cli seed-demo --reset

# (Опционально) Настройка Telegram webhook и кнопки меню (нужны HTTPS URL и переменные TELEGRAM_*)
# python -m app.cli setup-telegram --base-url https://your-domain.example.com --menu-text "Открыть"

# Запуск dev-сервера
uvicorn app.main:app --reload --port 8000
```

Переменные для Telegram Bot / Mini App (`TELEGRAM_BOT_TOKEN`, `TELEGRAM_WEBHOOK_SECRET`, `MINI_APP_URL` и др.) и Web Push (`VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`) в локальной разработке можно оставить пустыми — без них основной дашборд работает полностью.

### 3. Настройка и запуск фронтенда

```bash
cd frontend
npm install
npm run gen:api
npm run dev
```

Интерфейс мастера доступен по адресу `http://localhost:5173`, клиентский Mini App — по адресу `http://localhost:5173/book` (запросы к `/api` автоматически проксируются на бэкенд `http://localhost:8000`).

### 4. Тесты и линтинг

```bash
# Бэкенд (из папки backend)
pytest
ruff check app

# Фронтенд (из папки frontend)
npm test
npm run lint
```

## Запуск в production

Продакшен-контур собирается через Caddy 2 и Uvicorn в Docker Compose.

1. Подготовьте конфигурационный файл:
   ```bash
   cp .env.production.example .env.production
   ```
   Сгенерируйте надёжные секреты (например, через `python -c "import secrets; print(secrets.token_urlsafe(32))"`):
   - `DOMAIN` — домен дашборда мастера (автоматический SSL Let's Encrypt в Caddy);
   - `BOOKING_DOMAIN` — поддомен клиентского Telegram Mini App (Caddy автоматически перенаправляет `/` → `/book` и ограничивает `/api/*`);
   - `POSTGRES_PASSWORD` и `DATABASE_URL` — пароль и URL подключения к БД (`db:5432`);
   - `JWT_SECRET_KEY` — ключ подписи JWT-токенов (от 32 символов);
   - `DEMO_MODE=false` — на боевой базе демо-режим должен быть строго выключен;
   - `TELEGRAM_BOT_TOKEN`, `TELEGRAM_WEBHOOK_SECRET`, `MINI_APP_URL` (и опционально параметры сессии/слотов) — для Telegram-бота и Mini App;
   - `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` — для Web Push-уведомлений (команда генерации ключей приведена в `.env.production.example`).

2. Соберите и запустите сервисы:
   ```bash
   docker compose -f docker-compose.prod.yml up -d --build
   ```
   При старте контейнера бэкенда автоматически выполняются `alembic upgrade head` и запуск Uvicorn (`--proxy-headers --forwarded-allow-ips='*'`).

3. Создайте учётную запись мастера:
   ```bash
   docker compose -f docker-compose.prod.yml exec -it backend python -m app.cli create-owner
   ```

4. (Опционально) Настройте Telegram webhook и кнопку меню бота:
   ```bash
   docker compose -f docker-compose.prod.yml exec backend python -m app.cli setup-telegram --base-url https://dashboard.example.com
   ```
   Вместо `--base-url` можно передать полный `--webhook-url` и при необходимости `--menu-text`.

5. Резервное копирование базы данных:
   Скрипт `scripts/backup.sh` формирует сжатый архив дампа PostgreSQL в каталоге `backups/` и удаляет копии старше 14 дней:
   ```bash
   bash scripts/backup.sh
   ```
   Порядок восстановления базы описан в `scripts/RESTORE.md`.

## Как сделан проект

Проект разработан в формате **AI-assisted**. Непосредственное написание исходного кода выполнялось ИИ-агентами (модель Gemini в среде Antigravity и Claude Code) по структурированным техническим заданиям и промптам.

Роль разработчика заключалась в следующем:
- формулирование требований, декомпозиция задач и проектирование архитектуры;
- валидация предложенных решений, аудит безопасности и контроль бизнес-правил;
- проведение код-ревью, ручное тестирование работоспособности и управление коммитами.

Правила и ограничения для ИИ-агентов зафиксированы в файле `AGENTS.md`, а отчёты промежуточных проверок архитектуры сохранены в каталоге `docs/reviews/`.

## Планы по развитию

- Автоматические напоминания о предстоящих визитах клиентам и мастеру.
- Офлайн-режим и кеширование в PWA.
- Онлайн-запись для клиентов вне Telegram.
