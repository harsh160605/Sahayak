from __future__ import annotations

from enum import Enum
from typing import Any, Dict, List, Optional
from pydantic import BaseModel, Field


class GenerationMode(str, Enum):
    YEAR_WISE = "YEAR_WISE"
    DEPARTMENT_WIDE = "DEPARTMENT_WIDE"


class SessionType(str, Enum):
    THEORY = "THEORY"
    PRACTICAL = "PRACTICAL"


class RoomType(str, Enum):
    CLASSROOM = "CLASSROOM"
    LABORATORY = "LABORATORY"
    SEMINAR_HALL = "SEMINAR_HALL"


class AssignmentLockState(str, Enum):
    LOCKED = "LOCKED"
    FLEXIBLE = "FLEXIBLE"
    PREFERRED = "PREFERRED"


class SolverOutcomeStatus(str, Enum):
    OPTIMAL = "OPTIMAL"
    FEASIBLE = "FEASIBLE"
    INFEASIBLE = "INFEASIBLE"
    UNKNOWN = "UNKNOWN"
    INVALID_INPUT = "INVALID_INPUT"


class TimetableVersionStatus(str, Enum):
    DRAFT = "DRAFT"
    PENDING_APPROVAL = "PENDING_APPROVAL"
    APPROVED = "APPROVED"
    PUBLISHED = "PUBLISHED"
    ARCHIVED = "ARCHIVED"


class AcademicYearConfig(BaseModel):
    id: str
    code: str  # FE, SE, TE, BE
    name: str  # First Year, Second Year, Third Year, Fourth Year


class DivisionConfig(BaseModel):
    id: str
    departmentId: str
    academicYearCode: str  # FE, SE, TE, BE
    name: str  # e.g. "SE-A"
    studentCount: int = Field(default=60, ge=1)
    designatedRoomId: Optional[str] = None


class PracticalBatchConfig(BaseModel):
    id: str
    divisionId: str
    name: str  # e.g. "Batch A"
    studentCount: int = Field(default=20, ge=1)
    designatedLabId: Optional[str] = None


class SubjectConfig(BaseModel):
    id: str
    code: str
    name: str
    semesterId: str
    departmentId: str


class SubjectRequirementConfig(BaseModel):
    id: Optional[str] = None
    subjectId: str
    subjectCode: Optional[str] = None
    subjectName: Optional[str] = None
    semesterId: str
    divisionId: str
    academicYearCode: Optional[str] = None
    theorySessionsPerWeek: int = Field(default=0, ge=0)
    theoryDurationSlots: int = Field(default=1, ge=1, le=4)
    practicalSessionsPerWeek: int = Field(default=0, ge=0)
    practicalDurationSlots: int = Field(default=2, ge=1, le=4)
    practicalBatchIds: List[str] = Field(default_factory=list)
    requiredRoomType: RoomType = RoomType.CLASSROOM
    requiredLabType: Optional[RoomType] = RoomType.LABORATORY
    eligibleFacultyIds: List[str] = Field(default_factory=list)
    preassignedTheoryFacultyId: Optional[str] = None
    preassignedBatchFacultyMap: Dict[str, str] = Field(default_factory=dict)  # batchId -> facultyId


class FacultyAvailabilityWindow(BaseModel):
    day: str
    slotIndex: int
    available: bool = True
    preferred: bool = False


class FacultyConfig(BaseModel):
    id: str
    name: str
    email: Optional[str] = None
    departmentId: str
    eligibleSubjectIds: List[str] = Field(default_factory=list)
    minWeeklyPeriods: int = Field(default=0, ge=0)
    maxWeeklyPeriods: int = Field(default=24, ge=1)
    maxConsecutivePeriods: int = Field(default=3, ge=1)
    unavailableSlots: List[str] = Field(default_factory=list)  # e.g. "Wednesday:2" or "Wednesday:0"
    preferredSlots: List[str] = Field(default_factory=list)    # e.g. "Monday:1"


class RoomConfig(BaseModel):
    id: str
    name: str
    code: Optional[str] = None
    roomType: RoomType = RoomType.CLASSROOM
    capacity: int = Field(default=70, ge=1)
    unavailableSlots: List[str] = Field(default_factory=list)  # e.g. "Friday:4"
    designatedForDivisionIds: List[str] = Field(default_factory=list)


class TimeSlotConfig(BaseModel):
    slotIndex: int = Field(..., ge=0)
    label: str
    startTime: str
    endTime: str
    isBreak: bool = False
    isLunchBreak: bool = False
    isNonTeaching: bool = False


class SoftConstraintWeights(BaseModel):
    minimizeStudentGaps: int = Field(default=12, ge=0)
    minimizeFacultyGaps: int = Field(default=10, ge=0)
    balanceFacultyWorkload: int = Field(default=15, ge=0)
    spreadSubjectAcrossDays: int = Field(default=18, ge=0)
    spreadPracticalsAcrossWeek: int = Field(default=14, ge=0)
    respectFacultyPreferences: int = Field(default=8, ge=0)
    avoidExcessiveConsecutiveLectures: int = Field(default=16, ge=0)
    preferDesignatedRooms: int = Field(default=10, ge=0)
    preservePreferredAssignments: int = Field(default=25, ge=0)


class SolverSettings(BaseModel):
    timeLimitSeconds: float = Field(default=15.0, ge=1.0, le=300.0)
    numWorkers: int = Field(default=4, ge=1, le=16)
    autoAllocateFaculty: bool = True
    maxConsecutiveTheoryPerDayPerDivision: int = Field(default=2, ge=1, le=6)


class TimetableEntryPayload(BaseModel):
    id: Optional[str] = None
    sessionId: Optional[str] = None
    timetableVersionId: Optional[str] = None
    subjectId: str
    subjectCode: Optional[str] = None
    subjectName: Optional[str] = None
    divisionId: str
    divisionName: Optional[str] = None
    academicYearCode: Optional[str] = None
    batchId: Optional[str] = None
    batchName: Optional[str] = None
    facultyId: str
    facultyName: Optional[str] = None
    roomId: str
    roomName: Optional[str] = None
    day: str
    startSlot: int
    durationSlots: int = Field(default=1, ge=1)
    sessionType: SessionType = SessionType.THEORY
    lockState: AssignmentLockState = AssignmentLockState.FLEXIBLE


class SolveRequest(BaseModel):
    departmentId: str
    academicYearId: str
    semesterId: str
    generationMode: GenerationMode = GenerationMode.DEPARTMENT_WIDE
    selectedYear: Optional[str] = None  # Required when YEAR_WISE (e.g. "SE")
    workingDays: List[str] = Field(
        default_factory=lambda: ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"]
    )
    timeSlots: List[TimeSlotConfig]
    divisions: List[DivisionConfig]
    batches: List[PracticalBatchConfig] = Field(default_factory=list)
    subjects: List[SubjectConfig] = Field(default_factory=list)
    requirements: List[SubjectRequirementConfig]
    faculty: List[FacultyConfig]
    rooms: List[RoomConfig]
    lockedExternalEntries: List[TimetableEntryPayload] = Field(default_factory=list)
    existingEntries: List[TimetableEntryPayload] = Field(default_factory=list)
    softWeights: SoftConstraintWeights = Field(default_factory=SoftConstraintWeights)
    solverSettings: SolverSettings = Field(default_factory=SolverSettings)


class SessionInstance(BaseModel):
    sessionId: str
    subjectId: str
    subjectCode: str
    subjectName: str
    semesterId: str
    divisionId: str
    divisionName: str
    academicYearCode: str
    batchId: Optional[str] = None
    batchName: Optional[str] = None
    sessionType: SessionType
    durationSlots: int
    groupSize: int
    requiredRoomType: RoomType
    eligibleFacultyIds: List[str]
    eligibleRoomIds: List[str]
    lockState: AssignmentLockState = AssignmentLockState.FLEXIBLE
    pinnedDay: Optional[str] = None
    pinnedStartSlot: Optional[int] = None
    pinnedFacultyId: Optional[str] = None
    pinnedRoomId: Optional[str] = None
    preferredDay: Optional[str] = None
    preferredStartSlot: Optional[int] = None
    preferredFacultyId: Optional[str] = None
    preferredRoomId: Optional[str] = None


class ValidationIssue(BaseModel):
    code: str
    severity: str  # "HARD" | "WARNING"
    message: str
    details: Dict[str, Any] = Field(default_factory=dict)


class ValidationSummary(BaseModel):
    facultyConflicts: int = 0
    divisionConflicts: int = 0
    batchConflicts: int = 0
    theoryPracticalGroupConflicts: int = 0
    roomConflicts: int = 0
    durationViolations: int = 0
    breakViolations: int = 0
    eligibilityViolations: int = 0
    roomSuitabilityViolations: int = 0
    unavailabilityViolations: int = 0
    requirementViolations: int = 0
    workloadViolations: int = 0


class ValidationReport(BaseModel):
    valid: bool
    hardConflicts: int
    warnings: List[ValidationIssue] = Field(default_factory=list)
    issues: List[ValidationIssue] = Field(default_factory=list)
    validationSummary: ValidationSummary = Field(default_factory=ValidationSummary)


class SolverMetrics(BaseModel):
    solverStatus: SolverOutcomeStatus
    executionTimeMs: float
    objectiveScore: Optional[float] = None
    bestBound: Optional[float] = None
    totalVariables: int = 0
    totalSessionsExpanded: int = 0
    scheduledSessions: int = 0
    unscheduledSessions: int = 0
    softPenaltyBreakdown: Dict[str, float] = Field(default_factory=dict)


class SolveResponse(BaseModel):
    success: bool
    solverStatus: SolverOutcomeStatus
    entries: List[TimetableEntryPayload] = Field(default_factory=list)
    unscheduledSessionIds: List[str] = Field(default_factory=list)
    diagnostics: List[str] = Field(default_factory=list)
    validationReport: ValidationReport
    metrics: SolverMetrics


class ValidateRequest(BaseModel):
    workingDays: List[str]
    timeSlots: List[TimeSlotConfig]
    divisions: List[DivisionConfig]
    batches: List[PracticalBatchConfig] = Field(default_factory=list)
    requirements: List[SubjectRequirementConfig]
    faculty: List[FacultyConfig]
    rooms: List[RoomConfig]
    entries: List[TimetableEntryPayload]
    lockedExternalEntries: List[TimetableEntryPayload] = Field(default_factory=list)


class PartialRegenerateRequest(SolveRequest):
    affectedSessionIds: List[str] = Field(default_factory=list)
    affectedFacultyIds: List[str] = Field(default_factory=list)
