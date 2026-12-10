from __future__ import annotations

import os
from typing import Any, Dict, List, Optional
from pymongo import MongoClient

from app.schemas.timetable import (
    DivisionConfig,
    GenerationMode,
    PartialRegenerateRequest,
    SolveRequest,
    TimetableEntryPayload,
    TimetableVersionStatus,
)


def get_mongo_db():
    mongo_uri = os.getenv("MONGO_URI", "mongodb://127.0.0.1:27017/smartattend_erp")
    client = MongoClient(mongo_uri, serverSelectionTimeoutMS=2500)
    db_name = mongo_uri.rsplit("/", 1)[-1].split("?")[0] or "smartattend_erp"
    return client, client[db_name]


def scope_solve_request(request: SolveRequest) -> SolveRequest:
    """
    Filters divisions, requirements, and external locked reservations according to
    generationMode (YEAR_WISE vs DEPARTMENT_WIDE).
    In YEAR_WISE mode, entries from other published years are preserved as lockedExternalEntries.
    """
    if request.generationMode == GenerationMode.YEAR_WISE and request.selectedYear:
        target_year = request.selectedYear.strip().upper()
        scoped_divisions: List[DivisionConfig] = [
            d for d in request.divisions if d.academicYearCode.strip().upper() == target_year
        ]
        scoped_div_ids = {d.id for d in scoped_divisions}

        scoped_requirements = [
            r for r in request.requirements if r.divisionId in scoped_div_ids
        ]

        # Any existing entries belonging to OTHER years become immovable external resource locks
        extra_external_locks: List[TimetableEntryPayload] = list(request.lockedExternalEntries)
        seen_ids = {
            f"{e.divisionId}:{e.day}:{e.startSlot}:{e.facultyId}:{e.roomId}:{e.batchId}"
            for e in extra_external_locks
        }
        for entry in request.existingEntries:
            if entry.divisionId not in scoped_div_ids:
                key = f"{entry.divisionId}:{entry.day}:{entry.startSlot}:{entry.facultyId}:{entry.roomId}:{entry.batchId}"
                if key not in seen_ids:
                    extra_external_locks.append(entry)
                    seen_ids.add(key)

        scoped_existing = [e for e in request.existingEntries if e.divisionId in scoped_div_ids]
        scoped_batches = [b for b in request.batches if b.divisionId in scoped_div_ids]

        return request.model_copy(
            update={
                "divisions": scoped_divisions,
                "batches": scoped_batches,
                "requirements": scoped_requirements,
                "lockedExternalEntries": extra_external_locks,
                "existingEntries": scoped_existing,
            }
        )

    return request


def load_published_external_entries_from_mongo(
    department_id: str,
    semester_id: str,
    excluded_division_ids: List[str],
) -> List[TimetableEntryPayload]:
    """Optional direct MongoDB loader for locked published timetable entries in other years."""
    try:
        client, db = get_mongo_db()
        published_versions = list(
            db["timetableversions"].find(
                {
                    "departmentId": department_id,
                    "semesterId": semester_id,
                    "status": TimetableVersionStatus.PUBLISHED.value,
                }
            )
        )
        version_ids = [str(v["_id"]) for v in published_versions]
        if not version_ids:
            client.close()
            return []

        raw_entries = list(
            db["timetableentries"].find(
                {
                    "timetableVersionId": {"$in": version_ids},
                    "divisionId": {"$nin": excluded_division_ids},
                }
            )
        )
        client.close()
        return [
            TimetableEntryPayload(
                id=str(doc.get("_id")),
                subjectId=doc["subjectId"],
                subjectCode=doc.get("subjectCode"),
                subjectName=doc.get("subjectName"),
                divisionId=doc["divisionId"],
                divisionName=doc.get("divisionName"),
                batchId=doc.get("batchId"),
                facultyId=doc["facultyId"],
                facultyName=doc.get("facultyName"),
                roomId=doc["roomId"],
                roomName=doc.get("roomName"),
                day=doc["day"],
                startSlot=doc["startSlot"],
                durationSlots=doc.get("durationSlots", 1),
                sessionType=doc.get("sessionType", "THEORY"),
            )
            for doc in raw_entries
        ]
    except Exception:
        return []


def apply_partial_regeneration_locks(
    request: PartialRegenerateRequest,
) -> SolveRequest:
    """
    Applies LOCKED / FLEXIBLE / PREFERRED rules for partial regeneration:
    Sessions matching affectedSessionIds or affectedFacultyIds become FLEXIBLE;
    unaffected LOCKED entries remain pinned.
    """
    affected_sessions = set(request.affectedSessionIds)
    affected_faculty = set(request.affectedFacultyIds)

    updated_existing: List[TimetableEntryPayload] = []
    for entry in request.existingEntries:
        is_affected = (
            (entry.sessionId and entry.sessionId in affected_sessions)
            or (entry.id and entry.id in affected_sessions)
            or (entry.facultyId in affected_faculty)
        )
        if is_affected:
            updated_existing.append(
                entry.model_copy(update={"lockState": "FLEXIBLE"})
            )
        else:
            updated_existing.append(entry)

    return request.model_copy(update={"existingEntries": updated_existing})
