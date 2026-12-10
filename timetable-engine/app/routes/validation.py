from __future__ import annotations

from fastapi import APIRouter
from app.schemas.timetable import SolveRequest, ValidateRequest, ValidationReport
from app.services.data_loader import scope_solve_request
from app.services.input_validator import validate_generated_timetable, validate_pre_solve_inputs
from app.services.session_expander import expand_sessions

router = APIRouter(tags=["Validation"])


@router.post("/validate-inputs", response_model=ValidationReport)
def validate_inputs_endpoint(request: SolveRequest) -> ValidationReport:
    scoped = scope_solve_request(request)
    sessions = expand_sessions(scoped)
    return validate_pre_solve_inputs(scoped, sessions)


@router.post("/validate", response_model=ValidationReport)
def validate_timetable_endpoint(request: ValidateRequest) -> ValidationReport:
    return validate_generated_timetable(request)
