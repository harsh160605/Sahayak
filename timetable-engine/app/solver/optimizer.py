from __future__ import annotations

import time
from dataclasses import dataclass
from typing import Dict, List, Optional
from ortools.sat.python import cp_model

from app.schemas.timetable import SessionInstance, SolverOutcomeStatus
from app.solver.variables import SolverContext


@dataclass
class RawSolvedAssignment:
    session: SessionInstance
    faculty_id: str
    room_id: str
    day: str
    start_slot: int


@dataclass
class OptimizerResult:
    status: SolverOutcomeStatus
    assignments: List[RawSolvedAssignment]
    execution_time_ms: float
    objective_score: Optional[float]
    best_bound: Optional[float]
    penalty_breakdown: Dict[str, float]


def run_cp_sat_optimizer(
    ctx: SolverContext,
    breakdown_exprs: Dict[str, cp_model.LinearExpr],
) -> OptimizerResult:
    solver = cp_model.CpSolver()
    solver.parameters.max_time_in_seconds = float(ctx.request.solverSettings.timeLimitSeconds)
    solver.parameters.num_search_workers = int(ctx.request.solverSettings.numWorkers)

    t0 = time.perf_counter()
    raw_status = solver.Solve(ctx.model)
    elapsed_ms = round((time.perf_counter() - t0) * 1000.0, 2)

    status_map = {
        cp_model.OPTIMAL: SolverOutcomeStatus.OPTIMAL,
        cp_model.FEASIBLE: SolverOutcomeStatus.FEASIBLE,
        cp_model.INFEASIBLE: SolverOutcomeStatus.INFEASIBLE,
        cp_model.UNKNOWN: SolverOutcomeStatus.UNKNOWN,
        cp_model.MODEL_INVALID: SolverOutcomeStatus.INVALID_INPUT,
    }
    outcome = status_map.get(raw_status, SolverOutcomeStatus.UNKNOWN)

    assignments: List[RawSolvedAssignment] = []
    penalty_breakdown: Dict[str, float] = {}
    objective_val: Optional[float] = None
    best_bound: Optional[float] = None

    if outcome in (SolverOutcomeStatus.OPTIMAL, SolverOutcomeStatus.FEASIBLE):
        for cand in ctx.candidates:
            if solver.BooleanValue(cand.var):
                assignments.append(
                    RawSolvedAssignment(
                        session=cand.session,
                        faculty_id=cand.faculty_id,
                        room_id=cand.room_id,
                        day=cand.day,
                        start_slot=cand.start_slot,
                    )
                )
        objective_val = float(solver.ObjectiveValue()) if breakdown_exprs else 0.0
        best_bound = float(solver.BestObjectiveBound()) if breakdown_exprs else 0.0
        for name, expr in breakdown_exprs.items():
            penalty_breakdown[name] = float(solver.Value(expr))

    return OptimizerResult(
        status=outcome,
        assignments=assignments,
        execution_time_ms=elapsed_ms,
        objective_score=objective_val,
        best_bound=best_bound,
        penalty_breakdown=penalty_breakdown,
    )
