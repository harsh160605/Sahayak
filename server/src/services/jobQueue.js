import {
  DivisionModel,
  Faculty,
  FacultyAvailability,
  PracticalBatch,
  Room,
  RoomAvailability,
  SchedulingConstraint,
  Subject,
  SubjectRequirement,
  TimeSlot,
  TimetableChangeLog,
  TimetableEntry,
  TimetableJob,
  TimetableVersion,
} from '../models/AcademicModels.js';
import {
  regenerateWithCpSatEngine,
  solveWithCpSatEngine,
} from './pythonSolverClient.js';
import { validateTimetableSchedule } from './validationEngine.js';

export async function assembleSolverInputFromMongo({
  departmentId,
  academicYearId,
  semesterId,
  generationMode = 'DEPARTMENT_WIDE',
  selectedYear = null,
  softWeightsOverride = null,
  solverSettingsOverride = null,
  existingVersionId = null,
}) {
  const [
    divisions,
    batches,
    subjects,
    requirements,
    faculty,
    facAvail,
    rooms,
    roomAvail,
    timeSlots,
    constraintsDoc,
    publishedVersions,
  ] = await Promise.all([
    DivisionModel.find({ departmentId }).lean(),
    PracticalBatch.find({ departmentId }).lean(),
    Subject.find({ departmentId, semesterId }).lean(),
    SubjectRequirement.find({ departmentId, semesterId }).lean(),
    Faculty.find({ departmentId }).lean(),
    FacultyAvailability.find({ departmentId, semesterId }).lean(),
    Room.find({ departmentId }).lean(),
    RoomAvailability.find({ departmentId, semesterId }).lean(),
    TimeSlot.find({ departmentId, semesterId }).sort({ slotIndex: 1 }).lean(),
    SchedulingConstraint.findOne({ departmentId, semesterId }).lean(),
    TimetableVersion.find({
      departmentId,
      semesterId,
      status: 'PUBLISHED',
    }).lean(),
  ]);

  // Map unavailable / preferred slots per faculty & room
  const facUnavailMap = new Map();
  const facPrefMap = new Map();
  for (const row of facAvail) {
    const k = `${row.day}:${row.slotIndex}`;
    if (row.available === false) {
      if (!facUnavailMap.has(row.facultyId)) facUnavailMap.set(row.facultyId, []);
      facUnavailMap.get(row.facultyId).push(k);
    }
    if (row.preferred) {
      if (!facPrefMap.has(row.facultyId)) facPrefMap.set(row.facultyId, []);
      facPrefMap.get(row.facultyId).push(k);
    }
  }

  const roomUnavailMap = new Map();
  for (const row of roomAvail) {
    if (row.available === false) {
      if (!roomUnavailMap.has(row.roomId)) roomUnavailMap.set(row.roomId, []);
      roomUnavailMap.get(row.roomId).push(`${row.day}:${row.slotIndex}`);
    }
  }

  // External resource reservations from OTHER published years when running YEAR_WISE
  let lockedExternalEntries = [];
  if (generationMode === 'YEAR_WISE' && selectedYear && publishedVersions.length > 0) {
    const targetDivIds = new Set(
      divisions
        .filter((d) => String(d.academicYearCode).toUpperCase() === String(selectedYear).toUpperCase())
        .map((d) => String(d._id))
    );
    const pubVerIds = publishedVersions.map((v) => String(v._id));
    const allPubEntries = await TimetableEntry.find({
      timetableVersionId: { $in: pubVerIds },
    }).lean();
    lockedExternalEntries = allPubEntries
      .filter((e) => !targetDivIds.has(String(e.divisionId)))
      .map((e) => ({
        id: String(e._id),
        sessionId: e.sessionId,
        subjectId: e.subjectId,
        subjectCode: e.subjectCode,
        subjectName: e.subjectName,
        divisionId: e.divisionId,
        divisionName: e.divisionName,
        academicYearCode: e.academicYearCode,
        batchId: e.batchId || null,
        batchName: e.batchName || null,
        facultyId: e.facultyId,
        facultyName: e.facultyName,
        roomId: e.roomId,
        roomName: e.roomName,
        day: e.day,
        startSlot: e.startSlot,
        durationSlots: e.durationSlots || 1,
        sessionType: e.sessionType || 'THEORY',
        lockState: 'LOCKED',
      }));
  }

  let existingEntries = [];
  if (existingVersionId) {
    const rawExisting = await TimetableEntry.find({ timetableVersionId: existingVersionId }).lean();
    existingEntries = rawExisting.map((e) => ({
      id: String(e._id),
      sessionId: e.sessionId,
      subjectId: e.subjectId,
      subjectCode: e.subjectCode,
      subjectName: e.subjectName,
      divisionId: e.divisionId,
      divisionName: e.divisionName,
      academicYearCode: e.academicYearCode,
      batchId: e.batchId || null,
      batchName: e.batchName || null,
      facultyId: e.facultyId,
      facultyName: e.facultyName,
      roomId: e.roomId,
      roomName: e.roomName,
      day: e.day,
      startSlot: e.startSlot,
      durationSlots: e.durationSlots || 1,
      sessionType: e.sessionType || 'THEORY',
      lockState: e.lockState || 'FLEXIBLE',
    }));
  }

  const workingDays = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'];
  return {
    departmentId,
    academicYearId,
    semesterId,
    generationMode,
    selectedYear,
    workingDays,
    timeSlots: timeSlots.map((ts) => ({
      slotIndex: ts.slotIndex,
      label: ts.label,
      startTime: ts.startTime,
      endTime: ts.endTime,
      isBreak: Boolean(ts.isBreak),
      isLunchBreak: Boolean(ts.isLunchBreak),
      isNonTeaching: Boolean(ts.isNonTeaching),
    })),
    divisions: divisions.map((d) => ({
      id: String(d._id),
      departmentId: d.departmentId,
      academicYearCode: d.academicYearCode,
      name: d.name,
      studentCount: d.studentCount || 60,
      designatedRoomId: d.designatedRoomId || null,
    })),
    batches: batches.map((b) => ({
      id: String(b._id),
      divisionId: b.divisionId,
      name: b.name,
      studentCount: b.studentCount || 20,
      designatedLabId: b.designatedLabId || null,
    })),
    subjects: subjects.map((s) => ({
      id: String(s._id),
      code: s.code,
      name: s.name,
      semesterId: s.semesterId,
      departmentId: s.departmentId,
    })),
    requirements: requirements.map((r) => ({
      id: String(r._id),
      subjectId: r.subjectId,
      subjectCode: r.subjectCode,
      subjectName: r.subjectName,
      semesterId: r.semesterId,
      divisionId: r.divisionId,
      academicYearCode: r.academicYearCode,
      theorySessionsPerWeek: r.theorySessionsPerWeek ?? 0,
      theoryDurationSlots: r.theoryDurationSlots ?? 1,
      practicalSessionsPerWeek: r.practicalSessionsPerWeek ?? 0,
      practicalDurationSlots: r.practicalDurationSlots ?? 2,
      practicalBatchIds: r.practicalBatchIds || [],
      requiredRoomType: r.requiredRoomType || 'CLASSROOM',
      requiredLabType: r.requiredLabType || 'LABORATORY',
      eligibleFacultyIds: r.eligibleFacultyIds || [],
      preassignedTheoryFacultyId: r.preassignedTheoryFacultyId || null,
      preassignedBatchFacultyMap: r.preassignedBatchFacultyMap || {},
    })),
    faculty: faculty.map((f) => ({
      id: String(f._id),
      name: f.name,
      email: f.email,
      departmentId: f.departmentId,
      eligibleSubjectIds: f.eligibleSubjectIds || [],
      minWeeklyPeriods: f.minWeeklyPeriods ?? 0,
      maxWeeklyPeriods: f.maxWeeklyPeriods ?? 20,
      maxConsecutivePeriods: f.maxConsecutivePeriods ?? 3,
      unavailableSlots: facUnavailMap.get(String(f._id)) || [],
      preferredSlots: facPrefMap.get(String(f._id)) || [],
    })),
    rooms: rooms.map((r) => ({
      id: String(r._id),
      name: r.name,
      code: r.code,
      roomType: r.roomType || 'CLASSROOM',
      capacity: r.capacity || 70,
      unavailableSlots: roomUnavailMap.get(String(r._id)) || [],
      designatedForDivisionIds: r.designatedForDivisionIds || [],
    })),
    lockedExternalEntries,
    existingEntries,
    softWeights: softWeightsOverride || constraintsDoc?.softWeights || undefined,
    solverSettings: solverSettingsOverride || constraintsDoc?.solverSettings || undefined,
  };
}

export async function enqueueTimetableJob({
  departmentId,
  academicYearId,
  semesterId,
  generationMode,
  selectedYear,
  softWeights,
  solverSettings,
  workingDays,
  actorUid,
  actorName,
  isPartialRegen = false,
  existingVersionId = null,
  affectedSessionIds = [],
  affectedFacultyIds = [],
}) {
  const job = await TimetableJob.create({
    departmentId,
    academicYearId,
    semesterId,
    generationMode,
    selectedYear,
    status: 'QUEUED',
    progress: 10,
    startedAt: new Date(),
  });

  // Execute asynchronously so HTTP response returns jobId immediately (with polling support)
  setImmediate(async () => {
    try {
      await TimetableJob.findByIdAndUpdate(job._id, { status: 'VALIDATING', progress: 25 });
      const solverInput = await assembleSolverInputFromMongo({
        departmentId,
        academicYearId,
        semesterId,
        generationMode,
        selectedYear,
        softWeightsOverride: softWeights,
        solverSettingsOverride: solverSettings,
        existingVersionId,
      });

      if (Array.isArray(workingDays) && workingDays.length > 0) {
        solverInput.workingDays = workingDays;
      }

      await TimetableJob.findByIdAndUpdate(job._id, { status: 'GENERATING', progress: 45 });

      await TimetableJob.findByIdAndUpdate(job._id, { status: 'OPTIMIZING', progress: 65 });
      const engineResult = isPartialRegen
        ? await regenerateWithCpSatEngine({
            ...solverInput,
            affectedSessionIds,
            affectedFacultyIds,
          })
        : await solveWithCpSatEngine(solverInput);

      await TimetableJob.findByIdAndUpdate(job._id, { status: 'VALIDATING_RESULT', progress: 85 });

      // Independent Node validation check (Section 12)
      const scopedDivs =
        generationMode === 'YEAR_WISE' && selectedYear
          ? solverInput.divisions.filter(
              (d) => d.academicYearCode.toUpperCase() === selectedYear.toUpperCase()
            )
          : solverInput.divisions;
      const scopedDivIds = new Set(scopedDivs.map((d) => d.id));
      const scopedBatches = solverInput.batches.filter((b) => scopedDivIds.has(b.divisionId));
      const scopedReqs = solverInput.requirements.filter((r) => scopedDivIds.has(r.divisionId));

      const independentValidation = engineResult.entries?.length
        ? validateTimetableSchedule({
            workingDays: solverInput.workingDays,
            timeSlots: solverInput.timeSlots,
            divisions: scopedDivs,
            batches: scopedBatches,
            requirements: scopedReqs,
            faculty: solverInput.faculty,
            rooms: solverInput.rooms,
            entries: engineResult.entries,
            lockedExternalEntries: solverInput.lockedExternalEntries,
          })
        : engineResult.validationReport;

      const lastVer = await TimetableVersion.findOne({ departmentId, semesterId })
        .sort({ versionNumber: -1 })
        .lean();
      const nextVersionNum = (lastVer?.versionNumber || 0) + 1;

      const versionDoc = await TimetableVersion.create({
        academicYearId,
        semesterId,
        departmentId,
        generationMode,
        selectedYear,
        versionNumber: nextVersionNum,
        revision: 1,
        status: 'DRAFT',
        solverStatus: engineResult.solverStatus,
        objectiveScore: engineResult.metrics?.objectiveScore ?? null,
        bestBound: engineResult.metrics?.bestBound ?? null,
        solverMetrics: engineResult.metrics,
        validationReport: independentValidation,
        diagnostics: engineResult.diagnostics || [],
        generatedBy: actorUid,
      });

      if (engineResult.entries && engineResult.entries.length > 0) {
        const docsToInsert = engineResult.entries.map((e) => ({
          ...e,
          timetableVersionId: String(versionDoc._id),
          semesterId,
          departmentId,
          status: 'ACTIVE',
        }));
        await TimetableEntry.insertMany(docsToInsert);
      }

      if (isPartialRegen && existingVersionId) {
        await TimetableChangeLog.create({
          timetableVersionId: String(versionDoc._id),
          previousVersionId: existingVersionId,
          changeType: 'PARTIAL_REGENERATION',
          summary: `Partially regenerated from version ${existingVersionId}; preserved unaffected LOCKED entries.`,
          actorUid,
          actorName,
        });
      }

      const finalStatus =
        engineResult.success && independentValidation.valid
          ? 'COMPLETED'
          : engineResult.solverStatus === 'INFEASIBLE' || engineResult.solverStatus === 'INVALID_INPUT'
            ? 'INFEASIBLE'
            : 'FAILED';

      await TimetableJob.findByIdAndUpdate(job._id, {
        status: finalStatus,
        progress: 100,
        completedAt: new Date(),
        solverMetrics: engineResult.metrics,
        resultVersionId: String(versionDoc._id),
        errorDetails: finalStatus === 'COMPLETED' ? null : engineResult.diagnostics,
      });
    } catch (err) {
      await TimetableJob.findByIdAndUpdate(job._id, {
        status: 'FAILED',
        progress: 100,
        completedAt: new Date(),
        errorDetails: err.message,
      });
    }
  });

  return job;
}
