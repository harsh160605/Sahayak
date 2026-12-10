import express from 'express';
import {
  DivisionModel,
  Faculty,
  FacultyAvailability,
  FacultySubjectMapping,
  PracticalBatch,
  Room,
  RoomAvailability,
  SchedulingConstraint,
  Subject,
  SubjectRequirement,
  TimeSlot,
  TimetableApproval,
  TimetableChangeLog,
  TimetableEntry,
  TimetableJob,
  TimetableVersion,
} from '../models/AcademicModels.js';
import { authenticateErpUser, requireTimetableManager } from '../middleware/auth.js';
import { assembleSolverInputFromMongo, enqueueTimetableJob } from '../services/jobQueue.js';
import {
  checkPythonEngineHealth,
  validateInputsWithEngine,
} from '../services/pythonSolverClient.js';
import { validateTimetableSchedule } from '../services/validationEngine.js';
import {
  explainTimetableDecision,
  parseNaturalLanguageConstraint,
} from '../services/aiAssistantService.js';

const router = express.Router();

router.use(authenticateErpUser);

// =========================================================================
// HEALTH & ERP SYNC HELPER
// =========================================================================

router.get('/engine-health', async (_req, res) => {
  const health = await checkPythonEngineHealth();
  res.json(health);
});

/**
 * Syncs existing ERP master entities (divisions, courses/subjects, faculty)
 * into MongoDB without duplicating unrelated modules, and bootstraps default rooms/time-slots if empty.
 */
router.post('/sync-erp', requireTimetableManager, async (req, res) => {
  try {
    const {
      departmentId,
      semesterId = 'sem_current',
      divisions = [],
      batches = [],
      subjects = [],
      faculty = [],
      rooms = [],
      timeSlots = [],
      requirements = [],
    } = req.body;

    if (!departmentId) {
      return res.status(400).json({ error: 'departmentId is required.' });
    }

    for (const d of divisions) {
      await DivisionModel.findByIdAndUpdate(
        d.id,
        {
          _id: d.id,
          departmentId,
          academicYearId: d.academicYearId || 'ay_2026_27',
          academicYearCode: d.academicYearCode || 'TE',
          name: d.name,
          studentCount: d.studentCount || 60,
          designatedRoomId: d.designatedRoomId,
        },
        { upsert: true, new: true }
      );
    }

    for (const b of batches) {
      await PracticalBatch.findByIdAndUpdate(
        b.id,
        {
          _id: b.id,
          departmentId,
          divisionId: b.divisionId,
          name: b.name,
          studentCount: b.studentCount || 20,
          designatedLabId: b.designatedLabId,
        },
        { upsert: true, new: true }
      );
    }

    for (const s of subjects) {
      await Subject.findByIdAndUpdate(
        s.id,
        {
          _id: s.id,
          departmentId,
          semesterId,
          code: s.code,
          name: s.name,
          credits: s.credits || 3,
        },
        { upsert: true, new: true }
      );
    }

    for (const f of faculty) {
      await Faculty.findByIdAndUpdate(
        f.id,
        {
          _id: f.id,
          departmentId,
          name: f.name,
          email: f.email,
          facultyCode: f.facultyCode,
          eligibleSubjectIds: f.eligibleSubjectIds || [],
          minWeeklyPeriods: f.minWeeklyPeriods ?? 0,
          maxWeeklyPeriods: f.maxWeeklyPeriods ?? 20,
          maxConsecutivePeriods: f.maxConsecutivePeriods ?? 3,
        },
        { upsert: true, new: true }
      );
    }

    for (const r of rooms) {
      await Room.findByIdAndUpdate(
        r.id,
        {
          _id: r.id,
          departmentId,
          name: r.name,
          code: r.code || r.name,
          roomType: r.roomType || 'CLASSROOM',
          capacity: r.capacity || 70,
          designatedForDivisionIds: r.designatedForDivisionIds || [],
        },
        { upsert: true, new: true }
      );
    }

    for (const ts of timeSlots) {
      await TimeSlot.findOneAndUpdate(
        { departmentId, semesterId, slotIndex: ts.slotIndex },
        { departmentId, semesterId, ...ts },
        { upsert: true, new: true }
      );
    }

    for (const rq of requirements) {
      const id = rq.id || `req_${rq.divisionId}_${rq.subjectId}`;
      await SubjectRequirement.findOneAndUpdate(
        { semesterId, divisionId: rq.divisionId, subjectId: rq.subjectId },
        {
          _id: id,
          departmentId,
          semesterId,
          ...rq,
        },
        { upsert: true, new: true }
      );
    }

    res.json({ synced: true, departmentId, semesterId });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// =========================================================================
// SECTION 8: CONFIGURATION APIs
// =========================================================================

router.get('/subjects', async (req, res) => {
  const { departmentId, semesterId } = req.query;
  const filter = {};
  if (departmentId) filter.departmentId = String(departmentId);
  if (semesterId) filter.semesterId = String(semesterId);
  const [subjects, requirements] = await Promise.all([
    Subject.find(filter).lean(),
    SubjectRequirement.find(filter).lean(),
  ]);
  res.json({ subjects, requirements });
});

router.post('/subjects/requirements', requireTimetableManager, async (req, res) => {
  const body = req.body;
  const id = body.id || `req_${body.divisionId}_${body.subjectId}`;
  const doc = await SubjectRequirement.findOneAndUpdate(
    { semesterId: body.semesterId, divisionId: body.divisionId, subjectId: body.subjectId },
    { _id: id, ...body },
    { upsert: true, new: true }
  );
  res.json(doc);
});

router.get('/faculty', async (req, res) => {
  const { departmentId } = req.query;
  const filter = departmentId ? { departmentId: String(departmentId) } : {};
  const [faculty, mappings] = await Promise.all([
    Faculty.find(filter).lean(),
    FacultySubjectMapping.find(filter).lean(),
  ]);
  res.json({ faculty, mappings });
});

router.post('/faculty/config', requireTimetableManager, async (req, res) => {
  const f = req.body;
  const updated = await Faculty.findByIdAndUpdate(f.id, { _id: f.id, ...f }, { upsert: true, new: true });
  res.json(updated);
});

router.get('/divisions', async (req, res) => {
  const { departmentId } = req.query;
  const filter = departmentId ? { departmentId: String(departmentId) } : {};
  const divisions = await DivisionModel.find(filter).lean();
  res.json({ divisions });
});

router.get('/batches', async (req, res) => {
  const { departmentId, divisionId } = req.query;
  const filter = {};
  if (departmentId) filter.departmentId = String(departmentId);
  if (divisionId) filter.divisionId = String(divisionId);
  const batches = await PracticalBatch.find(filter).lean();
  res.json({ batches });
});

router.post('/batches', requireTimetableManager, async (req, res) => {
  const b = req.body;
  const id = b.id || `batch_${b.divisionId}_${b.name.replace(/\s+/g, '_').toLowerCase()}`;
  const doc = await PracticalBatch.findByIdAndUpdate(id, { _id: id, ...b }, { upsert: true, new: true });
  res.json(doc);
});

router.get('/rooms', async (req, res) => {
  const { departmentId } = req.query;
  const filter = departmentId ? { departmentId: String(departmentId) } : {};
  const rooms = await Room.find(filter).lean();
  res.json({ rooms });
});

router.post('/rooms', requireTimetableManager, async (req, res) => {
  const r = req.body;
  const id = r.id || `room_${Date.now()}`;
  const doc = await Room.findByIdAndUpdate(id, { _id: id, ...r }, { upsert: true, new: true });
  res.json(doc);
});

router.get('/time-slots', async (req, res) => {
  const { departmentId, semesterId } = req.query;
  const filter = {};
  if (departmentId) filter.departmentId = String(departmentId);
  if (semesterId) filter.semesterId = String(semesterId);
  const timeSlots = await TimeSlot.find(filter).sort({ slotIndex: 1 }).lean();
  res.json({ timeSlots });
});

router.post('/time-slots', requireTimetableManager, async (req, res) => {
  const { departmentId, semesterId, timeSlots = [] } = req.body;
  await TimeSlot.deleteMany({ departmentId, semesterId });
  const inserted = await TimeSlot.insertMany(
    timeSlots.map((ts) => ({ departmentId, semesterId, ...ts }))
  );
  res.json({ timeSlots: inserted });
});

router.get('/availability', async (req, res) => {
  const { departmentId, semesterId } = req.query;
  const filter = {};
  if (departmentId) filter.departmentId = String(departmentId);
  if (semesterId) filter.semesterId = String(semesterId);
  const [facultyAvailability, roomAvailability, constraints] = await Promise.all([
    FacultyAvailability.find(filter).lean(),
    RoomAvailability.find(filter).lean(),
    SchedulingConstraint.findOne(filter).lean(),
  ]);
  res.json({ facultyAvailability, roomAvailability, constraints });
});

router.post('/availability/faculty', requireTimetableManager, async (req, res) => {
  const { departmentId, semesterId, facultyId, updates = [] } = req.body;
  for (const item of updates) {
    await FacultyAvailability.findOneAndUpdate(
      { facultyId, semesterId, day: item.day, slotIndex: item.slotIndex },
      {
        departmentId,
        semesterId,
        facultyId,
        day: item.day,
        slotIndex: item.slotIndex,
        available: item.available ?? true,
        preferred: item.preferred ?? false,
      },
      { upsert: true, new: true }
    );
  }
  const rows = await FacultyAvailability.find({ departmentId, semesterId, facultyId }).lean();
  res.json({ facultyAvailability: rows });
});

router.post('/constraints', requireTimetableManager, async (req, res) => {
  const { departmentId, semesterId, softWeights, solverSettings } = req.body;
  const doc = await SchedulingConstraint.findOneAndUpdate(
    { departmentId, semesterId },
    { departmentId, semesterId, softWeights, solverSettings },
    { upsert: true, new: true }
  );
  res.json(doc);
});

// =========================================================================
// SECTION 8: GENERATION APIs (ASYNC QUEUE + CP-SAT)
// =========================================================================

router.post('/validate-inputs', requireTimetableManager, async (req, res) => {
  try {
    const {
      departmentId,
      academicYearId = 'ay_2026_27',
      semesterId = 'sem_current',
      generationMode = 'DEPARTMENT_WIDE',
      selectedYear = null,
      softWeights,
      solverSettings,
    } = req.body;

    const input = await assembleSolverInputFromMongo({
      departmentId,
      academicYearId,
      semesterId,
      generationMode,
      selectedYear,
      softWeightsOverride: softWeights,
      solverSettingsOverride: solverSettings,
    });
    const report = await validateInputsWithEngine(input);
    res.json(report);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/generate', requireTimetableManager, async (req, res) => {
  try {
    const {
      departmentId,
      academicYearId = 'ay_2026_27',
      semesterId = 'sem_current',
      generationMode = 'DEPARTMENT_WIDE',
      selectedYear = null,
      softWeights,
      solverSettings,
      workingDays,
    } = req.body;

    if (!departmentId) {
      return res.status(400).json({ error: 'departmentId is required.' });
    }
    if (generationMode === 'YEAR_WISE' && !selectedYear) {
      return res.status(400).json({ error: 'selectedYear (FE/SE/TE/BE) is required in YEAR_WISE mode.' });
    }

    const job = await enqueueTimetableJob({
      departmentId,
      academicYearId,
      semesterId,
      generationMode,
      selectedYear,
      softWeights,
      solverSettings,
      workingDays,
      actorUid: req.erpUser.uid,
      actorName: req.erpUser.name,
    });

    res.status(202).json({ jobId: String(job._id), status: job.status, progress: job.progress });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/jobs/:jobId', async (req, res) => {
  const job = await TimetableJob.findById(req.params.jobId).lean();
  if (!job) return res.status(404).json({ error: 'Job not found.' });
  res.json(job);
});

router.get('/jobs/:jobId/result', async (req, res) => {
  const job = await TimetableJob.findById(req.params.jobId).lean();
  if (!job) return res.status(404).json({ error: 'Job not found.' });
  if (!job.resultVersionId) {
    return res.json({ job, version: null, entries: [] });
  }
  const [version, entries] = await Promise.all([
    TimetableVersion.findById(job.resultVersionId).lean(),
    TimetableEntry.find({ timetableVersionId: job.resultVersionId }).lean(),
  ]);
  res.json({ job, version, entries });
});

router.post('/:id/optimize', requireTimetableManager, async (req, res) => {
  try {
    const existing = await TimetableVersion.findById(req.params.id).lean();
    if (!existing) return res.status(404).json({ error: 'Timetable version not found.' });

    const job = await enqueueTimetableJob({
      departmentId: existing.departmentId,
      academicYearId: existing.academicYearId,
      semesterId: existing.semesterId,
      generationMode: existing.generationMode,
      selectedYear: existing.selectedYear,
      softWeights: req.body.softWeights,
      solverSettings: req.body.solverSettings,
      actorUid: req.erpUser.uid,
      actorName: req.erpUser.name,
      existingVersionId: String(existing._id),
    });

    res.status(202).json({ jobId: String(job._id), status: job.status });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/:id/regenerate', requireTimetableManager, async (req, res) => {
  try {
    const existing = await TimetableVersion.findById(req.params.id).lean();
    if (!existing) return res.status(404).json({ error: 'Timetable version not found.' });

    const job = await enqueueTimetableJob({
      departmentId: existing.departmentId,
      academicYearId: existing.academicYearId,
      semesterId: existing.semesterId,
      generationMode: existing.generationMode,
      selectedYear: existing.selectedYear,
      softWeights: req.body.softWeights,
      solverSettings: req.body.solverSettings,
      actorUid: req.erpUser.uid,
      actorName: req.erpUser.name,
      isPartialRegen: true,
      existingVersionId: String(existing._id),
      affectedSessionIds: req.body.affectedSessionIds || [],
      affectedFacultyIds: req.body.affectedFacultyIds || [],
    });

    res.status(202).json({ jobId: String(job._id), status: job.status });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// =========================================================================
// SECTION 8: TIMETABLE VERSION & FILTER VIEW APIs
// =========================================================================

router.get('/versions', async (req, res) => {
  const { departmentId, semesterId } = req.query;
  const filter = {};
  if (departmentId) filter.departmentId = String(departmentId);
  if (semesterId) filter.semesterId = String(semesterId);
  const versions = await TimetableVersion.find(filter).sort({ versionNumber: -1 }).lean();
  res.json({ versions });
});

router.get('/division/:divisionId', async (req, res) => {
  const { divisionId } = req.params;
  const { versionId } = req.query;
  let targetVersionId = versionId ? String(versionId) : null;
  if (!targetVersionId) {
    const pub = await TimetableVersion.findOne({ status: 'PUBLISHED' }).sort({ publishedAt: -1 }).lean();
    targetVersionId = pub ? String(pub._id) : null;
  }
  if (!targetVersionId) return res.json({ version: null, entries: [] });
  const [version, entries] = await Promise.all([
    TimetableVersion.findById(targetVersionId).lean(),
    TimetableEntry.find({ timetableVersionId: targetVersionId, divisionId }).lean(),
  ]);
  res.json({ version, entries });
});

router.get('/faculty/:facultyId', async (req, res) => {
  const { facultyId } = req.params;
  const { versionId } = req.query;
  let targetVersionId = versionId ? String(versionId) : null;
  if (!targetVersionId) {
    const pub = await TimetableVersion.findOne({ status: 'PUBLISHED' }).sort({ publishedAt: -1 }).lean();
    targetVersionId = pub ? String(pub._id) : null;
  }
  if (!targetVersionId) return res.json({ version: null, entries: [] });
  const [version, entries] = await Promise.all([
    TimetableVersion.findById(targetVersionId).lean(),
    TimetableEntry.find({ timetableVersionId: targetVersionId, facultyId }).lean(),
  ]);
  res.json({ version, entries });
});

router.get('/room/:roomId', async (req, res) => {
  const { roomId } = req.params;
  const { versionId } = req.query;
  let targetVersionId = versionId ? String(versionId) : null;
  if (!targetVersionId) {
    const pub = await TimetableVersion.findOne({ status: 'PUBLISHED' }).sort({ publishedAt: -1 }).lean();
    targetVersionId = pub ? String(pub._id) : null;
  }
  if (!targetVersionId) return res.json({ version: null, entries: [] });
  const [version, entries] = await Promise.all([
    TimetableVersion.findById(targetVersionId).lean(),
    TimetableEntry.find({ timetableVersionId: targetVersionId, roomId }).lean(),
  ]);
  res.json({ version, entries });
});

router.get('/:id', async (req, res) => {
  const [version, entries, approvals, changeLogs] = await Promise.all([
    TimetableVersion.findById(req.params.id).lean(),
    TimetableEntry.find({ timetableVersionId: req.params.id }).lean(),
    TimetableApproval.find({ timetableVersionId: req.params.id }).sort({ timestamp: -1 }).lean(),
    TimetableChangeLog.find({ timetableVersionId: req.params.id }).sort({ createdAt: -1 }).lean(),
  ]);
  if (!version) return res.status(404).json({ error: 'Timetable version not found.' });
  res.json({ version, entries, approvals, changeLogs });
});

router.patch('/:id/entries/:entryId/lock', requireTimetableManager, async (req, res) => {
  const { lockState } = req.body;
  if (!['LOCKED', 'FLEXIBLE', 'PREFERRED'].includes(lockState)) {
    return res.status(400).json({ error: 'Invalid lockState. Use LOCKED, FLEXIBLE, or PREFERRED.' });
  }
  const updated = await TimetableEntry.findOneAndUpdate(
    { _id: req.params.entryId, timetableVersionId: req.params.id },
    { lockState },
    { new: true }
  );
  if (!updated) return res.status(404).json({ error: 'Timetable entry not found.' });
  res.json(updated);
});

// =========================================================================
// SECTION 8 & 12: APPROVAL, PUBLICATION (WITH VALIDATION & CONCURRENCY LOCK), ROLLBACK
// =========================================================================

router.post('/:id/approve', requireTimetableManager, async (req, res) => {
  const { expectedRevision, notes } = req.body || {};
  const query = { _id: req.params.id };
  if (typeof expectedRevision === 'number') {
    query.revision = expectedRevision;
  }

  const current = await TimetableVersion.findById(req.params.id).lean();
  if (!current) return res.status(404).json({ error: 'Timetable version not found.' });

  if (typeof expectedRevision === 'number' && current.revision !== expectedRevision) {
    return res.status(409).json({
      error: `Concurrency conflict: Timetable version was modified by another user (expected revision ${expectedRevision}, found ${current.revision}). Reload before approving.`,
    });
  }

  const updated = await TimetableVersion.findOneAndUpdate(
    query,
    {
      status: 'APPROVED',
      approvedBy: req.erpUser.name,
      approvedAt: new Date(),
      $inc: { revision: 1 },
    },
    { new: true }
  );
  if (!updated) {
    return res.status(409).json({ error: 'Concurrency conflict while updating timetable version.' });
  }

  await TimetableApproval.create({
    timetableVersionId: String(updated._id),
    action: 'APPROVED',
    actorUid: req.erpUser.uid,
    actorName: req.erpUser.name,
    actorRole: req.erpUser.role,
    notes,
  });

  res.json({ version: updated });
});

router.post('/:id/publish', requireTimetableManager, async (req, res) => {
  const { expectedRevision, notes } = req.body || {};
  const version = await TimetableVersion.findById(req.params.id).lean();
  if (!version) return res.status(404).json({ error: 'Timetable version not found.' });

  if (typeof expectedRevision === 'number' && version.revision !== expectedRevision) {
    return res.status(409).json({
      error: `Concurrency conflict: Version modified concurrently (expected revision ${expectedRevision}, current ${version.revision}).`,
    });
  }

  // Independent Backend Validation BEFORE publication (Section 12)
  const entries = await TimetableEntry.find({ timetableVersionId: req.params.id }).lean();
  if (entries.length === 0) {
    return res.status(400).json({ error: 'Cannot publish an empty timetable version.' });
  }

  const assembled = await assembleSolverInputFromMongo({
    departmentId: version.departmentId,
    academicYearId: version.academicYearId,
    semesterId: version.semesterId,
    generationMode: version.generationMode,
    selectedYear: version.selectedYear,
  });

  const scopedDivs =
    version.generationMode === 'YEAR_WISE' && version.selectedYear
      ? assembled.divisions.filter(
          (d) => d.academicYearCode.toUpperCase() === version.selectedYear.toUpperCase()
        )
      : assembled.divisions;
  const scopedDivIds = new Set(scopedDivs.map((d) => d.id));

  const validation = validateTimetableSchedule({
    workingDays: assembled.workingDays,
    timeSlots: assembled.timeSlots,
    divisions: scopedDivs,
    batches: assembled.batches.filter((b) => scopedDivIds.has(b.divisionId)),
    requirements: assembled.requirements.filter((r) => scopedDivIds.has(r.divisionId)),
    faculty: assembled.faculty,
    rooms: assembled.rooms,
    entries,
    lockedExternalEntries: assembled.lockedExternalEntries,
  });

  if (!validation.valid || validation.hardConflicts > 0) {
    return res.status(422).json({
      error: `Publication blocked: ${validation.hardConflicts} hard constraint violation(s) detected by independent validator.`,
      validationReport: validation,
    });
  }

  // Archive previously published versions for this scope
  await TimetableVersion.updateMany(
    {
      departmentId: version.departmentId,
      semesterId: version.semesterId,
      status: 'PUBLISHED',
      _id: { $ne: version._id },
    },
    { status: 'ARCHIVED' }
  );

  const query = { _id: version._id };
  if (typeof expectedRevision === 'number') {
    query.revision = expectedRevision;
  }

  const published = await TimetableVersion.findOneAndUpdate(
    query,
    {
      status: 'PUBLISHED',
      publishedBy: req.erpUser.name,
      publishedAt: new Date(),
      validationReport: validation,
      $inc: { revision: 1 },
    },
    { new: true }
  );

  if (!published) {
    return res.status(409).json({ error: 'Concurrency conflict during timetable publication.' });
  }

  await TimetableApproval.create({
    timetableVersionId: String(published._id),
    action: 'PUBLISHED',
    actorUid: req.erpUser.uid,
    actorName: req.erpUser.name,
    actorRole: req.erpUser.role,
    notes,
  });

  res.json({ version: published, entries, validationReport: validation });
});

router.post('/:id/rollback', requireTimetableManager, async (req, res) => {
  const target = await TimetableVersion.findById(req.params.id).lean();
  if (!target) return res.status(404).json({ error: 'Target version not found.' });

  const entries = await TimetableEntry.find({ timetableVersionId: req.params.id }).lean();
  if (entries.length === 0) {
    return res.status(400).json({ error: 'Cannot roll back to a version with 0 scheduled entries.' });
  }

  await TimetableVersion.updateMany(
    {
      departmentId: target.departmentId,
      semesterId: target.semesterId,
      status: 'PUBLISHED',
      _id: { $ne: target._id },
    },
    { status: 'ARCHIVED' }
  );

  const restored = await TimetableVersion.findByIdAndUpdate(
    target._id,
    { status: 'PUBLISHED', publishedBy: req.erpUser.name, publishedAt: new Date(), $inc: { revision: 1 } },
    { new: true }
  );

  await TimetableApproval.create({
    timetableVersionId: String(restored._id),
    action: 'ROLLED_BACK',
    actorUid: req.erpUser.uid,
    actorName: req.erpUser.name,
    actorRole: req.erpUser.role,
    notes: req.body?.notes || `Rolled back to version v${target.versionNumber}`,
  });

  res.json({ version: restored, entries });
});

// =========================================================================
// SECTION 11: AI ASSISTANT ENDPOINTS (SUPPORTING FUNCTIONALITY ONLY)
// =========================================================================

router.post('/ai/parse-constraint', requireTimetableManager, async (req, res) => {
  try {
    const { prompt, departmentId, semesterId = 'sem_current' } = req.body;
    const [faculty, timeSlots] = await Promise.all([
      Faculty.find({ departmentId }).lean(),
      TimeSlot.find({ departmentId, semesterId }).sort({ slotIndex: 1 }).lean(),
    ]);
    const parsed = await parseNaturalLanguageConstraint({
      prompt,
      semesterId,
      faculty,
      timeSlots,
    });
    res.json(parsed);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/ai/explain', async (req, res) => {
  try {
    const { question, versionId, departmentId, semesterId = 'sem_current' } = req.body;
    const [version, entries, rooms, timeSlots] = await Promise.all([
      versionId ? TimetableVersion.findById(versionId).lean() : null,
      versionId ? TimetableEntry.find({ timetableVersionId: versionId }).lean() : [],
      Room.find({ departmentId }).lean(),
      TimeSlot.find({ departmentId, semesterId }).sort({ slotIndex: 1 }).lean(),
    ]);
    const result = explainTimetableDecision({ question, version, entries, rooms, timeSlots });
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

export default router;
