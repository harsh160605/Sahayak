from __future__ import annotations

from fastapi import APIRouter
from app.schemas.timetable import SolveRequest
from app.services.data_loader import scope_solve_request
from app.services.input_validator import get_valid_teaching_slot_indices, validate_pre_solve_inputs
from app.services.session_expander import expand_sessions

router = APIRouter(tags=["Diagnostics"])


@router.post("/diagnostics")
def diagnostics_endpoint(request: SolveRequest):
    scoped = scope_solve_request(request)
    sessions = expand_sessions(scoped)
    report = validate_pre_solve_inputs(scoped, sessions)
    valid_slots = get_valid_teaching_slot_indices(scoped.timeSlots)
    return {
        "generationMode": scoped.generationMode,
        "selectedYear": scoped.selectedYear,
        "divisionsInScope": len(scoped.divisions),
        "batchesInScope": len(scoped.batches),
        "totalSessionsExpanded": len(sessions),
        "theorySessions": sum(1 for s in sessions if s.sessionType == "THEORY"),
        "practicalSessions": sum(1 for s in sessions if s.sessionType == "PRACTICAL"),
        "teachingPeriodsPerDay": len(valid_slots),
        "weeklyTeachingSlots": len(valid_slots) * len(scoped.workingDays),
        "externalLockedReservations": len(scoped.lockedExternalEntries),
        "preSolveValidation": report.model_dump(),
    }
