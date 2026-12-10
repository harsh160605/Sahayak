import React, { useState, useMemo } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowLeft,
  Calendar,
  CheckCircle2,
  Clock,
  FileText,
  Send,
  ShieldCheck,
  AlertTriangle,
  UserCheck
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useData } from '../../context/DataContext';
import { evaluateLeaveOdRequest, predictStudentEligibility } from '../../lib/gfmAgentTools';
import { LeaveOdCategory } from '../../types';

export const StudentLeaveOd: React.FC = () => {
  const { currentUser } = useAuth();
  const {
    divisions,
    courses,
    enrollments,
    sessions,
    attendanceRecords,
    timetable,
    leaveOdRequests,
    gfmCounselingLogs,
    submitLeaveOdRequest
  } = useData();

  const today = new Date().toISOString().slice(0, 10);
  const [category, setCategory] = useState<LeaveOdCategory>('medical');
  const [fromDate, setFromDate] = useState(today);
  const [toDate, setToDate] = useState(today);
  const [reason, setReason] = useState('');
  const [proofSummary, setProofSummary] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ ok: boolean; msg: string } | null>(null);

  const myDivision = useMemo(
    () =>
      divisions.find(
        d =>
          d.id === currentUser?.divisionId ||
          (d.name === currentUser?.divisionName && d.yearOfStudy === currentUser?.yearOfStudy)
      ),
    [divisions, currentUser]
  );

  const prediction = useMemo(() => {
    if (!currentUser) return null;
    return predictStudentEligibility({
      student: {
        uid: currentUser.uid,
        fullName: currentUser.fullName,
        rollNo: currentUser.studentId || currentUser.rollNo || 'N/A',
        email: currentUser.email,
        divisionId: currentUser.divisionId || myDivision?.id,
        divisionName: currentUser.divisionName || myDivision?.name,
        department: currentUser.department
      },
      sessions,
      attendanceRecords,
      enrollments,
      courses,
      timetable
    });
  }, [currentUser, myDivision, sessions, attendanceRecords, enrollments, courses, timetable]);

  const previewImpact = useMemo(() => {
    if (!currentUser) return null;
    return evaluateLeaveOdRequest({
      studentUid: currentUser.uid,
      divisionId: currentUser.divisionId || myDivision?.id,
      fromDate,
      toDate,
      category,
      proofSummary,
      timetable,
      existingLeaves: leaveOdRequests
    });
  }, [currentUser, myDivision, fromDate, toDate, category, proofSummary, timetable, leaveOdRequests]);

  const myLeaves = useMemo(
    () => leaveOdRequests.filter(r => r.studentUid === currentUser?.uid),
    [leaveOdRequests, currentUser?.uid]
  );

  const myCounselingSessions = useMemo(
    () => gfmCounselingLogs.filter(l => l.studentUid === currentUser?.uid),
    [gfmCounselingLogs, currentUser?.uid]
  );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reason.trim()) return;
    setSubmitting(true);
    setFeedback(null);
    try {
      const res = await submitLeaveOdRequest({
        category,
        fromDate,
        toDate,
        reason,
        proofSummary
      });
      setFeedback({ ok: res.success, msg: res.message });
      if (res.success) {
        setReason('');
        setProofSummary('');
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="max-w-5xl mx-auto space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-warm-300 pb-4">
        <div>
          <div className="flex items-center gap-2 text-xs font-mono text-navy-500 mb-1">
            <Link to="/student" className="inline-flex items-center gap-1 hover:text-primary font-semibold">
              <ArrowLeft className="h-3.5 w-3.5" />
              <span>Student Portal</span>
            </Link>
            <span className="text-warm-400">/</span>
            <span className="text-primary font-bold">GFM LEAVE, OD & MENTORING</span>
          </div>
          <h1 className="text-2xl font-bold tracking-tight text-navy-900">
            Leave, On-Duty (OD) & GFM Mentoring
          </h1>
          <p className="text-xs text-navy-600 mt-0.5">
            Assigned GFM Mentor:{' '}
            <strong className="text-navy-900">{myDivision?.classTeacherName || 'Department Class Teacher'}</strong>
          </p>
        </div>
      </div>

      {/* Personal Eligibility Forecast Banner */}
      {prediction && (
        <div
          className={`p-4 rounded-xl border shadow-subtle flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
            prediction.isPointOfNoReturn
              ? 'bg-rose-50 border-rose-300 text-rose-950'
              : prediction.currentPercentage < 75
                ? 'bg-amber-50 border-amber-300 text-amber-950'
                : 'bg-teal-50/70 border-teal-200 text-teal-950'
          }`}
        >
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-xs font-mono font-bold uppercase">
              {prediction.currentPercentage < 75 ? (
                <AlertTriangle className="h-4 w-4 shrink-0" />
              ) : (
                <ShieldCheck className="h-4 w-4 text-primary shrink-0" />
              )}
              <span>Personal Attendance Forecast ({prediction.currentPercentage}%)</span>
            </div>
            <p className="text-xs leading-relaxed">{prediction.explanation}</p>
          </div>
          <div className="text-left sm:text-right font-mono text-xs shrink-0">
            <span className="block text-[10px] uppercase opacity-75">Max Achievable</span>
            <strong className="text-base">{prediction.maxAchievablePercentage}%</strong>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Submit Leave / OD Form */}
        <form
          onSubmit={handleSubmit}
          className="lg:col-span-5 p-5 bg-surface rounded-xl border border-warm-300 shadow-subtle space-y-3.5 h-fit"
        >
          <h2 className="text-sm font-bold text-navy-900 border-b border-warm-200 pb-2">
            Submit Leave / On-Duty (OD) Request
          </h2>

          {feedback && (
            <div
              className={`p-3 rounded-lg text-xs flex items-center gap-2 border ${
                feedback.ok
                  ? 'bg-emerald-50 border-emerald-300 text-emerald-900'
                  : 'bg-rose-50 border-rose-300 text-rose-900'
              }`}
            >
              <CheckCircle2 className="h-4 w-4 shrink-0" />
              <span>{feedback.msg}</span>
            </div>
          )}

          <div>
            <label className="text-[11px] font-semibold text-navy-700 block mb-1">Request Category</label>
            <select
              value={category}
              onChange={e => setCategory(e.target.value as LeaveOdCategory)}
              className="w-full px-3 py-2 text-xs border border-warm-300 rounded-lg bg-surface"
            >
              <option value="medical">Medical Leave</option>
              <option value="hackathon_od">Hackathon / Technical Event (OD)</option>
              <option value="placement_od">Campus Placement / Interview (OD)</option>
              <option value="nss_ncc_sports">NSS / NCC / University Sports (OD)</option>
              <option value="family_emergency">Family Emergency</option>
              <option value="other">Other</option>
            </select>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="text-[11px] font-semibold text-navy-700 block mb-1">From Date</label>
              <input
                type="date"
                required
                value={fromDate}
                onChange={e => {
                  setFromDate(e.target.value);
                  if (e.target.value > toDate) setToDate(e.target.value);
                }}
                className="w-full px-2.5 py-2 text-xs border border-warm-300 rounded-lg bg-surface"
              />
            </div>
            <div>
              <label className="text-[11px] font-semibold text-navy-700 block mb-1">To Date</label>
              <input
                type="date"
                required
                min={fromDate}
                value={toDate}
                onChange={e => setToDate(e.target.value)}
                className="w-full px-2.5 py-2 text-xs border border-warm-300 rounded-lg bg-surface"
              />
            </div>
          </div>

          {previewImpact && (
            <div className="p-2.5 rounded-lg bg-warm-100 border border-warm-200 text-[11px] font-mono text-navy-700">
              Impacts <strong>{previewImpact.affectedLectureCount}</strong> scheduled lecture/lab slot(s) in your division timetable.
            </div>
          )}

          <div>
            <label className="text-[11px] font-semibold text-navy-700 block mb-1">
              Reason <span className="text-rose-600">*</span>
            </label>
            <textarea
              required
              rows={3}
              value={reason}
              onChange={e => setReason(e.target.value)}
              placeholder="Provide clear details for your GFM..."
              className="w-full px-3 py-2 text-xs border border-warm-300 rounded-lg bg-surface"
            />
          </div>

          <div>
            <label className="text-[11px] font-semibold text-navy-700 block mb-1">
              Supporting Document / Reference ID (Optional)
            </label>
            <input
              type="text"
              value={proofSummary}
              onChange={e => setProofSummary(e.target.value)}
              placeholder="e.g. Dr. Patel Clinic Note #402 / SIH Shortlist Ref"
              className="w-full px-3 py-2 text-xs border border-warm-300 rounded-lg bg-surface"
            />
          </div>

          <button
            type="submit"
            disabled={submitting}
            className="w-full py-2.5 min-h-[44px] rounded-lg bg-primary hover:bg-primary-hover text-white text-xs font-semibold shadow-subtle inline-flex items-center justify-center gap-2 disabled:opacity-50"
          >
            <Send className="h-3.5 w-3.5" />
            <span>{submitting ? 'Submitting...' : 'Send Request to GFM Mentor'}</span>
          </button>
        </form>

        {/* Right: Request History + Counseling Schedule */}
        <div className="lg:col-span-7 space-y-5">
          {/* Scheduled Counseling Sessions */}
          <div className="p-5 bg-surface rounded-xl border border-warm-300 shadow-subtle space-y-3">
            <div className="flex items-center gap-2 border-b border-warm-200 pb-2">
              <UserCheck className="h-4 w-4 text-primary" />
              <h2 className="text-sm font-bold text-navy-900">
                GFM Mentoring & Counseling Invites ({myCounselingSessions.length})
              </h2>
            </div>

            {myCounselingSessions.length === 0 ? (
              <p className="text-xs text-navy-500 py-2">
                No counseling meetings scheduled. Keep your attendance above 75% to stay on track!
              </p>
            ) : (
              <div className="space-y-2.5">
                {myCounselingSessions.map(log => (
                  <div key={log.id} className="p-3 rounded-lg bg-warm-50 border border-warm-200 text-xs space-y-1">
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-navy-900">
                        {log.sessionDate} {log.startTime ? `• ${log.startTime}` : ''}
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded font-mono text-[10px] font-bold uppercase ${
                          log.status === 'completed'
                            ? 'bg-emerald-100 text-emerald-800'
                            : 'bg-amber-100 text-amber-900'
                        }`}
                      >
                        {log.status}
                      </span>
                    </div>
                    <p className="text-navy-700">{log.summaryNotes}</p>
                    <p className="text-[11px] text-navy-500 font-mono">Mentor: {log.gfmTeacherName}</p>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Leave / OD Request Ledger */}
          <div className="p-5 bg-surface rounded-xl border border-warm-300 shadow-subtle space-y-3">
            <div className="flex items-center gap-2 border-b border-warm-200 pb-2">
              <FileText className="h-4 w-4 text-primary" />
              <h2 className="text-sm font-bold text-navy-900">
                My Leave & OD Requests ({myLeaves.length})
              </h2>
            </div>

            {myLeaves.length === 0 ? (
              <p className="text-xs text-navy-500 py-2">No leave or OD requests submitted yet.</p>
            ) : (
              <div className="space-y-2.5">
                {myLeaves.map(req => (
                  <div key={req.id} className="p-3 rounded-lg bg-warm-50 border border-warm-200 text-xs space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-navy-900 uppercase font-mono text-[11px]">
                        {req.category.replace(/_/g, ' ')} &bull; {req.fromDate} to {req.toDate}
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded font-mono text-[10px] font-bold uppercase ${
                          req.status === 'approved'
                            ? 'bg-emerald-100 text-emerald-800'
                            : req.status === 'rejected'
                              ? 'bg-rose-100 text-rose-800'
                              : 'bg-amber-100 text-amber-900'
                        }`}
                      >
                        {req.status}
                      </span>
                    </div>
                    <p className="text-navy-700">{req.reason}</p>
                    <div className="text-[11px] text-navy-500 font-mono flex items-center gap-2">
                      <Calendar className="h-3 w-3" />
                      <span>{req.affectedLectureCount ?? 0} lecture(s) affected</span>
                      {req.reviewedByTeacherName && (
                        <>
                          <span>&bull;</span>
                          <span>Reviewed by {req.reviewedByTeacherName}</span>
                        </>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
