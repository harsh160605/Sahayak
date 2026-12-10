/**
 * Section 12: Independent Backend Validation Engine.
 * Verifies every hard constraint independently of the Python CP-SAT solver
 * before any timetable version can be marked valid or published.
 */
export function validateTimetableSchedule({
  workingDays = [],
  timeSlots = [],
  divisions = [],
  batches = [],
  requirements = [],
  faculty = [],
  rooms = [],
  entries = [],
  lockedExternalEntries = [],
}) {
  const issues = [];
  const summary = {
    facultyConflicts: 0,
    divisionConflicts: 0,
    batchConflicts: 0,
    theoryPracticalGroupConflicts: 0,
    roomConflicts: 0,
    durationViolations: 0,
    breakViolations: 0,
    eligibilityViolations: 0,
    roomSuitabilityViolations: 0,
    unavailabilityViolations: 0,
    requirementViolations: 0,
    workloadViolations: 0,
  };

  const workingDaySet = new Set(workingDays);
  const validSlotSet = new Set(
    timeSlots.filter((ts) => !ts.isBreak && !ts.isLunchBreak && !ts.isNonTeaching).map((ts) => ts.slotIndex)
  );

  const divMap = new Map(divisions.map((d) => [d.id || d._id, d]));
  const batchMap = new Map(batches.map((b) => [b.id || b._id, b]));
  const facMap = new Map(faculty.map((f) => [f.id || f._id, f]));
  const roomMap = new Map(rooms.map((r) => [r.id || r._id, r]));

  const reqLookup = new Map();
  const expectedCounts = new Map();

  for (const req of requirements) {
    reqLookup.set(`${req.divisionId}::${req.subjectId}`, req);
    if ((req.theorySessionsPerWeek || 0) > 0) {
      expectedCounts.set(
        `${req.divisionId}::${req.subjectId}::THEORY::NONE`,
        req.theorySessionsPerWeek
      );
    }
    if ((req.practicalSessionsPerWeek || 0) > 0) {
      const batchIds =
        req.practicalBatchIds?.length > 0
          ? req.practicalBatchIds
          : batches.filter((b) => b.divisionId === req.divisionId).map((b) => b.id || b._id);
      for (const bid of batchIds) {
        expectedCounts.set(
          `${req.divisionId}::${req.subjectId}::PRACTICAL::${bid}`,
          req.practicalSessionsPerWeek
        );
      }
    }
  }

  const actualCounts = new Map();
  const facOcc = new Map();
  const roomOcc = new Map();
  const divTheoryOcc = new Map();
  const divBatchOcc = new Map();
  const facWeeklyPeriods = new Map();

  const pushOcc = (map, key, val) => {
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(val);
  };

  for (const ext of lockedExternalEntries) {
    const dur = ext.durationSlots || 1;
    for (let off = 0; off < dur; off++) {
      const sl = ext.startSlot + off;
      pushOcc(facOcc, `${ext.facultyId}::${ext.day}::${sl}`, ext);
      pushOcc(roomOcc, `${ext.roomId}::${ext.day}::${sl}`, ext);
      facWeeklyPeriods.set(ext.facultyId, (facWeeklyPeriods.get(ext.facultyId) || 0) + 1);
    }
  }

  for (const entry of entries) {
    const dur = entry.durationSlots || 1;

    if (!workingDaySet.has(entry.day)) {
      summary.breakViolations += 1;
      issues.push({
        code: 'INVALID_WORKING_DAY',
        severity: 'HARD',
        message: `${entry.subjectCode || entry.subjectId} assigned to non-working day ${entry.day}.`,
      });
    }

    for (let off = 0; off < dur; off++) {
      const sl = entry.startSlot + off;
      if (!validSlotSet.has(sl)) {
        summary.breakViolations += 1;
        issues.push({
          code: 'BREAK_OR_NON_TEACHING_VIOLATION',
          severity: 'HARD',
          message: `${entry.subjectCode || entry.subjectId} (${entry.day} slot ${sl}) occupies a break or non-teaching period.`,
        });
      }
    }

    const req = reqLookup.get(`${entry.divisionId}::${entry.subjectId}`);
    if (req) {
      const expectedDur =
        entry.sessionType === 'PRACTICAL' ? req.practicalDurationSlots || 2 : req.theoryDurationSlots || 1;
      if (dur !== expectedDur) {
        summary.durationViolations += 1;
        issues.push({
          code: 'DURATION_MISMATCH',
          severity: 'HARD',
          message: `Duration mismatch for ${entry.subjectCode || entry.subjectId}: expected ${expectedDur}, got ${dur}.`,
        });
      }

      let eligibleSet = new Set(req.eligibleFacultyIds || []);
      if (eligibleSet.size === 0) {
        eligibleSet = new Set(
          faculty
            .filter((f) => (f.eligibleSubjectIds || []).includes(entry.subjectId))
            .map((f) => f.id || f._id)
        );
      }
      if (eligibleSet.size > 0 && !eligibleSet.has(entry.facultyId)) {
        summary.eligibilityViolations += 1;
        issues.push({
          code: 'FACULTY_INELIGIBLE',
          severity: 'HARD',
          message: `Faculty ${entry.facultyName || entry.facultyId} is not eligible to teach ${entry.subjectCode || entry.subjectId}.`,
        });
      }
    }

    const room = roomMap.get(entry.roomId);
    const div = divMap.get(entry.divisionId);
    const batch = entry.batchId ? batchMap.get(entry.batchId) : null;
    const groupSize = batch?.studentCount || div?.studentCount || 0;

    if (!room) {
      summary.roomSuitabilityViolations += 1;
      issues.push({
        code: 'ROOM_NOT_FOUND',
        severity: 'HARD',
        message: `Assigned room ${entry.roomId} does not exist.`,
      });
    } else {
      if (entry.sessionType === 'PRACTICAL' && room.roomType !== 'LABORATORY') {
        summary.roomSuitabilityViolations += 1;
        issues.push({
          code: 'ROOM_TYPE_MISMATCH',
          severity: 'HARD',
          message: `Practical ${entry.subjectCode || entry.subjectId} assigned to non-laboratory room ${room.name}.`,
        });
      }
      if (entry.sessionType === 'THEORY' && room.roomType === 'LABORATORY') {
        summary.roomSuitabilityViolations += 1;
        issues.push({
          code: 'THEORY_IN_LAB',
          severity: 'HARD',
          message: `Theory session ${entry.subjectCode || entry.subjectId} assigned to laboratory ${room.name}.`,
        });
      }
      if (room.capacity < groupSize) {
        summary.roomSuitabilityViolations += 1;
        issues.push({
          code: 'ROOM_CAPACITY_EXCEEDED',
          severity: 'HARD',
          message: `Room ${room.name} capacity (${room.capacity}) < group size (${groupSize}).`,
        });
      }
    }

    const fac = facMap.get(entry.facultyId);
    const facUnavail = new Set(fac?.unavailableSlots || []);
    const roomUnavail = new Set(room?.unavailableSlots || []);

    for (let off = 0; off < dur; off++) {
      const sl = entry.startSlot + off;
      const slotStr = `${entry.day}:${sl}`;
      if (facUnavail.has(slotStr)) {
        summary.unavailabilityViolations += 1;
        issues.push({
          code: 'FACULTY_UNAVAILABLE',
          severity: 'HARD',
          message: `${fac?.name || entry.facultyId} assigned during unavailable slot ${slotStr}.`,
        });
      }
      if (roomUnavail.has(slotStr)) {
        summary.unavailabilityViolations += 1;
        issues.push({
          code: 'ROOM_UNAVAILABLE',
          severity: 'HARD',
          message: `Room ${room?.name || entry.roomId} assigned during unavailable slot ${slotStr}.`,
        });
      }

      pushOcc(facOcc, `${entry.facultyId}::${entry.day}::${sl}`, entry);
      pushOcc(roomOcc, `${entry.roomId}::${entry.day}::${sl}`, entry);
      if (entry.sessionType === 'THEORY') {
        pushOcc(divTheoryOcc, `${entry.divisionId}::${entry.day}::${sl}`, entry);
      } else {
        pushOcc(divBatchOcc, `${entry.divisionId}::${entry.batchId || '__ALL__'}::${entry.day}::${sl}`, entry);
      }
    }

    facWeeklyPeriods.set(entry.facultyId, (facWeeklyPeriods.get(entry.facultyId) || 0) + dur);
    const countKey = `${entry.divisionId}::${entry.subjectId}::${entry.sessionType}::${entry.batchId || 'NONE'}`;
    actualCounts.set(countKey, (actualCounts.get(countKey) || 0) + 1);
  }

  for (const [key, occ] of facOcc.entries()) {
    if (occ.length > 1) {
      summary.facultyConflicts += 1;
      const [fid, day, sl] = key.split('::');
      issues.push({
        code: 'FACULTY_DOUBLE_BOOKED',
        severity: 'HARD',
        message: `Faculty ${fid} has ${occ.length} overlapping sessions on ${day} slot ${sl}.`,
      });
    }
  }

  for (const [key, occ] of roomOcc.entries()) {
    if (occ.length > 1) {
      summary.roomConflicts += 1;
      const [rid, day, sl] = key.split('::');
      issues.push({
        code: 'ROOM_DOUBLE_BOOKED',
        severity: 'HARD',
        message: `Room ${rid} has ${occ.length} overlapping sessions on ${day} slot ${sl}.`,
      });
    }
  }

  for (const [key, occ] of divTheoryOcc.entries()) {
    if (occ.length > 1) {
      summary.divisionConflicts += 1;
      const [divId, day, sl] = key.split('::');
      issues.push({
        code: 'DIVISION_THEORY_OVERLAP',
        severity: 'HARD',
        message: `Division ${divId} has ${occ.length} overlapping theory sessions on ${day} slot ${sl}.`,
      });
    }
  }

  for (const [key, occ] of divBatchOcc.entries()) {
    const [divId, batchId, day, sl] = key.split('::');
    if (occ.length > 1) {
      summary.batchConflicts += 1;
      issues.push({
        code: 'BATCH_PRACTICAL_OVERLAP',
        severity: 'HARD',
        message: `Batch ${batchId} in division ${divId} has ${occ.length} overlapping practicals on ${day} slot ${sl}.`,
      });
    }
    if ((divTheoryOcc.get(`${divId}::${day}::${sl}`) || []).length > 0) {
      summary.theoryPracticalGroupConflicts += 1;
      issues.push({
        code: 'THEORY_PRACTICAL_GROUP_OVERLAP',
        severity: 'HARD',
        message: `Division ${divId} theory overlaps with batch ${batchId} practical on ${day} slot ${sl}.`,
      });
    }
  }

  for (const [key, expCount] of expectedCounts.entries()) {
    const got = actualCounts.get(key) || 0;
    if (got !== expCount) {
      summary.requirementViolations += 1;
      issues.push({
        code: 'WEEKLY_REQUIREMENT_MISMATCH',
        severity: 'HARD',
        message: `Weekly requirement mismatch for ${key}: expected ${expCount}, scheduled ${got}.`,
      });
    }
  }

  for (const [fid, total] of facWeeklyPeriods.entries()) {
    const fac = facMap.get(fid);
    if (fac && total > (fac.maxWeeklyPeriods || 24)) {
      summary.workloadViolations += 1;
      issues.push({
        code: 'FACULTY_MAX_WORKLOAD_EXCEEDED',
        severity: 'HARD',
        message: `${fac.name} weekly workload (${total}) exceeds maximum (${fac.maxWeeklyPeriods}).`,
      });
    }
  }

  const hardConflicts = issues.filter((i) => i.severity === 'HARD').length;
  return {
    valid: hardConflicts === 0,
    hardConflicts,
    warnings: issues.filter((i) => i.severity === 'WARNING'),
    issues,
    validationSummary: summary,
  };
}
