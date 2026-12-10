from __future__ import annotations

from typing import Dict, List
from ortools.sat.python import cp_model

from app.schemas.timetable import AssignmentLockState
from app.services.input_validator import slot_key
from app.solver.variables import SolverContext


def build_soft_objective(ctx: SolverContext) -> Dict[str, cp_model.LinearExpr]:
    """
    Constructs weighted soft-constraint objective terms and minimizes total penalty.
    Never relaxes any hard constraint.
    """
    model = ctx.model
    weights = ctx.request.softWeights
    fac_map = {f.id: f for f in ctx.request.faculty}
    div_map = {d.id: d for d in ctx.request.divisions}
    batch_map = {b.id: b for b in ctx.request.batches}

    penalty_terms: List[cp_model.LinearExpr] = []
    breakdown_exprs: Dict[str, cp_model.LinearExpr] = {}

    # 1. Spread same subject theory lectures across different days
    if weights.spreadSubjectAcrossDays > 0:
        day_terms: List[cp_model.LinearExpr] = []
        for (_, _, _), cands in ctx.by_div_subj_day_theory.items():
            if len(cands) > 1:
                excess = model.NewIntVar(0, len(cands), "")
                model.Add(excess >= sum(c.var for c in cands) - 1)
                day_terms.append(excess)
        if day_terms:
            expr = sum(day_terms) * weights.spreadSubjectAcrossDays
            penalty_terms.append(expr)
            breakdown_exprs["spreadSubjectAcrossDays"] = expr

    # 2. Spread practical sessions for same batch across different days
    if weights.spreadPracticalsAcrossWeek > 0:
        prac_terms: List[cp_model.LinearExpr] = []
        for (_, _, _), cands in ctx.by_div_batch_day_prac.items():
            if len(cands) > 1:
                excess = model.NewIntVar(0, len(cands), "")
                model.Add(excess >= sum(c.var for c in cands) - 1)
                prac_terms.append(excess)
        if prac_terms:
            expr = sum(prac_terms) * weights.spreadPracticalsAcrossWeek
            penalty_terms.append(expr)
            breakdown_exprs["spreadPracticalsAcrossWeek"] = expr

    # 3. Respect faculty preferred slots (reward matching preferred slots)
    if weights.respectFacultyPreferences > 0:
        pref_miss_terms: List[cp_model.LinearExpr] = []
        for cand in ctx.candidates:
            fac = fac_map.get(cand.faculty_id)
            if fac and fac.preferredSlots:
                is_pref = all(slot_key(cand.day, sl) in fac.preferredSlots for sl in cand.occupied_slots)
                if not is_pref:
                    pref_miss_terms.append(cand.var)
        if pref_miss_terms:
            expr = sum(pref_miss_terms) * weights.respectFacultyPreferences
            penalty_terms.append(expr)
            breakdown_exprs["respectFacultyPreferences"] = expr

    # 4. Preserve PREFERRED assignments during optimization / partial regeneration
    if weights.preservePreferredAssignments > 0:
        pref_drift_terms: List[cp_model.LinearExpr] = []
        for sess in ctx.sessions:
            if sess.lockState == AssignmentLockState.PREFERRED and sess.preferredDay and sess.preferredStartSlot is not None:
                cands = ctx.by_session.get(sess.sessionId, [])
                kept = [
                    c.var
                    for c in cands
                    if c.day == sess.preferredDay
                    and c.start_slot == sess.preferredStartSlot
                    and (not sess.preferredFacultyId or c.faculty_id == sess.preferredFacultyId)
                    and (not sess.preferredRoomId or c.room_id == sess.preferredRoomId)
                ]
                if kept:
                    # Penalize 1 if none of the exact preferred assignments is selected
                    miss = model.NewBoolVar("")
                    model.Add(sum(kept) + miss == 1)
                    pref_drift_terms.append(miss)
        if pref_drift_terms:
            expr = sum(pref_drift_terms) * weights.preservePreferredAssignments
            penalty_terms.append(expr)
            breakdown_exprs["preservePreferredAssignments"] = expr

    # 5. Prefer designated division classrooms and batch laboratories
    if weights.preferDesignatedRooms > 0:
        room_miss_terms: List[cp_model.LinearExpr] = []
        for cand in ctx.candidates:
            div = div_map.get(cand.session.divisionId)
            batch = batch_map.get(cand.session.batchId) if cand.session.batchId else None
            designated = batch.designatedLabId if batch else (div.designatedRoomId if div else None)
            if designated and cand.room_id != designated:
                room_miss_terms.append(cand.var)
        if room_miss_terms:
            expr = sum(room_miss_terms) * weights.preferDesignatedRooms
            penalty_terms.append(expr)
            breakdown_exprs["preferDesignatedRooms"] = expr

    # 6. Balance weekly faculty workload (minimize max_load - min_load across active faculty)
    if weights.balanceFacultyWorkload > 0 and len(ctx.request.faculty) > 1:
        loads: List[cp_model.IntVar] = []
        for fac in ctx.request.faculty:
            fac_cands = ctx.by_faculty.get(fac.id, [])
            ext = ctx.external_fac_load.get(fac.id, 0)
            lv = model.NewIntVar(0, max(1, fac.maxWeeklyPeriods + ext), "")
            if fac_cands:
                model.Add(lv == ext + sum(c.var * c.session.durationSlots for c in fac_cands))
            else:
                model.Add(lv == ext)
            loads.append(lv)
        max_l = model.NewIntVar(0, 60, "")
        min_l = model.NewIntVar(0, 60, "")
        model.AddMaxEquality(max_l, loads)
        model.AddMinEquality(min_l, loads)
        spread_var = model.NewIntVar(0, 60, "")
        model.Add(spread_var == max_l - min_l)
        expr = spread_var * weights.balanceFacultyWorkload
        penalty_terms.append(expr)
        breakdown_exprs["balanceFacultyWorkload"] = expr

    # 7. Avoid excessive consecutive lectures for faculty
    if weights.avoidExcessiveConsecutiveLectures > 0 and len(ctx.valid_slots) >= 2:
        consec_terms: List[cp_model.LinearExpr] = []
        for fac in ctx.request.faculty:
            win = max(1, fac.maxConsecutivePeriods) + 1
            if len(ctx.valid_slots) < win:
                continue
            for day in ctx.request.workingDays:
                for idx in range(len(ctx.valid_slots) - win + 1):
                    window_slots = ctx.valid_slots[idx : idx + win]
                    # Check slots are numerically contiguous
                    if window_slots[-1] - window_slots[0] != win - 1:
                        continue
                    slot_vars = []
                    for sl in window_slots:
                        cands = ctx.by_faculty_day_slot.get((fac.id, day, sl), [])
                        if cands:
                            occ = model.NewBoolVar("")
                            model.Add(occ == sum(c.var for c in cands))
                            slot_vars.append(occ)
                    if len(slot_vars) >= win:
                        over = model.NewIntVar(0, win, "")
                        model.Add(over >= sum(slot_vars) - fac.maxConsecutivePeriods)
                        consec_terms.append(over)
        if consec_terms:
            expr = sum(consec_terms) * weights.avoidExcessiveConsecutiveLectures
            penalty_terms.append(expr)
            breakdown_exprs["avoidExcessiveConsecutiveLectures"] = expr

    # 8. Minimize student division free gaps between first and last occupied period of the day
    if weights.minimizeStudentGaps > 0 and len(ctx.valid_slots) >= 3:
        stu_gap_terms: List[cp_model.LinearExpr] = []
        for div in ctx.request.divisions:
            for day in ctx.request.workingDays:
                occ_vars: List[cp_model.BoolVar] = []
                for sl in ctx.valid_slots:
                    th = ctx.theory_by_div_day_slot.get((div.id, day, sl), [])
                    # Count any division activity in that slot (theory or any batch practical)
                    all_cands = ctx.by_div_day_slot.get((div.id, day, sl), [])
                    v = model.NewBoolVar("")
                    if not all_cands:
                        model.Add(v == 0)
                    elif th and len(th) == len(all_cands):
                        model.Add(v == sum(c.var for c in all_cands))
                    else:
                        model.AddMaxEquality(v, [c.var for c in all_cands])
                    occ_vars.append(v)

                n = len(occ_vars)
                for i in range(1, n - 1):
                    prefix = model.NewBoolVar("")
                    suffix = model.NewBoolVar("")
                    model.AddMaxEquality(prefix, occ_vars[: i + 1])
                    model.AddMaxEquality(suffix, occ_vars[i:])
                    gap = model.NewBoolVar("")
                    model.Add(gap >= prefix + suffix - 1 - occ_vars[i])
                    stu_gap_terms.append(gap)
        if stu_gap_terms:
            expr = sum(stu_gap_terms) * weights.minimizeStudentGaps
            penalty_terms.append(expr)
            breakdown_exprs["minimizeStudentGaps"] = expr

    # 9. Minimize faculty free gaps between first and last taught period of the day
    if weights.minimizeFacultyGaps > 0 and len(ctx.valid_slots) >= 3:
        fac_gap_terms: List[cp_model.LinearExpr] = []
        for fac in ctx.request.faculty:
            for day in ctx.request.workingDays:
                occ_vars = []
                for sl in ctx.valid_slots:
                    cands = ctx.by_faculty_day_slot.get((fac.id, day, sl), [])
                    v = model.NewBoolVar("")
                    if cands:
                        model.Add(v == sum(c.var for c in cands))
                    else:
                        model.Add(v == 0)
                    occ_vars.append(v)

                n = len(occ_vars)
                for i in range(1, n - 1):
                    prefix = model.NewBoolVar("")
                    suffix = model.NewBoolVar("")
                    model.AddMaxEquality(prefix, occ_vars[: i + 1])
                    model.AddMaxEquality(suffix, occ_vars[i:])
                    gap = model.NewBoolVar("")
                    model.Add(gap >= prefix + suffix - 1 - occ_vars[i])
                    fac_gap_terms.append(gap)
        if fac_gap_terms:
            expr = sum(fac_gap_terms) * weights.minimizeFacultyGaps
            penalty_terms.append(expr)
            breakdown_exprs["minimizeFacultyGaps"] = expr

    if penalty_terms:
        model.Minimize(sum(penalty_terms))

    return breakdown_exprs
