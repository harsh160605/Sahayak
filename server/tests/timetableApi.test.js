import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

import { createApp } from '../src/index.js';
import { connectMongoDB, disconnectMongoDB } from '../src/config/db.js';
import {
  DivisionModel,
  Faculty,
  PracticalBatch,
  Room,
  Subject,
  SubjectRequirement,
  TimeSlot,
  TimetableEntry,
  TimetableVersion,
} from '../src/models/AcademicModels.js';
import { validateTimetableSchedule } from '../src/services/validationEngine.js';
import { parseNaturalLanguageConstraint, explainTimetableDecision } from '../src/services/aiAssistantService.js';

const TEST_PORT = 5059;
const MONGO_TEST_PORT = 27019;
const MONGO_DATA_DIR = path.resolve(process.cwd(), '.test-mongo-data');

async function waitForPort(url, timeoutMs = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const resp = await fetch(url);
      if (resp.ok) return true;
    } catch {}
    await new Promise((r) => setTimeout(r, 250));
  }
  return false;
}

const hodHeaders = {
  'Content-Type': 'application/json',
  'x-erp-user-id': 'hod_1',
  'x-erp-user-role': 'dept_admin',
  'x-erp-user-name': 'Dr. Sharma (HOD)',
  'x-erp-is-hod': 'true',
};

const studentHeaders = {
  'Content-Type': 'application/json',
  'x-erp-user-id': 'stu_1',
  'x-erp-user-role': 'student',
  'x-erp-user-name': 'Student A',
};

test('Independent Validation Engine rejects conflicts and approves valid schedule', () => {
  const timeSlots = [
    { slotIndex: 0, label: '09:00-10:00', startTime: '09:00', endTime: '10:00', isBreak: false, isLunchBreak: false, isNonTeaching: false },
    { slotIndex: 1, label: '10:00-11:00', startTime: '10:00', endTime: '11:00', isBreak: false, isLunchBreak: false, isNonTeaching: false },
    { slotIndex: 2, label: '11:00-11:45', startTime: '11:00', endTime: '11:45', isBreak: true, isLunchBreak: true, isNonTeaching: true },
    { slotIndex: 3, label: '11:45-12:45', startTime: '11:45', endTime: '12:45', isBreak: false, isLunchBreak: false, isNonTeaching: false },
    { slotIndex: 4, label: '12:45-13:45', startTime: '12:45', endTime: '13:45', isBreak: false, isLunchBreak: false, isNonTeaching: false },
  ];
  const divisions = [{ id: 'div_1', academicYearCode: 'SE', name: 'SE-A', studentCount: 60 }];
  const batches = [
    { id: 'b1', divisionId: 'div_1', name: 'Batch A', studentCount: 20 },
    { id: 'b2', divisionId: 'div_1', name: 'Batch B', studentCount: 20 },
  ];
  const faculty = [
    { id: 'f1', name: 'Prof. A', eligibleSubjectIds: ['sub_1'], maxWeeklyPeriods: 18 },
    { id: 'f2', name: 'Prof. B', eligibleSubjectIds: ['sub_1'], maxWeeklyPeriods: 18 },
  ];
  const rooms = [
    { id: 'r1', name: 'Hall 1', roomType: 'CLASSROOM', capacity: 70 },
    { id: 'lab1', name: 'Lab 1', roomType: 'LABORATORY', capacity: 25 },
    { id: 'lab2', name: 'Lab 2', roomType: 'LABORATORY', capacity: 25 },
  ];
  const requirements = [
    {
      subjectId: 'sub_1',
      divisionId: 'div_1',
      theorySessionsPerWeek: 1,
      theoryDurationSlots: 1,
      practicalSessionsPerWeek: 1,
      practicalDurationSlots: 2,
      practicalBatchIds: ['b1', 'b2'],
      eligibleFacultyIds: ['f1', 'f2'],
    },
  ];

  // Valid schedule with parallel practicals for Batch A & B
  const validReport = validateTimetableSchedule({
    workingDays: ['Monday', 'Tuesday'],
    timeSlots,
    divisions,
    batches,
    requirements,
    faculty,
    rooms,
    entries: [
      { subjectId: 'sub_1', divisionId: 'div_1', facultyId: 'f1', roomId: 'r1', day: 'Monday', startSlot: 0, durationSlots: 1, sessionType: 'THEORY' },
      { subjectId: 'sub_1', divisionId: 'div_1', batchId: 'b1', facultyId: 'f1', roomId: 'lab1', day: 'Monday', startSlot: 3, durationSlots: 2, sessionType: 'PRACTICAL' },
      { subjectId: 'sub_1', divisionId: 'div_1', batchId: 'b2', facultyId: 'f2', roomId: 'lab2', day: 'Monday', startSlot: 3, durationSlots: 2, sessionType: 'PRACTICAL' },
    ],
  });
  assert.equal(validReport.valid, true);
  assert.equal(validReport.hardConflicts, 0);

  // Invalid schedule: theory overlaps with Batch A practical
  const invalidReport = validateTimetableSchedule({
    workingDays: ['Monday', 'Tuesday'],
    timeSlots,
    divisions,
    batches,
    requirements,
    faculty,
    rooms,
    entries: [
      { subjectId: 'sub_1', divisionId: 'div_1', facultyId: 'f2', roomId: 'r1', day: 'Monday', startSlot: 3, durationSlots: 1, sessionType: 'THEORY' },
      { subjectId: 'sub_1', divisionId: 'div_1', batchId: 'b1', facultyId: 'f1', roomId: 'lab1', day: 'Monday', startSlot: 3, durationSlots: 2, sessionType: 'PRACTICAL' },
    ],
  });
  assert.equal(invalidReport.valid, false);
  assert.ok(invalidReport.validationSummary.theoryPracticalGroupConflicts > 0);
});

test('AI Assistant parses NL constraint and requests clarification on missing details', async () => {
  const resValid = await parseNaturalLanguageConstraint({
    prompt: 'Keep Prof. Sharma unavailable on Wednesday and schedule practicals after lunch',
    semesterId: 'sem_1',
    faculty: [{ id: 'f1', name: 'Prof. Sharma' }],
    workingDays: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'],
    timeSlots: [
      { slotIndex: 0, label: '09:00', isLunchBreak: false },
      { slotIndex: 1, label: '10:00', isLunchBreak: false },
      { slotIndex: 2, label: '11:00', isBreak: true, isLunchBreak: true, isNonTeaching: true },
      { slotIndex: 3, label: '12:00', isLunchBreak: false },
    ],
  });
  assert.equal(resValid.clarificationNeeded, false);
  assert.ok(resValid.constraints.some((c) => c.constraintType === 'FACULTY_UNAVAILABLE' && c.days.includes('Wednesday')));
  assert.ok(resValid.constraints.some((c) => c.constraintType === 'PRACTICAL_AFTER_LUNCH'));

  const resAmbiguous = await parseNaturalLanguageConstraint({
    prompt: 'Keep unavailable next week',
    semesterId: 'sem_1',
    faculty: [{ id: 'f1', name: 'Prof. Sharma' }],
    workingDays: ['Monday', 'Tuesday', 'Wednesday'],
    timeSlots: [],
  });
  assert.equal(resAmbiguous.clarificationNeeded, true);
  assert.ok(resAmbiguous.clarificationQuestion);

  const expl = explainTimetableDecision({
    question: 'Why was DBMS scheduled on Friday?',
    version: { versionNumber: 1, status: 'DRAFT', objectiveScore: 12 },
    entries: [{ subjectCode: 'DBMS', subjectName: 'Database', divisionName: 'SE-A', day: 'Friday', startSlot: 0, facultyName: 'Prof. Sharma', roomName: 'Hall 301', lockState: 'FLEXIBLE' }],
    rooms: [{ id: 'r1', name: 'Hall 301', roomType: 'CLASSROOM' }],
    timeSlots: [{ slotIndex: 0, label: '09:00-10:00' }],
  });
  assert.match(expl.answer, /DBMS/);
  assert.match(expl.answer, /Friday/);
});

test('Express API + MongoDB + Python CP-SAT end-to-end generation, validation gate & optimistic locking', async () => {
  const mongodExe = 'C:\\Program Files\\MongoDB\\Server\\8.0\\bin\\mongod.exe';
  if (!fs.existsSync(mongodExe)) {
    return;
  }

  fs.mkdirSync(MONGO_DATA_DIR, { recursive: true });
  let mongodLogs = '';
  const mongodProc = spawn(
    mongodExe,
    ['--dbpath', MONGO_DATA_DIR, '--port', String(MONGO_TEST_PORT), '--bind_ip', '127.0.0.1'],
    { stdio: ['ignore', 'pipe', 'pipe'] }
  );
  mongodProc.stdout.on('data', (d) => { mongodLogs += d.toString(); });
  mongodProc.stderr.on('data', (d) => { mongodLogs += d.toString(); });

  const pyProc = spawn('python', ['-m', 'uvicorn', 'app.main:app', '--host', '127.0.0.1', '--port', '8019'], {
    cwd: path.resolve(process.cwd(), '../timetable-engine'),
    stdio: 'ignore',
  });
  process.env.TIMETABLE_ENGINE_URL = 'http://127.0.0.1:8019';

  let server;
  try {
    const pyReady = await waitForPort('http://127.0.0.1:8019/health', 20000);
    assert.equal(pyReady, true, 'Python FastAPI CP-SAT server did not start');

    let mongoConnected = false;
    for (let i = 0; i < 16; i++) {
      try {
        await connectMongoDB(`mongodb://127.0.0.1:${MONGO_TEST_PORT}/smartattend_erp_test`);
        mongoConnected = true;
        break;
      } catch {
        await new Promise((r) => setTimeout(r, 500));
      }
    }
    if (!mongoConnected) {
      throw new Error(`MongoDB did not accept connection on ${MONGO_TEST_PORT}. Logs:\n${mongodLogs}`);
    }

    const app = createApp();
    server = http.createServer(app);
    await new Promise((resolve) => server.listen(TEST_PORT, '127.0.0.1', resolve));
    const baseUrl = `http://127.0.0.1:${TEST_PORT}/api/timetable`;

    // Clean DB
    await Promise.all([
      DivisionModel.deleteMany({}),
      PracticalBatch.deleteMany({}),
      Subject.deleteMany({}),
      SubjectRequirement.deleteMany({}),
      Faculty.deleteMany({}),
      Room.deleteMany({}),
      TimeSlot.deleteMany({}),
      TimetableVersion.deleteMany({}),
      TimetableEntry.deleteMany({}),
    ]);

    // 1. RBAC: Student cannot trigger generation
    const forbiddenResp = await fetch(`${baseUrl}/generate`, {
      method: 'POST',
      headers: studentHeaders,
      body: JSON.stringify({ departmentId: 'dept_comp' }),
    });
    assert.equal(forbiddenResp.status, 403);

    // 2. Sync ERP configuration into MongoDB
    const syncResp = await fetch(`${baseUrl}/sync-erp`, {
      method: 'POST',
      headers: hodHeaders,
      body: JSON.stringify({
        departmentId: 'dept_comp',
        semesterId: 'sem_1',
        divisions: [{ id: 'div_se_a', academicYearCode: 'SE', name: 'SE-A', studentCount: 60 }],
        batches: [
          { id: 'b1', divisionId: 'div_se_a', name: 'Batch A', studentCount: 20 },
          { id: 'b2', divisionId: 'div_se_a', name: 'Batch B', studentCount: 20 },
        ],
        subjects: [{ id: 'sub_dbms', code: 'DBMS', name: 'Database Systems', credits: 4 }],
        faculty: [
          { id: 'fac_1', name: 'Prof. Sharma', eligibleSubjectIds: ['sub_dbms'], maxWeeklyPeriods: 18 },
          { id: 'fac_2', name: 'Prof. Iyer', eligibleSubjectIds: ['sub_dbms'], maxWeeklyPeriods: 18 },
        ],
        rooms: [
          { id: 'r_301', name: 'Hall 301', roomType: 'CLASSROOM', capacity: 70 },
          { id: 'l_1', name: 'Lab 1', roomType: 'LABORATORY', capacity: 25 },
          { id: 'l_2', name: 'Lab 2', roomType: 'LABORATORY', capacity: 25 },
        ],
        timeSlots: [
          { slotIndex: 0, label: '09:00-10:00', startTime: '09:00', endTime: '10:00' },
          { slotIndex: 1, label: '10:00-11:00', startTime: '10:00', endTime: '11:00' },
          { slotIndex: 2, label: '11:00-11:45', startTime: '11:00', endTime: '11:45', isBreak: true, isLunchBreak: true, isNonTeaching: true },
          { slotIndex: 3, label: '11:45-12:45', startTime: '11:45', endTime: '12:45' },
          { slotIndex: 4, label: '12:45-13:45', startTime: '12:45', endTime: '13:45' },
        ],
        requirements: [
          {
            subjectId: 'sub_dbms',
            subjectCode: 'DBMS',
            subjectName: 'Database Systems',
            divisionId: 'div_se_a',
            academicYearCode: 'SE',
            theorySessionsPerWeek: 2,
            theoryDurationSlots: 1,
            practicalSessionsPerWeek: 1,
            practicalDurationSlots: 2,
            practicalBatchIds: ['b1', 'b2'],
            eligibleFacultyIds: ['fac_1', 'fac_2'],
          },
        ],
      }),
    });
    assert.equal(syncResp.status, 200);

    // 3. Generate async timetable job -> poll until COMPLETED
    const genResp = await fetch(`${baseUrl}/generate`, {
      method: 'POST',
      headers: hodHeaders,
      body: JSON.stringify({
        departmentId: 'dept_comp',
        academicYearId: 'ay_2026_27',
        semesterId: 'sem_1',
        generationMode: 'DEPARTMENT_WIDE',
      }),
    });
    assert.equal(genResp.status, 202);
    const { jobId } = await genResp.json();

    let job;
    for (let i = 0; i < 40; i++) {
      const poll = await fetch(`${baseUrl}/jobs/${jobId}`, { headers: hodHeaders });
      job = await poll.json();
      if (['COMPLETED', 'INFEASIBLE', 'FAILED'].includes(job.status)) break;
      await new Promise((r) => setTimeout(r, 250));
    }
    assert.equal(job.status, 'COMPLETED', `Unexpected job status: ${JSON.stringify(job)}`);

    const resResp = await fetch(`${baseUrl}/jobs/${jobId}/result`, { headers: hodHeaders });
    const resultData = await resResp.json();
    assert.equal(resultData.entries.length, 4); // 2 theory + 2 batch practicals
    assert.equal(resultData.version.validationReport.hardConflicts, 0);

    const versionId = resultData.version._id;

    // 4. Reject invalid publication if tampered conflicting entry inserted (Test 14)
    const badEntry = await TimetableEntry.create({
      timetableVersionId: versionId,
      semesterId: 'sem_1',
      departmentId: 'dept_comp',
      subjectId: 'sub_dbms',
      divisionId: 'div_se_a',
      facultyId: resultData.entries[0].facultyId,
      roomId: resultData.entries[0].roomId,
      day: resultData.entries[0].day,
      startSlot: resultData.entries[0].startSlot,
      durationSlots: 1,
      sessionType: 'THEORY',
    });
    const invalidPubResp = await fetch(`${baseUrl}/${versionId}/publish`, {
      method: 'POST',
      headers: hodHeaders,
      body: JSON.stringify({ expectedRevision: 1 }),
    });
    assert.equal(invalidPubResp.status, 422);
    await TimetableEntry.findByIdAndDelete(badEntry._id);

    // 5. Concurrent update / optimistic locking check (Test 15)
    const approve1 = await fetch(`${baseUrl}/${versionId}/approve`, {
      method: 'POST',
      headers: hodHeaders,
      body: JSON.stringify({ expectedRevision: 1 }),
    });
    assert.equal(approve1.status, 200);

    // Second concurrent user still holding stale revision 1 gets HTTP 409 Conflict
    const staleApprove = await fetch(`${baseUrl}/${versionId}/approve`, {
      method: 'POST',
      headers: hodHeaders,
      body: JSON.stringify({ expectedRevision: 1 }),
    });
    assert.equal(staleApprove.status, 409);

    // Publish with updated revision 2 succeeds cleanly
    const pubResp = await fetch(`${baseUrl}/${versionId}/publish`, {
      method: 'POST',
      headers: hodHeaders,
      body: JSON.stringify({ expectedRevision: 2 }),
    });
    assert.equal(pubResp.status, 200);
    const pubBody = await pubResp.json();
    assert.equal(pubBody.version.status, 'PUBLISHED');
  } finally {
    if (server) await new Promise((r) => server.close(r));
    await disconnectMongoDB();
    await Promise.all([
      new Promise((resolve) => {
        pyProc.once('exit', resolve);
        pyProc.kill();
        setTimeout(resolve, 1500);
      }),
      new Promise((resolve) => {
        mongodProc.once('exit', resolve);
        mongodProc.kill();
        setTimeout(resolve, 2500);
      }),
    ]);
    try {
      fs.rmSync(MONGO_DATA_DIR, { recursive: true, force: true });
    } catch {}
  }
});
