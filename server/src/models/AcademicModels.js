import mongoose from 'mongoose';

const { Schema } = mongoose;

const AcademicYearSchema = new Schema(
  {
    _id: { type: String, required: true },
    organizationId: { type: String, index: true },
    departmentId: { type: String, required: true, index: true },
    code: { type: String, required: true }, // FE, SE, TE, BE, AY26-27
    name: { type: String, required: true },
    isCurrent: { type: Boolean, default: true },
  },
  { timestamps: true }
);

const SemesterSchema = new Schema(
  {
    _id: { type: String, required: true },
    organizationId: { type: String, index: true },
    departmentId: { type: String, required: true, index: true },
    academicYearId: { type: String, required: true, index: true },
    code: { type: String, required: true },
    name: { type: String, required: true },
    workingDays: {
      type: [String],
      default: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'],
    },
  },
  { timestamps: true }
);

const DivisionSchema = new Schema(
  {
    _id: { type: String, required: true },
    organizationId: { type: String, index: true },
    departmentId: { type: String, required: true, index: true },
    academicYearId: { type: String, index: true },
    academicYearCode: { type: String, required: true, index: true }, // FE, SE, TE, BE
    name: { type: String, required: true },
    studentCount: { type: Number, default: 60, min: 1 },
    designatedRoomId: { type: String },
  },
  { timestamps: true }
);

const PracticalBatchSchema = new Schema(
  {
    _id: { type: String, required: true },
    departmentId: { type: String, required: true, index: true },
    divisionId: { type: String, required: true, index: true },
    name: { type: String, required: true },
    studentCount: { type: Number, default: 20, min: 1 },
    designatedLabId: { type: String },
  },
  { timestamps: true }
);

const SubjectSchema = new Schema(
  {
    _id: { type: String, required: true },
    organizationId: { type: String, index: true },
    departmentId: { type: String, required: true, index: true },
    semesterId: { type: String, required: true, index: true },
    code: { type: String, required: true },
    name: { type: String, required: true },
    credits: { type: Number, default: 3 },
  },
  { timestamps: true }
);

const SubjectRequirementSchema = new Schema(
  {
    _id: { type: String, required: true },
    departmentId: { type: String, required: true, index: true },
    subjectId: { type: String, required: true, index: true },
    subjectCode: { type: String },
    subjectName: { type: String },
    semesterId: { type: String, required: true, index: true },
    divisionId: { type: String, required: true, index: true },
    academicYearCode: { type: String },
    theorySessionsPerWeek: { type: Number, default: 3, min: 0 },
    theoryDurationSlots: { type: Number, default: 1, min: 1 },
    practicalSessionsPerWeek: { type: Number, default: 0, min: 0 },
    practicalDurationSlots: { type: Number, default: 2, min: 1 },
    practicalBatchIds: { type: [String], default: [] },
    requiredRoomType: {
      type: String,
      enum: ['CLASSROOM', 'LABORATORY', 'SEMINAR_HALL'],
      default: 'CLASSROOM',
    },
    requiredLabType: {
      type: String,
      enum: ['CLASSROOM', 'LABORATORY', 'SEMINAR_HALL'],
      default: 'LABORATORY',
    },
    eligibleFacultyIds: { type: [String], default: [] },
    preassignedTheoryFacultyId: { type: String },
    preassignedBatchFacultyMap: { type: Schema.Types.Mixed, default: {} },
  },
  { timestamps: true }
);
SubjectRequirementSchema.index({ semesterId: 1, divisionId: 1, subjectId: 1 }, { unique: true });

const FacultySchema = new Schema(
  {
    _id: { type: String, required: true },
    organizationId: { type: String, index: true },
    departmentId: { type: String, required: true, index: true },
    name: { type: String, required: true },
    email: { type: String },
    facultyCode: { type: String },
    eligibleSubjectIds: { type: [String], default: [] },
    minWeeklyPeriods: { type: Number, default: 0, min: 0 },
    maxWeeklyPeriods: { type: Number, default: 20, min: 1 },
    maxConsecutivePeriods: { type: Number, default: 3, min: 1 },
  },
  { timestamps: true }
);

const FacultySubjectMappingSchema = new Schema(
  {
    departmentId: { type: String, required: true, index: true },
    facultyId: { type: String, required: true, index: true },
    subjectId: { type: String, required: true, index: true },
    isPrimary: { type: Boolean, default: true },
  },
  { timestamps: true }
);
FacultySubjectMappingSchema.index({ facultyId: 1, subjectId: 1 }, { unique: true });

const FacultyAvailabilitySchema = new Schema(
  {
    departmentId: { type: String, required: true, index: true },
    semesterId: { type: String, required: true, index: true },
    facultyId: { type: String, required: true, index: true },
    day: { type: String, required: true },
    slotIndex: { type: Number, required: true },
    available: { type: Boolean, default: true },
    preferred: { type: Boolean, default: false },
  },
  { timestamps: true }
);
FacultyAvailabilitySchema.index({ facultyId: 1, semesterId: 1, day: 1, slotIndex: 1 }, { unique: true });

const RoomSchema = new Schema(
  {
    _id: { type: String, required: true },
    departmentId: { type: String, required: true, index: true },
    name: { type: String, required: true },
    code: { type: String },
    roomType: {
      type: String,
      enum: ['CLASSROOM', 'LABORATORY', 'SEMINAR_HALL'],
      default: 'CLASSROOM',
    },
    capacity: { type: Number, default: 70, min: 1 },
    designatedForDivisionIds: { type: [String], default: [] },
  },
  { timestamps: true }
);

const RoomAvailabilitySchema = new Schema(
  {
    departmentId: { type: String, required: true, index: true },
    semesterId: { type: String, required: true, index: true },
    roomId: { type: String, required: true, index: true },
    day: { type: String, required: true },
    slotIndex: { type: Number, required: true },
    available: { type: Boolean, default: true },
  },
  { timestamps: true }
);
RoomAvailabilitySchema.index({ roomId: 1, semesterId: 1, day: 1, slotIndex: 1 }, { unique: true });

const TimeSlotSchema = new Schema(
  {
    departmentId: { type: String, required: true, index: true },
    semesterId: { type: String, required: true, index: true },
    slotIndex: { type: Number, required: true },
    label: { type: String, required: true },
    startTime: { type: String, required: true },
    endTime: { type: String, required: true },
    isBreak: { type: Boolean, default: false },
    isLunchBreak: { type: Boolean, default: false },
    isNonTeaching: { type: Boolean, default: false },
  },
  { timestamps: true }
);
TimeSlotSchema.index({ departmentId: 1, semesterId: 1, slotIndex: 1 }, { unique: true });

const SchedulingConstraintSchema = new Schema(
  {
    departmentId: { type: String, required: true, index: true },
    semesterId: { type: String, required: true, index: true },
    softWeights: {
      minimizeStudentGaps: { type: Number, default: 12 },
      minimizeFacultyGaps: { type: Number, default: 10 },
      balanceFacultyWorkload: { type: Number, default: 15 },
      spreadSubjectAcrossDays: { type: Number, default: 18 },
      spreadPracticalsAcrossWeek: { type: Number, default: 14 },
      respectFacultyPreferences: { type: Number, default: 8 },
      avoidExcessiveConsecutiveLectures: { type: Number, default: 16 },
      preferDesignatedRooms: { type: Number, default: 10 },
      preservePreferredAssignments: { type: Number, default: 25 },
    },
    solverSettings: {
      timeLimitSeconds: { type: Number, default: 15 },
      numWorkers: { type: Number, default: 4 },
      autoAllocateFaculty: { type: Boolean, default: true },
      maxConsecutiveTheoryPerDayPerDivision: { type: Number, default: 2 },
    },
  },
  { timestamps: true }
);
SchedulingConstraintSchema.index({ departmentId: 1, semesterId: 1 }, { unique: true });

const TimetableJobSchema = new Schema(
  {
    departmentId: { type: String, required: true, index: true },
    generationMode: { type: String, enum: ['YEAR_WISE', 'DEPARTMENT_WIDE'], required: true },
    selectedYear: { type: String },
    academicYearId: { type: String, required: true },
    semesterId: { type: String, required: true, index: true },
    status: {
      type: String,
      enum: [
        'QUEUED',
        'VALIDATING',
        'GENERATING',
        'OPTIMIZING',
        'VALIDATING_RESULT',
        'COMPLETED',
        'INFEASIBLE',
        'FAILED',
      ],
      default: 'QUEUED',
      index: true,
    },
    progress: { type: Number, default: 0 },
    startedAt: { type: Date, default: Date.now },
    completedAt: { type: Date },
    errorDetails: { type: Schema.Types.Mixed },
    solverMetrics: { type: Schema.Types.Mixed },
    resultVersionId: { type: String },
  },
  { timestamps: true }
);

const TimetableVersionSchema = new Schema(
  {
    academicYearId: { type: String, required: true },
    semesterId: { type: String, required: true, index: true },
    departmentId: { type: String, required: true, index: true },
    generationMode: { type: String, enum: ['YEAR_WISE', 'DEPARTMENT_WIDE'], required: true },
    selectedYear: { type: String },
    versionNumber: { type: Number, required: true },
    revision: { type: Number, default: 1 }, // Optimistic concurrency lock
    status: {
      type: String,
      enum: ['DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'PUBLISHED', 'ARCHIVED'],
      default: 'DRAFT',
      index: true,
    },
    solverStatus: { type: String },
    objectiveScore: { type: Number },
    bestBound: { type: Number },
    solverMetrics: { type: Schema.Types.Mixed },
    validationReport: { type: Schema.Types.Mixed },
    diagnostics: { type: [String], default: [] },
    generatedAt: { type: Date, default: Date.now },
    generatedBy: { type: String },
    approvedBy: { type: String },
    approvedAt: { type: Date },
    publishedBy: { type: String },
    publishedAt: { type: Date },
  },
  { timestamps: true }
);
TimetableVersionSchema.index({ departmentId: 1, semesterId: 1, versionNumber: 1 }, { unique: true });

const TimetableEntrySchema = new Schema(
  {
    timetableVersionId: { type: String, required: true, index: true },
    semesterId: { type: String, required: true, index: true },
    departmentId: { type: String, required: true, index: true },
    sessionId: { type: String },
    subjectId: { type: String, required: true },
    subjectCode: { type: String },
    subjectName: { type: String },
    divisionId: { type: String, required: true, index: true },
    divisionName: { type: String },
    academicYearCode: { type: String },
    batchId: { type: String, default: null },
    batchName: { type: String },
    facultyId: { type: String, required: true, index: true },
    facultyName: { type: String },
    roomId: { type: String, required: true, index: true },
    roomName: { type: String },
    day: { type: String, required: true },
    startSlot: { type: Number, required: true },
    durationSlots: { type: Number, default: 1 },
    sessionType: { type: String, enum: ['THEORY', 'PRACTICAL'], default: 'THEORY' },
    lockState: { type: String, enum: ['LOCKED', 'FLEXIBLE', 'PREFERRED'], default: 'FLEXIBLE' },
    status: { type: String, default: 'ACTIVE' },
  },
  { timestamps: true }
);
TimetableEntrySchema.index({ timetableVersionId: 1, divisionId: 1, day: 1, startSlot: 1 });
TimetableEntrySchema.index({ timetableVersionId: 1, facultyId: 1, day: 1, startSlot: 1 });
TimetableEntrySchema.index({ timetableVersionId: 1, roomId: 1, day: 1, startSlot: 1 });

const TimetableApprovalSchema = new Schema(
  {
    timetableVersionId: { type: String, required: true, index: true },
    action: { type: String, enum: ['APPROVED', 'PUBLISHED', 'ROLLED_BACK', 'REJECTED'], required: true },
    actorUid: { type: String, required: true },
    actorName: { type: String },
    actorRole: { type: String },
    notes: { type: String },
    timestamp: { type: Date, default: Date.now },
  },
  { timestamps: true }
);

const TimetableChangeLogSchema = new Schema(
  {
    timetableVersionId: { type: String, required: true, index: true },
    previousVersionId: { type: String },
    changeType: { type: String, required: true },
    summary: { type: String, required: true },
    diffEntries: { type: Schema.Types.Mixed, default: [] },
    actorUid: { type: String },
    actorName: { type: String },
  },
  { timestamps: true }
);

export const AcademicYear = mongoose.model('AcademicYear', AcademicYearSchema);
export const Semester = mongoose.model('Semester', SemesterSchema);
export const DivisionModel = mongoose.model('Division', DivisionSchema);
export const PracticalBatch = mongoose.model('PracticalBatch', PracticalBatchSchema);
export const Subject = mongoose.model('Subject', SubjectSchema);
export const SubjectRequirement = mongoose.model('SubjectRequirement', SubjectRequirementSchema);
export const Faculty = mongoose.model('Faculty', FacultySchema);
export const FacultySubjectMapping = mongoose.model('FacultySubjectMapping', FacultySubjectMappingSchema);
export const FacultyAvailability = mongoose.model('FacultyAvailability', FacultyAvailabilitySchema);
export const Room = mongoose.model('Room', RoomSchema);
export const RoomAvailability = mongoose.model('RoomAvailability', RoomAvailabilitySchema);
export const TimeSlot = mongoose.model('TimeSlot', TimeSlotSchema);
export const SchedulingConstraint = mongoose.model('SchedulingConstraint', SchedulingConstraintSchema);
export const TimetableJob = mongoose.model('TimetableJob', TimetableJobSchema);
export const TimetableVersion = mongoose.model('TimetableVersion', TimetableVersionSchema);
export const TimetableEntry = mongoose.model('TimetableEntry', TimetableEntrySchema);
export const TimetableApproval = mongoose.model('TimetableApproval', TimetableApprovalSchema);
export const TimetableChangeLog = mongoose.model('TimetableChangeLog', TimetableChangeLogSchema);
