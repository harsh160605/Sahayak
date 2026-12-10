import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  Send,
  RotateCcw,
  Download,
  Printer,
  Sparkles,
  GitCompare,
  Lock,
  RefreshCw,
  MessageSquare,
  AlertTriangle
} from 'lucide-react';
import {
  EngineFaculty,
  EngineTimeSlot,
  TimetableEntryRecord,
  TimetableVersionRecord,
  timetableApi
} from '../../lib/timetableApi';
import { UserProfile } from '../../types';

interface TimetableGovernanceProps {
  mode: 'approval' | 'ai_assistant';
  currentUser: UserProfile | null;
  departmentId: string;
  semesterId: string;
  versions: TimetableVersionRecord[];
  activeVersion: TimetableVersionRecord | null;
  activeEntries: TimetableEntryRecord[];
  faculty: EngineFaculty[];
  timeSlots: EngineTimeSlot[];
  onRefreshVersions: (focusVersionId?: string) => Promise<void>;
  onPublishedToErp: (entries: TimetableEntryRecord[]) => Promise<void>;
}

export const TimetableGovernance: React.FC<TimetableGovernanceProps> = ({
  mode,
  currentUser,
  departmentId,
  semesterId,
  versions,
  activeVersion,
  activeEntries,
  faculty,
  timeSlots,
  onRefreshVersions,
  onPublishedToErp
}) => {
  const [compareVersionId, setCompareVersionId] = useState<string>('');
  const [compareEntries, setCompareEntries] = useState<TimetableEntryRecord[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Partial Regeneration State
  const [regenFacultyId, setRegenFacultyId] = useState<string>('');
  const [regenAffectedSlot, setRegenAffectedSlot] = useState<string>('Wednesday:0');

  // AI Assistant State
  const [nlConstraintPrompt, setNlConstraintPrompt] = useState('');
  const [parsedResult, setParsedResult] = useState<any>(null);
  const [qaPrompt, setQaPrompt] = useState('');
  const [qaAnswer, setQaAnswer] = useState<{ answer: string; referencedEntries: TimetableEntryRecord[] } | null>(null);
  const [aiLoading, setAiLoading] = useState(false);

  const slotLabelMap = useMemo(() => {
    const m = new Map<number, string>();
    timeSlots.forEach(ts => m.set(ts.slotIndex, ts.label));
    return m;
  }, [timeSlots]);

  const handleLoadComparison = async (otherId: string) => {
    setCompareVersionId(otherId);
    if (!otherId) {
      setCompareEntries([]);
      return;
    }
    const details = await timetableApi.getVersionDetails(currentUser, otherId);
    setCompareEntries(details.entries);
  };

  const versionDiff = useMemo(() => {
    if (!compareVersionId || compareEntries.length === 0) return [];
    const oldMap = new Map(
      compareEntries.map(e => [
        `${e.divisionId}_${e.subjectId}_${e.sessionType}_${e.batchId || 'ALL'}`,
        e
      ])
    );
    const diffs: Array<{ label: string; oldVal: string; newVal: string }> = [];
    for (const curr of activeEntries) {
      const k = `${curr.divisionId}_${curr.subjectId}_${curr.sessionType}_${curr.batchId || 'ALL'}`;
      const prev = oldMap.get(k);
      if (!prev) {
        diffs.push({
          label: `${curr.subjectCode || curr.subjectId} (${curr.divisionName})`,
          oldVal: 'Unassigned',
          newVal: `${curr.day} P${curr.startSlot + 1} · ${curr.facultyName} · ${curr.roomName}`
        });
      } else if (
        prev.day !== curr.day ||
        prev.startSlot !== curr.startSlot ||
        prev.facultyId !== curr.facultyId ||
        prev.roomId !== curr.roomId
      ) {
        diffs.push({
          label: `${curr.subjectCode || curr.subjectId} (${curr.divisionName}${curr.batchName ? ` · ${curr.batchName}` : ''})`,
          oldVal: `${prev.day} P${prev.startSlot + 1} · ${prev.facultyName} · ${prev.roomName}`,
          newVal: `${curr.day} P${curr.startSlot + 1} · ${curr.facultyName} · ${curr.roomName}`
        });
      }
    }
    return diffs;
  }, [compareVersionId, compareEntries, activeEntries]);

  const handleApprove = async () => {
    if (!activeVersion) return;
    setSubmitting(true);
    setFeedback(null);
    try {
      await timetableApi.approveVersion(currentUser, activeVersion._id, activeVersion.revision);
      await onRefreshVersions(activeVersion._id);
      setFeedback({ type: 'success', text: `Version v${activeVersion.versionNumber} approved.` });
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Approval failed.' });
    } finally {
      setSubmitting(false);
    }
  };

  const handlePublish = async () => {
    if (!activeVersion) return;
    setSubmitting(true);
    setFeedback(null);
    try {
      const res = await timetableApi.publishVersion(currentUser, activeVersion._id, activeVersion.revision);
      await onPublishedToErp(res.entries);
      await onRefreshVersions(activeVersion._id);
      setFeedback({
        type: 'success',
        text: `Published v${activeVersion.versionNumber} (0 hard conflicts verified) and synced to ERP dashboards & QR Attendance!`
      });
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Publication blocked by validation or concurrency check.' });
    } finally {
      setSubmitting(false);
    }
  };

  const handleRollback = async (targetVersionId: string) => {
    setSubmitting(true);
    setFeedback(null);
    try {
      const res = await timetableApi.rollbackVersion(currentUser, targetVersionId);
      await onPublishedToErp(res.entries);
      await onRefreshVersions(targetVersionId);
      setFeedback({ type: 'success', text: `Rolled back active schedule to v${res.version.versionNumber}.` });
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Rollback failed.' });
    } finally {
      setSubmitting(false);
    }
  };

  const handleExportExcel = () => {
    if (activeEntries.length === 0) return;
    const headers = ['Year', 'Division', 'Batch', 'Day', 'Period', 'Time', 'Subject Code', 'Subject Name', 'Type', 'Faculty', 'Room', 'Lock State'];
    const rows = activeEntries.map(e => [
      e.academicYearCode || '',
      e.divisionName || e.divisionId,
      e.batchName || 'All',
      e.day,
      `P${e.startSlot + 1}${e.durationSlots > 1 ? `-P${e.startSlot + e.durationSlots}` : ''}`,
      slotLabelMap.get(e.startSlot) || '',
      e.subjectCode || e.subjectId,
      e.subjectName || '',
      e.sessionType,
      e.facultyName || e.facultyId,
      e.roomName || e.roomId,
      e.lockState
    ]);
    const csv = [headers, ...rows]
      .map(r => r.map(v => `"${String(v).replace(/"/g, '""')}"`).join(','))
      .join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `Intelligent_Timetable_v${activeVersion?.versionNumber || 1}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const handleExportPdfPrint = () => {
    const rowsHtml = activeEntries
      .map(
        e =>
          `<tr>
            <td>${e.academicYearCode || ''} · ${e.divisionName || e.divisionId}${e.batchName ? ` (${e.batchName})` : ''}</td>
            <td>${e.day}</td>
            <td>P${e.startSlot + 1} (${slotLabelMap.get(e.startSlot) || ''})</td>
            <td>${e.subjectCode || e.subjectId} (${e.sessionType})</td>
            <td>${e.facultyName || e.facultyId}</td>
            <td>${e.roomName || e.roomId}</td>
          </tr>`
      )
      .join('');
    const w = window.open('', '_blank', 'width=980,height=720');
    if (!w) return;
    w.document.write(`
      <html><head><title>SmartAttend Official Timetable v${activeVersion?.versionNumber || 1}</title>
      <style>
        body { font-family: system-ui, sans-serif; padding: 24px; color: #0f172a; }
        h1 { font-size: 18px; margin-bottom: 4px; }
        p { font-size: 12px; color: #475569; margin-bottom: 16px; }
        table { width: 100%; border-collapse: collapse; font-size: 12px; }
        th, td { border: 1px solid #cbd5e1; padding: 6px 8px; text-align: left; }
        th { background: #f1f5f9; }
      </style></head>
      <body>
        <h1>Official Academic Timetable — Version v${activeVersion?.versionNumber || 1} (${activeVersion?.status || 'DRAFT'})</h1>
        <p>Solver Status: ${activeVersion?.solverStatus || 'CP-SAT'} &bull; Verified Hard Conflicts: ${activeVersion?.validationReport?.hardConflicts ?? 0}</p>
        <table>
          <thead><tr><th>Division / Batch</th><th>Day</th><th>Period</th><th>Subject</th><th>Faculty</th><th>Room</th></tr></thead>
          <tbody>${rowsHtml}</tbody>
        </table>
      </body></html>
    `);
    w.document.close();
    w.print();
  };

  const handlePartialRegenerate = async () => {
    if (!activeVersion || !regenFacultyId) return;
    setSubmitting(true);
    setFeedback(null);
    try {
      const [day, slotStr] = regenAffectedSlot.split(':');
      const slotIdx = Number(slotStr || 0);

      // Update faculty unavailability in MongoDB first
      await timetableApi.saveFacultyAvailability(currentUser, {
        departmentId,
        semesterId,
        facultyId: regenFacultyId,
        updates: [{ day, slotIndex: slotIdx, available: false, preferred: false }]
      });

      const { jobId } = await timetableApi.regenerateVersion(currentUser, activeVersion._id, {
        affectedFacultyIds: [regenFacultyId]
      });

      const poll = setInterval(async () => {
        const job = await timetableApi.getJobStatus(currentUser, jobId);
        if (['COMPLETED', 'INFEASIBLE', 'FAILED'].includes(job.status)) {
          clearInterval(poll);
          setSubmitting(false);
          if (job.resultVersionId) {
            await onRefreshVersions(job.resultVersionId);
            setCompareVersionId(activeVersion._id);
            setCompareEntries(activeEntries);
          }
          setFeedback({
            type: job.status === 'COMPLETED' ? 'success' : 'error',
            text:
              job.status === 'COMPLETED'
                ? 'Partial regeneration completed! New draft created while preserving unaffected LOCKED slots.'
                : `Partial regeneration ${job.status}: check diagnostics report.`
          });
        }
      }, 500);
    } catch (err: any) {
      setSubmitting(false);
      setFeedback({ type: 'error', text: err?.message || 'Partial regeneration failed.' });
    }
  };

  const handleParseConstraint = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!nlConstraintPrompt.trim()) return;
    setAiLoading(true);
    try {
      const res = await timetableApi.parseAiConstraint(currentUser, {
        prompt: nlConstraintPrompt,
        departmentId,
        semesterId
      });
      setParsedResult(res);
    } finally {
      setAiLoading(false);
    }
  };

  const handleApplyParsedConstraints = async () => {
    if (!parsedResult?.constraints?.length) return;
    setAiLoading(true);
    try {
      for (const c of parsedResult.constraints) {
        if (c.constraintType === 'FACULTY_UNAVAILABLE' && c.facultyId) {
          const updates = [];
          for (const d of c.days || []) {
            for (const s of c.slotIndices || []) {
              updates.push({ day: d, slotIndex: s, available: false, preferred: false });
            }
          }
          if (updates.length > 0) {
            await timetableApi.saveFacultyAvailability(currentUser, {
              departmentId,
              semesterId,
              facultyId: c.facultyId,
              updates
            });
          }
        }
        if (c.constraintType === 'SOFT_WEIGHTS' && c.softWeightUpdates && activeVersion) {
          await timetableApi.optimizeVersion(currentUser, activeVersion._id, {
            softWeights: {
              minimizeStudentGaps: 12,
              minimizeFacultyGaps: 10,
              balanceFacultyWorkload: 15,
              spreadSubjectAcrossDays: 18,
              spreadPracticalsAcrossWeek: 14,
              respectFacultyPreferences: 8,
              avoidExcessiveConsecutiveLectures: 16,
              preferDesignatedRooms: 10,
              preservePreferredAssignments: 25,
              ...c.softWeightUpdates
            }
          });
        }
      }
      setFeedback({
        type: 'success',
        text: 'Validated AI constraints applied to department configuration! Re-run CP-SAT or Partial Regeneration to reflect them.'
      });
    } finally {
      setAiLoading(false);
    }
  };

  const handleAskExplain = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!qaPrompt.trim()) return;
    setAiLoading(true);
    try {
      const res = await timetableApi.askAiExplain(currentUser, {
        question: qaPrompt,
        versionId: activeVersion?._id,
        departmentId,
        semesterId
      });
      setQaAnswer(res);
    } finally {
      setAiLoading(false);
    }
  };

  if (mode === 'ai_assistant') {
    return (
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* Feature 1 & 3: Natural Language Constraint + Optimization Assistant */}
        <div className="p-5 rounded-xl bg-surface border border-warm-300 shadow-subtle space-y-4">
          <div className="flex items-center gap-2 border-b border-warm-200 pb-3">
            <Sparkles className="h-4 w-4 text-primary" />
            <div>
              <h3 className="text-sm font-bold text-navy-900">Natural-Language Constraint &amp; Weight Assistant</h3>
              <p className="text-[11px] text-navy-500">
                Converts instructions into validated JSON constraints for OR-Tools CP-SAT (never overrides hard rules).
              </p>
            </div>
          </div>

          <form onSubmit={handleParseConstraint} className="space-y-3">
            <textarea
              rows={3}
              value={nlConstraintPrompt}
              onChange={e => setNlConstraintPrompt(e.target.value)}
              placeholder='e.g. "Keep Prof. Sharma unavailable on Wednesday and minimize student gaps"'
              className="w-full px-3 py-2 rounded-lg border border-warm-300 text-xs bg-white text-navy-900 focus:outline-none focus:border-primary"
            />
            <button
              type="submit"
              disabled={aiLoading}
              className="px-4 py-2 rounded-lg bg-navy-900 hover:bg-navy-800 text-white text-xs font-semibold inline-flex items-center gap-1.5"
            >
              <Sparkles className="h-3.5 w-3.5 text-primary" />
              <span>{aiLoading ? 'Analyzing...' : 'Parse & Validate Constraint'}</span>
            </button>
          </form>

          {parsedResult && (
            <div className="p-3.5 rounded-lg bg-warm-50 border border-warm-300 space-y-2 text-xs">
              {parsedResult.clarificationNeeded ? (
                <div className="text-amber-900 font-semibold flex items-start gap-2">
                  <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-amber-700" />
                  <span>Clarification Required: {parsedResult.clarificationQuestion}</span>
                </div>
              ) : (
                <>
                  <div className="font-bold text-emerald-800">Validated Structured Constraints Ready:</div>
                  <pre className="p-2 rounded bg-white border border-warm-200 text-[10px] font-mono overflow-x-auto">
                    {JSON.stringify(parsedResult.constraints, null, 2)}
                  </pre>
                  <button
                    type="button"
                    onClick={handleApplyParsedConstraints}
                    className="px-3 py-1.5 rounded-md bg-primary hover:bg-primary-hover text-white font-semibold text-xs"
                  >
                    Apply Constraints to Scheduling Config
                  </button>
                </>
              )}
            </div>
          )}
        </div>

        {/* Feature 2: Grounded Timetable Explanation Q&A */}
        <div className="p-5 rounded-xl bg-surface border border-warm-300 shadow-subtle space-y-4">
          <div className="flex items-center gap-2 border-b border-warm-200 pb-3">
            <MessageSquare className="h-4 w-4 text-primary" />
            <div>
              <h3 className="text-sm font-bold text-navy-900">Timetable Decision Explainer</h3>
              <p className="text-[11px] text-navy-500">
                Answers using actual scheduled entries, solver objective scores, and diagnostic findings.
              </p>
            </div>
          </div>

          <form onSubmit={handleAskExplain} className="space-y-3">
            <div className="flex gap-2">
              <input
                type="text"
                value={qaPrompt}
                onChange={e => setQaPrompt(e.target.value)}
                placeholder="Ask why a subject, faculty, or lab was scheduled..."
                className="flex-1 px-3 py-2 rounded-lg border border-warm-300 text-xs bg-white text-navy-900"
              />
              <button
                type="submit"
                disabled={aiLoading}
                className="px-4 py-2 rounded-lg bg-primary hover:bg-primary-hover text-white text-xs font-semibold"
              >
                Ask AI
              </button>
            </div>
            <div className="flex flex-wrap gap-1.5 text-[10px]">
              {[
                'Why was DBMS scheduled on Friday?',
                'Why is this faculty assigned consecutive lectures?',
                'Why is a laboratory underutilized?',
                'Why did solver diagnostics trigger?'
              ].map(preset => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setQaPrompt(preset)}
                  className="px-2 py-1 rounded bg-warm-100 hover:bg-warm-200 text-navy-700"
                >
                  {preset}
                </button>
              ))}
            </div>
          </form>

          {qaAnswer && (
            <div className="p-3.5 rounded-lg bg-teal-50/60 border border-teal-200 text-xs text-navy-900 space-y-2">
              <p className="leading-relaxed">{qaAnswer.answer}</p>
            </div>
          )}
        </div>
      </div>
    );
  }

  // Mode: 'approval' (Section 9G + Section 10 Partial Regeneration)
  return (
    <div className="space-y-5">
      {feedback && (
        <div
          className={`p-3 rounded-lg text-xs flex items-center gap-2 ${
            feedback.type === 'success'
              ? 'bg-emerald-50 border border-emerald-200 text-emerald-900'
              : 'bg-rose-50 border border-rose-200 text-rose-900'
          }`}
        >
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{feedback.text}</span>
        </div>
      )}

      {/* Version Approval, Publication & Exports Card */}
      <div className="p-5 rounded-xl bg-surface border border-warm-300 shadow-subtle space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 border-b border-warm-200 pb-3">
          <div>
            <h3 className="text-sm font-bold text-navy-900">
              Timetable Approval, Publication &amp; Audit Export
            </h3>
            <p className="text-xs text-navy-500">
              {activeVersion
                ? `Selected Version v${activeVersion.versionNumber} (${activeVersion.status} · rev ${activeVersion.revision}) · ${activeEntries.length} sessions`
                : 'No timetable versions generated yet.'}
            </p>
          </div>

          {activeVersion && (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleExportPdfPrint}
                className="px-3 py-1.5 rounded-lg border border-warm-300 bg-white hover:bg-warm-100 text-xs font-semibold text-navy-800 inline-flex items-center gap-1.5"
              >
                <Printer className="h-3.5 w-3.5" />
                <span>Export PDF</span>
              </button>
              <button
                type="button"
                onClick={handleExportExcel}
                className="px-3 py-1.5 rounded-lg border border-warm-300 bg-white hover:bg-warm-100 text-xs font-semibold text-navy-800 inline-flex items-center gap-1.5"
              >
                <Download className="h-3.5 w-3.5" />
                <span>Export Excel/CSV</span>
              </button>
              {activeVersion.status === 'DRAFT' && (
                <button
                  type="button"
                  disabled={submitting}
                  onClick={handleApprove}
                  className="px-3.5 py-1.5 rounded-lg bg-navy-900 hover:bg-navy-800 text-white text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-50"
                >
                  <CheckCircle2 className="h-3.5 w-3.5 text-teal-400" />
                  <span>Approve</span>
                </button>
              )}
              {activeVersion.status !== 'PUBLISHED' && (
                <button
                  type="button"
                  disabled={submitting}
                  onClick={handlePublish}
                  className="px-4 py-1.5 rounded-lg bg-primary hover:bg-primary-hover text-white text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-50"
                >
                  <Send className="h-3.5 w-3.5" />
                  <span>Validate &amp; Publish</span>
                </button>
              )}
            </div>
          )}
        </div>

        {/* Version History & Rollback */}
        <div className="space-y-2">
          <div className="text-xs font-bold text-navy-800 uppercase font-mono">Version History ({versions.length})</div>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5">
            {versions.map(v => (
              <div
                key={v._id}
                className={`p-3 rounded-lg border text-xs space-y-1.5 ${
                  v._id === activeVersion?._id ? 'border-primary bg-teal-50/40' : 'border-warm-200 bg-warm-50'
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="font-mono font-bold text-navy-900">
                    v{v.versionNumber} · {v.generationMode === 'YEAR_WISE' ? v.selectedYear : 'DEPT'}
                  </span>
                  <span
                    className={`px-2 py-0.5 rounded font-mono text-[10px] font-bold ${
                      v.status === 'PUBLISHED'
                        ? 'bg-emerald-100 text-emerald-800'
                        : v.status === 'APPROVED'
                          ? 'bg-teal-100 text-teal-800'
                          : 'bg-white text-navy-600 border border-warm-300'
                    }`}
                  >
                    {v.status}
                  </span>
                </div>
                <div className="text-[11px] text-navy-600 font-mono">
                  {v.solverStatus} · Conflicts: {v.validationReport?.hardConflicts ?? 'N/A'}
                </div>
                <div className="flex items-center justify-between pt-1">
                  <button
                    type="button"
                    onClick={() => onRefreshVersions(v._id)}
                    className="text-[11px] font-semibold text-primary hover:underline"
                  >
                    Inspect Version
                  </button>
                  {v.status !== 'PUBLISHED' && (
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={() => handleRollback(v._id)}
                      className="text-[11px] font-semibold text-navy-700 hover:underline inline-flex items-center gap-1"
                    >
                      <RotateCcw className="h-3 w-3" />
                      <span>Rollback</span>
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Section 10: Partial Regeneration (Lock-Preserving) */}
      {activeVersion && (
        <div className="p-5 rounded-xl bg-surface border border-warm-300 shadow-subtle space-y-3">
          <div className="flex items-center gap-2">
            <Lock className="h-4 w-4 text-primary" />
            <h3 className="text-sm font-bold text-navy-900">
              Partial Regeneration (Preserve Unaffected Locked Assignments)
            </h3>
          </div>
          <p className="text-xs text-navy-600">
            Mark a faculty member newly unavailable for a slot, keep unaffected locked sessions intact, and re-solve into a new draft version without touching the published schedule.
          </p>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end text-xs">
            <div>
              <label className="block font-semibold text-navy-700 mb-1">Affected Faculty</label>
              <select
                value={regenFacultyId}
                onChange={e => setRegenFacultyId(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-warm-300 bg-white"
              >
                <option value="">-- Select Faculty --</option>
                {faculty.map(f => (
                  <option key={f.id || f._id} value={f.id || f._id}>
                    {f.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block font-semibold text-navy-700 mb-1">Newly Unavailable Slot</label>
              <input
                type="text"
                value={regenAffectedSlot}
                onChange={e => setRegenAffectedSlot(e.target.value)}
                placeholder="Wednesday:0"
                className="w-full px-3 py-2 rounded-lg border border-warm-300 font-mono bg-white"
              />
            </div>
            <button
              type="button"
              disabled={!regenFacultyId || submitting}
              onClick={handlePartialRegenerate}
              className="px-4 py-2 rounded-lg bg-navy-900 hover:bg-navy-800 text-white font-semibold inline-flex items-center justify-center gap-1.5 disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 text-primary ${submitting ? 'animate-spin' : ''}`} />
              <span>Run Partial Regeneration</span>
            </button>
          </div>
        </div>
      )}

      {/* Version Diff Comparison */}
      {versions.length > 1 && activeVersion && (
        <div className="p-5 rounded-xl bg-surface border border-warm-300 shadow-subtle space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <GitCompare className="h-4 w-4 text-primary" />
              <h3 className="text-sm font-bold text-navy-900">Compare Versions</h3>
            </div>
            <select
              value={compareVersionId}
              onChange={e => handleLoadComparison(e.target.value)}
              className="px-3 py-1.5 rounded-lg border border-warm-300 text-xs bg-white"
            >
              <option value="">Compare v{activeVersion.versionNumber} against...</option>
              {versions
                .filter(v => v._id !== activeVersion._id)
                .map(v => (
                  <option key={v._id} value={v._id}>
                    v{v.versionNumber} ({v.status})
                  </option>
                ))}
            </select>
          </div>

          {compareVersionId && (
            <div className="text-xs">
              {versionDiff.length === 0 ? (
                <p className="text-navy-500 italic">No assignment differences between these two versions.</p>
              ) : (
                <div className="space-y-1.5 max-h-48 overflow-y-auto">
                  {versionDiff.map((d, i) => (
                    <div key={i} className="p-2 rounded bg-warm-50 border border-warm-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <strong className="text-navy-900">{d.label}</strong>
                      <div className="font-mono text-[11px]">
                        <span className="text-rose-700 line-through mr-2">{d.oldVal}</span>
                        <span className="text-emerald-800 font-bold">&rarr; {d.newVal}</span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
