import argparse
import asyncio
import getpass
import sys

from app.core.config import settings
from app.core.database import async_session_maker
from app.services.auth import create_owner, get_owner
from app.services.demo_seeder import (
    clear_business_data,
    has_business_data,
    seed_demo_data,
    upsert_demo_owner,
)
from app.services.telegram_bot import set_telegram_menu_button, set_telegram_webhook


async def _create_owner() -> int:
    async with async_session_maker() as db:
        existing = await get_owner(db)
        if existing:
            print("Ошибка: Владелец уже существует в системе.", file=sys.stderr)
            return 1

        try:
            login = input("Введите логин: ").strip()
            if not login:
                print("Ошибка: Логин не может быть пустым.", file=sys.stderr)
                return 1

            password = getpass.getpass("Введите пароль: ")
            if not password:
                print("Ошибка: Пароль не может быть пустым.", file=sys.stderr)
                return 1

            confirm = getpass.getpass("Повторите пароль: ")
            if password != confirm:
                print("Ошибка: Введённые пароли не совпадают.", file=sys.stderr)
                return 1

            user = await create_owner(db, login, password)
            print(f"Владелец '{user.login}' успешно создан!")
            return 0
        except (KeyboardInterrupt, EOFError):
            print("\nОперация отменена пользователем.", file=sys.stderr)
            return 1


async def _seed_demo(reset: bool) -> int:
    if not settings.DEMO_MODE:
        print(
            "Ошибка: DEMO_MODE выключен. "
            "Заполнение демо-данными разрешено только при DEMO_MODE=true.",
            file=sys.stderr,
        )
        return 1

    async with async_session_maker() as db:
        data_exists = await has_business_data(db)
        if data_exists and not reset:
            print(
                "В базе данных уже есть бизнес-данные. Команда ничего не изменила. "
                "Для перезаписи используйте флаг --reset.",
                file=sys.stderr,
            )
            return 1

        if reset:
            print("Очистка существующих бизнес-данных...")
            await clear_business_data(db)
            if settings.DEMO_OWNER_PASSWORD:
                demo_user = await upsert_demo_owner(db, settings.DEMO_OWNER_PASSWORD)
                print(f"Пользователь '{demo_user.login}' успешно создан/обновлен.")

        print("Генерация демо-данных...")
        counts = await seed_demo_data(db)
        print(
            f"Демо-данные успешно созданы:\n"
            f"  - Услуг: {counts['services']}\n"
            f"  - Клиентов: {counts['clients']}\n"
            f"  - Рабочих окон: {counts['work_windows']}\n"
            f"  - Записей: {counts['appointments']}\n"
            f"  - Доходов: {counts['incomes']}\n"
            f"  - Расходов: {counts['expenses']}"
        )
        return 0


async def _setup_telegram(
    webhook_url: str | None,
    base_url: str | None,
    menu_text: str,
) -> int:
    if bool(webhook_url) == bool(base_url):
        print(
            "Ошибка: укажите ровно один аргумент: --webhook-url или --base-url.",
            file=sys.stderr,
        )
        return 1

    if not settings.TELEGRAM_BOT_TOKEN.strip():
        print("Ошибка: не задан TELEGRAM_BOT_TOKEN.", file=sys.stderr)
        return 1
    if not settings.TELEGRAM_WEBHOOK_SECRET.strip():
        print("Ошибка: не задан TELEGRAM_WEBHOOK_SECRET.", file=sys.stderr)
        return 1
    if not settings.MINI_APP_URL.strip():
        print("Ошибка: не задан MINI_APP_URL.", file=sys.stderr)
        return 1

    target_webhook_url = (
        webhook_url.strip()
        if webhook_url
        else f"{base_url.strip().rstrip('/')}/api/telegram/webhook"
    )
    if not target_webhook_url.startswith("https://"):
        print("Ошибка: webhook URL должен начинаться с https://.", file=sys.stderr)
        return 1

    webhook_ok = await set_telegram_webhook(target_webhook_url)
    if webhook_ok:
        print(f"Webhook установлен: {target_webhook_url}")
    else:
        print("Ошибка: не удалось установить webhook (см. предупреждения в логе).", file=sys.stderr)
        return 1

    menu_ok = await set_telegram_menu_button(text=menu_text)
    if menu_ok:
        print(f"Кнопка меню установлена: '{menu_text}' -> {settings.MINI_APP_URL.strip()}")
    else:
        print(
            "Ошибка: не удалось установить кнопку меню (см. предупреждения в логе).",
            file=sys.stderr,
        )
        return 1

    return 0


def main() -> None:
    parser = argparse.ArgumentParser(description="CLI утилиты Manicure Dashboard")
    subparsers = parser.add_subparsers(dest="command", required=True)

    subparsers.add_parser("create-owner", help="Создать единственного владельца приложения")

    seed_parser = subparsers.add_parser("seed-demo", help="Заполнить БД демонстрационными данными")
    seed_parser.add_argument(
        "--reset",
        action="store_true",
        help="Очистить бизнес-данные перед заполнением",
    )

    tg_parser = subparsers.add_parser(
        "setup-telegram",
        help="Настроить Telegram webhook и кнопку меню Mini App",
    )
    tg_parser.add_argument(
        "--webhook-url",
        default=None,
        help="Полный HTTPS URL для webhook (например, https://example.com/api/telegram/webhook)",
    )
    tg_parser.add_argument(
        "--base-url",
        default=None,
        help="Базовый HTTPS URL дашборда (путь /api/telegram/webhook добавится автоматически)",
    )
    tg_parser.add_argument(
        "--menu-text",
        default="Открыть",
        help="Текст кнопки меню чата (по умолчанию: 'Открыть')",
    )

    args = parser.parse_args()

    if args.command == "create-owner":
        exit_code = asyncio.run(_create_owner())
        sys.exit(exit_code)
    elif args.command == "seed-demo":
        exit_code = asyncio.run(_seed_demo(reset=args.reset))
        sys.exit(exit_code)
    elif args.command == "setup-telegram":
        exit_code = asyncio.run(
            _setup_telegram(
                webhook_url=args.webhook_url,
                base_url=args.base_url,
                menu_text=args.menu_text,
            )
        )
        sys.exit(exit_code)


if __name__ == "__main__":
    main()
