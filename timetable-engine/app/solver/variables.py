from __future__ import annotations

from collections import defaultdict
from dataclasses import dataclass, field
from typing import Dict, List, Set, Tuple
from ortools.sat.python import cp_model

from app.schemas.timetable import (
    AssignmentLockState,
    FacultyConfig,
    RoomConfig,
    SessionInstance,
    SessionType,
    SolveRequest,
)
from app.services.input_validator import (
    get_valid_teaching_slot_indices,
    is_valid_contiguous_block,
    slot_key,
)


@dataclass
class AssignmentCandidate:
    var: cp_model.IntVar
    session: SessionInstance
    faculty_id: str
    room_id: str
    day: str
    start_slot: int
    occupied_slots: Tuple[int, ...]


@dataclass
class SolverContext:
    model: cp_model.CpModel
    request: SolveRequest
    sessions: List[SessionInstance]
    valid_slots: List[int]
    candidates: List[AssignmentCandidate] = field(default_factory=list)
    by_session: Dict[str, List[AssignmentCandidate]] = field(default_factory=lambda: defaultdict(list))
    by_faculty_day_slot: Dict[Tuple[str, str, int], List[AssignmentCandidate]] = field(
        default_factory=lambda: defaultdict(list)
    )
    by_room_day_slot: Dict[Tuple[str, str, int], List[AssignmentCandidate]] = field(
        default_factory=lambda: defaultdict(list)
    )
    theory_by_div_day_slot: Dict[Tuple[str, str, int], List[AssignmentCandidate]] = field(
        default_factory=lambda: defaultdict(list)
    )
    practical_by_div_batch_day_slot: Dict[Tuple[str, str, str, int], List[AssignmentCandidate]] = field(
        default_factory=lambda: defaultdict(list)
    )
    by_div_day_slot: Dict[Tuple[str, str, int], List[AssignmentCandidate]] = field(
        default_factory=lambda: defaultdict(list)
    )
    by_faculty: Dict[str, List[AssignmentCandidate]] = field(default_factory=lambda: defaultdict(list))
    by_div_subj_day_theory: Dict[Tuple[str, str, str], List[AssignmentCandidate]] = field(
        default_factory=lambda: defaultdict(list)
    )
    by_div_batch_day_prac: Dict[Tuple[str, str, str], List[AssignmentCandidate]] = field(
        default_factory=lambda: defaultdict(list)
    )
    external_fac_load: Dict[str, int] = field(default_factory=lambda: defaultdict(int))
    empty_domain_sessions: List[SessionInstance] = field(default_factory=list)


def create_decision_variables(
    model: cp_model.CpModel,
    request: SolveRequest,
    sessions: List[SessionInstance],
) -> SolverContext:
    valid_slot_set = get_valid_teaching_slot_indices(request.timeSlots)
    valid_slots_sorted = sorted(valid_slot_set)

    fac_map: Dict[str, FacultyConfig] = {f.id: f for f in request.faculty}
    room_map: Dict[str, RoomConfig] = {r.id: r for r in request.rooms}

    ext_fac_occ: Set[Tuple[str, str, int]] = set()
    ext_room_occ: Set[Tuple[str, str, int]] = set()
    ext_fac_load: Dict[str, int] = defaultdict(int)

    for ext in request.lockedExternalEntries:
        for off in range(ext.durationSlots):
            sl = ext.startSlot + off
            ext_fac_occ.add((ext.facultyId, ext.day, sl))
            ext_room_occ.add((ext.roomId, ext.day, sl))
        ext_fac_load[ext.facultyId] += ext.durationSlots

    ctx = SolverContext(
        model=model,
        request=request,
        sessions=sessions,
        valid_slots=valid_slots_sorted,
        external_fac_load=ext_fac_load,
    )

    valid_starts_by_duration: Dict[int, List[int]] = {}
    for dur in {s.durationSlots for s in sessions}:
        valid_starts_by_duration[dur] = [
            sl for sl in valid_slots_sorted if is_valid_contiguous_block(sl, dur, valid_slot_set)
        ]

    for sess in sessions:
        dur = sess.durationSlots
        starts = valid_starts_by_duration.get(dur, [])

        # If session is LOCKED, restrict strictly to its pinned assignment
        if (
            sess.lockState == AssignmentLockState.LOCKED
            and sess.pinnedDay
            and sess.pinnedStartSlot is not None
            and sess.pinnedFacultyId
            and sess.pinnedRoomId
        ):
            days_iter = [sess.pinnedDay]
            starts_iter = [sess.pinnedStartSlot] if sess.pinnedStartSlot in starts else []
            fac_iter = [sess.pinnedFacultyId] if sess.pinnedFacultyId in fac_map else []
            room_iter = [sess.pinnedRoomId] if sess.pinnedRoomId in room_map else []
        else:
            days_iter = request.workingDays
            starts_iter = starts
            fac_iter = [fid for fid in sess.eligibleFacultyIds if fid in fac_map]
            room_iter = [rid for rid in sess.eligibleRoomIds if rid in room_map]

        sess_cands: List[AssignmentCandidate] = []
        for day in days_iter:
            for start_sl in starts_iter:
                occupied = tuple(start_sl + off for off in range(dur))

                # Prune faculty unavailable or booked in external published years
                avail_facs = [
                    fid
                    for fid in fac_iter
                    if all(
                        slot_key(day, sl) not in fac_map[fid].unavailableSlots
                        and (fid, day, sl) not in ext_fac_occ
                        for sl in occupied
                    )
                ]
                if not avail_facs:
                    continue

                # Prune rooms unavailable or booked in external published years
                avail_rooms = [
                    rid
                    for rid in room_iter
                    if all(
                        slot_key(day, sl) not in room_map[rid].unavailableSlots
                        and (rid, day, sl) not in ext_room_occ
                        for sl in occupied
                    )
                ]
                if not avail_rooms:
                    continue

                for fid in avail_facs:
                    for rid in avail_rooms:
                        var = model.NewBoolVar(f"x_{sess.sessionId}_{fid}_{rid}_{day}_{start_sl}")
                        cand = AssignmentCandidate(
                            var=var,
                            session=sess,
                            faculty_id=fid,
                            room_id=rid,
                            day=day,
                            start_slot=start_sl,
                            occupied_slots=occupied,
                        )
                        sess_cands.append(cand)
                        ctx.candidates.append(cand)
                        ctx.by_session[sess.sessionId].append(cand)
                        ctx.by_faculty[fid].append(cand)

                        if sess.sessionType == SessionType.THEORY:
                            ctx.by_div_subj_day_theory[(sess.divisionId, sess.subjectId, day)].append(cand)
                        else:
                            ctx.by_div_batch_day_prac[(sess.divisionId, sess.batchId or "__ALL__", day)].append(cand)

                        for sl in occupied:
                            ctx.by_faculty_day_slot[(fid, day, sl)].append(cand)
                            ctx.by_room_day_slot[(rid, day, sl)].append(cand)
                            ctx.by_div_day_slot[(sess.divisionId, day, sl)].append(cand)
                            if sess.sessionType == SessionType.THEORY:
                                ctx.theory_by_div_day_slot[(sess.divisionId, day, sl)].append(cand)
                            else:
                                ctx.practical_by_div_batch_day_slot[
                                    (sess.divisionId, sess.batchId or "__ALL__", day, sl)
                                ].append(cand)

        if not sess_cands:
            ctx.empty_domain_sessions.append(sess)

    return ctx
