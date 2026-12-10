import {
  AgentActionItem,
  AttendanceRecord,
  AttendanceSession,
  Course,
  CourseEnrollment,
  DeviceChangeRequest,
  Division,
  GfmCounselingLog,
  LeaveOdRequest,
  TimetableSlot,
  UserProfile
} from '../types';
import {
  compileMonthlyGfmReport,
  detectAttendanceVelocityDrops,
  findMutualFreeCounselingSlots,
  generateMorningGfmDigest,
  getGfmBatchStudents,
  predictStudentEligibility,
  assessStudentDeviceRisk,
  GfmBatchStudentSummary
} from './gfmAgentTools';

export type AgentEngineMode = 'cloud_proxy' | 'ollama' | 'gemini' | 'deterministic_local';

export interface ToolTraceEntry {
  toolName: string;
  args: Record<string, any>;
  summary: string;
  durationMs: number;
}

export interface AgentHighlightCard {
  label: string;
  value: string;
  tone: 'neutral' | 'teal' | 'amber' | 'rose';
}

export interface SahayakAgentContext {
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
  existingActions: AgentActionItem[];
}

export interface SahayakAgentResponse {
  prompt: string;
  engineUsed: AgentEngineMode;
  replyText: string;
  toolTrace: ToolTraceEntry[];
  highlights: AgentHighlightCard[];
  queuedActions: Omit<AgentActionItem, 'id' | 'createdAt' | 'status'>[];
}

export interface ToolDeclaration {
  name: string;
  description: string;
  parameters: {
    type: 'object';
    properties: Record<string, any>;
    required?: string[];
  };
}

/**
 * Shared Function-Calling Tool Declarations compatible with Gemini & OpenAI/Ollama tool schemas.
 */
export const AGENT_TOOL_DECLARATIONS: ToolDeclaration[] = [
  {
    name: 'get_batch_defaulters',
    description:
      'Find mentored students below a given attendance threshold (default 75%), including consecutive lectures needed to recover and Point-of-No-Return status.',
    parameters: {
      type: 'object',
      properties: {
        thresholdPct: {
          type: 'number',
          description: 'Attendance percentage cutoff (default 75)'
        },
        onlyPointOfNoReturn: {
          type: 'boolean',
          description: 'Filter only students who cannot mathematically reach threshold'
        }
      }
    }
  },
  {
    name: 'detect_sudden_drops',
    description:
      'Detect students with sharp week-over-week attendance velocity drops or 3+ consecutive absences even if overall percentage is still above 75%.',
    parameters: {
      type: 'object',
      properties: {
        dropThresholdPct: {
          type: 'number',
          description: 'Minimum drop percentage (default 20)'
        }
      }
    }
  },
  {
    name: 'find_free_counseling_slots',
    description:
      'Find upcoming mutual free 30-minute time slots where neither the GFM mentor nor the student division has a scheduled lecture or conflict.',
    parameters: {
      type: 'object',
      properties: {
        maxResults: {
          type: 'number',
          description: 'Maximum number of free slots to return (default 4)'
        }
      }
    }
  },
  {
    name: 'check_device_risks',
    description:
      'Audit mentored students for anti-proxy device risks: repeated device change requests, rejected transfers, or geofence perimeter anomalies.',
    parameters: {
      type: 'object',
      properties: {
        minRiskScore: {
          type: 'number',
          description: 'Minimum risk score 0-100 (default 20)'
        }
      }
    }
  },
  {
    name: 'review_pending_leaves',
    description:
      'List pending Medical and On-Duty (OD) leave requests with timetable lecture impact count and credibility scores.',
    parameters: {
      type: 'object',
      properties: {}
    }
  },
  {
    name: 'queue_parent_warnings',
    description:
      'Draft Human-in-the-Loop parent warning notices for defaulters below threshold and queue them for GFM 1-click approval.',
    parameters: {
      type: 'object',
      properties: {
        thresholdPct: {
          type: 'number',
          description: 'Attendance cutoff below which parent notices should be drafted (default 75)'
        },
        studentQuery: {
          type: 'string',
          description: 'Optional student name or roll number to target a specific student'
        }
      }
    }
  },
  {
    name: 'queue_counseling_invite',
    description:
      'Find the earliest mutual free slot from the timetable and queue a 1-on-1 counseling invite proposal for a target student or all sudden-drop students.',
    parameters: {
      type: 'object',
      properties: {
        studentQuery: {
          type: 'string',
          description: 'Optional student name or roll number'
        }
      }
    }
  },
  {
    name: 'get_monthly_summary',
    description:
      'Compile NAAC/NBA monthly GFM audit metrics including batch average, defaulters count, counseling logs completed, and approved OD hours.',
    parameters: {
      type: 'object',
      properties: {
        month: {
          type: 'string',
          description: 'YYYY-MM month string (defaults to current month)'
        }
      }
    }
  }
];

function matchStudentByQuery(
  students: GfmBatchStudentSummary[],
  query?: string
): GfmBatchStudentSummary[] {
  if (!query || !query.trim()) return students;
  const q = query.trim().toLowerCase();
  return students.filter(
    s =>
      s.fullName.toLowerCase().includes(q) ||
      s.rollNo.toLowerCase().includes(q) ||
      s.uid.toLowerCase() === q
  );
}

/**
 * Executes a named tool deterministically against live workspace data.
 */
export function executeAgentToolCall(
  toolName: string,
  args: Record<string, any>,
  ctx: SahayakAgentContext,
  queuedActionsCollector: Omit<AgentActionItem, 'id' | 'createdAt' | 'status'>[]
): { result: Record<string, any>; traceSummary: string } {
  const batchStudents = getGfmBatchStudents({
    teacherUid: ctx.teacherUid,
    teacherName: ctx.teacherName,
    divisions: ctx.divisions,
    organizationUsers: ctx.organizationUsers,
    courses: ctx.courses,
    enrollments: ctx.enrollments
  });

  const batchDivIds = new Set(
    batchStudents.map(s => s.divisionId).filter((id): id is string => Boolean(id))
  );
  const gfmDivisions = ctx.divisions.filter(d => batchDivIds.has(d.id));

  const hasExistingPending = (studentUid: string, actionType: AgentActionItem['actionType']) =>
    ctx.existingActions.some(
      a =>
        a.targetStudentUid === studentUid &&
        a.actionType === actionType &&
        a.status === 'pending_approval'
    ) ||
    queuedActionsCollector.some(
      a => a.targetStudentUid === studentUid && a.actionType === actionType
    );

  switch (toolName) {
    case 'get_batch_defaulters': {
      const thresholdPct = typeof args.thresholdPct === 'number' ? args.thresholdPct : 75;
      const onlyPonr = Boolean(args.onlyPointOfNoReturn);
      const predictions = batchStudents.map(student =>
        predictStudentEligibility({
          student,
          sessions: ctx.sessions,
          attendanceRecords: ctx.attendanceRecords,
          enrollments: ctx.enrollments,
          courses: ctx.courses,
          timetable: ctx.timetable,
          targetThreshold: thresholdPct
        })
      );

      const matches = predictions.filter(p => {
        if (p.totalConducted === 0) return false;
        if (onlyPonr) return p.isPointOfNoReturn;
        return p.currentPercentage < thresholdPct;
      });

      return {
        traceSummary: `Scanned ${batchStudents.length} students; found ${matches.length} below ${thresholdPct}%${onlyPonr ? ' (Point of No Return only)' : ''}.`,
        result: {
          batchSize: batchStudents.length,
          thresholdPct,
          count: matches.length,
          students: matches.map(m => ({
            name: m.studentName,
            rollNo: m.studentRollNo,
            percentage: m.currentPercentage,
            attended: m.attendedCount,
            total: m.totalConducted,
            lecturesNeededForTarget: m.lecturesNeededForTarget,
            maxAchievablePercentage: m.maxAchievablePercentage,
            isPointOfNoReturn: m.isPointOfNoReturn
          }))
        }
      };
    }

    case 'detect_sudden_drops': {
      const dropThresholdPct = typeof args.dropThresholdPct === 'number' ? args.dropThresholdPct : 20;
      const risks = batchStudents.map(student =>
        detectAttendanceVelocityDrops({
          student,
          sessions: ctx.sessions,
          attendanceRecords: ctx.attendanceRecords,
          enrollments: ctx.enrollments,
          courses: ctx.courses,
          dropThresholdPct
        })
      );
      const flagged = risks.filter(r => r.hasSuddenDrop);

      return {
        traceSummary: `Evaluated velocity for ${batchStudents.length} students; ${flagged.length} sudden drop/absence streak(s).`,
        result: {
          flaggedCount: flagged.length,
          students: flagged.map(f => ({
            name: f.studentName,
            rollNo: f.studentRollNo,
            baselinePercentage: f.baselinePercentage,
            recentPercentage: f.recentPercentage,
            velocityDropPct: f.velocityDropPct,
            consecutiveAbsences: f.consecutiveAbsences,
            explanation: f.explanation
          }))
        }
      };
    }

    case 'find_free_counseling_slots': {
      const maxResults = typeof args.maxResults === 'number' ? args.maxResults : 4;
      const slots = findMutualFreeCounselingSlots({
        teacherUid: ctx.teacherUid,
        divisionId: gfmDivisions[0]?.id,
        timetable: ctx.timetable,
        dayConfigs: ctx.dayConfigs,
        existingCounselingLogs: ctx.counselingLogs,
        maxResults
      });

      return {
        traceSummary: `Checked weekly timetable; found ${slots.length} mutual free counseling slot(s).`,
        result: { count: slots.length, slots }
      };
    }

    case 'check_device_risks': {
      const minRiskScore = typeof args.minRiskScore === 'number' ? args.minRiskScore : 20;
      const assessments = batchStudents.map(student =>
        assessStudentDeviceRisk({
          student,
          deviceChangeRequests: ctx.deviceChangeRequests,
          attendanceRecords: ctx.attendanceRecords
        })
      );
      const flagged = assessments.filter(a => a.riskScore >= minRiskScore);

      return {
        traceSummary: `Audited device & geofence logs for ${batchStudents.length} students; ${flagged.length} flagged (score >= ${minRiskScore}).`,
        result: {
          flaggedCount: flagged.length,
          assessments: flagged
        }
      };
    }

    case 'review_pending_leaves': {
      const batchUids = new Set(batchStudents.map(s => s.uid));
      const pending = ctx.leaveOdRequests.filter(
        r => r.status === 'pending' && batchUids.has(r.studentUid)
      );

      return {
        traceSummary: `Checked Leave/OD queue; ${pending.length} pending request(s).`,
        result: {
          pendingCount: pending.length,
          requests: pending.map(p => ({
            id: p.id,
            studentName: p.studentName,
            rollNo: p.studentRollNo,
            category: p.category,
            fromDate: p.fromDate,
            toDate: p.toDate,
            affectedLectureCount: p.affectedLectureCount,
            credibilityScore: p.credibilityScore
          }))
        }
      };
    }

    case 'queue_parent_warnings': {
      const thresholdPct = typeof args.thresholdPct === 'number' ? args.thresholdPct : 75;
      const targetStudents = matchStudentByQuery(batchStudents, args.studentQuery);
      let queuedCount = 0;

      for (const student of targetStudents) {
        const pred = predictStudentEligibility({
          student,
          sessions: ctx.sessions,
          attendanceRecords: ctx.attendanceRecords,
          enrollments: ctx.enrollments,
          courses: ctx.courses,
          timetable: ctx.timetable,
          targetThreshold: thresholdPct
        });

        const shouldQueue =
          Boolean(args.studentQuery) ||
          (pred.totalConducted > 0 && pred.currentPercentage < thresholdPct);

        if (shouldQueue && !hasExistingPending(student.uid, 'parent_notice')) {
          queuedActionsCollector.push({
            gfmTeacherId: ctx.teacherUid,
            divisionId: student.divisionId,
            divisionName: student.divisionName,
            actionType: 'parent_notice',
            severity: pred.currentPercentage < 65 ? 'critical' : 'warning',
            title: `Send Parent Warning: ${student.fullName} (${pred.currentPercentage}%)`,
            rationale: pred.explanation,
            targetStudentUid: student.uid,
            targetStudentName: student.fullName,
            targetStudentRollNo: student.rollNo,
            draftPayload: {
              subject: `Attendance Advisory — ${student.fullName} (${student.rollNo})`,
              messageBody: `Dear Parent/Guardian,\n\n${student.fullName}'s current classroom attendance is ${pred.currentPercentage}% (${pred.attendedCount}/${pred.totalConducted} conducted lectures), below the ${thresholdPct}% requirement.\n\nNext ${pred.lecturesNeededForTarget} consecutive lectures are required to recover.\n\nRegards,\n${ctx.teacherName}`,
              recipientEmail: student.email,
              recipientLabel: `Parent/Guardian of ${student.fullName}`,
              metricsSnapshot: {
                currentPercentage: pred.currentPercentage,
                lecturesNeededFor75: pred.lecturesNeededForTarget,
                maxAchievablePercentage: pred.maxAchievablePercentage
              }
            }
          });
          queuedCount += 1;
        }
      }

      return {
        traceSummary: `Queued ${queuedCount} parent notice proposal(s) into Approval Queue.`,
        result: { queuedCount }
      };
    }

    case 'queue_counseling_invite': {
      const targetStudents = matchStudentByQuery(batchStudents, args.studentQuery);
      const freeSlots = findMutualFreeCounselingSlots({
        teacherUid: ctx.teacherUid,
        divisionId: gfmDivisions[0]?.id,
        timetable: ctx.timetable,
        dayConfigs: ctx.dayConfigs,
        existingCounselingLogs: ctx.counselingLogs,
        maxResults: 2
      });
      const slot = freeSlots[0];
      let queuedCount = 0;

      for (const student of targetStudents) {
        const vel = detectAttendanceVelocityDrops({
          student,
          sessions: ctx.sessions,
          attendanceRecords: ctx.attendanceRecords,
          enrollments: ctx.enrollments,
          courses: ctx.courses
        });

        const shouldQueue = Boolean(args.studentQuery) || vel.hasSuddenDrop;
        if (shouldQueue && !hasExistingPending(student.uid, 'counseling_invite')) {
          queuedActionsCollector.push({
            gfmTeacherId: ctx.teacherUid,
            divisionId: student.divisionId,
            divisionName: student.divisionName,
            actionType: 'counseling_invite',
            severity: 'warning',
            title: `Schedule 1-on-1 Counseling: ${student.fullName}`,
            rationale: vel.hasSuddenDrop
              ? vel.explanation
              : `Requested mentoring check-in for ${student.fullName} (${student.rollNo}).`,
            targetStudentUid: student.uid,
            targetStudentName: student.fullName,
            targetStudentRollNo: student.rollNo,
            draftPayload: {
              subject: `GFM Mentoring Session — ${student.fullName}`,
              messageBody: `Hi ${student.fullName}, let's meet for a 1-on-1 GFM mentoring session${slot ? ` on ${slot.dayOfWeek} (${slot.dateStr}) from ${slot.startTime} to ${slot.endTime}` : ''}.`,
              recipientEmail: student.email,
              recipientLabel: student.fullName,
              suggestedDate: slot?.dateStr,
              suggestedStartTime: slot?.startTime,
              suggestedEndTime: slot?.endTime,
              issueCategory: 'attendance_drop',
              metricsSnapshot: {
                velocityDropPct: vel.velocityDropPct
              }
            }
          });
          queuedCount += 1;
        }
      }

      return {
        traceSummary: `Matched mutual free slot${slot ? ` (${slot.dayOfWeek} ${slot.startTime})` : ''}; queued ${queuedCount} counseling invite(s).`,
        result: { queuedCount, suggestedSlot: slot || null }
      };
    }

    case 'get_monthly_summary': {
      const month = typeof args.month === 'string' && args.month ? args.month : new Date().toISOString().slice(0, 7);
      const digest = generateMorningGfmDigest({
        teacherUid: ctx.teacherUid,
        teacherName: ctx.teacherName,
        divisions: ctx.divisions,
        organizationUsers: ctx.organizationUsers,
        courses: ctx.courses,
        enrollments: ctx.enrollments,
        sessions: ctx.sessions,
        attendanceRecords: ctx.attendanceRecords,
        timetable: ctx.timetable,
        dayConfigs: ctx.dayConfigs,
        deviceChangeRequests: ctx.deviceChangeRequests,
        leaveOdRequests: ctx.leaveOdRequests,
        counselingLogs: ctx.counselingLogs,
        existingActions: ctx.existingActions
      });

      const report = compileMonthlyGfmReport({
        month,
        digest,
        counselingLogs: ctx.counselingLogs,
        leaveOdRequests: ctx.leaveOdRequests,
        agentActions: ctx.existingActions
      });

      return {
        traceSummary: `Compiled monthly NAAC/NBA metrics for ${month}.`,
        result: {
          month: report.month,
          totalStudents: report.totalStudents,
          batchAveragePct: report.batchAveragePct,
          defaultersCount: report.defaultersBelow75.length,
          counselingCompleted: report.counselingSummary.completedCount,
          leaveApproved: report.leaveOdSummary.approvedCount,
          excusedLectures: report.leaveOdSummary.totalExcusedLectures
        }
      };
    }

    default:
      return {
        traceSummary: `Unknown tool: ${toolName}`,
        result: { error: `Tool "${toolName}" is not registered.` }
      };
  }
}

function buildHighlightsFromDigest(ctx: SahayakAgentContext, queuedCount: number): AgentHighlightCard[] {
  const digest = generateMorningGfmDigest({
    teacherUid: ctx.teacherUid,
    teacherName: ctx.teacherName,
    divisions: ctx.divisions,
    organizationUsers: ctx.organizationUsers,
    courses: ctx.courses,
    enrollments: ctx.enrollments,
    sessions: ctx.sessions,
    attendanceRecords: ctx.attendanceRecords,
    timetable: ctx.timetable,
    dayConfigs: ctx.dayConfigs,
    deviceChangeRequests: ctx.deviceChangeRequests,
    leaveOdRequests: ctx.leaveOdRequests,
    counselingLogs: ctx.counselingLogs,
    existingActions: ctx.existingActions
  });

  return [
    { label: 'Batch Avg', value: `${digest.averageBatchAttendancePct}%`, tone: 'teal' },
    { label: 'Below 75%', value: String(digest.defaulterCount), tone: digest.defaulterCount > 0 ? 'amber' : 'neutral' },
    { label: 'Point of No Return', value: String(digest.pointOfNoReturnCount), tone: digest.pointOfNoReturnCount > 0 ? 'rose' : 'neutral' },
    { label: 'Queued Now', value: String(queuedCount), tone: queuedCount > 0 ? 'teal' : 'neutral' }
  ];
}

/**
 * Deterministic Local Tool Router (Zero external API required; always-on offline fallback).
 */
export function runDeterministicToolRouter(
  prompt: string,
  ctx: SahayakAgentContext,
  fallbackReason?: string
): SahayakAgentResponse {
  const lower = prompt.toLowerCase();
  const toolTrace: ToolTraceEntry[] = [];
  const queuedActions: Omit<AgentActionItem, 'id' | 'createdAt' | 'status'>[] = [];
  const replySegments: string[] = [];

  const batchStudents = getGfmBatchStudents({
    teacherUid: ctx.teacherUid,
    teacherName: ctx.teacherName,
    divisions: ctx.divisions,
    organizationUsers: ctx.organizationUsers,
    courses: ctx.courses,
    enrollments: ctx.enrollments
  });

  // Extract optional student name/roll from prompt
  const matchedStudent = batchStudents.find(
    s =>
      lower.includes(s.fullName.toLowerCase()) ||
      lower.includes(s.fullName.split(' ')[0].toLowerCase()) ||
      (s.rollNo !== 'N/A' && lower.includes(s.rollNo.toLowerCase()))
  );
  const studentQuery = matchedStudent?.fullName;

  // Extract optional custom percentage threshold (e.g. "below 70%")
  const pctMatch = lower.match(/(?:below|under|<)\s*(\d{2})\s*%?/);
  const thresholdPct = pctMatch ? Number(pctMatch[1]) : 75;

  const invoke = (name: string, args: Record<string, any>) => {
    const t0 = performance.now();
    const res = executeAgentToolCall(name, args, ctx, queuedActions);
    toolTrace.push({
      toolName: name,
      args,
      summary: res.traceSummary,
      durationMs: Math.max(1, Math.round(performance.now() - t0))
    });
    return res.result;
  };

  const wantsWarning = /(warn|notice|parent|email|alert|draft|message)/.test(lower);
  const wantsCounseling = /(counsel|1-on-1|1 on 1|meeting|schedule|slot|mentor)/.test(lower);
  const wantsPonr = /(point of no return|condonation|detention|max achievable|cannot reach)/.test(lower);
  const wantsDrop = /(drop|velocity|sudden|consecutive|absent|skip|missing)/.test(lower);
  const wantsDevice = /(device|proxy|phone|geofence|fraud|risk)/.test(lower);
  const wantsLeave = /(leave|medical|od|on-duty|hackathon|placement)/.test(lower);
  const wantsReport = /(month|report|naac|nba|summary|audit|digest)/.test(lower);
  const wantsDefaulter = /(defaulter|below|75|eligibility|attendance|who)/.test(lower);
  const wantsRoster = /(list|all students|batch|roster|how many students|safe|above|top)/.test(lower);
  const wantsTimetable = /(timetable|today|classes|lectures|free time|when am i free)/.test(lower);
  const wantsHelp = /^(hi|hello|hey|help|what can you do|capabilities)\b/.test(lower) || /(what can you do|how to use)/.test(lower);

  // 1. Specific Student 360 Lookup whenever a student name or roll number is mentioned
  if (matchedStudent && !wantsWarning && !wantsCounseling) {
    const t0 = performance.now();
    const pred = predictStudentEligibility({
      student: matchedStudent,
      sessions: ctx.sessions,
      attendanceRecords: ctx.attendanceRecords,
      enrollments: ctx.enrollments,
      courses: ctx.courses,
      timetable: ctx.timetable,
      targetThreshold: thresholdPct
    });
    const vel = detectAttendanceVelocityDrops({
      student: matchedStudent,
      sessions: ctx.sessions,
      attendanceRecords: ctx.attendanceRecords,
      enrollments: ctx.enrollments,
      courses: ctx.courses
    });
    const dev = assessStudentDeviceRisk({
      student: matchedStudent,
      deviceChangeRequests: ctx.deviceChangeRequests,
      attendanceRecords: ctx.attendanceRecords
    });
    const studentLeaves = ctx.leaveOdRequests.filter(l => l.studentUid === matchedStudent.uid);
    const studentLogs = ctx.counselingLogs.filter(c => c.studentUid === matchedStudent.uid);

    toolTrace.push({
      toolName: 'lookup_student_360',
      args: { studentUid: matchedStudent.uid, rollNo: matchedStudent.rollNo },
      summary: `Fetched full GFM profile for ${matchedStudent.fullName} (${matchedStudent.rollNo}).`,
      durationMs: Math.max(1, Math.round(performance.now() - t0))
    });

    replySegments.push(
      `Student 360° Report — ${matchedStudent.fullName} (${matchedStudent.rollNo}):\n` +
        `• Attendance: ${pred.currentPercentage}% (${pred.attendedCount}/${pred.totalConducted}) — ${pred.statusLabel.replace(/_/g, ' ')}\n` +
        `• Forecast: ${pred.explanation}\n` +
        `• Velocity: ${vel.explanation}\n` +
        `• Device Security: ${dev.riskLevel.toUpperCase()} risk (${dev.riskScore}/100) — ${dev.findings.join(' ')}\n` +
        `• Leave/OD Requests: ${studentLeaves.length} total (${studentLeaves.filter(l => l.status === 'pending').length} pending) • Counseling Logs: ${studentLogs.length}`
    );
  }

  // 2. Batch Roster / Safe Students / Count
  if (wantsRoster && !wantsDefaulter && !wantsPonr) {
    const t0 = performance.now();
    const predictions = batchStudents.map(student =>
      predictStudentEligibility({
        student,
        sessions: ctx.sessions,
        attendanceRecords: ctx.attendanceRecords,
        enrollments: ctx.enrollments,
        courses: ctx.courses,
        timetable: ctx.timetable
      })
    );
    toolTrace.push({
      toolName: 'get_batch_roster',
      args: { count: predictions.length },
      summary: `Loaded ${predictions.length} mentored student(s) with live attendance status.`,
      durationMs: Math.max(1, Math.round(performance.now() - t0))
    });

    if (predictions.length === 0) {
      replySegments.push('No students are currently mapped to your GFM divisions.');
    } else {
      const wantsSafeOnly = /(safe|above|top)/.test(lower);
      const filtered = wantsSafeOnly
        ? predictions.filter(p => p.currentPercentage >= 75)
        : predictions;
      const lines = filtered
        .slice(0, 10)
        .map(p => `• ${p.studentName} (${p.studentRollNo}): ${p.currentPercentage}% (${p.attendedCount}/${p.totalConducted}) — ${p.statusLabel.replace(/_/g, ' ')}`)
        .join('\n');
      replySegments.push(
        `${wantsSafeOnly ? 'Compliant Students (>=75%)' : 'Mentored Batch Roster'} (${filtered.length} of ${predictions.length}):\n${lines}`
      );
    }
  }

  // 3. Today's Timetable & Mutual Free Slots
  if (wantsTimetable && !wantsCounseling) {
    const dayNames = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
    const todayName = dayNames[new Date().getDay()];
    const myTodaySlots = ctx.timetable
      .filter(s => s.dayOfWeek === todayName && s.sessionType !== 'break' && (s.teacherId === ctx.teacherUid || !s.teacherId))
      .sort((a, b) => a.startTime.localeCompare(b.startTime));
    const slotsRes = invoke('find_free_counseling_slots', { maxResults: 3 });

    const todayStr =
      myTodaySlots.length > 0
        ? myTodaySlots.map(s => `• ${s.startTime}–${s.endTime}: ${s.courseName || s.courseCode || 'Lecture'} (${s.room || 'Hall'})`).join('\n')
        : `No scheduled lectures on ${todayName}.`;
    const freeStr =
      slotsRes.count > 0
        ? (slotsRes.slots as any[]).map(s => `${s.dayOfWeek} ${s.dateStr} (${s.startTime}–${s.endTime})`).join(', ')
        : 'None found in next 7 days.';
    replySegments.push(`Today's Schedule (${todayName}):\n${todayStr}\n\nNext Mutual Free Counseling Slots: ${freeStr}`);
  }

  if (wantsPonr || wantsDefaulter) {
    const res = invoke('get_batch_defaulters', {
      thresholdPct,
      onlyPointOfNoReturn: wantsPonr
    });
    if (res.count === 0) {
      replySegments.push(
        `All ${res.batchSize} mentored students are currently meeting the ${thresholdPct}% attendance criteria${wantsPonr ? ' (0 Point-of-No-Return cases)' : ''}.`
      );
    } else {
      const list = (res.students as any[])
        .slice(0, 5)
        .map(
          s =>
            `• ${s.name} (${s.rollNo}): ${s.percentage}% (${s.attended}/${s.total}) — needs ${s.lecturesNeededForTarget} straight${s.isPointOfNoReturn ? ' [POINT OF NO RETURN]' : ''}`
        )
        .join('\n');
      replySegments.push(`Found ${res.count} student(s) below ${thresholdPct}%:\n${list}`);
    }
  }

  if (wantsDrop) {
    const res = invoke('detect_sudden_drops', { dropThresholdPct: 20 });
    if (res.flaggedCount === 0) {
      replySegments.push('No sudden attendance velocity drops or 3+ consecutive absence streaks detected.');
    } else {
      const list = (res.students as any[])
        .slice(0, 5)
        .map(s => `• ${s.name} (${s.rollNo}): ${s.explanation}`)
        .join('\n');
      replySegments.push(`Velocity / Streak Alerts (${res.flaggedCount}):\n${list}`);
    }
  }

  if (wantsWarning) {
    const res = invoke('queue_parent_warnings', { thresholdPct, studentQuery });
    if (res.queuedCount > 0) {
      replySegments.push(
        `Drafted and queued ${res.queuedCount} parent advisory notice(s) into the Approval Queue for your review.`
      );
    } else {
      replySegments.push('No new parent warning drafts needed (either students are safe or notices are already queued).');
    }
  }

  if (wantsCounseling) {
    const slotsRes = invoke('find_free_counseling_slots', { maxResults: 3 });
    const inviteRes = invoke('queue_counseling_invite', { studentQuery });
    if (inviteRes.queuedCount > 0) {
      const slotTxt = inviteRes.suggestedSlot
        ? `${inviteRes.suggestedSlot.dayOfWeek} (${inviteRes.suggestedSlot.dateStr}) at ${inviteRes.suggestedSlot.startTime}`
        : 'next available slot';
      replySegments.push(
        `Queued ${inviteRes.queuedCount} 1-on-1 counseling invite(s) using mutual free timetable slot (${slotTxt}).`
      );
    } else if (slotsRes.count > 0) {
      const slotList = (slotsRes.slots as any[])
        .map(s => `${s.dayOfWeek} ${s.dateStr} (${s.startTime}-${s.endTime})`)
        .join(', ');
      replySegments.push(`Mutual free timetable slots available: ${slotList}.`);
    }
  }

  if (wantsDevice) {
    const res = invoke('check_device_risks', { minRiskScore: 20 });
    if (res.flaggedCount === 0) {
      replySegments.push('Device & geofence audit clean: 0 students flagged for suspicious device activity.');
    } else {
      const list = (res.assessments as any[])
        .map(a => `• ${a.studentName} (${a.studentRollNo}): Risk ${a.riskLevel.toUpperCase()} (${a.riskScore}/100) — ${a.findings.join(' ')}`)
        .join('\n');
      replySegments.push(`Device Risk Audit (${res.flaggedCount}):\n${list}`);
    }
  }

  if (wantsLeave) {
    const res = invoke('review_pending_leaves', {});
    if (res.pendingCount === 0) {
      replySegments.push('No pending student Leave or On-Duty (OD) requests in your batch.');
    } else {
      const list = (res.requests as any[])
        .map(r => `• ${r.studentName} (${r.category}): ${r.fromDate} to ${r.toDate}, ${r.affectedLectureCount || 0} slot(s), credibility ${r.credibilityScore}/100`)
        .join('\n');
      replySegments.push(`Pending Leave/OD Requests (${res.pendingCount}):\n${list}`);
    }
  }

  if (wantsReport) {
    const res = invoke('get_monthly_summary', {});
    replySegments.push(
      `Monthly Summary (${res.month}): ${res.batchAveragePct}% batch avg across ${res.totalStudents} student(s) • ${res.defaultersCount} below 75% • ${res.counselingCompleted} counseling session(s) completed • ${res.excusedLectures} excused OD lecture(s).`
    );
  }

  if (wantsHelp || replySegments.length === 0) {
    const header = wantsHelp
      ? `Hi ${ctx.teacherName}, I am Sahayak — your GFM Agentic Co-Pilot.`
      : fallbackReason
        ? `Could not reach your configured AI engine (${fallbackReason}), so I switched to Local Deterministic Mode — and your question didn't match a local GFM command.`
        : `I didn't find a matching GFM command for "${prompt}" in Local Deterministic Mode (no external LLM key is active).`;

    replySegments.push(
      `${header}\n\n` +
        `Supported Local GFM Commands:\n` +
        `• Student 360° Lookup: "How is Aarav Patel doing?" or "Check 22CS042"\n` +
        `• Batch & Defaulters: "List all students", "Who is below 75%?", "Check Point of No Return"\n` +
        `• Velocity & Security: "Find sudden drops", "Audit device proxy risks"\n` +
        `• Schedules & Actions: "What are my classes today?", "Draft parent warnings", "Schedule 1-on-1 counseling for Aarav"\n` +
        `• Leave / OD & Reports: "Show pending leave requests", "Monthly NAAC summary"\n\n` +
        `For open-ended questions, add VITE_GEMINI_API_KEY or VITE_OLLAMA_URL to .env and restart the dev server.`
    );
  }

  return {
    prompt,
    engineUsed: 'deterministic_local',
    replyText: replySegments.join('\n\n'),
    toolTrace,
    highlights: buildHighlightsFromDigest(ctx, queuedActions.length),
    queuedActions
  };
}

/**
 * Main Hybrid Agent Orchestrator:
 * Tries configured Cloud Proxy -> Local Ollama -> Gemini Tool Calling -> Automatic Deterministic Fallback.
 */
export async function runSahayakAgentPrompt(
  prompt: string,
  ctx: SahayakAgentContext
): Promise<SahayakAgentResponse> {
  const cleanPrompt = prompt.trim();
  if (!cleanPrompt) {
    return runDeterministicToolRouter('monthly summary', ctx);
  }

  const toolTrace: ToolTraceEntry[] = [];
  const queuedActions: Omit<AgentActionItem, 'id' | 'createdAt' | 'status'>[] = [];

  const envVars = ((import.meta as any)?.env ?? {}) as Record<string, string | undefined>;
  const proxyEndpoint = envVars.VITE_SAHAYAK_AGENT_ENDPOINT;
  const ollamaUrl = envVars.VITE_OLLAMA_URL;
  const ollamaModel = envVars.VITE_OLLAMA_MODEL || 'qwen2.5:7b';
  const geminiApiKey = envVars.VITE_GEMINI_API_KEY;
  let fallbackReason: string | undefined;

  const systemInstruction =
    `You are Sahayak, the Guardian Faculty Member (GFM) Agentic Co-Pilot for ${ctx.teacherName}. ` +
    `Use the provided tools to inspect live attendance, velocity drops, timetable free slots, device risks, and leave/OD requests. ` +
    `When the faculty asks to warn parents or schedule counseling, invoke queue_parent_warnings or queue_counseling_invite so actions enter the Human-in-the-Loop approval queue. Be concise and cite exact numbers from tool outputs.`;

  // 1. Option A: Secure Cloud Function / Backend Proxy
  if (proxyEndpoint && proxyEndpoint.trim()) {
    try {
      const resp = await fetch(proxyEndpoint.trim(), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt: cleanPrompt,
          teacherUid: ctx.teacherUid,
          teacherName: ctx.teacherName,
          tools: AGENT_TOOL_DECLARATIONS
        })
      });
      if (resp.ok) {
        const data = await resp.json();
        if (Array.isArray(data.toolCalls)) {
          for (const call of data.toolCalls) {
            const t0 = performance.now();
            const execRes = executeAgentToolCall(call.name, call.args || {}, ctx, queuedActions);
            toolTrace.push({
              toolName: call.name,
              args: call.args || {},
              summary: execRes.traceSummary,
              durationMs: Math.max(1, Math.round(performance.now() - t0))
            });
          }
        }
        return {
          prompt: cleanPrompt,
          engineUsed: 'cloud_proxy',
          replyText: data.replyText || 'Completed via Sahayak Cloud Agent Proxy.',
          toolTrace,
          highlights: buildHighlightsFromDigest(ctx, queuedActions.length),
          queuedActions
        };
      }
    } catch (err) {
      fallbackReason = 'Cloud proxy unreachable';
      console.warn('Cloud proxy agent unavailable, falling back:', err);
    }
  }

  // 2. Option B: Local Ollama Tool-Calling Server
  if (ollamaUrl && ollamaUrl.trim()) {
    try {
      const messages: any[] = [
        { role: 'system', content: systemInstruction },
        { role: 'user', content: cleanPrompt }
      ];
      const ollamaTools = AGENT_TOOL_DECLARATIONS.map(t => ({
        type: 'function',
        function: { name: t.name, description: t.description, parameters: t.parameters }
      }));

      for (let round = 0; round < 3; round++) {
        const resp = await fetch(`${ollamaUrl.replace(/\/$/, '')}/api/chat`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model: ollamaModel,
            messages,
            tools: ollamaTools,
            stream: false
          })
        });
        if (!resp.ok) {
          fallbackReason = `Ollama HTTP ${resp.status}`;
          break;
        }
        const data = await resp.json();
        const msg = data.message;
        if (!msg) break;
        messages.push(msg);

        if (Array.isArray(msg.tool_calls) && msg.tool_calls.length > 0) {
          for (const tc of msg.tool_calls) {
            const fnName = tc.function?.name;
            const fnArgs = tc.function?.arguments || {};
            const t0 = performance.now();
            const execRes = executeAgentToolCall(fnName, fnArgs, ctx, queuedActions);
            toolTrace.push({
              toolName: fnName,
              args: fnArgs,
              summary: execRes.traceSummary,
              durationMs: Math.max(1, Math.round(performance.now() - t0))
            });
            messages.push({ role: 'tool', content: JSON.stringify(execRes.result) });
          }
        } else if (msg.content) {
          return {
            prompt: cleanPrompt,
            engineUsed: 'ollama',
            replyText: msg.content,
            toolTrace,
            highlights: buildHighlightsFromDigest(ctx, queuedActions.length),
            queuedActions
          };
        }
      }
    } catch (err) {
      fallbackReason = 'Local Ollama server not reachable';
      console.warn('Local Ollama unavailable, falling back:', err);
    }
  }

  // 3. Option C: Gemini Function Calling REST API
  if (geminiApiKey && geminiApiKey.trim()) {
    try {
      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(geminiApiKey.trim())}`;
      const contents: any[] = [{ role: 'user', parts: [{ text: cleanPrompt }] }];

      for (let round = 0; round < 3; round++) {
        const resp = await fetch(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: systemInstruction }] },
            contents,
            tools: [{ functionDeclarations: AGENT_TOOL_DECLARATIONS }]
          })
        });
        if (!resp.ok) {
          fallbackReason = `Gemini API HTTP ${resp.status}`;
          break;
        }
        const data = await resp.json();
        const candidateParts = data?.candidates?.[0]?.content?.parts || [];
        if (candidateParts.length === 0) break;

        contents.push({ role: 'model', parts: candidateParts });
        const functionCalls = candidateParts.filter((p: any) => p.functionCall);

        if (functionCalls.length > 0) {
          const responseParts: any[] = [];
          for (const part of functionCalls) {
            const { name, args } = part.functionCall;
            const t0 = performance.now();
            const execRes = executeAgentToolCall(name, args || {}, ctx, queuedActions);
            toolTrace.push({
              toolName: name,
              args: args || {},
              summary: execRes.traceSummary,
              durationMs: Math.max(1, Math.round(performance.now() - t0))
            });
            responseParts.push({
              functionResponse: {
                name,
                response: execRes.result
              }
            });
          }
          contents.push({ role: 'user', parts: responseParts });
        } else {
          const textReply = candidateParts
            .map((p: any) => p.text)
            .filter(Boolean)
            .join('\n')
            .trim();
          if (textReply) {
            return {
              prompt: cleanPrompt,
              engineUsed: 'gemini',
              replyText: textReply,
              toolTrace,
              highlights: buildHighlightsFromDigest(ctx, queuedActions.length),
              queuedActions
            };
          }
          break;
        }
      }
    } catch (err) {
      fallbackReason = 'Gemini API request failed';
      console.warn('Gemini tool-calling fallback triggered:', err);
    }
  }

  // 4. Built-In Deterministic Tool Router (Always succeeds offline)
  return runDeterministicToolRouter(cleanPrompt, ctx, fallbackReason);
}
