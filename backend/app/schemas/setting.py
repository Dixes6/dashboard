import zoneinfo

from pydantic import BaseModel, ConfigDict, Field, field_validator

from app.core.phone import normalize_optional_phone

ALLOWED_SLOT_STEPS = {5, 10, 15, 20, 30, 60}


def _strip_optional(value: str | None) -> str | None:
    if value is None:
        return None
    cleaned = value.strip()
    return cleaned or None


class SettingResponse(BaseModel):
    id: int
    business_name: str
    timezone: str
    slot_step_minutes: int
    master_telegram: str | None = None
    master_whatsapp: str | None = None
    master_phone: str | None = None

    model_config = ConfigDict(from_attributes=True)


class SettingUpdate(BaseModel):
    business_name: str | None = None
    timezone: str | None = None
    slot_step_minutes: int | None = None
    master_telegram: str | None = Field(default=None, max_length=128)
    master_whatsapp: str | None = Field(default=None, max_length=64)
    master_phone: str | None = Field(default=None, max_length=32)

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

    @field_validator("master_telegram", "master_whatsapp")
    @classmethod
    def validate_optional_contact(cls, value: str | None) -> str | None:
        return _strip_optional(value)

    @field_validator("master_phone")
    @classmethod
    def validate_master_phone(cls, value: str | None) -> str | None:
        return normalize_optional_phone(value)
