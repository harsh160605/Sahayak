import unittest
from fastapi.testclient import TestClient

from app.main import app
from app.schemas.timetable import (
    AssignmentLockState,
    DivisionConfig,
    FacultyConfig,
    GenerationMode,
    PartialRegenerateRequest,
    PracticalBatchConfig,
    RoomConfig,
    RoomType,
    SessionType,
    SolveRequest,
    SubjectConfig,
    SubjectRequirementConfig,
    TimetableEntryPayload,
    TimeSlotConfig,
    ValidateRequest,
)
from app.services.input_validator import validate_generated_timetable
from app.solver.model import solve_timetable


def make_standard_time_slots():
    # Slots 0,1 = morning; Slot 2 = Lunch Break; Slots 3,4,5,6 = afternoon
    return [
        TimeSlotConfig(slotIndex=0, label="09:00-10:00", startTime="09:00", endTime="10:00"),
        TimeSlotConfig(slotIndex=1, label="10:00-11:00", startTime="10:00", endTime="11:00"),
        TimeSlotConfig(slotIndex=2, label="11:00-11:45", startTime="11:00", endTime="11:45", isBreak=True, isLunchBreak=True),
        TimeSlotConfig(slotIndex=3, label="11:45-12:45", startTime="11:45", endTime="12:45"),
        TimeSlotConfig(slotIndex=4, label="12:45-13:45", startTime="12:45", endTime="13:45"),
        TimeSlotConfig(slotIndex=5, label="14:00-15:00", startTime="14:00", endTime="15:00"),
        TimeSlotConfig(slotIndex=6, label="15:00-16:00", startTime="15:00", endTime="16:00"),
    ]


def make_base_payload():
    days = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"]
    slots = make_standard_time_slots()

    divisions = [
        DivisionConfig(id="div_se_a", departmentId="dept_comp", academicYearCode="SE", name="SE-A", studentCount=60, designatedRoomId="room_301"),
        DivisionConfig(id="div_te_a", departmentId="dept_comp", academicYearCode="TE", name="TE-A", studentCount=60, designatedRoomId="room_302"),
        DivisionConfig(id="div_fe_a", departmentId="dept_comp", academicYearCode="FE", name="FE-A", studentCount=60, designatedRoomId="room_301"),
        DivisionConfig(id="div_be_a", departmentId="dept_comp", academicYearCode="BE", name="BE-A", studentCount=60, designatedRoomId="room_302"),
    ]

    batches = [
        PracticalBatchConfig(id="se_a_b1", divisionId="div_se_a", name="Batch A", studentCount=20, designatedLabId="lab_1"),
        PracticalBatchConfig(id="se_a_b2", divisionId="div_se_a", name="Batch B", studentCount=20, designatedLabId="lab_2"),
        PracticalBatchConfig(id="se_a_b3", divisionId="div_se_a", name="Batch C", studentCount=20, designatedLabId="lab_3"),
        PracticalBatchConfig(id="te_a_b1", divisionId="div_te_a", name="Batch A", studentCount=20, designatedLabId="lab_1"),
        PracticalBatchConfig(id="te_a_b2", divisionId="div_te_a", name="Batch B", studentCount=20, designatedLabId="lab_2"),
    ]

    subjects = [
        SubjectConfig(id="sub_dbms", code="DBMS", name="Database Management", semesterId="sem_1", departmentId="dept_comp"),
        SubjectConfig(id="sub_os", code="OS", name="Operating Systems", semesterId="sem_1", departmentId="dept_comp"),
        SubjectConfig(id="sub_pps", code="PPS", name="Programming Problem Solving", semesterId="sem_1", departmentId="dept_comp"),
        SubjectConfig(id="sub_ai", code="AI", name="Artificial Intelligence", semesterId="sem_1", departmentId="dept_comp"),
    ]

    faculty = [
        FacultyConfig(id="fac_1", name="Prof. Sharma", departmentId="dept_comp", eligibleSubjectIds=["sub_dbms", "sub_os"], maxWeeklyPeriods=20),
        FacultyConfig(id="fac_2", name="Prof. Iyer", departmentId="dept_comp", eligibleSubjectIds=["sub_dbms", "sub_pps"], maxWeeklyPeriods=20),
        FacultyConfig(id="fac_3", name="Prof. Kulkarni", departmentId="dept_comp", eligibleSubjectIds=["sub_os", "sub_ai"], maxWeeklyPeriods=20),
        FacultyConfig(id="fac_4", name="Prof. Nair", departmentId="dept_comp", eligibleSubjectIds=["sub_dbms", "sub_ai", "sub_pps"], maxWeeklyPeriods=20),
    ]

    rooms = [
        RoomConfig(id="room_301", name="Hall 301", roomType=RoomType.CLASSROOM, capacity=70),
        RoomConfig(id="room_302", name="Hall 302", roomType=RoomType.CLASSROOM, capacity=70),
        RoomConfig(id="room_303", name="Hall 303", roomType=RoomType.CLASSROOM, capacity=70),
        RoomConfig(id="lab_1", name="Computer Lab 1", roomType=RoomType.LABORATORY, capacity=25),
        RoomConfig(id="lab_2", name="Computer Lab 2", roomType=RoomType.LABORATORY, capacity=25),
        RoomConfig(id="lab_3", name="Computer Lab 3", roomType=RoomType.LABORATORY, capacity=25),
    ]

    requirements = [
        SubjectRequirementConfig(
            subjectId="sub_dbms",
            subjectCode="DBMS",
            subjectName="Database Management",
            semesterId="sem_1",
            divisionId="div_se_a",
            academicYearCode="SE",
            theorySessionsPerWeek=3,
            theoryDurationSlots=1,
            practicalSessionsPerWeek=1,
            practicalDurationSlots=2,
            practicalBatchIds=["se_a_b1", "se_a_b2", "se_a_b3"],
            eligibleFacultyIds=["fac_1", "fac_2", "fac_4"],
        ),
        SubjectRequirementConfig(
            subjectId="sub_os",
            subjectCode="OS",
            subjectName="Operating Systems",
            semesterId="sem_1",
            divisionId="div_te_a",
            academicYearCode="TE",
            theorySessionsPerWeek=3,
            theoryDurationSlots=1,
            practicalSessionsPerWeek=1,
            practicalDurationSlots=2,
            practicalBatchIds=["te_a_b1", "te_a_b2"],
            eligibleFacultyIds=["fac_1", "fac_3"],
        ),
        SubjectRequirementConfig(
            subjectId="sub_pps",
            subjectCode="PPS",
            subjectName="Programming Problem Solving",
            semesterId="sem_1",
            divisionId="div_fe_a",
            academicYearCode="FE",
            theorySessionsPerWeek=3,
            theoryDurationSlots=1,
            eligibleFacultyIds=["fac_2", "fac_4"],
        ),
        SubjectRequirementConfig(
            subjectId="sub_ai",
            subjectCode="AI",
            subjectName="Artificial Intelligence",
            semesterId="sem_1",
            divisionId="div_be_a",
            academicYearCode="BE",
            theorySessionsPerWeek=3,
            theoryDurationSlots=1,
            eligibleFacultyIds=["fac_3", "fac_4"],
        ),
    ]

    return SolveRequest(
        departmentId="dept_comp",
        academicYearId="ay_26_27",
        semesterId="sem_1",
        generationMode=GenerationMode.DEPARTMENT_WIDE,
        workingDays=days,
        timeSlots=slots,
        divisions=divisions,
        batches=batches,
        subjects=subjects,
        requirements=requirements,
        faculty=faculty,
        rooms=rooms,
    )


class TestCpSatAndValidator(unittest.TestCase):
    def test_01_validator_catches_faculty_double_booking(self):
        base = make_base_payload()
        entries = [
            TimetableEntryPayload(subjectId="sub_dbms", divisionId="div_se_a", facultyId="fac_1", roomId="room_301", day="Monday", startSlot=0, durationSlots=1, sessionType=SessionType.THEORY),
            TimetableEntryPayload(subjectId="sub_os", divisionId="div_te_a", facultyId="fac_1", roomId="room_302", day="Monday", startSlot=0, durationSlots=1, sessionType=SessionType.THEORY),
        ]
        report = validate_generated_timetable(
            ValidateRequest(
                workingDays=base.workingDays,
                timeSlots=base.timeSlots,
                divisions=base.divisions,
                batches=base.batches,
                requirements=[],
                faculty=base.faculty,
                rooms=base.rooms,
                entries=entries,
            )
        )
        self.assertFalse(report.valid)
        self.assertGreater(report.validationSummary.facultyConflicts, 0)

    def test_02_validator_catches_room_double_booking(self):
        base = make_base_payload()
        entries = [
            TimetableEntryPayload(subjectId="sub_dbms", divisionId="div_se_a", facultyId="fac_1", roomId="room_301", day="Monday", startSlot=0, durationSlots=1, sessionType=SessionType.THEORY),
            TimetableEntryPayload(subjectId="sub_os", divisionId="div_te_a", facultyId="fac_3", roomId="room_301", day="Monday", startSlot=0, durationSlots=1, sessionType=SessionType.THEORY),
        ]
        report = validate_generated_timetable(
            ValidateRequest(
                workingDays=base.workingDays, timeSlots=base.timeSlots, divisions=base.divisions,
                batches=base.batches, requirements=[], faculty=base.faculty, rooms=base.rooms, entries=entries
            )
        )
        self.assertFalse(report.valid)
        self.assertGreater(report.validationSummary.roomConflicts, 0)

    def test_03_validator_catches_same_batch_double_booking(self):
        base = make_base_payload()
        entries = [
            TimetableEntryPayload(subjectId="sub_dbms", divisionId="div_se_a", batchId="se_a_b1", facultyId="fac_1", roomId="lab_1", day="Monday", startSlot=3, durationSlots=2, sessionType=SessionType.PRACTICAL),
            TimetableEntryPayload(subjectId="sub_dbms", divisionId="div_se_a", batchId="se_a_b1", facultyId="fac_2", roomId="lab_2", day="Monday", startSlot=4, durationSlots=2, sessionType=SessionType.PRACTICAL),
        ]
        report = validate_generated_timetable(
            ValidateRequest(
                workingDays=base.workingDays, timeSlots=base.timeSlots, divisions=base.divisions,
                batches=base.batches, requirements=[], faculty=base.faculty, rooms=base.rooms, entries=entries
            )
        )
        self.assertFalse(report.valid)
        self.assertGreater(report.validationSummary.batchConflicts, 0)

    def test_04_different_practical_batches_can_run_simultaneously(self):
        base = make_base_payload()
        entries = [
            TimetableEntryPayload(subjectId="sub_dbms", divisionId="div_se_a", batchId="se_a_b1", facultyId="fac_1", roomId="lab_1", day="Monday", startSlot=3, durationSlots=2, sessionType=SessionType.PRACTICAL),
            TimetableEntryPayload(subjectId="sub_dbms", divisionId="div_se_a", batchId="se_a_b2", facultyId="fac_2", roomId="lab_2", day="Monday", startSlot=3, durationSlots=2, sessionType=SessionType.PRACTICAL),
            TimetableEntryPayload(subjectId="sub_dbms", divisionId="div_se_a", batchId="se_a_b3", facultyId="fac_4", roomId="lab_3", day="Monday", startSlot=3, durationSlots=2, sessionType=SessionType.PRACTICAL),
        ]
        report = validate_generated_timetable(
            ValidateRequest(
                workingDays=base.workingDays, timeSlots=base.timeSlots, divisions=base.divisions,
                batches=base.batches, requirements=[], faculty=base.faculty, rooms=base.rooms, entries=entries
            )
        )
        self.assertTrue(report.valid)
        self.assertEqual(report.hardConflicts, 0)

    def test_05_validator_catches_theory_overlapping_batch_practical(self):
        base = make_base_payload()
        entries = [
            TimetableEntryPayload(subjectId="sub_dbms", divisionId="div_se_a", facultyId="fac_1", roomId="room_301", day="Tuesday", startSlot=3, durationSlots=1, sessionType=SessionType.THEORY),
            TimetableEntryPayload(subjectId="sub_dbms", divisionId="div_se_a", batchId="se_a_b1", facultyId="fac_2", roomId="lab_1", day="Tuesday", startSlot=3, durationSlots=2, sessionType=SessionType.PRACTICAL),
        ]
        report = validate_generated_timetable(
            ValidateRequest(
                workingDays=base.workingDays, timeSlots=base.timeSlots, divisions=base.divisions,
                batches=base.batches, requirements=[], faculty=base.faculty, rooms=base.rooms, entries=entries
            )
        )
        self.assertFalse(report.valid)
        self.assertGreater(report.validationSummary.theoryPracticalGroupConflicts, 0)

    def test_06_validator_catches_practical_spanning_lunch_break(self):
        base = make_base_payload()
        entries = [
            TimetableEntryPayload(subjectId="sub_dbms", divisionId="div_se_a", batchId="se_a_b1", facultyId="fac_1", roomId="lab_1", day="Monday", startSlot=1, durationSlots=2, sessionType=SessionType.PRACTICAL),
        ]
        report = validate_generated_timetable(
            ValidateRequest(
                workingDays=base.workingDays, timeSlots=base.timeSlots, divisions=base.divisions,
                batches=base.batches, requirements=[], faculty=base.faculty, rooms=base.rooms, entries=entries
            )
        )
        self.assertFalse(report.valid)
        self.assertGreater(report.validationSummary.breakViolations, 0)

    def test_07_faculty_unavailable_period_is_never_assigned_by_solver(self):
        req = make_base_payload()
        # Make fac_1 unavailable all day Wednesday
        req.faculty[0].unavailableSlots = [f"Wednesday:{s}" for s in range(7)]
        res = solve_timetable(req)
        self.assertTrue(res.success)
        self.assertEqual(res.validationReport.hardConflicts, 0)
        self.assertFalse(any(e.facultyId == "fac_1" and e.day == "Wednesday" for e in res.entries))

    def test_08_missing_eligible_faculty_reports_diagnostic(self):
        req = make_base_payload()
        req.requirements[0].eligibleFacultyIds = []
        for f in req.faculty:
            f.eligibleSubjectIds = [sid for sid in f.eligibleSubjectIds if sid != "sub_dbms"]
        res = solve_timetable(req)
        self.assertFalse(res.success)
        self.assertFalse(res.validationReport.valid)
        self.assertGreater(res.validationReport.validationSummary.eligibilityViolations, 0)

    def test_09_insufficient_lab_capacity_reports_diagnostic(self):
        req = make_base_payload()
        # Shrink all labs below 20 student batch size
        for r in req.rooms:
            if r.roomType == RoomType.LABORATORY:
                r.capacity = 10
        res = solve_timetable(req)
        self.assertFalse(res.success)
        self.assertGreater(res.validationReport.validationSummary.roomSuitabilityViolations, 0)

    def test_10_faculty_workload_exceeded_is_rejected(self):
        req = make_base_payload()
        # Preassign fac_1 to 6 periods while maxWeeklyPeriods is 2
        req.faculty[0].maxWeeklyPeriods = 2
        req.requirements[0].preassignedTheoryFacultyId = "fac_1"
        res = solve_timetable(req)
        self.assertFalse(res.success)
        self.assertGreater(res.validationReport.validationSummary.workloadViolations, 0)

    def test_11_year_wise_generation_respects_published_other_year_locks(self):
        base = make_base_payload()
        # Suppose TE was already published with fac_1 and lab_1 booked on Monday 09:00 and 11:45
        locked_te = [
            TimetableEntryPayload(
                subjectId="sub_os",
                divisionId="div_te_a",
                facultyId="fac_1",
                roomId="room_301",
                day="Monday",
                startSlot=0,
                durationSlots=1,
                sessionType=SessionType.THEORY,
                lockState=AssignmentLockState.LOCKED,
            )
        ]
        req = base.model_copy(
            update={
                "generationMode": GenerationMode.YEAR_WISE,
                "selectedYear": "SE",
                "lockedExternalEntries": locked_te,
            }
        )
        res = solve_timetable(req)
        self.assertTrue(res.success)
        self.assertEqual(res.validationReport.hardConflicts, 0)
        # Every generated entry belongs strictly to SE
        self.assertTrue(all(e.divisionId == "div_se_a" for e in res.entries))
        # No entry uses fac_1 or room_301 on Monday slot 0
        self.assertFalse(any(e.day == "Monday" and e.startSlot == 0 and (e.facultyId == "fac_1" or e.roomId == "room_301") for e in res.entries))

    def test_12_department_wide_generation_schedules_all_four_years_without_conflicts(self):
        req = make_base_payload()
        res = solve_timetable(req)
        self.assertTrue(res.success)
        self.assertIn(res.solverStatus.value, ("OPTIMAL", "FEASIBLE"))
        self.assertEqual(res.validationReport.hardConflicts, 0)
        # 3 FE + 6 SE (3 TH + 3 PR) + 5 TE (3 TH + 2 PR) + 3 BE = 17 sessions
        self.assertEqual(len(res.entries), 17)
        years_scheduled = {e.academicYearCode for e in res.entries}
        self.assertEqual(years_scheduled, {"FE", "SE", "TE", "BE"})

    def test_13_partial_regeneration_preserves_locked_entries(self):
        initial_req = make_base_payload()
        initial_res = solve_timetable(initial_req)
        self.assertTrue(initial_res.success)

        # Lock ALL FE and BE entries, mark SE fac_1 entry as impacted & unavailable on its slot
        pinned_entry = next(e for e in initial_res.entries if e.divisionId == "div_fe_a")
        target_entry = next(e for e in initial_res.entries if e.divisionId == "div_se_a" and e.facultyId != pinned_entry.facultyId)

        existing_entries = []
        for e in initial_res.entries:
            if e.sessionId == pinned_entry.sessionId:
                existing_entries.append(e.model_copy(update={"lockState": AssignmentLockState.LOCKED}))
            else:
                existing_entries.append(e.model_copy(update={"lockState": AssignmentLockState.PREFERRED}))

        # Make target_entry's faculty unavailable at target_entry's old slot
        updated_faculty = []
        for f in initial_req.faculty:
            if f.id == target_entry.facultyId:
                unavail = [f"{target_entry.day}:{target_entry.startSlot + off}" for off in range(target_entry.durationSlots)]
                updated_faculty.append(f.model_copy(update={"unavailableSlots": unavail}))
            else:
                updated_faculty.append(f)

        regen_req = PartialRegenerateRequest(
            **initial_req.model_dump(exclude={"faculty", "existingEntries"}),
            faculty=updated_faculty,
            existingEntries=existing_entries,
            affectedSessionIds=[target_entry.sessionId or ""],
        )
        client = TestClient(app)
        resp = client.post("/regenerate", json=regen_req.model_dump())
        self.assertEqual(resp.status_code, 200)
        data = resp.json()
        self.assertTrue(data["success"])
        self.assertEqual(data["validationReport"]["hardConflicts"], 0)

        # Verify LOCKED entry did NOT move
        kept = next(e for e in data["entries"] if e["sessionId"] == pinned_entry.sessionId)
        self.assertEqual(kept["day"], pinned_entry.day)
        self.assertEqual(kept["startSlot"], pinned_entry.startSlot)
        self.assertEqual(kept["roomId"], pinned_entry.roomId)

    def test_14_infeasible_locked_entry_reports_actionable_conflict(self):
        initial_req = make_base_payload()
        initial_res = solve_timetable(initial_req)
        self.assertTrue(initial_res.success)

        locked_entry = initial_res.entries[0].model_copy(update={"lockState": AssignmentLockState.LOCKED})
        # Make the locked faculty unavailable at that exact slot without releasing lock
        updated_faculty = []
        for f in initial_req.faculty:
            if f.id == locked_entry.facultyId:
                updated_faculty.append(f.model_copy(update={"unavailableSlots": [f"{locked_entry.day}:{locked_entry.startSlot}"]}))
            else:
                updated_faculty.append(f)

        req = initial_req.model_copy(update={"faculty": updated_faculty, "existingEntries": [locked_entry]})
        res = solve_timetable(req)
        self.assertFalse(res.success)
        self.assertTrue(any("LOCKED_FACULTY_UNAVAILABLE" == i.code for i in res.validationReport.issues))

    def test_15_fastapi_endpoints_solve_and_validate(self):
        client = TestClient(app)
        health = client.get("/health")
        self.assertEqual(health.status_code, 200)
        self.assertEqual(health.json()["solver"], "OR-Tools CP-SAT")

        req = make_base_payload()
        diag = client.post("/diagnostics", json=req.model_dump())
        self.assertEqual(diag.status_code, 200)
        self.assertEqual(diag.json()["totalSessionsExpanded"], 17)

        solve = client.post("/solve", json=req.model_dump())
        self.assertEqual(solve.status_code, 200)
        body = solve.json()
        self.assertTrue(body["success"])
        self.assertEqual(body["validationReport"]["hardConflicts"], 0)


if __name__ == "__main__":
    unittest.main()
