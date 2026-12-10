from __future__ import annotations

from typing import List
from app.schemas.timetable import SolveRequest, TimetableEntryPayload
from app.solver.optimizer import RawSolvedAssignment


def build_timetable_entries(
    request: SolveRequest,
    assignments: List[RawSolvedAssignment],
) -> List[TimetableEntryPayload]:
    fac_map = {f.id: f for f in request.faculty}
    room_map = {r.id: r for r in request.rooms}
    day_order = {d: idx for idx, d in enumerate(request.workingDays)}

    entries: List[TimetableEntryPayload] = []
    for item in assignments:
        sess = item.session
        fac = fac_map.get(item.faculty_id)
        room = room_map.get(item.room_id)
        entries.append(
            TimetableEntryPayload(
                id=sess.sessionId,
                sessionId=sess.sessionId,
                subjectId=sess.subjectId,
                subjectCode=sess.subjectCode,
                subjectName=sess.subjectName,
                divisionId=sess.divisionId,
                divisionName=sess.divisionName,
                academicYearCode=sess.academicYearCode,
                batchId=sess.batchId,
                batchName=sess.batchName,
                facultyId=item.faculty_id,
                facultyName=fac.name if fac else item.faculty_id,
                roomId=item.room_id,
                roomName=room.name if room else item.room_id,
                day=item.day,
                startSlot=item.start_slot,
                durationSlots=sess.durationSlots,
                sessionType=sess.sessionType,
                lockState=sess.lockState,
            )
        )

    entries.sort(
        key=lambda e: (
            e.academicYearCode or "",
            e.divisionName or e.divisionId,
            day_order.get(e.day, 99),
            e.startSlot,
            e.batchName or "",
        )
    )
    return entries
