import React, { useMemo } from 'react';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  CartesianGrid
} from 'recharts';
import {
  Users,
  Building,
  ShieldCheck,
  AlertTriangle,
  Cpu,
  CheckCircle2
} from 'lucide-react';
import {
  EngineFaculty,
  EngineRoom,
  EngineTimeSlot,
  TimetableEntryRecord,
  TimetableVersionRecord
} from '../../lib/timetableApi';
import { DayOfWeek } from '../../types';

interface TimetableAnalyticsProps {
  mode: 'workload' | 'rooms' | 'report';
  version: TimetableVersionRecord | null;
  entries: TimetableEntryRecord[];
  faculty: EngineFaculty[];
  rooms: EngineRoom[];
  timeSlots: EngineTimeSlot[];
  workingDays?: DayOfWeek[];
}

export const TimetableAnalytics: React.FC<TimetableAnalyticsProps> = ({
  mode,
  version,
  entries,
  faculty,
  rooms,
  timeSlots,
  workingDays = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday']
}) => {
  const teachingSlotsPerDay = useMemo(
    () => timeSlots.filter(ts => !ts.isBreak && !ts.isLunchBreak && !ts.isNonTeaching).length,
    [timeSlots]
  );
  const totalWeeklyTeachingSlots = teachingSlotsPerDay * workingDays.length;

  const facultyWorkloadRows = useMemo(() => {
    const valSummary = version?.validationReport;
    const facIssues = valSummary?.issues?.filter(i => i.code.includes('FACULTY')) || [];

    return faculty.map(fac => {
      const fid = fac.id || fac._id || '';
      const assigned = entries
        .filter(e => e.facultyId === fid)
        .reduce((sum, e) => sum + (e.durationSlots || 1), 0);
      const maxPeriods = fac.maxWeeklyPeriods || 20;
      const availablePeriods = Math.max(0, totalWeeklyTeachingSlots - assigned);
      const dayDistribution: Record<string, number> = {};
      for (const d of workingDays) dayDistribution[d.slice(0, 3)] = 0;
      for (const e of entries.filter(x => x.facultyId === fid)) {
        const k = e.day.slice(0, 3);
        dayDistribution[k] = (dayDistribution[k] || 0) + (e.durationSlots || 1);
      }
      const conflicts = facIssues.filter(i => i.message.includes(fac.name) || i.details?.facultyId === fid).length;
      return {
        id: fid,
        name: fac.name,
        assigned,
        maxPeriods,
        minPeriods: fac.minWeeklyPeriods || 0,
        availablePeriods,
        utilizationPct: maxPeriods > 0 ? Math.min(100, Math.round((assigned / maxPeriods) * 100)) : 0,
        distributionLabel: Object.entries(dayDistribution)
          .map(([d, c]) => `${d}:${c}`)
          .join(' '),
        conflicts
      };
    });
  }, [faculty, entries, totalWeeklyTeachingSlots, workingDays, version]);

  const roomUtilizationRows = useMemo(() => {
    return rooms.map(room => {
      const rid = room.id || room._id || '';
      const occupied = entries
        .filter(e => e.roomId === rid)
        .reduce((sum, e) => sum + (e.durationSlots || 1), 0);
      const available = Math.max(0, totalWeeklyTeachingSlots - occupied);
      const pct = totalWeeklyTeachingSlots > 0 ? Math.round((occupied / totalWeeklyTeachingSlots) * 100) : 0;
      return {
        id: rid,
        name: room.name,
        roomType: room.roomType,
        capacity: room.capacity,
        occupied,
        available,
        utilizationPct: pct
      };
    });
  }, [rooms, entries, totalWeeklyTeachingSlots]);

  if (mode === 'workload') {
    return (
      <div className="space-y-5">
        <div className="p-5 rounded-xl bg-surface border border-warm-300 shadow-subtle space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Users className="h-4 w-4 text-primary" />
              <h3 className="text-sm font-bold text-navy-900">Faculty Weekly Workload Distribution</h3>
            </div>
            <span className="text-[11px] font-mono text-navy-500">
              {faculty.length} Faculty &bull; Weekly Teaching Window: {totalWeeklyTeachingSlots} periods
            </span>
          </div>

          {facultyWorkloadRows.length > 0 && (
            <div className="h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={facultyWorkloadRows} margin={{ top: 10, right: 20, left: 0, bottom: 10 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E7E5E4" />
                  <XAxis dataKey="name" tick={{ fontSize: 11, fill: '#334155' }} />
                  <YAxis tick={{ fontSize: 11, fill: '#334155' }} />
                  <Tooltip />
                  <Bar dataKey="assigned" name="Assigned Periods" fill="#0F766E" radius={[4, 4, 0, 0]} />
                  <Bar dataKey="maxPeriods" name="Max Workload" fill="#CBD5E1" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>

        <div className="bg-surface rounded-xl border border-warm-300 shadow-subtle overflow-x-auto">
          <table className="w-full text-left text-xs min-w-[680px]">
            <thead className="bg-warm-100 border-b border-warm-300 font-mono text-[10px] uppercase text-navy-600">
              <tr>
                <th className="p-3">Faculty Name</th>
                <th className="p-3">Assigned / Max</th>
                <th className="p-3">Available Free Periods</th>
                <th className="p-3">Daily Distribution</th>
                <th className="p-3 text-right">Conflicts</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-warm-200">
              {facultyWorkloadRows.map(row => (
                <tr key={row.id} className="hover:bg-warm-50">
                  <td className="p-3 font-bold text-navy-900">{row.name}</td>
                  <td className="p-3 font-mono">
                    <span className="font-bold text-primary">{row.assigned}</span> / {row.maxPeriods} hrs
                  </td>
                  <td className="p-3 font-mono text-navy-700">{row.availablePeriods} slots</td>
                  <td className="p-3 font-mono text-[11px] text-navy-600">{row.distributionLabel}</td>
                  <td className="p-3 text-right">
                    <span
                      className={`px-2 py-0.5 rounded font-mono text-[10px] font-bold ${
                        row.conflicts > 0
                          ? 'bg-rose-100 text-rose-800 border border-rose-200'
                          : 'bg-teal-50 text-teal-800 border border-teal-200'
                      }`}
                    >
                      {row.conflicts === 0 ? '0 Conflicts' : `${row.conflicts} Conflict(s)`}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    );
  }

  if (mode === 'rooms') {
    const classrooms = roomUtilizationRows.filter(r => r.roomType !== 'LABORATORY');
    const labs = roomUtilizationRows.filter(r => r.roomType === 'LABORATORY');

    return (
      <div className="space-y-5">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {[
            { title: 'Classroom Occupancy', list: classrooms },
            { title: 'Laboratory Occupancy', list: labs }
          ].map(group => (
            <div key={group.title} className="p-5 rounded-xl bg-surface border border-warm-300 shadow-subtle space-y-3">
              <div className="flex items-center gap-2 border-b border-warm-200 pb-2.5">
                <Building className="h-4 w-4 text-primary" />
                <h3 className="text-xs font-bold uppercase font-mono tracking-wider text-navy-900">
                  {group.title} ({group.list.length})
                </h3>
              </div>

              {group.list.length === 0 ? (
                <p className="text-xs text-navy-500 italic">No rooms configured in this category.</p>
              ) : (
                <div className="space-y-3">
                  {group.list.map(r => (
                    <div key={r.id} className="space-y-1 text-xs">
                      <div className="flex items-center justify-between">
                        <span className="font-bold text-navy-900">
                          {r.name} <span className="text-navy-500 font-normal">(Cap {r.capacity})</span>
                        </span>
                        <span className="font-mono text-navy-700">
                          {r.occupied}/{totalWeeklyTeachingSlots} slots ({r.utilizationPct}%)
                        </span>
                      </div>
                      <div className="h-2 rounded-full bg-warm-200 overflow-hidden">
                        <div
                          className={`h-full rounded-full ${
                            r.roomType === 'LABORATORY' ? 'bg-amber-600' : 'bg-primary'
                          }`}
                          style={{ width: `${Math.min(100, r.utilizationPct)}%` }}
                        />
                      </div>
                      <div className="text-[10px] font-mono text-navy-500">
                        {r.available} available period slot(s) remaining this week
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>
      </div>
    );
  }

  // Mode: 'report' — Section 9F Conflict & Optimization Report
  const report = version?.validationReport;
  const metrics = version?.solverMetrics;
  const hardConflicts = report ? report.hardConflicts : null;
  const isConfirmedValid = Boolean(report && report.valid && report.hardConflicts === 0);

  return (
    <div className="space-y-5">
      <div
        className={`p-5 rounded-xl border shadow-subtle flex flex-col sm:flex-row sm:items-center justify-between gap-4 ${
          !report
            ? 'bg-warm-50 border-warm-300'
            : isConfirmedValid
              ? 'bg-emerald-50/70 border-emerald-300'
              : 'bg-rose-50 border-rose-300'
        }`}
      >
        <div className="flex items-start gap-3">
          {isConfirmedValid ? (
            <CheckCircle2 className="h-6 w-6 text-emerald-700 shrink-0 mt-0.5" />
          ) : (
            <AlertTriangle className="h-6 w-6 text-amber-700 shrink-0 mt-0.5" />
          )}
          <div>
            <h3 className="text-sm font-bold text-navy-900">
              {!report
                ? 'Validation Not Executed Yet'
                : isConfirmedValid
                  ? 'Independent Validation Passed — 0 Hard Conflicts Confirmed'
                  : `Hard Constraint Violations Detected: ${hardConflicts}`}
            </h3>
            <p className="text-xs text-navy-700 mt-0.5">
              {!report
                ? 'Generate or select a timetable version to inspect independent hard-constraint verification and CP-SAT optimization telemetry.'
                : 'Verified independently by the Express validation engine after OR-Tools CP-SAT execution.'}
            </p>
          </div>
        </div>

        {metrics && (
          <div className="px-3.5 py-2 rounded-lg bg-white border border-warm-300 font-mono text-xs space-y-0.5 shrink-0">
            <div>
              Solver: <strong className="text-navy-900">{metrics.solverStatus}</strong>
            </div>
            <div>
              Time: <strong>{metrics.executionTimeMs} ms</strong> &bull; Obj:{' '}
              <strong>{metrics.objectiveScore ?? 'N/A'}</strong>
            </div>
          </div>
        )}
      </div>

      {/* Validation Breakdown Grid */}
      {report && (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
          {Object.entries(report.validationSummary || {}).map(([key, count]) => (
            <div key={key} className="p-3.5 rounded-xl bg-surface border border-warm-300 shadow-subtle">
              <span className="text-[10px] font-mono uppercase text-navy-500 block">
                {key.replace(/([A-Z])/g, ' $1').trim()}
              </span>
              <span
                className={`text-xl font-bold font-mono mt-1 block ${
                  count === 0 ? 'text-emerald-700' : 'text-rose-700'
                }`}
              >
                {count}
              </span>
            </div>
          ))}
        </div>
      )}

      {/* Soft Penalty Breakdown */}
      {metrics?.softPenaltyBreakdown && Object.keys(metrics.softPenaltyBreakdown).length > 0 && (
        <div className="p-5 rounded-xl bg-surface border border-warm-300 shadow-subtle space-y-3">
          <div className="flex items-center gap-2">
            <Cpu className="h-4 w-4 text-primary" />
            <h4 className="text-xs font-bold uppercase font-mono tracking-wider text-navy-900">
              Soft Constraint Objective Penalties
            </h4>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
            {Object.entries(metrics.softPenaltyBreakdown).map(([k, val]) => (
              <div
                key={k}
                className="p-3 rounded-lg bg-warm-50 border border-warm-200 flex items-center justify-between text-xs"
              >
                <span className="text-navy-700 font-medium">{k.replace(/([A-Z])/g, ' $1').trim()}</span>
                <span className="font-mono font-bold text-navy-900">{val}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Diagnostic / Violation Explanations */}
      {((report?.issues && report.issues.length > 0) || (version?.diagnostics && version.diagnostics.length > 0)) && (
        <div className="p-5 rounded-xl bg-surface border border-rose-200 shadow-subtle space-y-2">
          <div className="flex items-center gap-2 text-rose-800 text-xs font-bold uppercase font-mono">
            <ShieldCheck className="h-4 w-4" />
            <span>Diagnostics &amp; Constraint Explanations</span>
          </div>
          <ul className="list-disc list-inside space-y-1 text-xs text-rose-900">
            {(report?.issues || []).map((issue, idx) => (
              <li key={idx}>
                <strong>[{issue.code}]</strong> {issue.message}
              </li>
            ))}
            {(version?.diagnostics || [])
              .filter(d => !(report?.issues || []).some(i => i.message === d))
              .map((d, idx) => (
                <li key={`diag_${idx}`}>{d}</li>
              ))}
          </ul>
        </div>
      )}
    </div>
  );
};
