from datetime import datetime

from pydantic import BaseModel, ConfigDict, Field, field_validator

from app.core.phone import normalize_optional_phone


class ClientCreate(BaseModel):
    name: str = Field(..., min_length=1, max_length=200, description="Имя клиента")
    phone: str | None = Field(default=None, description="Номер телефона клиента")
    notes: str | None = Field(default=None, max_length=2000, description="Заметки о клиенте")
    confirm_duplicate: bool = Field(
        default=False,
        description="Подтверждение создания клиента при совпадении имени или телефона",
    )

    @field_validator("name")
    @classmethod
    def validate_name_not_empty(cls, value: str) -> str:
        trimmed = value.strip()
        if not trimmed:
            raise ValueError("Имя клиента не может быть пустым")
        return trimmed

    @field_validator("phone")
    @classmethod
    def validate_phone(cls, value: str | None) -> str | None:
        return normalize_optional_phone(value)


class ClientUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=200)
    phone: str | None = Field(default=None)
    notes: str | None = Field(default=None, max_length=2000)

    @field_validator("name")
    @classmethod
    def validate_name_not_empty(cls, value: str | None) -> str | None:
        if value is not None:
            trimmed = value.strip()
            if not trimmed:
                raise ValueError("Имя клиента не может быть пустым")
            return trimmed
        return value

    @field_validator("phone")
    @classmethod
    def validate_phone(cls, value: str | None) -> str | None:
        return normalize_optional_phone(value)


class ClientResponse(BaseModel):
    id: int
    name: str
    phone: str | None
    notes: str | None
    telegram_user_id: int | None = None
    telegram_username: str | None = None
    visits_count: int = 0
    total_earned: int = 0
    created_at: datetime
    updated_at: datetime

    model_config = ConfigDict(from_attributes=True)


class ClientListResponse(BaseModel):
    items: list[ClientResponse]
    total: int
    limit: int
    offset: int
