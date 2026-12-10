import {
  AgentActionDraftPayload,
  AgentActionItem,
  AgentSeverity,
  AttendanceRecord,
  AttendanceSession,
  Course,
  CourseEnrollment,
  DayOfWeek,
  DeviceChangeRequest,
  Division,
  GfmCounselingLog,
  LeaveOdRequest,
  TimetableSlot,
  UserProfile
} from '../types';

export interface GfmBatchStudentSummary {
  uid: string;
  fullName: string;
  rollNo: string;
  email: string;
  divisionId?: string;
  divisionName?: string;
  department?: string;
  deviceStatus?: UserProfile['deviceStatus'];
  boundDeviceId?: string;
}

export interface StudentEligibilityPrediction {
  studentUid: string;
  studentName: string;
  studentRollNo: string;
  totalConducted: number;
  attendedCount: number;
  excusedCount: number;
  currentPercentage: number;
  targetThreshold: number;
  weeklyScheduledLectures: number;
  estimatedRemainingLectures: number;
  lecturesNeededForTarget: number;
  safeSkipsRemaining: number;
  maxAchievablePercentage: number;
  isAtRisk: boolean;
  isPointOfNoReturn: boolean;
  statusLabel: 'SAFE' | 'BORDERLINE' | 'DEFAULTER' | 'POINT_OF_NO_RETURN';
  explanation: string;
}

export interface StudentVelocityRisk {
  studentUid: string;
  studentName: string;
  studentRollNo: string;
  baselinePercentage: number;
  recentPercentage: number;
  velocityDropPct: number;
  consecutiveAbsences: number;
  hasSuddenDrop: boolean;
  explanation: string;
}

export interface CounselingSlotSuggestion {
  dayOfWeek: DayOfWeek;
  dateStr: string; // YYYY-MM-DD
  startTime: string; // HH:MM
  endTime: string;   // HH:MM
  reason: string;
}

export interface DeviceRiskAssessment {
  studentUid: string;
  studentName: string;
  studentRollNo: string;
  riskLevel: 'low' | 'medium' | 'high';
  riskScore: number; // 0-100
  pendingRequestCount: number;
  totalChangeRequestsLast30d: number;
  rejectedRequestCount: number;
  geofenceAnomalyCount: number;
  findings: string[];
  recommendation: 'NORMAL' | 'APPROVE_LIKELY' | 'VERIFY_PHYSICALLY';
}

export interface GfmMorningDigest {
  generatedAt: string;
  gfmTeacherId: string;
  gfmTeacherName: string;
  divisionNames: string[];
  totalBatchStudents: number;
  averageBatchAttendancePct: number;
  defaulterCount: number;
  pointOfNoReturnCount: number;
  suddenDropCount: number;
  pendingDeviceRequestsCount: number;
  pendingLeaveRequestsCount: number;
  followUpsDueCount: number;
  unonboardedStudentsCount: number;
  headline: string;
  priorityBullets: string[];
  studentPredictions: StudentEligibilityPrediction[];
  velocityRisks: StudentVelocityRisk[];
  deviceRisks: DeviceRiskAssessment[];
  proposedActions: Omit<AgentActionItem, 'id' | 'createdAt' | 'status'>[];
}

export interface MonthlyGfmReport {
  month: string; // YYYY-MM
  generatedAt: string;
  gfmTeacherName: string;
  divisionNames: string[];
  totalStudents: number;
  batchAveragePct: number;
  defaultersBelow75: Array<{
    rollNo: string;
    name: string;
    percentage: number;
    attended: number;
    total: number;
    isPointOfNoReturn: boolean;
  }>;
  counselingSummary: {
    completedCount: number;
    scheduledCount: number;
    logs: GfmCounselingLog[];
  };
  leaveOdSummary: {
    approvedCount: number;
    pendingCount: number;
    rejectedCount: number;
    totalExcusedLectures: number;
  };
  parentOutreachCount: number;
  executedAgentActionsCount: number;
}

const WEEKDAYS: DayOfWeek[] = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

function timeToMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  if (isNaN(h) || isNaN(m)) return 0;
  return h * 60 + m;
}

function minutesToTime(mins: number): string {
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

function getDayOfWeekName(date: Date): DayOfWeek | null {
  const idx = date.getDay(); // 0 = Sun, 1 = Mon ... 6 = Sat
  if (idx === 0) return null;
  return WEEKDAYS[idx - 1] || null;
}

function formatDateYMD(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Resolves all unique students explicitly claimed into this faculty member's GFM batch.
 * Ensures strict mutual exclusion: a student claimed by one GFM is unavailable to others.
 */
export function getGfmBatchStudents(params: {
  teacherUid: string;
  teacherName?: string;
  divisions?: Division[];
  organizationUsers: UserProfile[];
  courses?: Course[];
  enrollments?: CourseEnrollment[];
}): GfmBatchStudentSummary[] {
  const { teacherUid, organizationUsers } = params;

  const studentMap = new Map<string, GfmBatchStudentSummary>();

  for (const user of organizationUsers) {
    if (user.role !== 'student') continue;
    if (user.gfmTeacherId === teacherUid) {
      studentMap.set(user.uid, {
        uid: user.uid,
        fullName: user.fullName,
        rollNo: user.studentId || user.rollNo || 'N/A',
        email: user.email,
        divisionId: user.divisionId,
        divisionName: user.divisionName,
        department: user.department,
        deviceStatus: user.deviceStatus,
        boundDeviceId: user.boundDeviceId
      });
    }
  }

  return Array.from(studentMap.values()).sort((a, b) => a.rollNo.localeCompare(b.rollNo));
}

/**
 * Filters conducted sessions relevant to a specific student based on enrollment & division.
 */
function getStudentConductedSessions(
  student: GfmBatchStudentSummary,
  sessions: AttendanceSession[],
  enrollments: CourseEnrollment[],
  courses: Course[]
): AttendanceSession[] {
  const enrolledCourseIds = new Set(
    enrollments.filter(e => e.studentUid === student.uid && e.status === 'active').map(e => e.courseId)
  );
  const divisionCourseIds = new Set(
    courses.filter(c => student.divisionId && c.divisionId === student.divisionId).map(c => c.id)
  );

  return sessions
    .filter(s => {
      const isCancelledOrNotHeld =
        s.conductStatus === 'CANCELLED' ||
        s.conductStatus === 'RESCHEDULED' ||
        s.conductStatus === 'NOT_CONDUCTED';
      if (isCancelledOrNotHeld) return false;

      const isCompleted = s.status === 'ended' || s.conductStatus === 'COMPLETED';
      if (!isCompleted) return false;

      if (enrolledCourseIds.has(s.courseId)) return true;
      if (student.divisionId && s.divisionId === student.divisionId) return true;
      if (divisionCourseIds.has(s.courseId)) return true;

      return false;
    })
    .sort((a, b) => new Date(a.startedAt).getTime() - new Date(b.startedAt).getTime());
}

/**
 * Tool 1: Predicts 75% (or custom threshold) attendance eligibility & detects "Point of No Return".
 * Formula: to reach threshold p (0.75) from A attended out of T conducted:
 * (A + x) / (T + x) >= p  =>  x >= ceil((p*T - A) / (1 - p))
 */
export function predictStudentEligibility(params: {
  student: GfmBatchStudentSummary;
  sessions: AttendanceSession[];
  attendanceRecords: AttendanceRecord[];
  enrollments: CourseEnrollment[];
  courses: Course[];
  timetable: TimetableSlot[];
  targetThreshold?: number;
  remainingWeeksInSemester?: number;
}): StudentEligibilityPrediction {
  const {
    student,
    sessions,
    attendanceRecords,
    enrollments,
    courses,
    timetable,
    targetThreshold = 75,
    remainingWeeksInSemester = 4
  } = params;

  const relevantSessions = getStudentConductedSessions(student, sessions, enrollments, courses);
  const studentRecords = attendanceRecords.filter(r => r.studentUid === student.uid);

  const recordBySession = new Map<string, AttendanceRecord>();
  for (const rec of studentRecords) {
    const existing = recordBySession.get(rec.sessionId);
    // Prefer positive attendance markers if duplicate entries exist
    if (!existing || (existing.status === 'absent' && rec.status !== 'absent')) {
      recordBySession.set(rec.sessionId, rec);
    }
  }

  let attendedCount = 0;
  let excusedCount = 0;
  for (const sess of relevantSessions) {
    const rec = recordBySession.get(sess.id);
    if (rec && (rec.status === 'present' || rec.status === 'late' || rec.status === 'excused')) {
      attendedCount += 1;
      if (rec.status === 'excused') excusedCount += 1;
    }
  }

  const totalConducted = relevantSessions.length;
  const currentPercentage =
    totalConducted > 0 ? Math.round((attendedCount / totalConducted) * 1000) / 10 : 100;

  // Estimate weekly lecture load from division timetable
  const weeklyScheduledSlots = timetable.filter(
    slot =>
      slot.sessionType !== 'break' &&
      (!student.divisionId || !slot.divisionId || slot.divisionId === student.divisionId)
  );
  const weeklyScheduledLectures = weeklyScheduledSlots.length > 0 ? weeklyScheduledSlots.length : 12;
  const estimatedRemainingLectures = Math.max(0, weeklyScheduledLectures * remainingWeeksInSemester);

  const ratio = targetThreshold / 100;
  let lecturesNeededForTarget = 0;
  let safeSkipsRemaining = 0;

  if (totalConducted > 0) {
    if (currentPercentage < targetThreshold) {
      lecturesNeededForTarget = Math.max(
        0,
        Math.ceil((ratio * totalConducted - attendedCount) / (1 - ratio) - 1e-9)
      );
    } else {
      safeSkipsRemaining = Math.max(0, Math.floor(attendedCount / ratio - totalConducted + 1e-9));
    }
  }

  const maxTotal = totalConducted + estimatedRemainingLectures;
  const maxAttended = attendedCount + estimatedRemainingLectures;
  const maxAchievablePercentage =
    maxTotal > 0 ? Math.round((maxAttended / maxTotal) * 1000) / 10 : 100;

  const isPointOfNoReturn =
    totalConducted > 0 && currentPercentage < targetThreshold && maxAchievablePercentage < targetThreshold;
  const isAtRisk = totalConducted > 0 && (currentPercentage < targetThreshold || safeSkipsRemaining <= 2);

  let statusLabel: StudentEligibilityPrediction['statusLabel'] = 'SAFE';
  let explanation = `On track at ${currentPercentage}% (${attendedCount}/${totalConducted}). Can safely miss up to ${safeSkipsRemaining} lectures.`;

  if (totalConducted === 0) {
    explanation = 'No conducted lectures recorded yet for this student.';
  } else if (isPointOfNoReturn) {
    statusLabel = 'POINT_OF_NO_RETURN';
    explanation = `Critical: At ${currentPercentage}% (${attendedCount}/${totalConducted}). Even attending all ${estimatedRemainingLectures} remaining lectures yields at most ${maxAchievablePercentage}% (< ${targetThreshold}%). Needs HOD/medical condonation review.`;
  } else if (currentPercentage < targetThreshold) {
    statusLabel = 'DEFAULTER';
    explanation = `Below ${targetThreshold}% at ${currentPercentage}% (${attendedCount}/${totalConducted}). Must attend next ${lecturesNeededForTarget} consecutive lectures to recover to ${targetThreshold}%.`;
  } else if (safeSkipsRemaining <= 2) {
    statusLabel = 'BORDERLINE';
    explanation = `Borderline at ${currentPercentage}%. Missing more than ${safeSkipsRemaining} upcoming lectures will drop attendance below ${targetThreshold}%.`;
  }

  return {
    studentUid: student.uid,
    studentName: student.fullName,
    studentRollNo: student.rollNo,
    totalConducted,
    attendedCount,
    excusedCount,
    currentPercentage,
    targetThreshold,
    weeklyScheduledLectures,
    estimatedRemainingLectures,
    lecturesNeededForTarget,
    safeSkipsRemaining,
    maxAchievablePercentage,
    isAtRisk,
    isPointOfNoReturn,
    statusLabel,
    explanation
  };
}

/**
 * Tool 2: Detects sharp week-over-week attendance drops ("Silent Struggle" detector)
 * and consecutive absences, even when cumulative percentage is still above 75%.
 */
export function detectAttendanceVelocityDrops(params: {
  student: GfmBatchStudentSummary;
  sessions: AttendanceSession[];
  attendanceRecords: AttendanceRecord[];
  enrollments: CourseEnrollment[];
  courses: Course[];
  recentDays?: number;
  dropThresholdPct?: number;
  referenceDate?: Date;
}): StudentVelocityRisk {
  const {
    student,
    sessions,
    attendanceRecords,
    enrollments,
    courses,
    recentDays = 7,
    dropThresholdPct = 20,
    referenceDate = new Date()
  } = params;

  const relevantSessions = getStudentConductedSessions(student, sessions, enrollments, courses);
  if (relevantSessions.length < 3) {
    return {
      studentUid: student.uid,
      studentName: student.fullName,
      studentRollNo: student.rollNo,
      baselinePercentage: relevantSessions.length === 0 ? 100 : 100,
      recentPercentage: relevantSessions.length === 0 ? 100 : 100,
      velocityDropPct: 0,
      consecutiveAbsences: 0,
      hasSuddenDrop: false,
      explanation: 'Insufficient conducted session history to compute attendance velocity.'
    };
  }

  const presentSessionIds = new Set(
    attendanceRecords
      .filter(
        r =>
          r.studentUid === student.uid &&
          (r.status === 'present' || r.status === 'late' || r.status === 'excused')
      )
      .map(r => r.sessionId)
  );

  // Calculate consecutive absences counting backwards from the most recent conducted session
  let consecutiveAbsences = 0;
  for (let i = relevantSessions.length - 1; i >= 0; i--) {
    if (!presentSessionIds.has(relevantSessions[i].id)) {
      consecutiveAbsences += 1;
    } else {
      break;
    }
  }

  // Anchor recent window to referenceDate if recent sessions exist within 14d, else anchor to latest session
  const latestSessionTime = new Date(relevantSessions[relevantSessions.length - 1].startedAt).getTime();
  const msWindow = recentDays * 24 * 60 * 60 * 1000;
  const anchorMs =
    referenceDate.getTime() - latestSessionTime <= 14 * 24 * 60 * 60 * 1000
      ? referenceDate.getTime()
      : latestSessionTime + 1000;
  const cutoffMs = anchorMs - msWindow;

  let recentSessions = relevantSessions.filter(s => new Date(s.startedAt).getTime() >= cutoffMs);
  let baselineSessions = relevantSessions.filter(s => new Date(s.startedAt).getTime() < cutoffMs);

  // If all sessions fall inside the same short window, compare last 1/3 vs first 2/3
  if (recentSessions.length === 0 || baselineSessions.length === 0) {
    const splitIdx = Math.max(1, Math.floor(relevantSessions.length * 0.65));
    baselineSessions = relevantSessions.slice(0, splitIdx);
    recentSessions = relevantSessions.slice(splitIdx);
  }

  const calcRate = (list: AttendanceSession[]) => {
    if (list.length === 0) return 100;
    const hit = list.filter(s => presentSessionIds.has(s.id)).length;
    return Math.round((hit / list.length) * 1000) / 10;
  };

  const baselinePercentage = calcRate(baselineSessions);
  const recentPercentage = calcRate(recentSessions);
  const velocityDropPct = Math.max(0, Math.round((baselinePercentage - recentPercentage) * 10) / 10);

  const hasSuddenDrop = velocityDropPct >= dropThresholdPct || consecutiveAbsences >= 3;

  let explanation = `Attendance trend is steady (${recentPercentage}% recent vs ${baselinePercentage}% baseline).`;
  if (consecutiveAbsences >= 3 && velocityDropPct >= dropThresholdPct) {
    explanation = `Urgent: Dropped ${velocityDropPct}% recently (${baselinePercentage}% -> ${recentPercentage}%) with ${consecutiveAbsences} consecutive absences.`;
  } else if (consecutiveAbsences >= 3) {
    explanation = `Alert: ${consecutiveAbsences} consecutive unexcused absences detected in recent lectures.`;
  } else if (velocityDropPct >= dropThresholdPct) {
    explanation = `Velocity drop of ${velocityDropPct}% detected (${baselinePercentage}% earlier -> ${recentPercentage}% recently).`;
  }

  return {
    studentUid: student.uid,
    studentName: student.fullName,
    studentRollNo: student.rollNo,
    baselinePercentage,
    recentPercentage,
    velocityDropPct,
    consecutiveAbsences,
    hasSuddenDrop,
    explanation
  };
}

/**
 * Tool 3: Finds mutual free counseling slots across Monday–Saturday where
 * neither the GFM teacher nor the student's division has a scheduled lecture/practical/break.
 */
export function findMutualFreeCounselingSlots(params: {
  teacherUid: string;
  divisionId?: string;
  timetable: TimetableSlot[];
  dayConfigs?: Record<string, { isWorkingDay: boolean; holidayReason?: string }>;
  existingCounselingLogs?: GfmCounselingLog[];
  slotDurationMinutes?: number;
  maxResults?: number;
  startFromDate?: Date;
}): CounselingSlotSuggestion[] {
  const {
    teacherUid,
    divisionId,
    timetable,
    dayConfigs = {},
    existingCounselingLogs = [],
    slotDurationMinutes = 30,
    maxResults = 4,
    startFromDate = new Date()
  } = params;

  const suggestions: CounselingSlotSuggestion[] = [];
  const candidateStartMins = [
    timeToMinutes('09:30'),
    timeToMinutes('10:15'),
    timeToMinutes('11:15'),
    timeToMinutes('12:15'),
    timeToMinutes('14:00'),
    timeToMinutes('15:00'),
    timeToMinutes('16:00')
  ];

  for (let offset = 1; offset <= 7 && suggestions.length < maxResults; offset++) {
    const candidateDate = new Date(startFromDate);
    candidateDate.setDate(startFromDate.getDate() + offset);
    const dayName = getDayOfWeekName(candidateDate);
    if (!dayName) continue; // Sunday

    if (divisionId && dayConfigs[`${divisionId}_${dayName}`]?.isWorkingDay === false) {
      continue;
    }

    const dateStr = formatDateYMD(candidateDate);
    const daySlots = timetable.filter(s => s.dayOfWeek === dayName);

    const teacherBusySlots = daySlots.filter(
      s => s.teacherId === teacherUid || s.additionalTeacherIds?.includes(teacherUid)
    );
    const divisionBusySlots = divisionId
      ? daySlots.filter(s => s.divisionId === divisionId)
      : [];
    const scheduledMeetings = existingCounselingLogs.filter(
      l => l.gfmTeacherId === teacherUid && l.sessionDate === dateStr && l.status === 'scheduled'
    );

    for (const startMin of candidateStartMins) {
      if (suggestions.length >= maxResults) break;
      const endMin = startMin + slotDurationMinutes;

      const overlaps = (sStart: string, sEnd: string) => {
        const a = timeToMinutes(sStart);
        const b = timeToMinutes(sEnd);
        return startMin < b && endMin > a;
      };

      const teacherBusy = teacherBusySlots.some(s => overlaps(s.startTime, s.endTime));
      const divisionBusy = divisionBusySlots.some(s => overlaps(s.startTime, s.endTime));
      const meetingConflict = scheduledMeetings.some(
        m => m.startTime && m.endTime && overlaps(m.startTime, m.endTime)
      );

      if (!teacherBusy && !divisionBusy && !meetingConflict) {
        suggestions.push({
          dayOfWeek: dayName,
          dateStr,
          startTime: minutesToTime(startMin),
          endTime: minutesToTime(endMin),
          reason: `Both GFM and ${divisionId ? 'student division' : 'schedule'} are free on ${dayName}`
        });
      }
    }
  }

  return suggestions;
}

/**
 * Tool 4: Assesses anti-proxy & hardware device-binding risk for a student.
 */
export function assessStudentDeviceRisk(params: {
  student: GfmBatchStudentSummary;
  deviceChangeRequests: DeviceChangeRequest[];
  attendanceRecords: AttendanceRecord[];
  referenceDate?: Date;
}): DeviceRiskAssessment {
  const { student, deviceChangeRequests, attendanceRecords, referenceDate = new Date() } = params;

  const studentReqs = deviceChangeRequests.filter(r => r.studentUid === student.uid);
  const pendingRequestCount = studentReqs.filter(r => r.status === 'pending').length;
  const rejectedRequestCount = studentReqs.filter(r => r.status === 'rejected').length;

  const thirtyDaysAgo = referenceDate.getTime() - 30 * 24 * 60 * 60 * 1000;
  const totalChangeRequestsLast30d = studentReqs.filter(
    r => new Date(r.requestedAt).getTime() >= thirtyDaysAgo
  ).length;

  const geofenceAnomalyCount = attendanceRecords.filter(
    r =>
      r.studentUid === student.uid &&
      typeof r.studentCoordinates?.distanceMeters === 'number' &&
      r.studentCoordinates.distanceMeters > 50
  ).length;

  let riskScore = 0;
  const findings: string[] = [];

  if (totalChangeRequestsLast30d >= 2) {
    riskScore += 40;
    findings.push(`${totalChangeRequestsLast30d} device change requests submitted in the last 30 days.`);
  }
  if (rejectedRequestCount > 0) {
    riskScore += 25 * Math.min(rejectedRequestCount, 2);
    findings.push(`${rejectedRequestCount} previously rejected device change attempt(s).`);
  }
  if (geofenceAnomalyCount > 0) {
    riskScore += 20;
    findings.push(`${geofenceAnomalyCount} attendance scan(s) flagged near/outside geofence boundary.`);
  }
  if (!student.boundDeviceId && student.deviceStatus !== 'active') {
    riskScore += 10;
    findings.push('Device binding is not yet completed or currently unlinked.');
  }

  riskScore = Math.min(100, riskScore);
  const riskLevel: DeviceRiskAssessment['riskLevel'] =
    riskScore >= 50 ? 'high' : riskScore >= 20 ? 'medium' : 'low';

  let recommendation: DeviceRiskAssessment['recommendation'] = 'NORMAL';
  if (pendingRequestCount > 0) {
    recommendation = riskLevel === 'high' ? 'VERIFY_PHYSICALLY' : 'APPROVE_LIKELY';
  } else if (riskLevel === 'high') {
    recommendation = 'VERIFY_PHYSICALLY';
  }

  if (findings.length === 0) {
    findings.push('Single bound device active with clean history.');
  }

  return {
    studentUid: student.uid,
    studentName: student.fullName,
    studentRollNo: student.rollNo,
    riskLevel,
    riskScore,
    pendingRequestCount,
    totalChangeRequestsLast30d,
    rejectedRequestCount,
    geofenceAnomalyCount,
    findings,
    recommendation
  };
}

/**
 * Tool 5: Evaluates a student's Leave / On-Duty (OD) request against the division timetable
 * and past leave frequency, assigning affected lecture counts and credibility score.
 */
export function evaluateLeaveOdRequest(params: {
  studentUid: string;
  divisionId?: string;
  fromDate: string;
  toDate: string;
  category: LeaveOdRequest['category'];
  proofSummary?: string;
  timetable: TimetableSlot[];
  existingLeaves: LeaveOdRequest[];
}): {
  affectedSlotIds: string[];
  affectedLectureCount: number;
  credibilityScore: number;
  credibilityNotes: string[];
} {
  const { studentUid, divisionId, fromDate, toDate, category, proofSummary, timetable, existingLeaves } = params;

  const start = new Date(`${fromDate}T00:00:00`);
  const end = new Date(`${toDate}T00:00:00`);
  const affectedSlotIds: string[] = [];

  if (!isNaN(start.getTime()) && !isNaN(end.getTime()) && start <= end) {
    const cursor = new Date(start);
    let safetyDays = 0;
    while (cursor <= end && safetyDays < 31) {
      const dayName = getDayOfWeekName(cursor);
      if (dayName) {
        const daySlots = timetable.filter(
          s =>
            s.dayOfWeek === dayName &&
            s.sessionType !== 'break' &&
            (!divisionId || !s.divisionId || s.divisionId === divisionId)
        );
        for (const slot of daySlots) {
          affectedSlotIds.push(slot.id);
        }
      }
      cursor.setDate(cursor.getDate() + 1);
      safetyDays += 1;
    }
  }

  let credibilityScore = 85;
  const credibilityNotes: string[] = [];

  const priorLeaves = existingLeaves.filter(l => l.studentUid === studentUid);
  const recentMonthLeaves = priorLeaves.filter(l => {
    const diffDays = (Date.now() - new Date(l.requestedAt).getTime()) / (1000 * 60 * 60 * 24);
    return diffDays <= 30;
  });

  if (recentMonthLeaves.length >= 3) {
    credibilityScore -= 25;
    credibilityNotes.push(`High leave frequency: ${recentMonthLeaves.length} requests in the past 30 days.`);
  }
  if ((category === 'medical' || category === 'hackathon_od' || category === 'placement_od') && !proofSummary?.trim()) {
    credibilityScore -= 15;
    credibilityNotes.push('No supporting certificate or event reference note attached.');
  } else if (proofSummary?.trim()) {
    credibilityScore += 10;
    credibilityNotes.push('Supporting proof/reference provided.');
  }

  if (affectedSlotIds.length > 0) {
    credibilityNotes.push(`Impacts ${affectedSlotIds.length} scheduled lecture/practical slot(s).`);
  } else {
    credibilityNotes.push('No scheduled timetable lectures affected in selected date range.');
  }

  return {
    affectedSlotIds,
    affectedLectureCount: affectedSlotIds.length,
    credibilityScore: Math.max(10, Math.min(100, credibilityScore)),
    credibilityNotes
  };
}

/**
 * Tool 6: Runs full GFM Agent scan across the mentored batch, generating a 2-minute
 * Morning Digest plus structured Human-in-the-Loop Action Items ready for approval.
 */
export function generateMorningGfmDigest(params: {
  teacherUid: string;
  teacherName: string;
  divisions: Division[];
  organizationUsers: UserProfile[];
  courses: Course[];
  enrollments: CourseEnrollment[];
  sessions: AttendanceSession[];
  attendanceRecords: AttendanceRecord[];
  timetable: TimetableSlot[];
  dayConfigs?: Record<string, { isWorkingDay: boolean; holidayReason?: string }>;
  deviceChangeRequests: DeviceChangeRequest[];
  leaveOdRequests: LeaveOdRequest[];
  counselingLogs: GfmCounselingLog[];
  existingActions?: AgentActionItem[];
  referenceDate?: Date;
}): GfmMorningDigest {
  const {
    teacherUid,
    teacherName,
    divisions,
    organizationUsers,
    courses,
    enrollments,
    sessions,
    attendanceRecords,
    timetable,
    dayConfigs = {},
    deviceChangeRequests,
    leaveOdRequests,
    counselingLogs,
    existingActions = [],
    referenceDate = new Date()
  } = params;

  const batchStudents = getGfmBatchStudents({
    teacherUid,
    teacherName,
    divisions,
    organizationUsers,
    courses,
    enrollments
  });

  const batchDivisionIds = new Set(
    batchStudents.map(s => s.divisionId).filter((id): id is string => Boolean(id))
  );
  const batchDivisions = divisions.filter(d => batchDivisionIds.has(d.id));
  const divisionNames =
    batchDivisions.length > 0
      ? batchDivisions.map(d => `${d.yearOfStudy} ${d.name}`)
      : Array.from(
          new Set(batchStudents.map(s => s.divisionName).filter((n): n is string => Boolean(n)))
        );

  const studentPredictions = batchStudents.map(student =>
    predictStudentEligibility({
      student,
      sessions,
      attendanceRecords,
      enrollments,
      courses,
      timetable
    })
  );

  const velocityRisks = batchStudents.map(student =>
    detectAttendanceVelocityDrops({
      student,
      sessions,
      attendanceRecords,
      enrollments,
      courses,
      referenceDate
    })
  );

  const deviceRisks = batchStudents.map(student =>
    assessStudentDeviceRisk({
      student,
      deviceChangeRequests,
      attendanceRecords,
      referenceDate
    })
  );

  const conductedPredictions = studentPredictions.filter(p => p.totalConducted > 0);
  const averageBatchAttendancePct =
    batchStudents.length === 0 || conductedPredictions.length === 0
      ? 0
      : Math.round(
          (conductedPredictions.reduce((sum, p) => sum + p.currentPercentage, 0) /
            conductedPredictions.length) *
            10
        ) / 10;

  const defaulters = studentPredictions.filter(p => p.totalConducted > 0 && p.currentPercentage < 75);
  const pointOfNoReturnList = studentPredictions.filter(p => p.isPointOfNoReturn);
  const suddenDrops = velocityRisks.filter(v => v.hasSuddenDrop);

  const batchUids = new Set(batchStudents.map(s => s.uid));
  const pendingDeviceReqs = deviceChangeRequests.filter(
    r => r.status === 'pending' && batchUids.has(r.studentUid)
  );
  const pendingLeaveReqs = leaveOdRequests.filter(
    r => r.status === 'pending' && batchUids.has(r.studentUid)
  );

  const todayStr = formatDateYMD(referenceDate);
  const followUpsDue = counselingLogs.filter(
    l =>
      l.gfmTeacherId === teacherUid &&
      ((l.status === 'scheduled' && l.sessionDate <= todayStr) ||
        (l.status === 'completed' && l.followUpDate && l.followUpDate <= todayStr))
  );

  const unonboardedStudents = batchStudents.filter(s => !s.boundDeviceId && s.deviceStatus !== 'active');

  // Avoid proposing duplicate pending actions for the same student & type
  const hasActiveAction = (studentUid: string, actionType: AgentActionItem['actionType']) =>
    existingActions.some(
      a =>
        a.targetStudentUid === studentUid &&
        a.actionType === actionType &&
        a.status === 'pending_approval'
    );

  const proposedActions: Omit<AgentActionItem, 'id' | 'createdAt' | 'status'>[] = [];
  const suggestedSlots = findMutualFreeCounselingSlots({
    teacherUid,
    divisionId: batchDivisions[0]?.id,
    timetable,
    dayConfigs,
    existingCounselingLogs: counselingLogs,
    startFromDate: referenceDate
  });
  const firstFreeSlot = suggestedSlots[0];

  // Propose HOD Escalation / Condonation & Parent Notice for Point-of-No-Return students
  for (const pred of pointOfNoReturnList) {
    const student = batchStudents.find(s => s.uid === pred.studentUid);
    if (!hasActiveAction(pred.studentUid, 'hod_escalation')) {
      proposedActions.push({
        gfmTeacherId: teacherUid,
        divisionId: student?.divisionId,
        divisionName: student?.divisionName,
        actionType: 'hod_escalation',
        severity: 'critical',
        title: `HOD Condonation Review: ${pred.studentName} (${pred.studentRollNo})`,
        rationale: pred.explanation,
        targetStudentUid: pred.studentUid,
        targetStudentName: pred.studentName,
        targetStudentRollNo: pred.studentRollNo,
        draftPayload: {
          subject: `Urgent Attendance Condonation Review — ${pred.studentName} (${pred.studentRollNo})`,
          messageBody: `Respected HOD,\n\nStudent ${pred.studentName} (Roll No: ${pred.studentRollNo}) is currently at ${pred.currentPercentage}% attendance (${pred.attendedCount}/${pred.totalConducted}). Even with 100% attendance in the estimated ${pred.estimatedRemainingLectures} remaining lectures, maximum achievable attendance is ${pred.maxAchievablePercentage}% (< 75%).\n\nRequesting early condonation/counseling review.\n\nRegards,\n${teacherName} (GFM)`,
          recipientLabel: 'Department HOD',
          metricsSnapshot: {
            currentPercentage: pred.currentPercentage,
            maxAchievablePercentage: pred.maxAchievablePercentage,
            lecturesNeededFor75: pred.lecturesNeededForTarget
          }
        }
      });
    }
  }

  // Propose Parent Notice for defaulters below 75%
  for (const pred of defaulters) {
    const student = batchStudents.find(s => s.uid === pred.studentUid);
    if (!hasActiveAction(pred.studentUid, 'parent_notice')) {
      proposedActions.push({
        gfmTeacherId: teacherUid,
        divisionId: student?.divisionId,
        divisionName: student?.divisionName,
        actionType: 'parent_notice',
        severity: pred.currentPercentage < 65 ? 'critical' : 'warning',
        title: `Send Parent Warning: ${pred.studentName} (${pred.currentPercentage}%)`,
        rationale: pred.explanation,
        targetStudentUid: pred.studentUid,
        targetStudentName: pred.studentName,
        targetStudentRollNo: pred.studentRollNo,
        draftPayload: {
          subject: `Attendance Advisory — ${pred.studentName} (${pred.studentRollNo})`,
          messageBody: `Dear Parent/Guardian,\n\nThis is an official attendance update from ${teacherName} (Guardian Faculty Member). ${pred.studentName}'s current classroom attendance stands at ${pred.currentPercentage}% (${pred.attendedCount} of ${pred.totalConducted} conducted lectures), which is below the mandatory 75% university requirement.\n\nTo recover to 75%, ${pred.studentName} needs to attend the next ${pred.lecturesNeededForTarget} consecutive lectures. Please advise your ward to attend all upcoming sessions regularly.\n\nWarm regards,\n${teacherName}`,
          recipientEmail: student?.email,
          recipientLabel: `Parent/Guardian of ${pred.studentName}`,
          metricsSnapshot: {
            currentPercentage: pred.currentPercentage,
            lecturesNeededFor75: pred.lecturesNeededForTarget,
            maxAchievablePercentage: pred.maxAchievablePercentage
          }
        }
      });
    }
  }

  // Propose 1-on-1 Counseling Invite for Sudden Velocity Drops
  for (const vel of suddenDrops) {
    const student = batchStudents.find(s => s.uid === vel.studentUid);
    if (!hasActiveAction(vel.studentUid, 'counseling_invite')) {
      proposedActions.push({
        gfmTeacherId: teacherUid,
        divisionId: student?.divisionId,
        divisionName: student?.divisionName,
        actionType: 'counseling_invite',
        severity: 'warning',
        title: `Schedule 1-on-1 Counseling: ${vel.studentName}`,
        rationale: vel.explanation,
        targetStudentUid: vel.studentUid,
        targetStudentName: vel.studentName,
        targetStudentRollNo: vel.studentRollNo,
        draftPayload: {
          subject: `GFM Mentoring Check-in — ${vel.studentName}`,
          messageBody: `Hi ${vel.studentName}, I noticed a sudden drop in your recent lecture attendance (${vel.explanation}). Let's meet for a quick 15-30 minute mentoring check-in${firstFreeSlot ? ` on ${firstFreeSlot.dayOfWeek} (${firstFreeSlot.dateStr}) from ${firstFreeSlot.startTime} to ${firstFreeSlot.endTime}` : ''}.`,
          recipientEmail: student?.email,
          recipientLabel: student?.fullName || vel.studentName,
          suggestedDate: firstFreeSlot?.dateStr,
          suggestedStartTime: firstFreeSlot?.startTime,
          suggestedEndTime: firstFreeSlot?.endTime,
          issueCategory: 'attendance_drop',
          metricsSnapshot: {
            velocityDropPct: vel.velocityDropPct
          }
        }
      });
    }
  }

  // Propose Leave / OD Triage Actions
  for (const leave of pendingLeaveReqs) {
    if (!hasActiveAction(leave.studentUid, 'od_leave_approval')) {
      const severity: AgentSeverity = (leave.credibilityScore ?? 80) < 60 ? 'warning' : 'info';
      proposedActions.push({
        gfmTeacherId: teacherUid,
        divisionId: leave.divisionId,
        divisionName: leave.divisionName,
        actionType: 'od_leave_approval',
        severity,
        title: `Review ${leave.category.replace('_', ' ').toUpperCase()} Request: ${leave.studentName}`,
        rationale: `Dates: ${leave.fromDate} to ${leave.toDate}. Impacts ${leave.affectedLectureCount ?? 0} lecture(s). Credibility Score: ${leave.credibilityScore ?? 80}/100.`,
        targetStudentUid: leave.studentUid,
        targetStudentName: leave.studentName,
        targetStudentRollNo: leave.studentRollNo,
        draftPayload: {
          leaveRequestId: leave.id,
          subject: `Leave/OD Approval (${leave.fromDate} to ${leave.toDate})`,
          messageBody: `Reason: "${leave.reason}". ${leave.credibilityNotes?.join(' ') || ''}`,
          recipientLabel: leave.studentName
        }
      });
    }
  }

  // Propose Device Fraud Flag for High-Risk Device Assessments
  for (const risk of deviceRisks.filter(r => r.riskLevel === 'high')) {
    const student = batchStudents.find(s => s.uid === risk.studentUid);
    if (!hasActiveAction(risk.studentUid, 'device_risk_flag')) {
      proposedActions.push({
        gfmTeacherId: teacherUid,
        divisionId: student?.divisionId,
        divisionName: student?.divisionName,
        actionType: 'device_risk_flag',
        severity: 'critical',
        title: `Physical Device Verification Needed: ${risk.studentName}`,
        rationale: risk.findings.join(' '),
        targetStudentUid: risk.studentUid,
        targetStudentName: risk.studentName,
        targetStudentRollNo: risk.studentRollNo,
        draftPayload: {
          subject: `Anti-Proxy Physical Verification — ${risk.studentName}`,
          messageBody: `Please ask ${risk.studentName} (${risk.studentRollNo}) to bring their primary physical phone and college ID card before approving device binding changes.`,
          recipientLabel: student?.fullName || risk.studentName,
          metricsSnapshot: {
            riskScore: risk.riskScore
          }
        }
      });
    }
  }

  const priorityBullets: string[] = [];
  if (pointOfNoReturnList.length > 0) {
    priorityBullets.push(
      `${pointOfNoReturnList.length} student(s) cannot mathematically reach 75% without condonation.`
    );
  }
  if (defaulters.length > 0) {
    priorityBullets.push(
      `${defaulters.length} student(s) in your batch are currently below the 75% threshold.`
    );
  }
  if (suddenDrops.length > 0) {
    priorityBullets.push(
      `${suddenDrops.length} student(s) showed a sharp week-over-week attendance drop or 3+ straight absences.`
    );
  }
  if (pendingDeviceReqs.length > 0 || pendingLeaveReqs.length > 0) {
    priorityBullets.push(
      `${pendingLeaveReqs.length} leave/OD request(s) and ${pendingDeviceReqs.length} device request(s) await your review.`
    );
  }
  if (followUpsDue.length > 0) {
    priorityBullets.push(`${followUpsDue.length} scheduled counseling follow-up(s) due today or overdue.`);
  }
  if (batchStudents.length === 0) {
    priorityBullets.push('Select a class division and pull your student batch to activate GFM insights.');
  } else if (priorityBullets.length === 0) {
    priorityBullets.push('All mentored students are currently healthy and above the 75% compliance line.');
  }

  const headline =
    batchStudents.length === 0
      ? 'No GFM batch pulled yet — select a class division and student count to begin mentoring.'
      : `Batch Attendance: ${averageBatchAttendancePct}% across ${batchStudents.length} student(s) • ${proposedActions.length} agent recommendation(s) ready.`;

  return {
    generatedAt: referenceDate.toISOString(),
    gfmTeacherId: teacherUid,
    gfmTeacherName: teacherName,
    divisionNames,
    totalBatchStudents: batchStudents.length,
    averageBatchAttendancePct,
    defaulterCount: defaulters.length,
    pointOfNoReturnCount: pointOfNoReturnList.length,
    suddenDropCount: suddenDrops.length,
    pendingDeviceRequestsCount: pendingDeviceReqs.length,
    pendingLeaveRequestsCount: pendingLeaveReqs.length,
    followUpsDueCount: followUpsDue.length,
    unonboardedStudentsCount: unonboardedStudents.length,
    headline,
    priorityBullets,
    studentPredictions,
    velocityRisks,
    deviceRisks,
    proposedActions
  };
}

/**
 * Tool 7: Compiles a structured Monthly GFM Audit Report (NAAC / NBA ready).
 */
export function compileMonthlyGfmReport(params: {
  month: string; // YYYY-MM
  digest: GfmMorningDigest;
  counselingLogs: GfmCounselingLog[];
  leaveOdRequests: LeaveOdRequest[];
  agentActions: AgentActionItem[];
}): MonthlyGfmReport {
  const { month, digest, counselingLogs, leaveOdRequests, agentActions } = params;

  const monthLogs = counselingLogs.filter(
    l => l.gfmTeacherId === digest.gfmTeacherId && l.sessionDate.startsWith(month)
  );
  const batchUids = new Set(digest.studentPredictions.map(s => s.studentUid));
  const monthLeaves = leaveOdRequests.filter(
    l => batchUids.has(l.studentUid) && (l.fromDate.startsWith(month) || l.requestedAt.startsWith(month))
  );

  const defaultersBelow75 = digest.studentPredictions
    .filter(p => p.totalConducted > 0 && p.currentPercentage < 75)
    .map(p => ({
      rollNo: p.studentRollNo,
      name: p.studentName,
      percentage: p.currentPercentage,
      attended: p.attendedCount,
      total: p.totalConducted,
      isPointOfNoReturn: p.isPointOfNoReturn
    }));

  const parentOutreachCount = agentActions.filter(
    a =>
      a.gfmTeacherId === digest.gfmTeacherId &&
      a.actionType === 'parent_notice' &&
      (a.status === 'approved' || a.status === 'executed') &&
      a.createdAt.startsWith(month)
  ).length;

  const executedAgentActionsCount = agentActions.filter(
    a =>
      a.gfmTeacherId === digest.gfmTeacherId &&
      (a.status === 'approved' || a.status === 'executed') &&
      a.createdAt.startsWith(month)
  ).length;

  return {
    month,
    generatedAt: new Date().toISOString(),
    gfmTeacherName: digest.gfmTeacherName,
    divisionNames: digest.divisionNames,
    totalStudents: digest.totalBatchStudents,
    batchAveragePct: digest.averageBatchAttendancePct,
    defaultersBelow75,
    counselingSummary: {
      completedCount: monthLogs.filter(l => l.status === 'completed').length,
      scheduledCount: monthLogs.filter(l => l.status === 'scheduled').length,
      logs: monthLogs
    },
    leaveOdSummary: {
      approvedCount: monthLeaves.filter(l => l.status === 'approved').length,
      pendingCount: monthLeaves.filter(l => l.status === 'pending').length,
      rejectedCount: monthLeaves.filter(l => l.status === 'rejected').length,
      totalExcusedLectures: monthLeaves
        .filter(l => l.status === 'approved')
        .reduce((sum, l) => sum + (l.affectedLectureCount || 0), 0)
    },
    parentOutreachCount,
    executedAgentActionsCount
  };
}
