from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_current_user
from app.core.database import get_db
from app.models.booking_request import BookingRequestStatus
from app.schemas.master_booking import (
    ApproveBookingRequest,
    ApproveBookingRequestResponse,
    MasterBookingRequestResponse,
    RejectBookingRequest,
)
from app.services.appointments import NeedsConfirmationError
from app.services.master_booking import (
    MasterBookingConflictError,
    MasterBookingNotFoundError,
    approve_booking_request,
    list_booking_requests,
    reject_booking_request,
)

router = APIRouter(dependencies=[Depends(get_current_user)])

DbSession = Annotated[AsyncSession, Depends(get_db)]


@router.get("", response_model=list[MasterBookingRequestResponse])
async def get_booking_requests(
    db: DbSession,
    status_filter: Annotated[BookingRequestStatus | None, Query(alias="status")] = None,
):
    return await list_booking_requests(db, status=status_filter)


@router.post(
    "/{request_id}/approve",
    response_model=ApproveBookingRequestResponse,
)
async def approve_request_endpoint(
    request_id: int,
    payload: ApproveBookingRequest,
    db: DbSession,
):
    try:
        return await approve_booking_request(db, request_id, payload)
    except MasterBookingNotFoundError as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=str(exc),
        ) from None
    except NeedsConfirmationError as exc:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={
                "code": "needs_confirmation",
                "warnings": exc.warnings,
                "overlapping_ids": exc.overlapping_ids,
            },
        ) from None
    except MasterBookingConflictError as exc:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={"code": exc.code, "message": exc.message},
        ) from None
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=str(exc),
        ) from None


@router.post(
    "/{request_id}/reject",
    response_model=MasterBookingRequestResponse,
)
async def reject_request_endpoint(
    request_id: int,
    payload: RejectBookingRequest,
    db: DbSession,
):
    try:
        return await reject_booking_request(db, request_id, reason=payload.reason)
    except MasterBookingNotFoundError as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=str(exc),
        ) from None
    except MasterBookingConflictError as exc:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={"code": exc.code, "message": exc.message},
        ) from None
