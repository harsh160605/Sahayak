from __future__ import annotations

from typing import List
from ortools.sat.python import cp_model

from app.schemas.timetable import (
    SolveRequest,
    SolveResponse,
    SolverMetrics,
    SolverOutcomeStatus,
    ValidateRequest,
    ValidationReport,
)
from app.services.data_loader import scope_solve_request
from app.services.input_validator import (
    validate_generated_timetable,
    validate_pre_solve_inputs,
)
from app.services.result_serializer import serialize_solve_response
from app.services.session_expander import expand_sessions
from app.services.timetable_builder import build_timetable_entries
from app.solver.hard_constraints import apply_hard_constraints
from app.solver.optimizer import run_cp_sat_optimizer
from app.solver.soft_constraints import build_soft_objective
from app.solver.variables import create_decision_variables


def solve_timetable(raw_request: SolveRequest) -> SolveResponse:
    """
    End-to-end CP-SAT timetable orchestration pipeline:
    1. Scope year-wise vs department-wide + preserve external locked reservations.
    2. Expand SubjectRequirements into individual theory & per-batch practical sessions.
    3. Run pre-solve input feasibility checks.
    4. Construct CP-SAT variables, 20 hard constraints, and weighted soft constraints.
    5. Solve with OR-Tools CpSolver.
    6. Independently validate the resulting timetable before returning.
    """
    request = scope_solve_request(raw_request)
    sessions = expand_sessions(request)
    pre_report = validate_pre_solve_inputs(request, sessions)

    if not pre_report.valid:
        return serialize_solve_response(
            status=SolverOutcomeStatus.INVALID_INPUT,
            entries=[],
            unscheduled_ids=[s.sessionId for s in sessions],
            diagnostics=[i.message for i in pre_report.issues],
            validation_report=pre_report,
            metrics=SolverMetrics(
                solverStatus=SolverOutcomeStatus.INVALID_INPUT,
                executionTimeMs=0.0,
                totalVariables=0,
                totalSessionsExpanded=len(sessions),
                scheduledSessions=0,
                unscheduledSessions=len(sessions),
            ),
        )

    model = cp_model.CpModel()
    ctx = create_decision_variables(model, request, sessions)
    domain_diags = apply_hard_constraints(ctx)

    if domain_diags:
        return serialize_solve_response(
            status=SolverOutcomeStatus.INFEASIBLE,
            entries=[],
            unscheduled_ids=[s.sessionId for s in ctx.empty_domain_sessions],
            diagnostics=domain_diags,
            validation_report=ValidationReport(valid=False, hardConflicts=len(domain_diags)),
            metrics=SolverMetrics(
                solverStatus=SolverOutcomeStatus.INFEASIBLE,
                executionTimeMs=0.0,
                totalVariables=len(ctx.candidates),
                totalSessionsExpanded=len(sessions),
                scheduledSessions=0,
                unscheduledSessions=len(sessions),
            ),
        )

    breakdown_exprs = build_soft_objective(ctx)
    opt_result = run_cp_sat_optimizer(ctx, breakdown_exprs)

    if opt_result.status not in (SolverOutcomeStatus.OPTIMAL, SolverOutcomeStatus.FEASIBLE):
        diag_msg = (
            "INFEASIBLE: Hard constraints could not be simultaneously satisfied. Review faculty availability, lab count, room capacity, or workload limits."
            if opt_result.status == SolverOutcomeStatus.INFEASIBLE
            else "UNKNOWN: Solver reached time limit without proving feasibility or infeasibility. Increase time limit or relax constraints."
        )
        return serialize_solve_response(
            status=opt_result.status,
            entries=[],
            unscheduled_ids=[s.sessionId for s in sessions],
            diagnostics=[diag_msg],
            validation_report=ValidationReport(valid=False, hardConflicts=1),
            metrics=SolverMetrics(
                solverStatus=opt_result.status,
                executionTimeMs=opt_result.execution_time_ms,
                objectiveScore=opt_result.objective_score,
                bestBound=opt_result.best_bound,
                totalVariables=len(ctx.candidates),
                totalSessionsExpanded=len(sessions),
                scheduledSessions=0,
                unscheduledSessions=len(sessions),
            ),
        )

    entries = build_timetable_entries(request, opt_result.assignments)
    scheduled_ids = {e.sessionId for e in entries if e.sessionId}
    unscheduled_ids = [s.sessionId for s in sessions if s.sessionId not in scheduled_ids]

    # Independent post-solve validation
    post_report = validate_generated_timetable(
        ValidateRequest(
            workingDays=request.workingDays,
            timeSlots=request.timeSlots,
            divisions=request.divisions,
            batches=request.batches,
            requirements=request.requirements,
            faculty=request.faculty,
            rooms=request.rooms,
            entries=entries,
            lockedExternalEntries=request.lockedExternalEntries,
        )
    )

    diagnostics: List[str] = [i.message for i in post_report.issues]
    return serialize_solve_response(
        status=opt_result.status,
        entries=entries,
        unscheduled_ids=unscheduled_ids,
        diagnostics=diagnostics,
        validation_report=post_report,
        metrics=SolverMetrics(
            solverStatus=opt_result.status,
            executionTimeMs=opt_result.execution_time_ms,
            objectiveScore=opt_result.objective_score,
            best_bound=opt_result.best_bound,
            totalVariables=len(ctx.candidates),
            totalSessionsExpanded=len(sessions),
            scheduledSessions=len(entries),
            unscheduledSessions=len(unscheduled_ids),
            softPenaltyBreakdown=opt_result.penalty_breakdown,
        ),
    )
