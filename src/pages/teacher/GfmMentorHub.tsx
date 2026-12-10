import React, { useState, useMemo, useRef, useEffect } from 'react';
import {
  Sparkles,
  CheckCircle2,
  XCircle,
  Users,
  Calendar,
  FileText,
  Mic,
  MicOff,
  Send,
  Edit3,
  Download,
  RefreshCw,
  Smartphone,
  TrendingUp,
  TrendingDown,
  Check,
  ChevronDown,
  ChevronUp,
  Search,
  Plus,
  Clock,
  Printer,
  Mail,
  MessageSquare,
  Lock,
  X
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useData } from '../../context/DataContext';
import {
  generateMorningGfmDigest,
  findMutualFreeCounselingSlots,
  compileMonthlyGfmReport
} from '../../lib/gfmAgentTools';
import { SahayakAgentResponse } from '../../lib/gfmAgentOrchestrator';
import { buildMailtoHref, buildWhatsAppHref } from '../../lib/gfmOutreachService';
import { printMonthlyGfmAuditPdf } from '../../lib/gfmReportPrinter';
import {
  AgentActionDraftPayload,
  AgentActionItem,
  CounselingIssueCategory
} from '../../types';

type LeftTab = 'priority' | 'upcoming' | 'leaves' | 'roster' | 'history';

function inferCounselingCategory(text: string): CounselingIssueCategory {
  const lower = text.toLowerCase();
  if (/(fever|sick|hospital|medical|doctor|ill|health|injury)/.test(lower)) return 'medical';
  if (/(phone|device|lost|broken|screen|proxy|geofence)/.test(lower)) return 'device_anomaly';
  if (/(placement|internship|interview|hackathon|drive|company)/.test(lower)) return 'placement_od';
  if (/(exam|marks|submission|lab|backlog|study|grade)/.test(lower)) return 'academic';
  if (/(family|home|travel|personal|emergency|bus|train)/.test(lower)) return 'personal';
  return 'attendance_drop';
}

function getActionCtaLabel(actionType: AgentActionItem['actionType']): string {
  switch (actionType) {
    case 'parent_notice':
      return 'Approve & Send Notice';
    case 'counseling_invite':
      return 'Approve & Schedule';
    case 'od_leave_approval':
      return 'Approve & Excuse';
    case 'hod_escalation':
      return 'Approve & Escalate';
    default:
      return 'Approve & Execute';
  }
}

export const GfmMentorHub: React.FC = () => {
  const { currentUser, currentOrg } = useAuth();
  const {
    divisions,
    organizationUsers,
    courses,
    enrollments,
    sessions,
    attendanceRecords,
    timetable,
    dayConfigs,
    deviceChangeRequests,
    leaveOdRequests,
    gfmCounselingLogs,
    agentActionQueue,
    outreachDispatches,
    runGfmAgentScan,
    askSahayakGfmAgent,
    claimGfmStudentBatch,
    releaseGfmStudent,
    releaseGfmBatch,
    approveAgentAction,
    dismissAgentAction,
    reviewLeaveOdRequest,
    addGfmCounselingLog,
    updateGfmCounselingLog
  } = useData();

  const [activeTab, setActiveTab] = useState<LeftTab>('priority');
  const [scanning, setScanning] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  // "Ask Sahayak AI" Right Card state
  const [agentPrompt, setAgentPrompt] = useState('');
  const [agentRunning, setAgentRunning] = useState(false);
  const [agentResponse, setAgentResponse] = useState<SahayakAgentResponse | null>(null);
  const [showToolTrace, setShowToolTrace] = useState(false);

  // Inline Action Draft Editing
  const [editingActionId, setEditingActionId] = useState<string | null>(null);
  const [editSubject, setEditSubject] = useState('');
  const [editBody, setEditBody] = useState('');
  const [editDate, setEditDate] = useState('');
  const [editStartTime, setEditStartTime] = useState('');

  // Bottom-Right "Record Counseling Log" form state
  const [selectedStudentUid, setSelectedStudentUid] = useState('');
  const [counselCategory, setCounselCategory] = useState<CounselingIssueCategory>('attendance_drop');
  const [counselStatus, setCounselStatus] = useState<'scheduled' | 'completed'>('completed');
  const [counselDate, setCounselDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [counselTime, setCounselTime] = useState('14:00');
  const [counselNotes, setCounselNotes] = useState('');
  const [isListening, setIsListening] = useState(false);
  const recognitionRef = useRef<any>(null);

  // Monthly NAAC Report month
  const [reportMonth, setReportMonth] = useState(() => new Date().toISOString().slice(0, 7));

  const teacherUid = currentUser?.uid || 'teacher_prof_sharma';
  const teacherName = currentUser?.fullName || 'Faculty Mentor';

  // Students explicitly claimed by THIS faculty member into their GFM batch
  const claimedBatchStudents = useMemo(
    () =>
      organizationUsers
        .filter(u => u.role === 'student' && u.gfmTeacherId === teacherUid)
        .sort((a, b) =>
          (a.studentId || a.rollNo || a.fullName).localeCompare(b.studentId || b.rollNo || b.fullName)
        ),
    [organizationUsers, teacherUid]
  );

  // Batch Pull Picker State (select division + count of students to claim)
  const [isBatchModalOpen, setIsBatchModalOpen] = useState(false);
  const [selectedPullDivId, setSelectedPullDivId] = useState<string>(() => divisions[0]?.id || '');
  const [pullCount, setPullCount] = useState<number>(10);
  const [claimingBatch, setClaimingBatch] = useState(false);

  const divisionAvailabilityMap = useMemo(() => {
    const map = new Map<
      string,
      { total: typeof organizationUsers; available: typeof organizationUsers; claimedByOthers: typeof organizationUsers }
    >();
    for (const div of divisions) {
      const studentsInDiv = organizationUsers
        .filter(
          u =>
            u.role === 'student' &&
            (u.divisionId === div.id ||
              (u.department === div.departmentName &&
                u.divisionName === div.name &&
                u.yearOfStudy === div.yearOfStudy))
        )
        .sort((a, b) =>
          (a.studentId || a.rollNo || a.fullName).localeCompare(b.studentId || b.rollNo || b.fullName)
        );
      map.set(div.id, {
        total: studentsInDiv,
        available: studentsInDiv.filter(s => !s.gfmTeacherId),
        claimedByOthers: studentsInDiv.filter(s => Boolean(s.gfmTeacherId))
      });
    }
    return map;
  }, [divisions, organizationUsers]);

  useEffect(() => {
    if (divisions.length === 0) return;
    if (!selectedPullDivId || !divisions.some(d => d.id === selectedPullDivId)) {
      const firstWithAvailable =
        divisions.find(d => (divisionAvailabilityMap.get(d.id)?.available.length || 0) > 0) ||
        divisions[0];
      setSelectedPullDivId(firstWithAvailable.id);
    }
  }, [divisions, selectedPullDivId, divisionAvailabilityMap]);

  const selectedDivisionStats = divisionAvailabilityMap.get(selectedPullDivId) || {
    total: [],
    available: [],
    claimedByOthers: []
  };

  useEffect(() => {
    const availLen = selectedDivisionStats.available.length;
    if (availLen > 0) {
      setPullCount(prev => Math.min(Math.max(1, prev || Math.min(15, availLen)), availLen));
    } else {
      setPullCount(0);
    }
  }, [selectedPullDivId, selectedDivisionStats.available.length]);

  const previewStudentsToPull = useMemo(
    () => selectedDivisionStats.available.slice(0, Math.max(0, pullCount)),
    [selectedDivisionStats.available, pullCount]
  );

  const gfmDivisions = useMemo(() => {
    const ids = new Set(claimedBatchStudents.map(s => s.divisionId).filter(Boolean));
    return divisions.filter(d => ids.has(d.id));
  }, [divisions, claimedBatchStudents]);

  const handleClaimBatch = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!selectedPullDivId || pullCount <= 0) return;
    setClaimingBatch(true);
    try {
      const res = await claimGfmStudentBatch(selectedPullDivId, pullCount, teacherUid, teacherName);
      showToast(res.message);
      setIsBatchModalOpen(false);
    } catch (err: any) {
      showToast(err?.message || 'Unable to claim GFM batch.');
    } finally {
      setClaimingBatch(false);
    }
  };

  const digest = useMemo(
    () =>
      generateMorningGfmDigest({
        teacherUid,
        teacherName,
        divisions,
        organizationUsers,
        courses,
        enrollments,
        sessions,
        attendanceRecords,
        timetable,
        dayConfigs,
        deviceChangeRequests,
        leaveOdRequests,
        counselingLogs: gfmCounselingLogs,
        existingActions: agentActionQueue
      }),
    [
      teacherUid,
      teacherName,
      divisions,
      organizationUsers,
      courses,
      enrollments,
      sessions,
      attendanceRecords,
      timetable,
      dayConfigs,
      deviceChangeRequests,
      leaveOdRequests,
      gfmCounselingLogs,
      agentActionQueue
    ]
  );

  const gfmDivisionIds = useMemo(() => new Set(gfmDivisions.map(d => d.id)), [gfmDivisions]);
  const batchStudentUids = useMemo(
    () => new Set(digest.studentPredictions.map(s => s.studentUid)),
    [digest.studentPredictions]
  );

  const pendingQueueActions = useMemo(
    () =>
      agentActionQueue.filter(
        a =>
          a.status === 'pending_approval' &&
          (a.gfmTeacherId === teacherUid || batchStudentUids.has(a.targetStudentUid))
      ),
    [agentActionQueue, teacherUid, batchStudentUids]
  );

  const reviewedQueueActions = useMemo(
    () =>
      agentActionQueue.filter(
        a =>
          a.status !== 'pending_approval' &&
          (a.gfmTeacherId === teacherUid || batchStudentUids.has(a.targetStudentUid))
      ),
    [agentActionQueue, teacherUid, batchStudentUids]
  );

  const relevantLeaveRequests = useMemo(
    () => leaveOdRequests.filter(r => batchStudentUids.has(r.studentUid)),
    [leaveOdRequests, batchStudentUids]
  );

  const pendingLeaveCount = relevantLeaveRequests.filter(r => r.status === 'pending').length;

  const myCounselingLogs = useMemo(
    () =>
      gfmCounselingLogs.filter(
        l => l.gfmTeacherId === teacherUid || batchStudentUids.has(l.studentUid)
      ),
    [gfmCounselingLogs, teacherUid, batchStudentUids]
  );

  const upcomingCounselingLogs = useMemo(
    () => myCounselingLogs.filter(l => l.status === 'scheduled'),
    [myCounselingLogs]
  );

  const freeSlots = useMemo(
    () =>
      findMutualFreeCounselingSlots({
        teacherUid,
        divisionId: gfmDivisions[0]?.id,
        timetable,
        dayConfigs,
        existingCounselingLogs: gfmCounselingLogs
      }),
    [teacherUid, gfmDivisions, timetable, dayConfigs, gfmCounselingLogs]
  );

  const monthlyReport = useMemo(
    () =>
      compileMonthlyGfmReport({
        month: reportMonth,
        digest,
        counselingLogs: myCounselingLogs,
        leaveOdRequests: relevantLeaveRequests,
        agentActions: agentActionQueue
      }),
    [reportMonth, digest, myCounselingLogs, relevantLeaveRequests, agentActionQueue]
  );

  const myOutreachDispatches = useMemo(
    () =>
      outreachDispatches.filter(
        d =>
          d.sentByTeacherId === teacherUid ||
          batchStudentUids.has(d.targetStudentUid) ||
          currentUser?.role === 'admin' ||
          currentUser?.role === 'dept_admin'
      ),
    [outreachDispatches, teacherUid, batchStudentUids, currentUser?.role]
  );

  const showToast = (msg: string) => {
    setNotice(msg);
    setTimeout(() => setNotice(null), 4000);
  };

  const handleRunScan = async () => {
    setScanning(true);
    try {
      const result = await runGfmAgentScan(teacherUid, teacherName);
      setActiveTab('priority');
      if (result.proposedActions.length > 0) {
        showToast(`Scan complete: ${result.proposedActions.length} new priority action(s) queued.`);
      } else {
        showToast('Scan complete: All detected risks are already in your queue.');
      }
    } finally {
      setScanning(false);
    }
  };

  const handleAskSahayak = async (customPrompt?: string) => {
    const query = (customPrompt ?? agentPrompt).trim();
    if (!query || agentRunning) return;
    if (customPrompt) setAgentPrompt(customPrompt);
    setAgentRunning(true);
    try {
      const res = await askSahayakGfmAgent(query, teacherUid, teacherName);
      setAgentResponse(res);
      if (res.queuedActions.length > 0) {
        showToast(`Sahayak queued ${res.queuedActions.length} action(s) into Priority Actions.`);
      }
    } finally {
      setAgentRunning(false);
    }
  };

  const startEditingAction = (action: AgentActionItem) => {
    setEditingActionId(action.id);
    setEditSubject(action.draftPayload.subject || '');
    setEditBody(action.draftPayload.messageBody || '');
    setEditDate(action.draftPayload.suggestedDate || '');
    setEditStartTime(action.draftPayload.suggestedStartTime || '');
  };

  const handleApproveAction = async (action: AgentActionItem) => {
    const editedDraft: Partial<AgentActionDraftPayload> | undefined =
      editingActionId === action.id
        ? {
            subject: editSubject,
            messageBody: editBody,
            suggestedDate: editDate || undefined,
            suggestedStartTime: editStartTime || undefined
          }
        : undefined;

    await approveAgentAction(action.id, teacherUid, teacherName, editedDraft);
    setEditingActionId(null);
    showToast(`Executed: ${action.title}`);
  };

  const handleDismissAction = async (actionId: string) => {
    await dismissAgentAction(actionId, teacherUid, teacherName);
    if (editingActionId === actionId) setEditingActionId(null);
    showToast('Action dismissed.');
  };

  const handleToggleVoiceDictation = () => {
    const SpeechRec =
      (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SpeechRec) {
      showToast('Voice dictation requires Chrome or Edge browser support.');
      return;
    }

    if (isListening && recognitionRef.current) {
      recognitionRef.current.stop();
      setIsListening(false);
      return;
    }

    const recognition = new SpeechRec();
    recognition.lang = 'en-IN';
    recognition.interimResults = false;
    recognition.maxAlternatives = 1;

    recognition.onresult = (event: any) => {
      const transcript: string = event.results?.[0]?.[0]?.transcript || '';
      if (transcript) {
        setCounselNotes(prev => (prev ? `${prev} ${transcript}` : transcript));
        setCounselCategory(inferCounselingCategory(transcript));
        showToast('Voice note captured and categorized.');
      }
    };

    recognition.onerror = () => {
      setIsListening(false);
      showToast('Microphone capture stopped or permission denied.');
    };

    recognition.onend = () => setIsListening(false);

    recognitionRef.current = recognition;
    recognition.start();
    setIsListening(true);
  };

  const handleSaveCounselingLog = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetStudent =
      digest.studentPredictions.find(s => s.studentUid === selectedStudentUid) ||
      digest.studentPredictions[0];

    if (!targetStudent) {
      showToast('No mentored students available in your batch.');
      return;
    }

    const startMins =
      parseInt(counselTime.split(':')[0] || '14', 10) * 60 +
      parseInt(counselTime.split(':')[1] || '0', 10);
    const endMins = startMins + 30;
    const endTime = `${String(Math.floor(endMins / 60)).padStart(2, '0')}:${String(endMins % 60).padStart(2, '0')}`;

    const followUp = new Date(counselDate);
    followUp.setDate(followUp.getDate() + 14);

    await addGfmCounselingLog({
      gfmTeacherId: teacherUid,
      gfmTeacherName: teacherName,
      studentUid: targetStudent.studentUid,
      studentName: targetStudent.studentName,
      studentRollNo: targetStudent.studentRollNo,
      divisionId: gfmDivisions[0]?.id,
      divisionName: gfmDivisions[0]?.name || 'Division A',
      sessionDate: counselDate,
      startTime: counselTime,
      endTime,
      issueCategory: counselCategory,
      summaryNotes: counselNotes.trim() || 'Mentoring check-in recorded.',
      actionAgreed: 'Monitor attendance and follow up in 14 days.',
      followUpDate: followUp.toISOString().slice(0, 10),
      status: counselStatus,
      createdByAgent: false
    });

    setCounselNotes('');
    showToast(`Saved counseling log for ${targetStudent.studentName}.`);
  };

  const handleExportMonthlyCsv = () => {
    const rows = [
      ['GFM Monthly Audit Report', monthlyReport.month],
      ['Mentor Faculty', monthlyReport.gfmTeacherName],
      ['Divisions', monthlyReport.divisionNames.join(' | ') || 'Assigned Roster'],
      ['Total Batch Students', String(monthlyReport.totalStudents)],
      ['Batch Average Attendance (%)', String(monthlyReport.batchAveragePct)],
      ['Counseling Completed', String(monthlyReport.counselingSummary.completedCount)],
      ['Counseling Scheduled', String(monthlyReport.counselingSummary.scheduledCount)],
      ['Leave/OD Approved', String(monthlyReport.leaveOdSummary.approvedCount)],
      ['Total Excused Lectures', String(monthlyReport.leaveOdSummary.totalExcusedLectures)],
      ['Parent Warnings Executed', String(monthlyReport.parentOutreachCount)],
      [],
      ['Roll No', 'Name', 'Attendance %', 'Attended', 'Total', 'Point of No Return'],
      ...monthlyReport.defaultersBelow75.map(d => [
        d.rollNo,
        d.name,
        `${d.percentage}%`,
        String(d.attended),
        String(d.total),
        d.isPointOfNoReturn ? 'YES (Needs HOD Condonation)' : 'Recoverable'
      ])
    ];

    const csv = rows.map(r => r.map(c => `"${String(c).replace(/"/g, '""')}"`).join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `GFM_Audit_Report_${monthlyReport.month}.csv`;
    link.click();
    URL.revokeObjectURL(url);
    showToast(`Downloaded GFM_Audit_Report_${monthlyReport.month}.csv`);
  };

  const totalPendingCount = pendingQueueActions.length + pendingLeaveCount;

  return (
    <div className="max-w-7xl mx-auto space-y-6">
      {/* Top Title Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-navy-900">
            GFM Mentor Hub
          </h1>
          <p className="text-xs text-navy-500 mt-0.5">
            Guardian Faculty Mentor &bull;{' '}
            {claimedBatchStudents.length > 0
              ? `${claimedBatchStudents.length} Student(s) Pulled (${digest.divisionNames.join(', ') || 'Assigned Batch'})`
              : 'No Batch Claimed Yet — Pull Students from Class Division'}
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap self-start sm:self-auto">
          {claimedBatchStudents.length > 0 && (
            <>
              <button
                type="button"
                onClick={() => setIsBatchModalOpen(true)}
                className="px-3.5 py-2.5 min-h-[42px] rounded-lg border border-warm-300 bg-surface hover:bg-warm-100 text-navy-800 text-xs font-semibold inline-flex items-center gap-1.5 transition-colors"
              >
                <Users className="h-4 w-4 text-primary" />
                <span>Pull More Students</span>
              </button>
              <button
                type="button"
                onClick={handleRunScan}
                disabled={scanning}
                className="px-4 py-2.5 min-h-[42px] rounded-lg bg-primary hover:bg-primary-hover text-white text-xs font-semibold shadow-subtle inline-flex items-center justify-center gap-1.5 transition-all active:scale-95 disabled:opacity-50"
              >
                {scanning ? <RefreshCw className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
                <span>{scanning ? 'Scanning Batch...' : 'Scan for Alerts'}</span>
              </button>
            </>
          )}
        </div>
      </div>

      {notice && (
        <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-900 flex items-center gap-2">
          <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
          <span>{notice}</span>
        </div>
      )}

      {/* INITIAL GFM BATCH SELECTION WORKFLOW WHEN FACULTY HAS NO CLAIMED STUDENTS YET */}
      {claimedBatchStudents.length === 0 ? (
        <div className="bg-surface rounded-xl border border-warm-300 shadow-subtle p-6 space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-warm-200 pb-4">
            <div className="space-y-1">
              <span className="text-[11px] font-mono uppercase tracking-wider text-primary font-bold">
                STEP 1: CLAIM YOUR MENTORING BATCH
              </span>
              <h2 className="text-lg font-bold text-navy-900">
                Select Class Division &amp; Number of Students
              </h2>
              <p className="text-xs text-navy-600 max-w-2xl">
                Every faculty has their own GFM mentoring batch. Pick a class division and choose how many available students to pull. Once pulled, those students are locked exclusively to your GFM Hub (unavailable to other faculty), and all their academic attendance data &amp; Sahayak AI alerts start running immediately.
              </p>
            </div>
            <div className="h-11 w-11 rounded-xl bg-teal-50 border border-teal-200 text-primary flex items-center justify-center shrink-0">
              <Sparkles className="h-5 w-5" />
            </div>
          </div>

          {divisions.length === 0 ? (
            <div className="p-6 rounded-lg bg-warm-50 border border-dashed border-warm-300 text-center space-y-1.5 text-xs text-navy-600">
              <p className="font-bold text-navy-900">No Class Divisions Available Yet</p>
              <p>
                Once your Department HOD creates class divisions and students enroll, you can select a division here and pull your GFM batch.
              </p>
            </div>
          ) : (
            <form onSubmit={handleClaimBatch} className="space-y-5">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-navy-800 mb-1.5">
                    1. Choose Class Division
                  </label>
                  <select
                    value={selectedPullDivId}
                    onChange={e => setSelectedPullDivId(e.target.value)}
                    className="w-full px-3 py-2.5 rounded-lg border border-warm-300 bg-white text-xs font-semibold text-navy-900 focus:outline-none focus:border-primary"
                  >
                    {divisions.map(div => {
                      const stats = divisionAvailabilityMap.get(div.id);
                      const availCount = stats?.available.length || 0;
                      const totalCount = stats?.total.length || 0;
                      return (
                        <option key={div.id} value={div.id}>
                          {div.departmentName} &bull; {div.yearOfStudy} ({div.name}) — {availCount} available / {totalCount} total
                        </option>
                      );
                    })}
                  </select>
                  <p className="text-[11px] text-navy-500 mt-1.5">
                    <strong className="text-teal-700">{selectedDivisionStats.available.length} unclaimed</strong>
                    {selectedDivisionStats.claimedByOthers.length > 0 && (
                      <span>
                        {' '}
                        &bull;{' '}
                        <span className="text-amber-800">
                          {selectedDivisionStats.claimedByOthers.length} already claimed by other faculty
                        </span>
                      </span>
                    )}
                  </p>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-navy-800 mb-1.5">
                    2. Number of Students to Pull ({selectedDivisionStats.available.length} max available)
                  </label>
                  <div className="flex items-center gap-2">
                    <input
                      type="number"
                      min={selectedDivisionStats.available.length > 0 ? 1 : 0}
                      max={selectedDivisionStats.available.length}
                      disabled={selectedDivisionStats.available.length === 0}
                      value={pullCount}
                      onChange={e => {
                        const val = Number.parseInt(e.target.value || '0', 10);
                        setPullCount(
                          Math.min(
                            selectedDivisionStats.available.length,
                            Math.max(selectedDivisionStats.available.length > 0 ? 1 : 0, isNaN(val) ? 0 : val)
                          )
                        );
                      }}
                      className="w-24 px-3 py-2 rounded-lg border border-warm-300 bg-white text-xs font-mono font-bold text-navy-900 focus:outline-none focus:border-primary disabled:opacity-50"
                    />
                    {[5, 10, 15, 20].map(preset => (
                      <button
                        key={preset}
                        type="button"
                        disabled={selectedDivisionStats.available.length === 0}
                        onClick={() => setPullCount(Math.min(preset, selectedDivisionStats.available.length))}
                        className="px-2.5 py-2 rounded-md border border-warm-300 bg-warm-50 hover:bg-warm-100 text-[11px] font-mono font-semibold text-navy-700 disabled:opacity-40"
                      >
                        {preset}
                      </button>
                    ))}
                    <button
                      type="button"
                      disabled={selectedDivisionStats.available.length === 0}
                      onClick={() => setPullCount(selectedDivisionStats.available.length)}
                      className="px-2.5 py-2 rounded-md border border-teal-200 bg-teal-50 hover:bg-teal-100 text-[11px] font-semibold text-teal-800 disabled:opacity-40"
                    >
                      All ({selectedDivisionStats.available.length})
                    </button>
                  </div>
                </div>
              </div>

              {/* Preview of Students to Pull vs Locked Students */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <div className="p-4 rounded-xl bg-teal-50/50 border border-teal-200 space-y-2">
                  <div className="flex items-center justify-between text-xs font-bold text-teal-900">
                    <span>Students Entering Your Batch ({previewStudentsToPull.length})</span>
                    <span className="text-[10px] font-mono uppercase text-teal-700">Roll-Order Allocation</span>
                  </div>
                  {previewStudentsToPull.length === 0 ? (
                    <p className="text-xs text-navy-500 italic py-2">
                      No available unclaimed students left in this division.
                    </p>
                  ) : (
                    <div className="max-h-44 overflow-y-auto space-y-1.5 pr-1">
                      {previewStudentsToPull.map(stu => (
                        <div
                          key={stu.uid}
                          className="px-2.5 py-1.5 rounded bg-white border border-teal-100 flex items-center justify-between text-xs"
                        >
                          <span className="font-semibold text-navy-900">{stu.fullName}</span>
                          <span className="font-mono text-[11px] text-primary font-bold">
                            {stu.studentId || stu.rollNo}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="p-4 rounded-xl bg-warm-50 border border-warm-200 space-y-2">
                  <div className="flex items-center justify-between text-xs font-bold text-navy-800">
                    <span className="inline-flex items-center gap-1.5">
                      <Lock className="h-3.5 w-3.5 text-amber-700" />
                      <span>Unavailable / Already Claimed ({selectedDivisionStats.claimedByOthers.length})</span>
                    </span>
                  </div>
                  {selectedDivisionStats.claimedByOthers.length === 0 ? (
                    <p className="text-xs text-navy-500 italic py-2">
                      All students in this division are currently unclaimed and available.
                    </p>
                  ) : (
                    <div className="max-h-44 overflow-y-auto space-y-1.5 pr-1">
                      {selectedDivisionStats.claimedByOthers.map(stu => (
                        <div
                          key={stu.uid}
                          className="px-2.5 py-1.5 rounded bg-white/70 border border-warm-200 flex items-center justify-between text-xs text-navy-500"
                        >
                          <span>
                            {stu.fullName} <span className="font-mono text-[10px]">({stu.studentId || stu.rollNo})</span>
                          </span>
                          <span className="text-[10px] font-mono bg-amber-50 text-amber-800 border border-amber-200 px-1.5 py-0.5 rounded">
                            Claimed by {stu.gfmTeacherName}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              <div className="flex items-center justify-end gap-3 pt-2 border-t border-warm-200">
                <button
                  type="submit"
                  disabled={claimingBatch || selectedDivisionStats.available.length === 0 || pullCount <= 0}
                  className="px-5 py-2.5 min-h-[44px] rounded-lg bg-primary hover:bg-primary-hover text-white text-xs font-semibold shadow-subtle inline-flex items-center gap-2 disabled:opacity-50"
                >
                  <Sparkles className="h-4 w-4" />
                  <span>
                    {claimingBatch
                      ? 'Pulling Batch & Activating AI...'
                      : `Pull ${pullCount} Student${pullCount === 1 ? '' : 's'} & Activate GFM AI`}
                  </span>
                </button>
              </div>
            </form>
          )}
        </div>
      ) : (
        <>

      {/* 3-Card Executive KPI Row */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="p-5 rounded-xl bg-surface border border-warm-300 shadow-subtle flex flex-col justify-between space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-navy-600">Batch Attendance</span>
            <span className="h-7 w-7 rounded-md bg-teal-50 text-primary flex items-center justify-center border border-teal-100">
              <TrendingUp className="h-3.5 w-3.5" />
            </span>
          </div>
          <div className="text-2xl sm:text-3xl font-bold text-navy-900 tracking-tight font-mono">
            {digest.averageBatchAttendancePct}%
          </div>
          <p className="text-[11px] text-navy-500">
            Average across {digest.totalBatchStudents} mentored student{digest.totalBatchStudents === 1 ? '' : 's'}
          </p>
        </div>

        <div className="p-5 rounded-xl bg-surface border border-warm-300 shadow-subtle flex flex-col justify-between space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-navy-600">Critical Attention</span>
            <span className="px-2 py-0.5 rounded bg-rose-50 text-rose-700 border border-rose-200 text-[10px] font-semibold">
              Below 75%
            </span>
          </div>
          <div className="text-2xl sm:text-3xl font-bold text-navy-900 tracking-tight">
            {digest.defaulterCount} {digest.defaulterCount === 1 ? 'Student' : 'Students'}
          </div>
          <p className="text-[11px] text-navy-500">
            {digest.pointOfNoReturnCount} Point of No Return &bull; {digest.suddenDropCount} sudden drop{digest.suddenDropCount === 1 ? '' : 's'}
          </p>
        </div>

        <div className="p-5 rounded-xl bg-surface border border-warm-300 shadow-subtle flex flex-col justify-between space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-navy-600">Pending Actions</span>
            <span className="px-2 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200 text-[10px] font-semibold">
              Needs approval
            </span>
          </div>
          <div className="text-2xl sm:text-3xl font-bold text-navy-900 tracking-tight">
            {totalPendingCount} in Queue
          </div>
          <p className="text-[11px] text-navy-500">
            {pendingQueueActions.length} agent draft{pendingQueueActions.length === 1 ? '' : 's'} &bull; {pendingLeaveCount} leave/OD
          </p>
        </div>
      </div>

      {/* Main 2-Column Asymmetric Workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* LEFT COLUMN (7 cols): Action Required Workspace */}
        <div className="lg:col-span-7 bg-surface rounded-xl border border-warm-300 shadow-subtle p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-bold text-navy-900">Action Required</h2>
          </div>

          {/* Clean Underline Tabs */}
          <div className="flex items-center gap-5 border-b border-warm-200 overflow-x-auto no-scrollbar text-xs font-semibold">
            <button
              type="button"
              onClick={() => setActiveTab('priority')}
              className={`pb-2.5 whitespace-nowrap border-b-2 transition-colors ${
                activeTab === 'priority'
                  ? 'border-primary text-primary'
                  : 'border-transparent text-navy-500 hover:text-navy-900'
              }`}
            >
              Priority Actions ({pendingQueueActions.length})
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('upcoming')}
              className={`pb-2.5 whitespace-nowrap border-b-2 transition-colors ${
                activeTab === 'upcoming'
                  ? 'border-primary text-primary'
                  : 'border-transparent text-navy-500 hover:text-navy-900'
              }`}
            >
              Upcoming Counseling ({upcomingCounselingLogs.length})
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('leaves')}
              className={`pb-2.5 whitespace-nowrap border-b-2 transition-colors ${
                activeTab === 'leaves'
                  ? 'border-primary text-primary'
                  : 'border-transparent text-navy-500 hover:text-navy-900'
              }`}
            >
              Leave & OD ({pendingLeaveCount})
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('roster')}
              className={`pb-2.5 whitespace-nowrap border-b-2 transition-colors ${
                activeTab === 'roster'
                  ? 'border-primary text-primary'
                  : 'border-transparent text-navy-500 hover:text-navy-900'
              }`}
            >
              Batch Roster ({digest.totalBatchStudents})
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('history')}
              className={`pb-2.5 whitespace-nowrap border-b-2 transition-colors ${
                activeTab === 'history'
                  ? 'border-primary text-primary'
                  : 'border-transparent text-navy-500 hover:text-navy-900'
              }`}
            >
              History
            </button>
          </div>

          {/* TAB 1: PRIORITY ACTIONS */}
          {activeTab === 'priority' && (
            <div className="space-y-3.5">
              {pendingQueueActions.length === 0 ? (
                <div className="p-8 rounded-lg bg-warm-50 border border-warm-200 text-center space-y-3">
                  <Sparkles className="h-8 w-8 text-primary mx-auto" />
                  <div className="space-y-1">
                    <h3 className="text-sm font-bold text-navy-900">Queue is Clear</h3>
                    <p className="text-xs text-navy-500 max-w-sm mx-auto">
                      Click <strong>+ Scan for Alerts</strong> or use <strong>Ask Sahayak AI</strong> on the right to draft parent warnings or counseling invites.
                    </p>
                  </div>
                  {digest.proposedActions.length > 0 && (
                    <button
                      type="button"
                      onClick={handleRunScan}
                      className="px-4 py-2 rounded-lg bg-primary hover:bg-primary-hover text-white text-xs font-semibold inline-flex items-center gap-1.5"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      <span>Load {digest.proposedActions.length} Detected Alert(s)</span>
                    </button>
                  )}
                </div>
              ) : (
                pendingQueueActions.map(action => {
                  const isEditing = editingActionId === action.id;
                  const severityClass =
                    action.severity === 'critical'
                      ? 'bg-rose-50 text-rose-700 border-rose-200'
                      : action.severity === 'warning'
                        ? 'bg-amber-50 text-amber-800 border-amber-200'
                        : 'bg-teal-50 text-teal-800 border-teal-200';

                  return (
                    <div
                      key={action.id}
                      className="p-4 rounded-xl border border-warm-300 bg-surface space-y-3"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span
                            className={`px-2 py-0.5 rounded text-[10px] font-mono font-bold uppercase border ${severityClass}`}
                          >
                            {action.severity}
                          </span>
                          <span className="px-2 py-0.5 rounded text-[10px] font-mono font-semibold uppercase bg-warm-100 text-navy-700 border border-warm-200">
                            {action.actionType.replace(/_/g, ' ')}
                          </span>
                        </div>
                        <span className="text-[11px] font-mono text-navy-400">
                          {new Date(action.createdAt).toLocaleTimeString([], {
                            hour: '2-digit',
                            minute: '2-digit'
                          })}
                        </span>
                      </div>

                      <div>
                        <h3 className="text-sm font-bold text-navy-900">
                          {action.targetStudentName}
                          {action.draftPayload.metricsSnapshot?.currentPercentage !== undefined
                            ? ` (${action.draftPayload.metricsSnapshot.currentPercentage}% Attendance)`
                            : ''}{' '}
                          &bull; Roll: {action.targetStudentRollNo}
                        </h3>
                        <p className="text-xs text-navy-600 mt-0.5">{action.rationale}</p>
                      </div>

                      {isEditing ? (
                        <div className="p-3.5 rounded-lg bg-sky-50/60 border border-sky-200 space-y-2.5">
                          <input
                            type="text"
                            value={editSubject}
                            onChange={e => setEditSubject(e.target.value)}
                            placeholder="Draft subject..."
                            className="w-full px-3 py-1.5 text-xs border border-warm-300 rounded-md bg-surface"
                          />
                          {action.actionType === 'counseling_invite' && (
                            <div className="grid grid-cols-2 gap-2">
                              <input
                                type="date"
                                value={editDate}
                                onChange={e => setEditDate(e.target.value)}
                                className="px-2.5 py-1.5 text-xs border border-warm-300 rounded-md bg-surface"
                              />
                              <input
                                type="time"
                                value={editStartTime}
                                onChange={e => setEditStartTime(e.target.value)}
                                className="px-2.5 py-1.5 text-xs border border-warm-300 rounded-md bg-surface"
                              />
                            </div>
                          )}
                          <textarea
                            rows={3}
                            value={editBody}
                            onChange={e => setEditBody(e.target.value)}
                            className="w-full px-3 py-2 text-xs border border-warm-300 rounded-md bg-surface"
                          />
                        </div>
                      ) : (
                        <div className="p-3.5 rounded-lg bg-sky-50/70 border border-sky-200/80 space-y-1 text-xs">
                          <div className="flex items-center gap-1.5 font-semibold text-navy-900">
                            <FileText className="h-3.5 w-3.5 text-sky-700 shrink-0" />
                            <span>
                              {action.draftPayload.subject
                                ? `Draft: ${action.draftPayload.subject}`
                                : 'Proposed Action Draft'}
                            </span>
                          </div>
                          {action.draftPayload.suggestedDate && (
                            <div className="text-[11px] font-mono text-primary font-semibold">
                              Free Slot: {action.draftPayload.suggestedDate} at{' '}
                              {action.draftPayload.suggestedStartTime}–{action.draftPayload.suggestedEndTime}
                            </div>
                          )}
                          {action.draftPayload.messageBody && (
                            <p className="text-navy-700 whitespace-pre-line leading-relaxed">
                              {action.draftPayload.messageBody}
                            </p>
                          )}
                        </div>
                      )}

                      <div className="flex items-center justify-between pt-1">
                        <button
                          type="button"
                          onClick={() => handleDismissAction(action.id)}
                          className="text-xs font-medium text-navy-500 hover:text-rose-700 transition-colors px-2 py-1"
                        >
                          Dismiss
                        </button>

                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() =>
                              isEditing ? setEditingActionId(null) : startEditingAction(action)
                            }
                            className="px-3.5 py-1.5 rounded-lg border border-warm-300 bg-surface hover:bg-warm-100 text-navy-800 text-xs font-semibold inline-flex items-center gap-1.5"
                          >
                            <Edit3 className="h-3.5 w-3.5" />
                            <span>{isEditing ? 'Cancel' : 'Edit Draft'}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => handleApproveAction(action)}
                            className="px-4 py-1.5 rounded-lg bg-primary hover:bg-primary-hover text-white text-xs font-semibold shadow-subtle inline-flex items-center gap-1.5 active:scale-95"
                          >
                            <span>{getActionCtaLabel(action.actionType)}</span>
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          )}

          {/* TAB 2: UPCOMING COUNSELING */}
          {activeTab === 'upcoming' && (
            <div className="space-y-3">
              {upcomingCounselingLogs.length === 0 ? (
                <div className="p-8 rounded-lg bg-warm-50 border border-warm-200 text-center text-xs text-navy-500">
                  No upcoming 1-on-1 counseling sessions scheduled. Use the form on the right or Ask Sahayak AI to schedule one.
                </div>
              ) : (
                upcomingCounselingLogs.map(log => (
                  <div
                    key={log.id}
                    className="p-4 rounded-xl border border-warm-300 bg-surface space-y-2 text-xs"
                  >
                    <div className="flex items-center justify-between">
                      <div>
                        <span className="font-bold text-navy-900 text-sm">{log.studentName}</span>
                        <span className="text-navy-500 font-mono ml-2">({log.studentRollNo})</span>
                      </div>
                      <span className="px-2 py-0.5 rounded bg-amber-50 text-amber-900 border border-amber-200 font-mono text-[10px] font-bold uppercase">
                        Scheduled
                      </span>
                    </div>
                    <p className="text-navy-700">{log.summaryNotes}</p>
                    <div className="flex items-center justify-between pt-1 text-[11px] font-mono text-navy-500">
                      <span className="inline-flex items-center gap-1">
                        <Clock className="h-3.5 w-3.5 text-primary" />
                        {log.sessionDate} {log.startTime ? `• ${log.startTime}` : ''}
                      </span>
                      <button
                        type="button"
                        onClick={async () => {
                          await updateGfmCounselingLog(log.id, { status: 'completed' });
                          showToast(`Marked counseling for ${log.studentName} as completed.`);
                        }}
                        className="font-sans font-semibold text-primary hover:underline"
                      >
                        Mark Completed &rarr;
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          )}

          {/* TAB 3: LEAVE & OD */}
          {activeTab === 'leaves' && (
            <div className="space-y-3">
              {relevantLeaveRequests.length === 0 ? (
                <div className="p-8 rounded-lg bg-warm-50 border border-warm-200 text-center text-xs text-navy-500">
                  No student Leave or On-Duty (OD) requests submitted.
                </div>
              ) : (
                relevantLeaveRequests.map(req => (
                  <div
                    key={req.id}
                    className="p-4 rounded-xl border border-warm-300 bg-surface space-y-2.5 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <div>
                        <span className="font-bold text-sm text-navy-900">{req.studentName}</span>
                        <span className="text-navy-500 font-mono ml-1.5">({req.studentRollNo})</span>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <span className="px-2 py-0.5 rounded bg-teal-50 text-teal-800 border border-teal-200 font-mono text-[10px] font-bold">
                          Credibility {req.credibilityScore ?? 80}/100
                        </span>
                        <span className="px-2 py-0.5 rounded bg-warm-100 text-navy-700 font-mono text-[10px] uppercase font-bold">
                          {req.status}
                        </span>
                      </div>
                    </div>
                    <div className="text-[11px] font-mono text-navy-500">
                      {req.category.replace(/_/g, ' ').toUpperCase()} &bull; {req.fromDate} to {req.toDate} &bull; {req.affectedLectureCount ?? 0} slot(s)
                    </div>
                    <p className="text-navy-700">{req.reason}</p>
                    {req.status === 'pending' && (
                      <div className="flex justify-end gap-2 pt-1">
                        <button
                          type="button"
                          onClick={async () => {
                            await reviewLeaveOdRequest(req.id, 'rejected', teacherUid, teacherName);
                            showToast(`Rejected Leave/OD for ${req.studentName}.`);
                          }}
                          className="px-3 py-1.5 rounded-lg border border-rose-200 text-rose-700 hover:bg-rose-50 font-semibold"
                        >
                          Reject
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            await reviewLeaveOdRequest(req.id, 'approved', teacherUid, teacherName);
                            showToast(`Approved & excused sessions for ${req.studentName}.`);
                          }}
                          className="px-3.5 py-1.5 rounded-lg bg-primary hover:bg-primary-hover text-white font-semibold inline-flex items-center gap-1"
                        >
                          <Check className="h-3.5 w-3.5" />
                          <span>Approve & Excuse</span>
                        </button>
                      </div>
                    )}
                  </div>
                ))
              )}
            </div>
          )}

          {/* TAB 4: BATCH ROSTER (ELIGIBILITY & VELOCITY) */}
          {activeTab === 'roster' && (
            <div className="overflow-x-auto">
              {digest.studentPredictions.length === 0 ? (
                <div className="p-8 text-center text-xs text-navy-500">
                  No students mapped to your divisions yet.
                </div>
              ) : (
                <table className="w-full text-left text-xs">
                  <thead className="bg-warm-100 border-b border-warm-300 font-mono text-[10px] uppercase text-navy-600">
                    <tr>
                      <th className="p-2.5">Student</th>
                      <th className="p-2.5">Attendance</th>
                      <th className="p-2.5">Recovery / Margin</th>
                      <th className="p-2.5">Alerts</th>
                      <th className="p-2.5 text-right">Batch</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-warm-200">
                    {digest.studentPredictions.map(pred => {
                      const vel = digest.velocityRisks.find(v => v.studentUid === pred.studentUid);
                      const dev = digest.deviceRisks.find(d => d.studentUid === pred.studentUid);
                      return (
                        <tr key={pred.studentUid} className="hover:bg-warm-50">
                          <td className="p-2.5">
                            <div className="font-bold text-navy-900">{pred.studentName}</div>
                            <div className="text-[10px] font-mono text-navy-500">{pred.studentRollNo}</div>
                          </td>
                          <td className="p-2.5 font-mono">
                            <span className="font-bold text-navy-900">{pred.currentPercentage}%</span>
                            <span className="text-[10px] text-navy-500 block">
                              {pred.attendedCount}/{pred.totalConducted} (max {pred.maxAchievablePercentage}%)
                            </span>
                          </td>
                          <td className="p-2.5 text-[11px]">
                            {pred.currentPercentage < 75 && pred.totalConducted > 0
                              ? `Need ${pred.lecturesNeededForTarget} straight`
                              : `${pred.safeSkipsRemaining} skip(s) safe`}
                          </td>
                          <td className="p-2.5 space-y-0.5 text-[10px]">
                            {pred.isPointOfNoReturn && (
                              <span className="px-1.5 py-0.5 rounded bg-rose-100 text-rose-800 font-mono font-bold block w-fit">
                                POINT OF NO RETURN
                              </span>
                            )}
                            {vel?.hasSuddenDrop && (
                              <span className="inline-flex items-center gap-1 text-amber-800 font-semibold">
                                <TrendingDown className="h-3 w-3" /> -{vel.velocityDropPct}% drop
                              </span>
                            )}
                            {dev && dev.riskLevel !== 'low' && (
                              <span className="flex items-center gap-1 text-rose-700 font-mono">
                                <Smartphone className="h-3 w-3" /> Device {dev.riskLevel}
                              </span>
                            )}
                          </td>
                          <td className="p-2.5 text-right">
                            <button
                              type="button"
                              onClick={async () => {
                                await releaseGfmStudent(pred.studentUid, teacherUid);
                                showToast(`Released ${pred.studentName} back to unclaimed class pool.`);
                              }}
                              className="text-[11px] font-semibold text-navy-500 hover:text-rose-700 hover:underline"
                            >
                              Release
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
            </div>
          )}

          {/* TAB 5: HISTORY & NAAC AUDIT EXPORT */}
          {activeTab === 'history' && (
            <div className="space-y-4">
              <div className="p-3.5 rounded-lg bg-warm-50 border border-warm-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                <div className="text-xs">
                  <div className="font-bold text-navy-900">NAAC / NBA Monthly Audit Export</div>
                  <div className="text-[11px] text-navy-500">
                    {monthlyReport.counselingSummary.completedCount} counseling completed &bull;{' '}
                    {monthlyReport.executedAgentActionsCount} actions executed &bull;{' '}
                    {myOutreachDispatches.length} outreach dispatches
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="month"
                    value={reportMonth}
                    onChange={e => setReportMonth(e.target.value)}
                    className="px-2 py-1.5 text-xs border border-warm-300 rounded-md bg-surface font-mono"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      const res = printMonthlyGfmAuditPdf({
                        instituteName: currentOrg?.name || 'Apex Institute of Technology',
                        departmentName: currentUser?.department,
                        report: monthlyReport,
                        dispatches: myOutreachDispatches
                      });
                      showToast(
                        res.mode === 'print_dialog'
                          ? 'Opened printable NAAC/NBA Monthly GFM Audit Dossier.'
                          : 'Downloaded printable HTML Audit Dossier.'
                      );
                    }}
                    className="px-3 py-1.5 rounded-lg bg-primary hover:bg-primary-hover text-white text-xs font-semibold inline-flex items-center gap-1.5"
                  >
                    <Printer className="h-3.5 w-3.5" />
                    <span>Print / PDF</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleExportMonthlyCsv}
                    className="px-3 py-1.5 rounded-lg bg-navy-900 hover:bg-navy-800 text-white text-xs font-semibold inline-flex items-center gap-1.5"
                  >
                    <Download className="h-3.5 w-3.5" />
                    <span>CSV</span>
                  </button>
                </div>
              </div>

              {/* Parent & HOD Outreach Outbox */}
              <div className="space-y-2">
                <div className="text-xs font-bold text-navy-800">
                  Parent &amp; HOD Outreach Outbox ({myOutreachDispatches.length})
                </div>
                {myOutreachDispatches.length === 0 ? (
                  <p className="text-xs text-navy-500 p-3 rounded-lg bg-warm-50 border border-warm-200">
                    Approving a Parent Warning or HOD Escalation automatically dispatches/logs it here with 1-click Email &amp; WhatsApp links.
                  </p>
                ) : (
                  <div className="divide-y divide-warm-200 border border-warm-200 rounded-lg">
                    {myOutreachDispatches.slice(0, 8).map(d => (
                      <div key={d.id} className="p-3 space-y-1.5 text-xs">
                        <div className="flex items-center justify-between gap-2 flex-wrap">
                          <div>
                            <span className="font-bold text-navy-900">{d.recipientLabel}</span>
                            {d.recipientEmail && (
                              <span className="text-[11px] font-mono text-navy-500 ml-1.5">
                                ({d.recipientEmail})
                              </span>
                            )}
                          </div>
                          <span
                            className={`px-2 py-0.5 rounded font-mono text-[10px] font-bold uppercase ${
                              d.deliveryStatus === 'sent'
                                ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                                : 'bg-amber-50 text-amber-800 border border-amber-200'
                            }`}
                          >
                            {d.channel.replace('_', ' ')} &bull; {d.deliveryStatus.replace(/_/g, ' ')}
                          </span>
                        </div>
                        <div className="text-[11px] text-navy-600">{d.subject}</div>
                        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                          <span className="text-[10px] font-mono text-navy-400">
                            {new Date(d.sentAt).toLocaleString()}
                          </span>
                          <div className="flex items-center gap-2">
                            <a
                              href={buildMailtoHref({
                                recipientEmail: d.recipientEmail,
                                subject: d.subject,
                                messageBody: d.messageBody
                              })}
                              className="px-2.5 py-1 rounded border border-warm-300 bg-surface hover:bg-warm-100 text-navy-800 text-[11px] font-semibold inline-flex items-center gap-1"
                            >
                              <Mail className="h-3 w-3 text-primary" />
                              <span>Open Email</span>
                            </a>
                            <a
                              href={buildWhatsAppHref({
                                subject: d.subject,
                                messageBody: d.messageBody
                              })}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="px-2.5 py-1 rounded border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-emerald-900 text-[11px] font-semibold inline-flex items-center gap-1"
                            >
                              <MessageSquare className="h-3 w-3 text-emerald-700" />
                              <span>WhatsApp</span>
                            </a>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {reviewedQueueActions.length === 0 && myCounselingLogs.length === 0 ? (
                <p className="text-xs text-navy-500 text-center py-4">No completed actions or logs yet.</p>
              ) : (
                <div className="divide-y divide-warm-200 border border-warm-200 rounded-lg">
                  {reviewedQueueActions.slice(0, 10).map(item => (
                    <div key={item.id} className="p-3 flex items-center justify-between gap-2 text-xs">
                      <div>
                        <div className="font-semibold text-navy-900">{item.title}</div>
                        <div className="text-[11px] text-navy-500">
                          {item.executionResult || `Reviewed by ${item.reviewedByTeacherName || teacherName}`}
                        </div>
                      </div>
                      <span
                        className={`px-2 py-0.5 rounded font-mono text-[10px] font-bold uppercase ${
                          item.status === 'executed' || item.status === 'approved'
                            ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                            : 'bg-warm-100 text-navy-600'
                        }`}
                      >
                        {item.status}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        {/* RIGHT COLUMN (5 cols): Ask Sahayak AI + Record Counseling Log */}
        <div className="lg:col-span-5 space-y-5">
          {/* Card 1: Ask Sahayak AI */}
          <div className="bg-surface rounded-xl border border-warm-300 shadow-subtle p-5 space-y-3.5">
            <div>
              <h2 className="text-base font-bold text-navy-900">Ask Sahayak AI</h2>
              <p className="text-xs text-navy-500 mt-0.5">
                Query attendance, draft warnings, or schedule counseling
              </p>
            </div>

            <form
              onSubmit={e => {
                e.preventDefault();
                handleAskSahayak();
              }}
              className="flex items-center gap-1.5 p-1 rounded-lg border border-warm-300 bg-surface focus-within:border-primary"
            >
              <Search className="h-4 w-4 text-navy-400 ml-2 shrink-0" />
              <input
                type="text"
                value={agentPrompt}
                onChange={e => setAgentPrompt(e.target.value)}
                placeholder='Type a question, e.g., "Draft parent warning..."'
                className="flex-1 min-w-0 px-2 py-1.5 text-xs bg-transparent text-navy-900 placeholder-navy-400 focus:outline-none"
              />
              <button
                type="submit"
                disabled={agentRunning || !agentPrompt.trim()}
                className="px-3 py-1.5 rounded-md bg-primary hover:bg-primary-hover text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors disabled:opacity-50 shrink-0"
              >
                <Send className="h-3 w-3" />
                <span>{agentRunning ? '...' : 'Ask'}</span>
              </button>
            </form>

            <div className="flex flex-wrap gap-1.5">
              {[
                { label: 'Find sudden drops', prompt: 'Find sudden drops' },
                { label: 'Draft warning', prompt: 'Show defaulters below 75% and draft parent warnings' },
                { label: 'Check pending approvals', prompt: 'Show pending leave requests & device risks' }
              ].map(chip => (
                <button
                  key={chip.label}
                  type="button"
                  onClick={() => handleAskSahayak(chip.prompt)}
                  disabled={agentRunning}
                  className="px-2.5 py-1 rounded-md bg-warm-100 hover:bg-warm-200 border border-warm-300 text-[11px] font-medium text-navy-700 transition-colors"
                >
                  {chip.label}
                </button>
              ))}
            </div>

            {agentResponse && (
              <div className="p-3.5 rounded-lg bg-warm-50 border border-warm-300 space-y-2.5">
                <div className="flex items-center justify-between text-[10px] font-mono text-navy-500">
                  <span className="uppercase font-bold text-primary">
                    {agentResponse.engineUsed.replace(/_/g, ' ')}
                  </span>
                  {agentResponse.toolTrace.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setShowToolTrace(!showToolTrace)}
                      className="inline-flex items-center gap-0.5 hover:text-navy-900"
                    >
                      <span>{agentResponse.toolTrace.length} tool(s)</span>
                      {showToolTrace ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
                    </button>
                  )}
                </div>

                <p className="text-xs text-navy-800 whitespace-pre-line leading-relaxed">
                  {agentResponse.replyText}
                </p>

                {agentResponse.queuedActions.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setActiveTab('priority')}
                    className="text-xs font-semibold text-primary hover:underline"
                  >
                    View {agentResponse.queuedActions.length} staged action(s) in Priority Actions &rarr;
                  </button>
                )}

                {showToolTrace && agentResponse.toolTrace.length > 0 && (
                  <div className="space-y-1 pt-1 border-t border-warm-200">
                    {agentResponse.toolTrace.map((t, idx) => (
                      <div key={idx} className="text-[10px] font-mono text-navy-600">
                        <span className="text-primary font-bold">{t.toolName}()</span> &rarr; {t.summary}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Card 2: Record Counseling Log */}
          <form
            onSubmit={handleSaveCounselingLog}
            className="bg-surface rounded-xl border border-warm-300 shadow-subtle p-5 space-y-3"
          >
            <h2 className="text-base font-bold text-navy-900">Record Counseling Log</h2>

            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-navy-600">Log Mentoring Session</span>
              <button
                type="button"
                onClick={handleToggleVoiceDictation}
                className={`px-2.5 py-1 rounded-md text-xs font-semibold inline-flex items-center gap-1.5 border ${
                  isListening
                    ? 'bg-rose-50 border-rose-300 text-rose-700 animate-pulse'
                    : 'bg-surface border-warm-300 text-navy-700 hover:bg-warm-100'
                }`}
              >
                {isListening ? <MicOff className="h-3.5 w-3.5" /> : <Mic className="h-3.5 w-3.5 text-navy-500" />}
                <span>{isListening ? 'Stop' : 'Voice Note'}</span>
              </button>
            </div>

            <select
              value={selectedStudentUid || digest.studentPredictions[0]?.studentUid || ''}
              onChange={e => setSelectedStudentUid(e.target.value)}
              className="w-full px-3 py-2 text-xs border border-warm-300 rounded-lg bg-surface text-navy-900"
            >
              {digest.studentPredictions.length === 0 ? (
                <option value="">No mentored students</option>
              ) : (
                digest.studentPredictions.map(s => (
                  <option key={s.studentUid} value={s.studentUid}>
                    {s.studentName} ({s.currentPercentage}%)
                  </option>
                ))
              )}
            </select>

            <div className="grid grid-cols-2 gap-2.5">
              <select
                value={counselCategory}
                onChange={e => setCounselCategory(e.target.value as CounselingIssueCategory)}
                className="w-full px-2.5 py-2 text-xs border border-warm-300 rounded-lg bg-surface text-navy-900"
              >
                <option value="attendance_drop">Attendance Drop</option>
                <option value="medical">Medical</option>
                <option value="academic">Academic / Labs</option>
                <option value="device_anomaly">Device Issue</option>
                <option value="placement_od">Placement / OD</option>
                <option value="personal">Personal / Family</option>
                <option value="other">Other</option>
              </select>

              <select
                value={counselStatus}
                onChange={e => setCounselStatus(e.target.value as 'scheduled' | 'completed')}
                className="w-full px-2.5 py-2 text-xs border border-warm-300 rounded-lg bg-surface text-navy-900"
              >
                <option value="completed">Completed</option>
                <option value="scheduled">Scheduled</option>
              </select>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <input
                type="date"
                value={counselDate}
                onChange={e => setCounselDate(e.target.value)}
                className="w-full px-2.5 py-2 text-xs border border-warm-300 rounded-lg bg-surface font-mono text-navy-800"
              />
              <input
                type="time"
                value={counselTime}
                onChange={e => setCounselTime(e.target.value)}
                className="w-full px-2.5 py-2 text-xs border border-warm-300 rounded-lg bg-surface font-mono text-navy-800"
              />
            </div>

            {freeSlots.length > 0 && (
              <div className="flex flex-wrap gap-1">
                {freeSlots.slice(0, 2).map((slot, idx) => (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => {
                      setCounselDate(slot.dateStr);
                      setCounselTime(slot.startTime);
                    }}
                    className="px-2 py-0.5 rounded bg-teal-50 border border-teal-200 text-teal-800 text-[10px] font-mono hover:bg-teal-100"
                  >
                    Free: {slot.dayOfWeek.slice(0, 3)} {slot.startTime}
                  </button>
                ))}
              </div>
            )}

            <textarea
              rows={3}
              required
              value={counselNotes}
              onChange={e => setCounselNotes(e.target.value)}
              placeholder="Discussed attendance; student promised to attend next 5 lectures..."
              className="w-full px-3 py-2 text-xs border border-warm-300 rounded-lg bg-surface text-navy-900 placeholder-navy-400"
            />

            <button
              type="submit"
              className="w-full py-2.5 min-h-[42px] rounded-lg bg-primary hover:bg-primary-hover text-white text-xs font-semibold shadow-subtle transition-all active:scale-95"
            >
              Save Counseling Log
            </button>
          </form>
        </div>
      </div>
        </>
      )}

      {/* PULL MORE STUDENTS / MANAGE BATCH MODAL */}
      {isBatchModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-navy-900/50 backdrop-blur-sm">
          <div className="bg-surface rounded-xl border border-warm-300 shadow-elevated w-full max-w-lg p-6 space-y-4">
            <div className="flex items-center justify-between border-b border-warm-200 pb-3">
              <div>
                <h3 className="text-base font-bold text-navy-900">Pull Additional Students to GFM Batch</h3>
                <p className="text-xs text-navy-500">
                  Select a division and number of unclaimed students to add to your batch.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsBatchModalOpen(false)}
                className="p-1 rounded hover:bg-warm-100 text-navy-500"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleClaimBatch} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-navy-700 mb-1">Class Division</label>
                <select
                  value={selectedPullDivId}
                  onChange={e => setSelectedPullDivId(e.target.value)}
                  className="w-full px-3 py-2 rounded-md border border-warm-300 bg-white text-xs font-semibold text-navy-900"
                >
                  {divisions.map(div => {
                    const availCount = divisionAvailabilityMap.get(div.id)?.available.length || 0;
                    const totalCount = divisionAvailabilityMap.get(div.id)?.total.length || 0;
                    return (
                      <option key={div.id} value={div.id}>
                        {div.departmentName} &bull; {div.yearOfStudy} ({div.name}) — {availCount} available / {totalCount} total
                      </option>
                    );
                  })}
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-navy-700 mb-1">
                  Students to Pull (max {selectedDivisionStats.available.length} available)
                </label>
                <input
                  type="number"
                  min={selectedDivisionStats.available.length > 0 ? 1 : 0}
                  max={selectedDivisionStats.available.length}
                  disabled={selectedDivisionStats.available.length === 0}
                  value={pullCount}
                  onChange={e => {
                    const val = Number.parseInt(e.target.value || '0', 10);
                    setPullCount(
                      Math.min(
                        selectedDivisionStats.available.length,
                        Math.max(selectedDivisionStats.available.length > 0 ? 1 : 0, isNaN(val) ? 0 : val)
                      )
                    );
                  }}
                  className="w-full px-3 py-2 rounded-md border border-warm-300 text-xs font-mono font-bold text-navy-900"
                />
              </div>

              <div className="flex items-center justify-between pt-3 border-t border-warm-200 gap-2">
                <button
                  type="button"
                  onClick={async () => {
                    if (window.confirm('Release your entire GFM student batch back into the available department pool?')) {
                      await releaseGfmBatch(teacherUid);
                      setIsBatchModalOpen(false);
                      showToast('Released your GFM batch.');
                    }
                  }}
                  className="text-xs font-semibold text-rose-700 hover:underline"
                >
                  Release Entire Batch
                </button>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setIsBatchModalOpen(false)}
                    className="px-4 py-2 rounded-md text-xs font-medium text-navy-700 hover:bg-warm-100"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={claimingBatch || selectedDivisionStats.available.length === 0 || pullCount <= 0}
                    className="px-4 py-2 rounded-md text-xs font-semibold bg-primary hover:bg-primary-hover text-white disabled:opacity-50"
                  >
                    {claimingBatch ? 'Pulling...' : `Pull ${pullCount} Student(s)`}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
