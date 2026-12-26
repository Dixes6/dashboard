import zoneinfo

from sqlalchemy import func, select, text
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.setting import Setting
from app.schemas.setting import ALLOWED_SLOT_STEPS, SettingUpdate


async def get_or_create_settings(db: AsyncSession) -> Setting:
    stmt = (
        pg_insert(Setting)
        .values(
            id=1,
            business_name="",
            timezone="Europe/Moscow",
            slot_step_minutes=15,
        )
        .on_conflict_do_nothing(index_elements=["id"])
    )
    await db.execute(stmt)
    await db.flush()

    result = await db.execute(select(Setting).where(Setting.id == 1))
    settings_obj = result.scalar_one()
    return settings_obj


async def update_settings(db: AsyncSession, data: SettingUpdate) -> Setting:
    settings_obj = await get_or_create_settings(db)

    if data.timezone is not None:
        try:
            zoneinfo.ZoneInfo(data.timezone)
        except Exception:
            raise ValueError(f"Недопустимый часовой пояс: '{data.timezone}'") from None

        from app.services.appointments import APPOINTMENT_LOCK_KEY

        await db.execute(select(func.pg_advisory_xact_lock(APPOINTMENT_LOCK_KEY)))
        settings_obj = (
            await db.execute(
                select(Setting).where(Setting.id == 1).execution_options(populate_existing=True)
            )
        ).scalar_one()
        old_timezone = settings_obj.timezone
        if data.timezone != old_timezone:
            for table_name in ("appointments", "booking_requests"):
                await db.execute(
                    text(
                        f"UPDATE {table_name} "
                        "SET starts_at = (starts_at AT TIME ZONE :old_tz) AT TIME ZONE :new_tz, "
                        "ends_at = (ends_at AT TIME ZONE :old_tz) AT TIME ZONE :new_tz"
                    ),
                    {"old_tz": old_timezone, "new_tz": data.timezone},
                )
            settings_obj.timezone = data.timezone

    if data.business_name is not None:
        settings_obj.business_name = data.business_name.strip()

    if data.slot_step_minutes is not None:
        if data.slot_step_minutes not in ALLOWED_SLOT_STEPS:
            allowed = ", ".join(map(str, sorted(ALLOWED_SLOT_STEPS)))
            raise ValueError(
                f"Недопустимый шаг слота ({data.slot_step_minutes}). Разрешены: {allowed}"
            )
        settings_obj.slot_step_minutes = data.slot_step_minutes

    if "master_telegram" in data.model_fields_set:
        settings_obj.master_telegram = data.master_telegram

    if "master_whatsapp" in data.model_fields_set:
        settings_obj.master_whatsapp = data.master_whatsapp

    if "master_max" in data.model_fields_set:
        settings_obj.master_max = data.master_max

    await db.commit()
    await db.refresh(settings_obj)
    return settings_obj
