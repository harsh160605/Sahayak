import React, { useMemo, useState } from 'react';
import {
  Clock,
  Coffee,
  FlaskConical,
  BookOpen,
  Lock,
  Unlock,
  Star,
  Filter,
  MapPin,
  User,
  Layers
} from 'lucide-react';
import {
  EngineBatch,
  EngineFaculty,
  EngineRoom,
  EngineTimeSlot,
  LockState,
  TimetableEntryRecord
} from '../../lib/timetableApi';
import { DayOfWeek } from '../../types';

interface TimetableGridProps {
  entries: TimetableEntryRecord[];
  timeSlots: EngineTimeSlot[];
  workingDays?: DayOfWeek[];
  divisions: Array<{ id: string; name: string; academicYearCode: string }>;
  batches: EngineBatch[];
  faculty: EngineFaculty[];
  rooms: EngineRoom[];
  canManage: boolean;
  defaultFilterType?: 'division' | 'faculty' | 'room' | 'batch' | 'year';
  defaultFilterValue?: string;
  onChangeEntryLock?: (entryId: string, nextState: LockState) => Promise<void>;
}

const DEFAULT_DAYS: DayOfWeek[] = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

export const TimetableGrid: React.FC<TimetableGridProps> = ({
  entries,
  timeSlots,
  workingDays = DEFAULT_DAYS,
  divisions,
  batches,
  faculty,
  rooms,
  canManage,
  defaultFilterType = 'division',
  defaultFilterValue = 'ALL',
  onChangeEntryLock
}) => {
  const [filterType, setFilterType] = useState<'division' | 'faculty' | 'room' | 'batch' | 'year'>(defaultFilterType);
  const [filterValue, setFilterValue] = useState<string>(defaultFilterValue);
  const [updatingId, setUpdatingId] = useState<string | null>(null);

  const uniqueYears = useMemo(
    () => Array.from(new Set(divisions.map(d => d.academicYearCode).filter(Boolean))),
    [divisions]
  );

  const filterOptions = useMemo(() => {
    switch (filterType) {
      case 'division':
        return divisions.map(d => ({ value: d.id, label: `${d.academicYearCode} · ${d.name}` }));
      case 'faculty':
        return faculty.map(f => ({ value: f.id || f._id || '', label: f.name }));
      case 'room':
        return rooms.map(r => ({ value: r.id || r._id || '', label: `${r.name} (${r.roomType})` }));
      case 'batch':
        return batches.map(b => ({ value: b.id || b._id || '', label: `${b.divisionId} · ${b.name}` }));
      case 'year':
        return uniqueYears.map(y => ({ value: y, label: `Academic Year: ${y}` }));
      default:
        return [];
    }
  }, [filterType, divisions, faculty, rooms, batches, uniqueYears]);

  const filteredEntries = useMemo(() => {
    if (!filterValue || filterValue === 'ALL') return entries;
    return entries.filter(e => {
      if (filterType === 'division') return e.divisionId === filterValue;
      if (filterType === 'faculty') return e.facultyId === filterValue;
      if (filterType === 'room') return e.roomId === filterValue;
      if (filterType === 'batch') return e.batchId === filterValue || e.sessionType === 'THEORY';
      if (filterType === 'year') return e.academicYearCode === filterValue;
      return true;
    });
  }, [entries, filterType, filterValue]);

  const activeDays = useMemo(() => {
    const daysPresent = new Set(entries.map(e => e.day));
    return workingDays.filter(d => daysPresent.has(d) || d !== 'Saturday');
  }, [workingDays, entries]);

  const sortedTimeSlots = useMemo(
    () => [...timeSlots].sort((a, b) => a.slotIndex - b.slotIndex),
    [timeSlots]
  );

  const cycleLockState = async (entry: TimetableEntryRecord) => {
    if (!canManage || !onChangeEntryLock) return;
    const entryId = String(entry._id || entry.id || '');
    if (!entryId) return;
    const order: LockState[] = ['FLEXIBLE', 'LOCKED', 'PREFERRED'];
    const next = order[(order.indexOf(entry.lockState || 'FLEXIBLE') + 1) % order.length];
    setUpdatingId(entryId);
    try {
      await onChangeEntryLock(entryId, next);
    } finally {
      setUpdatingId(null);
    }
  };

  return (
    <div className="space-y-4">
      {/* Multi-axis Viewing Filters */}
      <div className="p-4 rounded-xl bg-surface border border-warm-300 shadow-subtle flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 text-xs font-bold text-navy-800 mr-1">
            <Filter className="h-3.5 w-3.5 text-primary" />
            <span>View By:</span>
          </span>
          {(
            [
              { id: 'division', label: 'Division-wise' },
              { id: 'faculty', label: 'Faculty-wise' },
              { id: 'room', label: 'Room-wise' },
              { id: 'batch', label: 'Batch-wise' },
              { id: 'year', label: 'Year-wise' }
            ] as const
          ).map(tab => (
            <button
              key={tab.id}
              type="button"
              onClick={() => {
                setFilterType(tab.id);
                setFilterValue('ALL');
              }}
              className={`px-2.5 py-1.5 rounded-md text-xs font-semibold transition-colors ${
                filterType === tab.id
                  ? 'bg-navy-900 text-white'
                  : 'bg-warm-100 text-navy-700 hover:bg-warm-200'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2">
          <select
            value={filterValue}
            onChange={e => setFilterValue(e.target.value)}
            className="px-3 py-1.5 rounded-lg border border-warm-300 bg-white text-xs font-semibold text-navy-900 focus:outline-none focus:border-primary min-w-[200px]"
          >
            <option value="ALL">All ({entries.length} sessions)</option>
            {filterOptions.map(opt => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Legend */}
      <div className="flex flex-wrap items-center justify-between gap-3 text-[11px] text-navy-600 px-1">
        <div className="flex flex-wrap items-center gap-3">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-sm bg-teal-600 inline-block" />
            <strong>Theory Lecture</strong> (Full Division)
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-sm bg-amber-600 inline-block" />
            <strong>Practical Session</strong> (Consecutive Batch Lab)
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-sm bg-warm-300 inline-block" />
            Recess / Lunch Break
          </span>
        </div>
        {canManage && onChangeEntryLock && (
          <span className="font-mono text-[10px] text-navy-500">
            Click lock badge on any session to toggle LOCKED / FLEXIBLE / PREFERRED for partial regeneration
          </span>
        )}
      </div>

      {/* Responsive Weekly Timetable Grid */}
      {entries.length === 0 ? (
        <div className="p-10 rounded-xl bg-surface border border-dashed border-warm-300 text-center space-y-2">
          <Clock className="h-8 w-8 text-navy-400 mx-auto" />
          <h3 className="text-sm font-bold text-navy-900">No Timetable Sessions Scheduled Yet</h3>
          <p className="text-xs text-navy-600 max-w-md mx-auto">
            {canManage
              ? 'Use the Timetable Generation Wizard to generate a conflict-free CP-SAT schedule for a year or the entire department.'
              : 'Your HOD has not published the official timetable for this semester yet.'}
          </p>
        </div>
      ) : (
        <div className="bg-surface rounded-xl border border-warm-300 shadow-subtle overflow-x-auto touch-scroll">
          <table className="w-full border-collapse text-left text-xs min-w-[880px]">
            <thead>
              <tr className="bg-warm-100 border-b border-warm-300 text-navy-700 font-mono text-[11px] uppercase">
                <th className="p-3 border-r border-warm-300 w-36">Period / Time</th>
                {activeDays.map(day => (
                  <th key={day} className="p-3 border-r border-warm-200 last:border-r-0 min-w-[140px]">
                    {day}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-warm-200">
              {sortedTimeSlots.map(slot => {
                if (slot.isBreak || slot.isLunchBreak || slot.isNonTeaching) {
                  return (
                    <tr key={slot.slotIndex} className="bg-warm-100/70">
                      <td className="p-2.5 border-r border-warm-300 font-mono text-[11px] font-semibold text-navy-600">
                        <div className="flex items-center gap-1.5">
                          <Coffee className="h-3.5 w-3.5 text-amber-700 shrink-0" />
                          <span>{slot.label}</span>
                        </div>
                      </td>
                      <td
                        colSpan={activeDays.length}
                        className="p-2 text-center font-mono text-[11px] uppercase tracking-wider text-navy-500"
                      >
                        {slot.isLunchBreak ? 'Lunch Break (Non-Teaching — Practicals Prohibited)' : 'Recess / Break'}
                      </td>
                    </tr>
                  );
                }

                return (
                  <tr key={slot.slotIndex} className="align-top hover:bg-warm-50/40">
                    <td className="p-3 border-r border-warm-300 font-mono text-[11px] bg-warm-50/60">
                      <div className="font-bold text-navy-900">P{slot.slotIndex + 1}</div>
                      <div className="text-navy-500">
                        {slot.startTime}–{slot.endTime}
                      </div>
                    </td>
                    {activeDays.map(day => {
                      const startingHere = filteredEntries.filter(
                        e => e.day === day && e.startSlot === slot.slotIndex
                      );
                      const continuingHere = filteredEntries.filter(
                        e =>
                          e.day === day &&
                          e.startSlot < slot.slotIndex &&
                          e.startSlot + (e.durationSlots || 1) > slot.slotIndex
                      );

                      return (
                        <td
                          key={day}
                          className="p-2 border-r border-warm-200 last:border-r-0 space-y-1.5 align-top"
                        >
                          {continuingHere.map(cont => (
                            <div
                              key={`cont_${cont._id || cont.sessionId}`}
                              className="px-2 py-1 rounded border border-dashed border-amber-300 bg-amber-50/40 text-[10px] font-mono text-amber-900"
                            >
                              ↳ Cont: {cont.subjectCode || cont.subjectId}{' '}
                              {cont.batchName ? `(${cont.batchName})` : ''}
                            </div>
                          ))}

                          {startingHere.map(entry => {
                            const isPrac = entry.sessionType === 'PRACTICAL';
                            const entryId = String(entry._id || entry.id || entry.sessionId || '');
                            const lock = entry.lockState || 'FLEXIBLE';
                            return (
                              <div
                                key={entryId}
                                className={`p-2 rounded-lg border text-[11px] space-y-1 shadow-xs ${
                                  isPrac
                                    ? 'bg-amber-50/80 border-amber-300 text-amber-950'
                                    : 'bg-teal-50/70 border-teal-200 text-navy-900'
                                }`}
                              >
                                <div className="flex items-start justify-between gap-1">
                                  <div className="flex items-center gap-1 font-bold">
                                    {isPrac ? (
                                      <FlaskConical className="h-3 w-3 text-amber-700 shrink-0" />
                                    ) : (
                                      <BookOpen className="h-3 w-3 text-primary shrink-0" />
                                    )}
                                    <span className="font-mono">{entry.subjectCode || entry.subjectId}</span>
                                    {entry.durationSlots > 1 && (
                                      <span className="text-[9px] font-mono px-1 rounded bg-white/80 border border-amber-200">
                                        {entry.durationSlots}h
                                      </span>
                                    )}
                                  </div>

                                  {canManage && onChangeEntryLock && (
                                    <button
                                      type="button"
                                      disabled={updatingId === entryId}
                                      onClick={() => cycleLockState(entry)}
                                      title={`Lock state: ${lock}. Click to cycle LOCKED / FLEXIBLE / PREFERRED`}
                                      className={`px-1 py-0.5 rounded text-[9px] font-mono font-bold inline-flex items-center gap-0.5 border ${
                                        lock === 'LOCKED'
                                          ? 'bg-navy-900 text-white border-navy-900'
                                          : lock === 'PREFERRED'
                                            ? 'bg-purple-100 text-purple-800 border-purple-300'
                                            : 'bg-white text-navy-600 border-warm-300 hover:bg-warm-100'
                                      }`}
                                    >
                                      {lock === 'LOCKED' ? (
                                        <Lock className="h-2.5 w-2.5" />
                                      ) : lock === 'PREFERRED' ? (
                                        <Star className="h-2.5 w-2.5" />
                                      ) : (
                                        <Unlock className="h-2.5 w-2.5" />
                                      )}
                                      <span>{lock === 'LOCKED' ? 'LOCK' : lock === 'PREFERRED' ? 'PREF' : 'FLEX'}</span>
                                    </button>
                                  )}
                                </div>

                                <div className="flex flex-wrap items-center gap-1 text-[10px] font-mono">
                                  <span className="inline-flex items-center gap-0.5 px-1.5 py-0.2 rounded bg-white/80 border border-warm-300 text-navy-800 font-semibold">
                                    <Layers className="h-2.5 w-2.5 text-navy-500" />
                                    {entry.divisionName || entry.divisionId}
                                    {entry.batchName ? ` · ${entry.batchName}` : ''}
                                  </span>
                                </div>

                                <div className="text-[10px] text-navy-700 flex items-center gap-1 truncate">
                                  <User className="h-2.5 w-2.5 shrink-0 text-navy-500" />
                                  <span className="truncate">{entry.facultyName || entry.facultyId}</span>
                                </div>

                                <div className="text-[10px] font-mono text-navy-600 flex items-center gap-1 truncate">
                                  <MapPin className="h-2.5 w-2.5 shrink-0 text-navy-500" />
                                  <span className="truncate">{entry.roomName || entry.roomId}</span>
                                </div>
                              </div>
                            );
                          })}
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};
