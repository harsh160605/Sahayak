from __future__ import annotations

from fastapi import APIRouter
from app.schemas.timetable import PartialRegenerateRequest, SolveRequest, SolveResponse
from app.services.data_loader import apply_partial_regeneration_locks
from app.solver.model import solve_timetable

router = APIRouter(tags=["Generation"])


@router.post("/solve", response_model=SolveResponse)
def solve_endpoint(request: SolveRequest) -> SolveResponse:
    return solve_timetable(request)


@router.post("/regenerate", response_model=SolveResponse)
def regenerate_endpoint(request: PartialRegenerateRequest) -> SolveResponse:
    prepared = apply_partial_regeneration_locks(request)
    return solve_timetable(prepared)
