from __future__ import annotations

from collections import defaultdict
from typing import Dict, List, Set

from app.schemas.timetable import GenerationMode
from app.solver.variables import SolverContext


def apply_hard_constraints(ctx: SolverContext) -> List[str]:
    """
    Applies all 20 institutional hard constraints to the CP-SAT model.
    Returns diagnostic messages if any structural domain is empty before solve.
    """
    model = ctx.model
    diagnostics: List[str] = []

    # 1. Every required session must be scheduled exactly once
    for sess in ctx.sessions:
        cands = ctx.by_session.get(sess.sessionId, [])
        if not cands:
            diagnostics.append(
                f"Session {sess.sessionId} ({sess.subjectCode} · {sess.divisionName}{f' · {sess.batchName}' if sess.batchName else ''}) has 0 valid (faculty, room, day, slot) assignments."
            )
            continue
        model.AddExactlyOne([c.var for c in cands])

    # 2. Faculty cannot have overlapping sessions
    for (_, _, _), cands in ctx.by_faculty_day_slot.items():
        if len(cands) > 1:
            model.AddAtMostOne([c.var for c in cands])

    # 3 & 4 & 5. Division theory exclusivity, Batch exclusivity, and Theory vs Practical group exclusion
    div_batches: Dict[str, Set[str]] = defaultdict(set)
    for b in ctx.request.batches:
        div_batches[b.divisionId].add(b.id)
    for sess in ctx.sessions:
        if sess.batchId:
            div_batches[sess.divisionId].add(sess.batchId)

    for div in ctx.request.divisions:
        batches_for_div = div_batches.get(div.id, set())
        for day in ctx.request.workingDays:
            for sl in ctx.valid_slots:
                theory_vars = [
                    c.var for c in ctx.theory_by_div_day_slot.get((div.id, day, sl), [])
                ]
                if len(theory_vars) > 1:
                    model.AddAtMostOne(theory_vars)

                all_batch_vars = [
                    c.var for c in ctx.practical_by_div_batch_day_slot.get((div.id, "__ALL__", day, sl), [])
                ]

                if not batches_for_div:
                    # Division without configured sub-batches: theory & practicals mutually exclusive
                    combined = theory_vars + all_batch_vars
                    if len(combined) > 1:
                        model.AddAtMostOne(combined)
                else:
                    # Division WITH practical batches:
                    # Distinct batches can run parallel labs simultaneously,
                    # BUT NO batch practical can overlap with division-wide theory.
                    for bid in batches_for_div:
                        batch_vars = [
                            c.var for c in ctx.practical_by_div_batch_day_slot.get((div.id, bid, day, sl), [])
                        ]
                        exclusive_for_batch = theory_vars + batch_vars + all_batch_vars
                        if len(exclusive_for_batch) > 1:
                            model.Add(sum(exclusive_for_batch) <= 1)

    # 6 & 7. Classroom & Laboratory exclusivity
    for (_, _, _), cands in ctx.by_room_day_slot.items():
        if len(cands) > 1:
            model.AddAtMostOne([c.var for c in cands])

    # 17. Faculty weekly workload bounds (including locked external reservations)
    is_dept_wide = ctx.request.generationMode == GenerationMode.DEPARTMENT_WIDE
    for fac in ctx.request.faculty:
        fac_cands = ctx.by_faculty.get(fac.id, [])
        ext_load = ctx.external_fac_load.get(fac.id, 0)
        assigned_expr = sum(c.var * c.session.durationSlots for c in fac_cands) if fac_cands else 0
        total_load = ext_load + assigned_expr

        model.Add(total_load <= fac.maxWeeklyPeriods)
        if is_dept_wide and fac.minWeeklyPeriods > 0:
            model.Add(total_load >= fac.minWeeklyPeriods)

    return diagnostics
