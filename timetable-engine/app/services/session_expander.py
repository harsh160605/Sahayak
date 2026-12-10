from __future__ import annotations

from typing import Dict, List
from app.schemas.timetable import (
    AssignmentLockState,
    RoomType,
    SessionInstance,
    SessionType,
    SolveRequest,
    TimetableEntryPayload,
)


def _match_existing_entry(
    session_key_pool: List[TimetableEntryPayload],
    subject_id: str,
    division_id: str,
    session_type: SessionType,
    batch_id: str | None,
) -> TimetableEntryPayload | None:
    for idx, entry in enumerate(session_key_pool):
        if (
            entry.subjectId == subject_id
            and entry.divisionId == division_id
            and entry.sessionType == session_type
            and (entry.batchId or None) == (batch_id or None)
        ):
            return session_key_pool.pop(idx)
    return None


def expand_sessions(request: SolveRequest) -> List[SessionInstance]:
    """
    Expands all SubjectRequirements into individual schedulable SessionInstance objects:
    - Theory sessions occupy the entire division.
    - Practical sessions are expanded per practical batch independently.
    """
    div_map = {d.id: d for d in request.divisions}
    batch_map = {b.id: b for b in request.batches}
    subj_map = {s.id: s for s in request.subjects}
    fac_list = request.faculty

    # Pool of existing entries for LOCKED / PREFERRED matching during partial regeneration
    existing_pool = list(request.existingEntries)
    sessions: List[SessionInstance] = []

    for req_idx, req in enumerate(request.requirements):
        division = div_map.get(req.divisionId)
        if not division:
            continue

        subj = subj_map.get(req.subjectId)
        subj_code = req.subjectCode or (subj.code if subj else req.subjectId)
        subj_name = req.subjectName or (subj.name if subj else subj_code)

        # Eligible faculty: requirement list, or faculty mapped via eligibleSubjectIds
        eligible_faculty = list(req.eligibleFacultyIds)
        if not eligible_faculty:
            eligible_faculty = [
                f.id for f in fac_list if req.subjectId in f.eligibleSubjectIds
            ]

        # 1. Expand Theory Sessions
        theory_faculty_pool = (
            [req.preassignedTheoryFacultyId]
            if (not request.solverSettings.autoAllocateFaculty and req.preassignedTheoryFacultyId)
            or req.preassignedTheoryFacultyId
            else eligible_faculty
        )
        # Ensure preassigned is valid if eligible_faculty is specified
        if req.preassignedTheoryFacultyId and eligible_faculty and req.preassignedTheoryFacultyId not in eligible_faculty:
            theory_faculty_pool = [req.preassignedTheoryFacultyId]

        theory_room_type = req.requiredRoomType
        eligible_theory_rooms = [
            r.id
            for r in request.rooms
            if (
                r.roomType == theory_room_type
                or (theory_room_type == RoomType.CLASSROOM and r.roomType == RoomType.SEMINAR_HALL)
            )
            and r.capacity >= division.studentCount
        ]

        for occ in range(req.theorySessionsPerWeek):
            sess_id = f"{division.id}_{subj_code}_TH_{req_idx}_{occ + 1}"
            matched = _match_existing_entry(
                existing_pool, req.subjectId, division.id, SessionType.THEORY, None
            )

            lock_state = matched.lockState if matched else AssignmentLockState.FLEXIBLE
            sessions.append(
                SessionInstance(
                    sessionId=matched.sessionId if (matched and matched.sessionId) else sess_id,
                    subjectId=req.subjectId,
                    subjectCode=subj_code,
                    subjectName=subj_name,
                    semesterId=req.semesterId,
                    divisionId=division.id,
                    divisionName=division.name,
                    academicYearCode=req.academicYearCode or division.academicYearCode,
                    batchId=None,
                    batchName=None,
                    sessionType=SessionType.THEORY,
                    durationSlots=req.theoryDurationSlots,
                    groupSize=division.studentCount,
                    requiredRoomType=theory_room_type,
                    eligibleFacultyIds=list(dict.fromkeys(theory_faculty_pool)),
                    eligibleRoomIds=eligible_theory_rooms,
                    lockState=lock_state,
                    pinnedDay=matched.day if (matched and lock_state == AssignmentLockState.LOCKED) else None,
                    pinnedStartSlot=matched.startSlot if (matched and lock_state == AssignmentLockState.LOCKED) else None,
                    pinnedFacultyId=matched.facultyId if (matched and lock_state == AssignmentLockState.LOCKED) else None,
                    pinnedRoomId=matched.roomId if (matched and lock_state == AssignmentLockState.LOCKED) else None,
                    preferredDay=matched.day if (matched and lock_state == AssignmentLockState.PREFERRED) else None,
                    preferredStartSlot=matched.startSlot if (matched and lock_state == AssignmentLockState.PREFERRED) else None,
                    preferredFacultyId=matched.facultyId if (matched and lock_state == AssignmentLockState.PREFERRED) else None,
                    preferredRoomId=matched.roomId if (matched and lock_state == AssignmentLockState.PREFERRED) else None,
                )
            )

        # 2. Expand Practical Sessions per Batch
        if req.practicalSessionsPerWeek > 0:
            batch_ids = list(req.practicalBatchIds)
            if not batch_ids:
                batch_ids = [b.id for b in request.batches if b.divisionId == division.id]

            lab_type = req.requiredLabType or RoomType.LABORATORY

            for batch_id in batch_ids:
                batch = batch_map.get(batch_id)
                batch_name = batch.name if batch else batch_id
                group_size = batch.studentCount if batch else max(15, division.studentCount // max(1, len(batch_ids)))

                pre_batch_fac = req.preassignedBatchFacultyMap.get(batch_id)
                batch_faculty_pool = [pre_batch_fac] if pre_batch_fac else eligible_faculty

                eligible_labs = [
                    r.id
                    for r in request.rooms
                    if r.roomType == lab_type and r.capacity >= group_size
                ]

                for occ in range(req.practicalSessionsPerWeek):
                    sess_id = f"{division.id}_{subj_code}_PR_{batch_id}_{req_idx}_{occ + 1}"
                    matched = _match_existing_entry(
                        existing_pool, req.subjectId, division.id, SessionType.PRACTICAL, batch_id
                    )
                    lock_state = matched.lockState if matched else AssignmentLockState.FLEXIBLE

                    sessions.append(
                        SessionInstance(
                            sessionId=matched.sessionId if (matched and matched.sessionId) else sess_id,
                            subjectId=req.subjectId,
                            subjectCode=subj_code,
                            subjectName=subj_name,
                            semesterId=req.semesterId,
                            divisionId=division.id,
                            divisionName=division.name,
                            academicYearCode=req.academicYearCode or division.academicYearCode,
                            batchId=batch_id,
                            batchName=batch_name,
                            sessionType=SessionType.PRACTICAL,
                            durationSlots=req.practicalDurationSlots,
                            groupSize=group_size,
                            requiredRoomType=lab_type,
                            eligibleFacultyIds=list(dict.fromkeys(batch_faculty_pool)),
                            eligibleRoomIds=eligible_labs,
                            lockState=lock_state,
                            pinnedDay=matched.day if (matched and lock_state == AssignmentLockState.LOCKED) else None,
                            pinnedStartSlot=matched.startSlot if (matched and lock_state == AssignmentLockState.LOCKED) else None,
                            pinnedFacultyId=matched.facultyId if (matched and lock_state == AssignmentLockState.LOCKED) else None,
                            pinnedRoomId=matched.roomId if (matched and lock_state == AssignmentLockState.LOCKED) else None,
                            preferredDay=matched.day if (matched and lock_state == AssignmentLockState.PREFERRED) else None,
                            preferredStartSlot=matched.startSlot if (matched and lock_state == AssignmentLockState.PREFERRED) else None,
                            preferredFacultyId=matched.facultyId if (matched and lock_state == AssignmentLockState.PREFERRED) else None,
                            preferredRoomId=matched.roomId if (matched and lock_state == AssignmentLockState.PREFERRED) else None,
                        )
                    )

    return sessions
