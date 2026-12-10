from __future__ import annotations

from collections import defaultdict
from typing import Dict, List, Set, Tuple

from app.schemas.timetable import (
    DivisionConfig,
    FacultyConfig,
    GenerationMode,
    RoomConfig,
    RoomType,
    SessionInstance,
    SessionType,
    SolveRequest,
    TimetableEntryPayload,
    TimeSlotConfig,
    ValidateRequest,
    ValidationIssue,
    ValidationReport,
    ValidationSummary,
)


def slot_key(day: str, slot_index: int) -> str:
    return f"{day.strip()}:{slot_index}"


def get_valid_teaching_slot_indices(time_slots: List[TimeSlotConfig]) -> Set[int]:
    return {
        ts.slotIndex
        for ts in time_slots
        if not ts.isBreak and not ts.isLunchBreak and not ts.isNonTeaching
    }


def is_valid_contiguous_block(
    start_slot: int,
    duration: int,
    valid_indices: Set[int],
) -> bool:
    for offset in range(duration):
        if (start_slot + offset) not in valid_indices:
            return False
    return True


def validate_pre_solve_inputs(
    request: SolveRequest,
    sessions: List[SessionInstance],
) -> ValidationReport:
    """
    Verifies whether expanded sessions have feasible resource domains before launching CP-SAT,
    producing actionable diagnostics if faculty, labs, classrooms, or slots are missing/overloaded.
    """
    issues: List[ValidationIssue] = []
    summary = ValidationSummary()
    valid_slots = get_valid_teaching_slot_indices(request.timeSlots)
    fac_map = {f.id: f for f in request.faculty}
    room_map = {r.id: r for r in request.rooms}
    days_count = len(request.workingDays)

    if days_count == 0 or len(valid_slots) == 0:
        issues.append(
            ValidationIssue(
                code="NO_TEACHING_SLOTS",
                severity="HARD",
                message="No working days or valid teaching time slots configured.",
            )
        )
        return ValidationReport(valid=False, hardConflicts=len(issues), issues=issues, validationSummary=summary)

    # Track total required periods per division and per faculty
    div_required_theory_slots: Dict[str, int] = defaultdict(int)
    div_batches: Dict[str, Set[str]] = defaultdict(set)
    fac_possible_slots: Dict[str, Set[Tuple[str, int]]] = defaultdict(set)
    locked_external_keys: Set[str] = set()

    for ext in request.lockedExternalEntries:
        for offset in range(ext.durationSlots):
            locked_external_keys.add(f"F:{ext.facultyId}:{ext.day}:{ext.startSlot + offset}")
            locked_external_keys.add(f"R:{ext.roomId}:{ext.day}:{ext.startSlot + offset}")

    for s in sessions:
        if not s.eligibleFacultyIds:
            summary.eligibilityViolations += 1
            issues.append(
                ValidationIssue(
                    code="NO_ELIGIBLE_FACULTY",
                    severity="HARD",
                    message=f"Subject {s.subjectCode} ({s.divisionName}{f' - {s.batchName}' if s.batchName else ''}) has no eligible faculty assigned.",
                    details={"sessionId": s.sessionId, "subjectId": s.subjectId, "divisionId": s.divisionId},
                )
            )

        if not s.eligibleRoomIds:
            summary.roomSuitabilityViolations += 1
            issues.append(
                ValidationIssue(
                    code="NO_COMPATIBLE_ROOM",
                    severity="HARD",
                    message=f"No {s.requiredRoomType.value} with capacity >= {s.groupSize} available for {s.subjectCode} ({s.divisionName}{f' - {s.batchName}' if s.batchName else ''}).",
                    details={"sessionId": s.sessionId, "requiredRoomType": s.requiredRoomType.value, "groupSize": s.groupSize},
                )
            )

        valid_starts = [
            ts.slotIndex
            for ts in request.timeSlots
            if is_valid_contiguous_block(ts.slotIndex, s.durationSlots, valid_slots)
        ]
        if not valid_starts:
            summary.breakViolations += 1
            issues.append(
                ValidationIssue(
                    code="NO_CONTIGUOUS_BLOCK",
                    severity="HARD",
                    message=f"No contiguous {s.durationSlots}-period teaching block fits without crossing breaks for {s.subjectCode}.",
                    details={"sessionId": s.sessionId, "durationSlots": s.durationSlots},
                )
            )

        # Verify LOCKED session validity against current constraints
        if s.lockState == "LOCKED" and s.pinnedDay and s.pinnedStartSlot is not None and s.pinnedFacultyId and s.pinnedRoomId:
            pin_fac = fac_map.get(s.pinnedFacultyId)
            pin_room = room_map.get(s.pinnedRoomId)
            if not is_valid_contiguous_block(s.pinnedStartSlot, s.durationSlots, valid_slots):
                summary.breakViolations += 1
                issues.append(
                    ValidationIssue(
                        code="LOCKED_SESSION_INVALID_SLOT",
                        severity="HARD",
                        message=f"Locked session {s.sessionId} spans a break/non-teaching slot ({s.pinnedDay} slot {s.pinnedStartSlot}). Release lock to regenerate.",
                        details={"sessionId": s.sessionId},
                    )
                )
            if pin_fac:
                for off in range(s.durationSlots):
                    k = slot_key(s.pinnedDay, s.pinnedStartSlot + off)
                    if k in pin_fac.unavailableSlots or f"F:{pin_fac.id}:{s.pinnedDay}:{s.pinnedStartSlot + off}" in locked_external_keys:
                        summary.unavailabilityViolations += 1
                        issues.append(
                            ValidationIssue(
                                code="LOCKED_FACULTY_UNAVAILABLE",
                                severity="HARD",
                                message=f"Locked session {s.sessionId} keeps {pin_fac.name} at {k}, but faculty is unavailable or externally booked. Mark as flexible to regenerate.",
                                details={"sessionId": s.sessionId, "facultyId": pin_fac.id},
                            )
                        )
            if pin_room:
                for off in range(s.durationSlots):
                    k = slot_key(s.pinnedDay, s.pinnedStartSlot + off)
                    if k in pin_room.unavailableSlots or f"R:{pin_room.id}:{s.pinnedDay}:{s.pinnedStartSlot + off}" in locked_external_keys:
                        summary.unavailabilityViolations += 1
                        issues.append(
                            ValidationIssue(
                                code="LOCKED_ROOM_UNAVAILABLE",
                                severity="HARD",
                                message=f"Locked session {s.sessionId} uses room {pin_room.name} at {k}, which is unavailable.",
                                details={"sessionId": s.sessionId, "roomId": pin_room.id},
                            )
                        )

        if s.sessionType == SessionType.THEORY:
            div_required_theory_slots[s.divisionId] += s.durationSlots
        elif s.batchId:
            div_batches[s.divisionId].add(s.batchId)

        for fid in s.eligibleFacultyIds:
            fac = fac_map.get(fid)
            if not fac:
                continue
            for d in request.workingDays:
                for sl in valid_slots:
                    if slot_key(d, sl) not in fac.unavailableSlots and f"F:{fid}:{d}:{sl}" not in locked_external_keys:
                        fac_possible_slots[fid].add((d, sl))

    # Check if a single preassigned faculty's required load exceeds their maxWeeklyPeriods or available slots
    forced_fac_load: Dict[str, int] = defaultdict(int)
    for req in request.requirements:
        if req.preassignedTheoryFacultyId and req.theorySessionsPerWeek > 0:
            forced_fac_load[req.preassignedTheoryFacultyId] += req.theorySessionsPerWeek * req.theoryDurationSlots
        for _, fid in req.preassignedBatchFacultyMap.items():
            forced_fac_load[fid] += req.practicalSessionsPerWeek * req.practicalDurationSlots

    for fid, load in forced_fac_load.items():
        fac = fac_map.get(fid)
        if fac and load > fac.maxWeeklyPeriods:
            summary.workloadViolations += 1
            issues.append(
                ValidationIssue(
                    code="FACULTY_WORKLOAD_EXCEEDED",
                    severity="HARD",
                    message=f"Preassigned load for {fac.name} ({load} periods) exceeds max weekly workload ({fac.maxWeeklyPeriods}).",
                    details={"facultyId": fid, "required": load, "maxWeeklyPeriods": fac.maxWeeklyPeriods},
                )
            )
        if fac and load > len(fac_possible_slots[fid]):
            summary.unavailabilityViolations += 1
            issues.append(
                ValidationIssue(
                    code="FACULTY_AVAILABILITY_SHORTFALL",
                    severity="HARD",
                    message=f"{fac.name} requires {load} periods but only has {len(fac_possible_slots[fid])} available slots.",
                    details={"facultyId": fid, "required": load, "available": len(fac_possible_slots[fid])},
                )
            )

    # Check minimum weekly teaching capacity per division
    total_teaching_slots_week = len(valid_slots) * days_count
    for div_id, th_slots in div_required_theory_slots.items():
        if th_slots > total_teaching_slots_week:
            summary.divisionConflicts += 1
            issues.append(
                ValidationIssue(
                    code="DIVISION_CAPACITY_EXCEEDED",
                    severity="HARD",
                    message=f"Division {div_id} requires {th_slots} theory periods, exceeding weekly college teaching periods ({total_teaching_slots_week}).",
                    details={"divisionId": div_id},
                )
            )

    hard_count = len([i for i in issues if i.severity == "HARD"])
    return ValidationReport(
        valid=hard_count == 0,
        hardConflicts=hard_count,
        issues=issues,
        warnings=[i for i in issues if i.severity == "WARNING"],
        validationSummary=summary,
    )


def validate_generated_timetable(request: ValidateRequest) -> ValidationReport:
    """
    Independent post-solve hard-constraint validator (Section 12).
    Verifies every scheduled entry against all structural, overlap, eligibility, room, break,
    unavailability, requirement count, and faculty workload constraints.
    """
    issues: List[ValidationIssue] = []
    summary = ValidationSummary()

    valid_slots = get_valid_teaching_slot_indices(request.timeSlots)
    working_days = set(request.workingDays)
    div_map: Dict[str, DivisionConfig] = {d.id: d for d in request.divisions}
    batch_map = {b.id: b for b in request.batches}
    fac_map: Dict[str, FacultyConfig] = {f.id: f for f in request.faculty}
    room_map: Dict[str, RoomConfig] = {r.id: r for r in request.rooms}

    # Build expected session counts per (divisionId, subjectId, sessionType, batchId)
    expected_counts: Dict[Tuple[str, str, SessionType, str | None], int] = {}
    req_lookup: Dict[Tuple[str, str], any] = {}
    for req in request.requirements:
        req_lookup[(req.divisionId, req.subjectId)] = req
        if req.theorySessionsPerWeek > 0:
            expected_counts[(req.divisionId, req.subjectId, SessionType.THEORY, None)] = req.theorySessionsPerWeek
        if req.practicalSessionsPerWeek > 0:
            batch_ids = req.practicalBatchIds or [b.id for b in request.batches if b.divisionId == req.divisionId]
            for bid in batch_ids:
                expected_counts[(req.divisionId, req.subjectId, SessionType.PRACTICAL, bid)] = req.practicalSessionsPerWeek

    actual_counts: Dict[Tuple[str, str, SessionType, str | None], int] = defaultdict(int)
    fac_occ: Dict[Tuple[str, str, int], List[TimetableEntryPayload]] = defaultdict(list)
    room_occ: Dict[Tuple[str, str, int], List[TimetableEntryPayload]] = defaultdict(list)
    div_theory_occ: Dict[Tuple[str, str, int], List[TimetableEntryPayload]] = defaultdict(list)
    div_batch_occ: Dict[Tuple[str, str, str, int], List[TimetableEntryPayload]] = defaultdict(list)
    fac_weekly_periods: Dict[str, int] = defaultdict(int)

    # Reserve locked external entries first (e.g. previously published other years)
    for ext in request.lockedExternalEntries:
        for off in range(ext.durationSlots):
            sl = ext.startSlot + off
            fac_occ[(ext.facultyId, ext.day, sl)].append(ext)
            room_occ[(ext.roomId, ext.day, sl)].append(ext)
            fac_weekly_periods[ext.facultyId] += 1

    for entry in request.entries:
        # 1. Working days & contiguous valid teaching slots / no crossing breaks
        if entry.day not in working_days:
            summary.breakViolations += 1
            issues.append(
                ValidationIssue(
                    code="INVALID_WORKING_DAY",
                    severity="HARD",
                    message=f"Entry {entry.subjectId} scheduled on non-working day {entry.day}.",
                )
            )
        if not is_valid_contiguous_block(entry.startSlot, entry.durationSlots, valid_slots):
            summary.breakViolations += 1
            issues.append(
                ValidationIssue(
                    code="BREAK_OR_NON_TEACHING_VIOLATION",
                    severity="HARD",
                    message=f"Entry {entry.subjectCode or entry.subjectId} ({entry.day} slot {entry.startSlot}, dur {entry.durationSlots}) spans a break or non-teaching period.",
                )
            )

        # 2. Duration check against requirement
        req = req_lookup.get((entry.divisionId, entry.subjectId))
        if req:
            expected_dur = req.theoryDurationSlots if entry.sessionType == SessionType.THEORY else req.practicalDurationSlots
            if entry.durationSlots != expected_dur:
                summary.durationViolations += 1
                issues.append(
                    ValidationIssue(
                        code="DURATION_MISMATCH",
                        severity="HARD",
                        message=f"Session duration mismatch for {entry.subjectCode or entry.subjectId}: expected {expected_dur}, got {entry.durationSlots}.",
                    )
                )

            # 3. Faculty eligibility
            eligible_fac = set(req.eligibleFacultyIds)
            if not eligible_fac:
                eligible_fac = {f.id for f in request.faculty if entry.subjectId in f.eligibleSubjectIds}
            if eligible_fac and entry.facultyId not in eligible_fac:
                summary.eligibilityViolations += 1
                issues.append(
                    ValidationIssue(
                        code="FACULTY_INELIGIBLE",
                        severity="HARD",
                        message=f"Faculty {entry.facultyName or entry.facultyId} is not eligible for subject {entry.subjectCode or entry.subjectId}.",
                    )
                )

        # 4. Room suitability & capacity
        room = room_map.get(entry.roomId)
        div = div_map.get(entry.divisionId)
        batch = batch_map.get(entry.batchId) if entry.batchId else None
        group_size = batch.studentCount if batch else (div.studentCount if div else 0)
        if not room:
            summary.roomSuitabilityViolations += 1
            issues.append(
                ValidationIssue(
                    code="ROOM_NOT_FOUND",
                    severity="HARD",
                    message=f"Assigned room {entry.roomId} does not exist.",
                )
            )
        else:
            if entry.sessionType == SessionType.PRACTICAL and room.roomType != RoomType.LABORATORY:
                summary.roomSuitabilityViolations += 1
                issues.append(
                    ValidationIssue(
                        code="ROOM_TYPE_MISMATCH",
                        severity="HARD",
                        message=f"Practical {entry.subjectCode or entry.subjectId} assigned to non-laboratory room {room.name}.",
                    )
                )
            if entry.sessionType == SessionType.THEORY and room.roomType == RoomType.LABORATORY:
                summary.roomSuitabilityViolations += 1
                issues.append(
                    ValidationIssue(
                        code="THEORY_IN_LAB",
                        severity="HARD",
                        message=f"Theory lecture {entry.subjectCode or entry.subjectId} assigned to laboratory {room.name}.",
                    )
                )
            if room.capacity < group_size:
                summary.roomSuitabilityViolations += 1
                issues.append(
                    ValidationIssue(
                        code="ROOM_CAPACITY_EXCEEDED",
                        severity="HARD",
                        message=f"Room {room.name} (cap {room.capacity}) is too small for group size {group_size}.",
                    )
                )

        # 5. Unavailability checks & slot occupancy registration
        fac = fac_map.get(entry.facultyId)
        for off in range(entry.durationSlots):
            sl = entry.startSlot + off
            k = slot_key(entry.day, sl)
            if fac and k in fac.unavailableSlots:
                summary.unavailabilityViolations += 1
                issues.append(
                    ValidationIssue(
                        code="FACULTY_UNAVAILABLE",
                        severity="HARD",
                        message=f"{fac.name} scheduled during unavailable slot {k}.",
                    )
                )
            if room and k in room.unavailableSlots:
                summary.unavailabilityViolations += 1
                issues.append(
                    ValidationIssue(
                        code="ROOM_UNAVAILABLE",
                        severity="HARD",
                        message=f"Room {room.name} scheduled during unavailable slot {k}.",
                    )
                )

            fac_occ[(entry.facultyId, entry.day, sl)].append(entry)
            room_occ[(entry.roomId, entry.day, sl)].append(entry)
            if entry.sessionType == SessionType.THEORY:
                div_theory_occ[(entry.divisionId, entry.day, sl)].append(entry)
            else:
                div_batch_occ[(entry.divisionId, entry.batchId or "__ALL__", entry.day, sl)].append(entry)

        fac_weekly_periods[entry.facultyId] += entry.durationSlots
        actual_counts[(entry.divisionId, entry.subjectId, entry.sessionType, entry.batchId)] += 1

    # 6. Overlap checks
    for (fid, day, sl), occ in fac_occ.items():
        if len(occ) > 1:
            summary.facultyConflicts += 1
            issues.append(
                ValidationIssue(
                    code="FACULTY_DOUBLE_BOOKED",
                    severity="HARD",
                    message=f"Faculty {fid} has {len(occ)} overlapping sessions on {day} slot {sl}.",
                )
            )

    for (rid, day, sl), occ in room_occ.items():
        if len(occ) > 1:
            summary.roomConflicts += 1
            issues.append(
                ValidationIssue(
                    code="ROOM_DOUBLE_BOOKED",
                    severity="HARD",
                    message=f"Room {rid} has {len(occ)} overlapping sessions on {day} slot {sl}.",
                )
            )

    for (div_id, day, sl), occ in div_theory_occ.items():
        if len(occ) > 1:
            summary.divisionConflicts += 1
            issues.append(
                ValidationIssue(
                    code="DIVISION_THEORY_OVERLAP",
                    severity="HARD",
                    message=f"Division {div_id} has {len(occ)} overlapping theory sessions on {day} slot {sl}.",
                )
            )

    for (div_id, batch_id, day, sl), occ in div_batch_occ.items():
        if len(occ) > 1:
            summary.batchConflicts += 1
            issues.append(
                ValidationIssue(
                    code="BATCH_PRACTICAL_OVERLAP",
                    severity="HARD",
                    message=f"Batch {batch_id} of division {div_id} has {len(occ)} overlapping practicals on {day} slot {sl}.",
                )
            )
        if div_theory_occ.get((div_id, day, sl)):
            summary.theoryPracticalGroupConflicts += 1
            issues.append(
                ValidationIssue(
                    code="THEORY_PRACTICAL_GROUP_OVERLAP",
                    severity="HARD",
                    message=f"Division {div_id} theory overlaps with batch {batch_id} practical on {day} slot {sl}.",
                )
            )

    # 7. Weekly requirement fulfillment check
    for key, exp_count in expected_counts.items():
        got = actual_counts.get(key, 0)
        if got != exp_count:
            summary.requirementViolations += 1
            issues.append(
                ValidationIssue(
                    code="WEEKLY_REQUIREMENT_MISMATCH",
                    severity="HARD",
                    message=f"Requirement mismatch for {key}: expected {exp_count} weekly session(s), scheduled {got}.",
                )
            )

    # 8. Faculty max workload check
    for fid, total in fac_weekly_periods.items():
        fac = fac_map.get(fid)
        if fac and total > fac.maxWeeklyPeriods:
            summary.workloadViolations += 1
            issues.append(
                ValidationIssue(
                    code="FACULTY_MAX_WORKLOAD_EXCEEDED",
                    severity="HARD",
                    message=f"{fac.name} assigned {total} weekly periods, exceeding maximum {fac.maxWeeklyPeriods}.",
                )
            )

    hard_count = len([i for i in issues if i.severity == "HARD"])
    return ValidationReport(
        valid=hard_count == 0,
        hardConflicts=hard_count,
        issues=issues,
        warnings=[i for i in issues if i.severity == "WARNING"],
        validationSummary=summary,
    )
