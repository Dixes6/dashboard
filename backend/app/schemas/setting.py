import zoneinfo
from urllib.parse import urlsplit

from pydantic import BaseModel, ConfigDict, Field, field_validator

ALLOWED_SLOT_STEPS = {5, 10, 15, 20, 30, 60}
ALLOWED_TELEGRAM_HOSTS = frozenset({"t.me", "telegram.me"})
ALLOWED_WHATSAPP_HOSTS = frozenset({"wa.me", "api.whatsapp.com", "chat.whatsapp.com"})
ALLOWED_MAX_HOSTS = frozenset({"max.ru", "www.max.ru"})


def _strip_optional(value: str | None) -> str | None:
    if value is None:
        return None
    cleaned = value.strip()
    return cleaned or None


def _validate_contact_url(
    value: str,
    allowed_hosts: frozenset[str],
    label: str,
    *,
    require_scheme: bool = False,
) -> str:
    candidate = value if (require_scheme or "://" in value) else f"https://{value}"
    parsed = urlsplit(candidate)
    if parsed.scheme.lower() != "https":
        raise ValueError(f"Ссылка {label} должна использовать https://")
    if parsed.username is not None or parsed.password is not None:
        raise ValueError(f"Ссылка {label} не должна содержать учётные данные")
    try:
        port = parsed.port
    except ValueError:
        raise ValueError(f"Некорректный порт в ссылке {label}") from None
    if port not in (None, 443):
        raise ValueError(f"Ссылка {label} должна использовать порт 443")
    host = (parsed.hostname or "").rstrip(".").lower()
    if host not in allowed_hosts:
        allowed_str = ", ".join(sorted(allowed_hosts))
        raise ValueError(f"Ссылка {label} должна вести на один из доменов: {allowed_str}")
    return value


class SettingResponse(BaseModel):
    id: int
    business_name: str
    timezone: str
    slot_step_minutes: int
    master_telegram: str | None = None
    master_whatsapp: str | None = None
    master_max: str | None = None

    model_config = ConfigDict(from_attributes=True)


class SettingUpdate(BaseModel):
    business_name: str | None = None
    timezone: str | None = None
    slot_step_minutes: int | None = None
    master_telegram: str | None = Field(default=None, max_length=128)
    master_whatsapp: str | None = Field(default=None, max_length=64)
    master_max: str | None = Field(default=None, max_length=255)

    @field_validator("timezone")
    @classmethod
    def validate_timezone(cls, value: str | None) -> str | None:
        if value is not None:
            try:
                zoneinfo.ZoneInfo(value)
            except Exception:
                raise ValueError(f"Недопустимый часовой пояс: '{value}'")
        return value

    @field_validator("slot_step_minutes")
    @classmethod
    def validate_slot_step_minutes(cls, value: int | None) -> int | None:
        if value is not None and value not in ALLOWED_SLOT_STEPS:
            allowed = ", ".join(map(str, sorted(ALLOWED_SLOT_STEPS)))
            raise ValueError(f"Недопустимый шаг слота ({value}). Разрешены только: {allowed}")
        return value

    @field_validator("master_telegram")
    @classmethod
    def validate_master_telegram(cls, value: str | None) -> str | None:
        cleaned = _strip_optional(value)
        if cleaned is None:
            return None
        lower = cleaned.lower()
        if ":" in cleaned or lower.startswith(("t.me/", "telegram.me/")):
            return _validate_contact_url(cleaned, ALLOWED_TELEGRAM_HOSTS, "Telegram")
        return cleaned

    @field_validator("master_whatsapp")
    @classmethod
    def validate_master_whatsapp(cls, value: str | None) -> str | None:
        cleaned = _strip_optional(value)
        if cleaned is None:
            return None
        lower = cleaned.lower()
        if ":" in cleaned or lower.startswith(
            ("wa.me/", "api.whatsapp.com/", "chat.whatsapp.com/")
        ):
            return _validate_contact_url(cleaned, ALLOWED_WHATSAPP_HOSTS, "WhatsApp")
        return cleaned

    @field_validator("master_max")
    @classmethod
    def validate_master_max(cls, value: str | None) -> str | None:
        cleaned = _strip_optional(value)
        if cleaned is None:
            return None
        return _validate_contact_url(
            cleaned,
            ALLOWED_MAX_HOSTS,
            "MAX",
            require_scheme=True,
        )
