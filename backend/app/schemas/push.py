from pydantic import BaseModel, Field, field_validator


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
        trimmed = value.strip()
        if not trimmed.startswith("https://"):
            raise ValueError("endpoint должен начинаться с https://")
        return trimmed


class PushUnsubscribeRequest(BaseModel):
    endpoint: str = Field(..., min_length=1, max_length=2048)

    @field_validator("endpoint")
    @classmethod
    def validate_endpoint_https(cls, value: str) -> str:
        trimmed = value.strip()
        if not trimmed.startswith("https://"):
            raise ValueError("endpoint должен начинаться с https://")
        return trimmed
