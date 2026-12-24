import ipaddress
from urllib.parse import urlsplit

from pydantic import BaseModel, Field, field_validator

ALLOWED_PUSH_HOSTS = frozenset(
    {
        "fcm.googleapis.com",
        "updates.push.services.mozilla.com",
    }
)
ALLOWED_PUSH_HOST_SUFFIXES = (
    ".push.apple.com",
    ".notify.windows.com",
)


def _validate_push_endpoint(value: str) -> str:
    trimmed = value.strip()
    if not trimmed:
        raise ValueError("endpoint не может быть пустым")

    parsed = urlsplit(trimmed)
    if parsed.scheme.lower() != "https":
        raise ValueError("endpoint должен начинаться с https://")
    if parsed.username is not None or parsed.password is not None:
        raise ValueError("endpoint не должен содержать учётные данные")

    try:
        port = parsed.port
    except ValueError:
        raise ValueError("Некорректный порт в endpoint") from None
    if port not in (None, 443):
        raise ValueError("endpoint должен использовать порт 443")

    host = (parsed.hostname or "").rstrip(".").lower()
    if not host:
        raise ValueError("Некорректный хост в endpoint")

    try:
        ipaddress.ip_address(host)
    except ValueError:
        pass
    else:
        raise ValueError("IP-адреса не разрешены в endpoint")

    is_exact = host in ALLOWED_PUSH_HOSTS
    is_suffix = any(
        host.endswith(suffix) and len(host) > len(suffix)
        for suffix in ALLOWED_PUSH_HOST_SUFFIXES
    )
    if not (is_exact or is_suffix):
        raise ValueError("Недопустимый push-сервер в endpoint")

    return trimmed


class VapidPublicKeyResponse(BaseModel):
    enabled: bool
    public_key: str | None = None


class PushSubscriptionKeys(BaseModel):
    p256dh: str = Field(..., min_length=1)
    auth: str = Field(..., min_length=1)


class PushSubscribeRequest(BaseModel):
    endpoint: str = Field(..., min_length=1, max_length=2048)
    keys: PushSubscriptionKeys
    user_agent: str | None = Field(default=None, max_length=255)

    @field_validator("endpoint")
    @classmethod
    def validate_endpoint_https(cls, value: str) -> str:
        return _validate_push_endpoint(value)


class PushUnsubscribeRequest(BaseModel):
    endpoint: str = Field(..., min_length=1, max_length=2048)

    @field_validator("endpoint")
    @classmethod
    def validate_endpoint_https(cls, value: str) -> str:
        return _validate_push_endpoint(value)
