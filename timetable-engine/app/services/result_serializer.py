from __future__ import annotations

from typing import List
from app.schemas.timetable import (
    SolveResponse,
    SolverMetrics,
    SolverOutcomeStatus,
    TimetableEntryPayload,
    ValidationReport,
)


def serialize_solve_response(
    status: SolverOutcomeStatus,
    entries: List[TimetableEntryPayload],
    unscheduled_ids: List[str],
    diagnostics: List[str],
    validation_report: ValidationReport,
    metrics: SolverMetrics,
) -> SolveResponse:
    is_valid_success = (
        status in (SolverOutcomeStatus.OPTIMAL, SolverOutcomeStatus.FEASIBLE)
        and validation_report.valid
        and len(unscheduled_ids) == 0
    )
    return SolveResponse(
        success=is_valid_success,
        solverStatus=status,
        entries=entries,
        unscheduledSessionIds=unscheduled_ids,
        diagnostics=diagnostics,
        validationReport=validation_report,
        metrics=metrics,
    )
