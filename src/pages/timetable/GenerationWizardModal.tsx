import React, { useEffect, useState } from 'react';
import {
  X,
  ArrowRight,
  ArrowLeft,
  Cpu,
  CheckCircle2,
  AlertTriangle,
  Sparkles,
  Plus,
  RefreshCw,
  Building,
  Users,
  BookOpen,
  Clock
} from 'lucide-react';
import {
  EngineBatch,
  EngineFaculty,
  EngineRoom,
  EngineSubjectRequirement,
  EngineTimeSlot,
  GenerationMode,
  SoftWeightsConfig,
  SolverSettingsConfig,
  TimetableJobRecord,
  ValidationReportData,
  timetableApi
} from '../../lib/timetableApi';
import { DayOfWeek, UserProfile } from '../../types';

interface GenerationWizardModalProps {
  isOpen: boolean;
  onClose: () => void;
  currentUser: UserProfile | null;
  departmentId: string;
  departmentName: string;
  semesterId: string;
  academicYearId: string;
  divisions: Array<{ id: string; name: string; academicYearCode: string; studentCount: number }>;
  batches: EngineBatch[];
  subjects: Array<{ id: string; code: string; name: string }>;
  requirements: EngineSubjectRequirement[];
  faculty: EngineFaculty[];
  rooms: EngineRoom[];
  timeSlots: EngineTimeSlot[];
  facultyAvailability: any[];
  softWeights: SoftWeightsConfig;
  solverSettings: SolverSettingsConfig;
  onConfigUpdated: () => Promise<void>;
  onGenerationCompleted: (versionId: string) => Promise<void>;
}

const ALL_DAYS: DayOfWeek[] = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

export const GenerationWizardModal: React.FC<GenerationWizardModalProps> = ({
  isOpen,
  onClose,
  currentUser,
  departmentId,
  departmentName,
  semesterId,
  academicYearId,
  divisions,
  batches,
  subjects,
  requirements,
  faculty,
  rooms,
  timeSlots,
  facultyAvailability,
  softWeights: initialSoftWeights,
  solverSettings: initialSolverSettings,
  onConfigUpdated,
  onGenerationCompleted
}) => {
  const [step, setStep] = useState<number>(1);
  const [generationMode, setGenerationMode] = useState<GenerationMode>('DEPARTMENT_WIDE');
  const [selectedYear, setSelectedYear] = useState<string>('SE');
  const [workingDays, setWorkingDays] = useState<DayOfWeek[]>(['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday']);

  // Batch Quick Add
  const [newBatchDivId, setNewBatchDivId] = useState<string>(divisions[0]?.id || '');
  const [newBatchName, setNewBatchName] = useState<string>('Batch C');
  const [newBatchSize, setNewBatchSize] = useState<number>(20);

  // Room Quick Add
  const [newRoomName, setNewRoomName] = useState('');
  const [newRoomType, setNewRoomType] = useState<'CLASSROOM' | 'LABORATORY'>('LABORATORY');
  const [newRoomCap, setNewRoomCap] = useState(25);

  // Faculty availability editor state
  const [selectedFacId, setSelectedFacId] = useState<string>(faculty[0]?.id || faculty[0]?._id || '');

  // Soft weights & solver settings
  const [softWeights, setSoftWeights] = useState<SoftWeightsConfig>(initialSoftWeights);
  const [solverSettings, setSolverSettings] = useState<SolverSettingsConfig>(initialSolverSettings);

  // Validation & Async Job state
  const [validating, setValidating] = useState(false);
  const [preValidation, setPreValidation] = useState<ValidationReportData | null>(null);
  const [activeJob, setActiveJob] = useState<TimetableJobRecord | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!newBatchDivId && divisions.length > 0) setNewBatchDivId(divisions[0].id);
  }, [divisions, newBatchDivId]);

  useEffect(() => {
    if (!selectedFacId && faculty.length > 0) {
      setSelectedFacId(faculty[0].id || faculty[0]._id || '');
    }
  }, [faculty, selectedFacId]);

  if (!isOpen) return null;

  const scopedDivisions =
    generationMode === 'YEAR_WISE'
      ? divisions.filter(d => d.academicYearCode.toUpperCase() === selectedYear.toUpperCase())
      : divisions;
  const scopedDivIds = new Set(scopedDivisions.map(d => d.id));
  const scopedRequirements = requirements.filter(r => scopedDivIds.has(r.divisionId));

  const runPreSolveValidation = async () => {
    setValidating(true);
    setErrorMsg(null);
    try {
      await timetableApi.saveConstraints(currentUser, {
        departmentId,
        semesterId,
        softWeights,
        solverSettings
      });
      const report = await timetableApi.validateInputs(currentUser, {
        departmentId,
        academicYearId,
        semesterId,
        generationMode,
        selectedYear: generationMode === 'YEAR_WISE' ? selectedYear : null,
        softWeights,
        solverSettings
      });
      setPreValidation(report);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to validate inputs with Python CP-SAT engine.');
    } finally {
      setValidating(false);
    }
  };

  const handleLaunchGeneration = async () => {
    setErrorMsg(null);
    try {
      await timetableApi.saveConstraints(currentUser, {
        departmentId,
        semesterId,
        softWeights,
        solverSettings
      });
      const { jobId } = await timetableApi.startGeneration(currentUser, {
        departmentId,
        academicYearId,
        semesterId,
        generationMode,
        selectedYear: generationMode === 'YEAR_WISE' ? selectedYear : null,
        workingDays,
        softWeights,
        solverSettings
      });

      setActiveJob({ _id: jobId, status: 'QUEUED', progress: 10 });

      const pollInterval = setInterval(async () => {
        try {
          const job = await timetableApi.getJobStatus(currentUser, jobId);
          setActiveJob(job);
          if (job.status === 'COMPLETED' || job.status === 'INFEASIBLE' || job.status === 'FAILED') {
            clearInterval(pollInterval);
            if (job.resultVersionId) {
              await onGenerationCompleted(job.resultVersionId);
            }
          }
        } catch (pollErr: any) {
          clearInterval(pollInterval);
          setErrorMsg(pollErr?.message || 'Polling failed.');
        }
      }, 500);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to start CP-SAT timetable generation job.');
    }
  };

  const handleUpdateRequirementField = async (
    req: EngineSubjectRequirement,
    patch: Partial<EngineSubjectRequirement>
  ) => {
    await timetableApi.saveRequirement(currentUser, { ...req, ...patch });
    await onConfigUpdated();
  };

  const handleToggleFacAvailability = async (day: DayOfWeek, slotIndex: number) => {
    if (!selectedFacId) return;
    const existing = facultyAvailability.find(
      a => a.facultyId === selectedFacId && a.day === day && a.slotIndex === slotIndex
    );
    const isCurrentlyAvail = existing ? existing.available !== false : true;
    const isCurrentlyPref = Boolean(existing?.preferred);

    // Cycle: Available -> Unavailable -> Preferred -> Available
    let nextAvail = true;
    let nextPref = false;
    if (isCurrentlyAvail && !isCurrentlyPref) {
      nextAvail = false;
      nextPref = false;
    } else if (!isCurrentlyAvail) {
      nextAvail = true;
      nextPref = true;
    }

    await timetableApi.saveFacultyAvailability(currentUser, {
      departmentId,
      semesterId,
      facultyId: selectedFacId,
      updates: [{ day, slotIndex, available: nextAvail, preferred: nextPref }]
    });
    await onConfigUpdated();
  };

  const handleAddBatch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newBatchDivId || !newBatchName.trim()) return;
    await timetableApi.saveBatch(currentUser, {
      departmentId,
      divisionId: newBatchDivId,
      name: newBatchName.trim(),
      studentCount: Number(newBatchSize) || 20
    });
    await onConfigUpdated();
  };

  const handleAddRoom = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newRoomName.trim()) return;
    await timetableApi.saveRoom(currentUser, {
      departmentId,
      name: newRoomName.trim(),
      code: newRoomName.trim().toUpperCase(),
      roomType: newRoomType,
      capacity: Number(newRoomCap) || (newRoomType === 'LABORATORY' ? 25 : 70)
    });
    setNewRoomName('');
    await onConfigUpdated();
  };

  const teachingSlots = timeSlots.filter(ts => !ts.isBreak && !ts.isLunchBreak && !ts.isNonTeaching);

  return (
    <div className="fixed inset-0 z-50 bg-navy-900/65 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5 overflow-y-auto">
      <div className="bg-surface rounded-2xl border border-warm-300 shadow-elevated w-full max-w-5xl max-h-[92vh] flex flex-col overflow-hidden">
        {/* Modal Header */}
        <div className="px-6 py-4 bg-navy-900 text-white flex items-center justify-between shrink-0">
          <div>
            <div className="flex items-center gap-2 text-[11px] font-mono uppercase tracking-wider text-teal-300">
              <Cpu className="h-3.5 w-3.5" />
              <span>OR-Tools CP-SAT Timetable Generation Wizard &bull; Step {step} of 7</span>
            </div>
            <h2 className="text-lg font-bold mt-0.5">{departmentName}</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg hover:bg-white/10 text-warm-200"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* 7-Step Progress Strip */}
        <div className="px-6 py-2.5 bg-warm-100 border-b border-warm-300 flex items-center gap-2 overflow-x-auto text-[11px] font-mono shrink-0">
          {[
            '1. Mode',
            '2. Year & Sem',
            '3. Divisions & Batches',
            '4. Subject Req.',
            '5. Faculty & Avail.',
            '6. Rooms & Periods',
            '7. Optimize & Solve'
          ].map((label, idx) => {
            const num = idx + 1;
            return (
              <button
                key={label}
                type="button"
                onClick={() => setStep(num)}
                className={`px-2.5 py-1 rounded-md whitespace-nowrap font-semibold transition-colors ${
                  step === num
                    ? 'bg-primary text-white'
                    : step > num
                      ? 'bg-teal-50 text-teal-800 border border-teal-200'
                      : 'text-navy-500 hover:bg-warm-200'
                }`}
              >
                {label}
              </button>
            );
          })}
        </div>

        {/* Step Body */}
        <div className="p-6 overflow-y-auto space-y-5 flex-1">
          {errorMsg && (
            <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-800 flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          {/* STEP 1: GENERATION MODE */}
          {step === 1 && (
            <div className="space-y-4">
              <h3 className="text-base font-bold text-navy-900">Select CP-SAT Optimization Scope</h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <button
                  type="button"
                  onClick={() => setGenerationMode('DEPARTMENT_WIDE')}
                  className={`p-5 rounded-xl border-2 text-left space-y-2 transition-all ${
                    generationMode === 'DEPARTMENT_WIDE'
                      ? 'border-primary bg-teal-50/60 shadow-subtle'
                      : 'border-warm-300 bg-white hover:border-navy-300'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-mono uppercase font-bold text-primary">Mode B</span>
                    <Sparkles className="h-4 w-4 text-primary" />
                  </div>
                  <div className="text-sm font-bold text-navy-900">Complete Department Timetable</div>
                  <p className="text-xs text-navy-600">
                    Solves FE, SE, TE, BE divisions and all practical batches together in one coordinated optimization problem, eliminating cross-year faculty and lab collisions.
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => setGenerationMode('YEAR_WISE')}
                  className={`p-5 rounded-xl border-2 text-left space-y-2 transition-all ${
                    generationMode === 'YEAR_WISE'
                      ? 'border-primary bg-teal-50/60 shadow-subtle'
                      : 'border-warm-300 bg-white hover:border-navy-300'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-mono uppercase font-bold text-amber-800">Mode A</span>
                    <Clock className="h-4 w-4 text-amber-700" />
                  </div>
                  <div className="text-sm font-bold text-navy-900">Individual Year Timetable</div>
                  <p className="text-xs text-navy-600">
                    Generates timetables for all divisions of one chosen year (FE / SE / TE / BE) while automatically treating other published years as locked faculty &amp; room reservations.
                  </p>
                </button>
              </div>
            </div>
          )}

          {/* STEP 2: ACADEMIC YEAR, SEMESTER & WORKING DAYS */}
          {step === 2 && (
            <div className="space-y-4">
              <h3 className="text-base font-bold text-navy-900">Academic Year, Semester &amp; Working Days</h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {generationMode === 'YEAR_WISE' && (
                  <div>
                    <label className="block text-xs font-semibold text-navy-700 mb-1">
                      Target Year (All divisions of this year scheduled together)
                    </label>
                    <select
                      value={selectedYear}
                      onChange={e => setSelectedYear(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border border-warm-300 text-xs font-semibold bg-white text-navy-900"
                    >
                      <option value="FE">FE (First Year)</option>
                      <option value="SE">SE (Second Year)</option>
                      <option value="TE">TE (Third Year)</option>
                      <option value="BE">BE (Fourth Year)</option>
                    </select>
                  </div>
                )}
                <div>
                  <label className="block text-xs font-semibold text-navy-700 mb-1">Academic Year / Semester Scope</label>
                  <div className="px-3 py-2 rounded-lg border border-warm-200 bg-warm-50 text-xs font-mono font-bold text-navy-900">
                    {academicYearId} &bull; {semesterId}
                  </div>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-navy-700 mb-2">Configured Working Days</label>
                <div className="flex flex-wrap gap-2">
                  {ALL_DAYS.map(day => {
                    const active = workingDays.includes(day);
                    return (
                      <button
                        key={day}
                        type="button"
                        onClick={() =>
                          setWorkingDays(prev =>
                            prev.includes(day) ? prev.filter(d => d !== day) : [...prev, day]
                          )
                        }
                        className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
                          active
                            ? 'bg-navy-900 text-white border-navy-900'
                            : 'bg-white text-navy-600 border-warm-300'
                        }`}
                      >
                        {day}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          )}

          {/* STEP 3: DIVISIONS & PRACTICAL BATCHES */}
          {step === 3 && (
            <div className="space-y-4">
              <h3 className="text-base font-bold text-navy-900">
                Divisions ({scopedDivisions.length}) &amp; Fixed Practical Batches ({batches.length})
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {scopedDivisions.map(div => {
                  const divBatches = batches.filter(b => b.divisionId === div.id);
                  return (
                    <div key={div.id} className="p-3.5 rounded-xl border border-warm-300 bg-warm-50/50 space-y-2 text-xs">
                      <div className="flex items-center justify-between">
                        <span className="font-bold text-navy-900">
                          {div.academicYearCode} &bull; {div.name}
                        </span>
                        <span className="font-mono text-[11px] text-navy-600">
                          {div.studentCount} Students
                        </span>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {divBatches.length === 0 ? (
                          <span className="text-[11px] text-amber-700 italic">No practical batches configured</span>
                        ) : (
                          divBatches.map(b => (
                            <span
                              key={b.id || b._id}
                              className="px-2 py-0.5 rounded bg-white border border-warm-300 font-mono text-[10px] font-semibold text-navy-800"
                            >
                              {b.name} ({b.studentCount})
                            </span>
                          ))
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              <form onSubmit={handleAddBatch} className="p-3.5 rounded-xl bg-warm-50 border border-warm-200 grid grid-cols-1 sm:grid-cols-4 gap-2.5 items-end text-xs">
                <div>
                  <label className="block text-[11px] font-semibold text-navy-700 mb-1">Division</label>
                  <select
                    value={newBatchDivId}
                    onChange={e => setNewBatchDivId(e.target.value)}
                    className="w-full px-2.5 py-2 rounded-md border border-warm-300 bg-white"
                  >
                    {scopedDivisions.map(d => (
                      <option key={d.id} value={d.id}>
                        {d.academicYearCode} · {d.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-navy-700 mb-1">Batch Name</label>
                  <input
                    type="text"
                    value={newBatchName}
                    onChange={e => setNewBatchName(e.target.value)}
                    placeholder="Batch C"
                    className="w-full px-2.5 py-2 rounded-md border border-warm-300 bg-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-navy-700 mb-1">Batch Size</label>
                  <input
                    type="number"
                    min={5}
                    max={60}
                    value={newBatchSize}
                    onChange={e => setNewBatchSize(Number(e.target.value))}
                    className="w-full px-2.5 py-2 rounded-md border border-warm-300 bg-white font-mono"
                  />
                </div>
                <button
                  type="submit"
                  className="px-3 py-2 rounded-md bg-navy-900 hover:bg-navy-800 text-white font-semibold inline-flex items-center justify-center gap-1"
                >
                  <Plus className="h-3.5 w-3.5 text-primary" />
                  <span>Add Practical Batch</span>
                </button>
              </form>
            </div>
          )}

          {/* STEP 4: SUBJECT REQUIREMENTS & AUTO VS PREASSIGNED FACULTY */}
          {step === 4 && (
            <div className="space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <h3 className="text-base font-bold text-navy-900 flex items-center gap-2">
                  <BookOpen className="h-4 w-4 text-primary" />
                  <span>Subject Weekly Requirements ({scopedRequirements.length})</span>
                </h3>
                <label className="inline-flex items-center gap-2 text-xs font-semibold text-navy-800 bg-teal-50 px-3 py-1.5 rounded-lg border border-teal-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={solverSettings.autoAllocateFaculty}
                    onChange={e => setSolverSettings(s => ({ ...s, autoAllocateFaculty: e.target.checked }))}
                  />
                  <span>Auto-Allocate Eligible Faculty via CP-SAT</span>
                </label>
              </div>

              <div className="overflow-x-auto border border-warm-300 rounded-xl">
                <table className="w-full text-left text-xs min-w-[700px]">
                  <thead className="bg-warm-100 border-b border-warm-300 font-mono text-[10px] uppercase text-navy-700">
                    <tr>
                      <th className="p-2.5">Division</th>
                      <th className="p-2.5">Subject</th>
                      <th className="p-2.5">Theory / Wk</th>
                      <th className="p-2.5">Practical / Wk</th>
                      <th className="p-2.5">Lab Block (Slots)</th>
                      <th className="p-2.5">Theory Faculty (Optional Preassign)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-warm-200">
                    {scopedRequirements.map(req => {
                      const div = divisions.find(d => d.id === req.divisionId);
                      const subj = subjects.find(s => s.id === req.subjectId);
                      return (
                        <tr key={`${req.divisionId}_${req.subjectId}`} className="hover:bg-warm-50">
                          <td className="p-2.5 font-mono font-bold text-navy-800">
                            {div?.academicYearCode} · {div?.name || req.divisionId}
                          </td>
                          <td className="p-2.5 font-semibold text-navy-900">
                            {req.subjectCode || subj?.code} — {req.subjectName || subj?.name}
                          </td>
                          <td className="p-2.5">
                            <input
                              type="number"
                              min={0}
                              max={8}
                              value={req.theorySessionsPerWeek}
                              onChange={e =>
                                handleUpdateRequirementField(req, {
                                  theorySessionsPerWeek: Number(e.target.value)
                                })
                              }
                              className="w-14 px-2 py-1 border border-warm-300 rounded font-mono bg-white"
                            />
                          </td>
                          <td className="p-2.5">
                            <input
                              type="number"
                              min={0}
                              max={4}
                              value={req.practicalSessionsPerWeek}
                              onChange={e =>
                                handleUpdateRequirementField(req, {
                                  practicalSessionsPerWeek: Number(e.target.value)
                                })
                              }
                              className="w-14 px-2 py-1 border border-warm-300 rounded font-mono bg-white"
                            />
                          </td>
                          <td className="p-2.5">
                            <select
                              value={req.practicalDurationSlots}
                              onChange={e =>
                                handleUpdateRequirementField(req, {
                                  practicalDurationSlots: Number(e.target.value)
                                })
                              }
                              className="px-2 py-1 border border-warm-300 rounded font-mono bg-white"
                            >
                              <option value={1}>1 Slot</option>
                              <option value={2}>2 Consecutive</option>
                              <option value={3}>3 Consecutive</option>
                            </select>
                          </td>
                          <td className="p-2.5">
                            <select
                              value={req.preassignedTheoryFacultyId || ''}
                              onChange={e =>
                                handleUpdateRequirementField(req, {
                                  preassignedTheoryFacultyId: e.target.value || null
                                })
                              }
                              className="px-2 py-1 border border-warm-300 rounded bg-white text-xs"
                            >
                              <option value="">Auto-Pick Eligible ({req.eligibleFacultyIds.length})</option>
                              {faculty.map(f => {
                                const fid = f.id || f._id || '';
                                return (
                                  <option key={fid} value={fid}>
                                    {f.name}
                                  </option>
                                );
                              })}
                            </select>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* STEP 5: FACULTY WORKLOAD & AVAILABILITY MATRIX */}
          {step === 5 && (
            <div className="space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <h3 className="text-base font-bold text-navy-900 flex items-center gap-2">
                  <Users className="h-4 w-4 text-primary" />
                  <span>Faculty Availability &amp; Preferences Matrix</span>
                </h3>
                <select
                  value={selectedFacId}
                  onChange={e => setSelectedFacId(e.target.value)}
                  className="px-3 py-1.5 rounded-lg border border-warm-300 bg-white text-xs font-semibold text-navy-900"
                >
                  {faculty.map(f => (
                    <option key={f.id || f._id} value={f.id || f._id}>
                      {f.name} (Max {f.maxWeeklyPeriods} hrs/wk)
                    </option>
                  ))}
                </select>
              </div>

              <p className="text-xs text-navy-600">
                Click any cell to cycle: <strong>Available</strong> &rarr;{' '}
                <strong className="text-rose-700">Unavailable (Hard Block)</strong> &rarr;{' '}
                <strong className="text-teal-700">Preferred Slot (Soft Bonus)</strong>.
              </p>

              <div className="overflow-x-auto border border-warm-300 rounded-xl">
                <table className="w-full text-center text-xs min-w-[600px]">
                  <thead className="bg-warm-100 border-b border-warm-300 font-mono text-[10px] uppercase">
                    <tr>
                      <th className="p-2 text-left">Period</th>
                      {workingDays.map(d => (
                        <th key={d} className="p-2">
                          {d.slice(0, 3)}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-warm-200">
                    {teachingSlots.map(slot => (
                      <tr key={slot.slotIndex}>
                        <td className="p-2 text-left font-mono text-[11px] bg-warm-50 font-semibold">
                          P{slot.slotIndex + 1} ({slot.startTime})
                        </td>
                        {workingDays.map(day => {
                          const row = facultyAvailability.find(
                            a => a.facultyId === selectedFacId && a.day === day && a.slotIndex === slot.slotIndex
                          );
                          const isAvail = row ? row.available !== false : true;
                          const isPref = Boolean(row?.preferred);
                          return (
                            <td key={day} className="p-1.5">
                              <button
                                type="button"
                                onClick={() => handleToggleFacAvailability(day, slot.slotIndex)}
                                className={`w-full py-1.5 rounded font-mono text-[10px] font-bold border transition-colors ${
                                  !isAvail
                                    ? 'bg-rose-100 text-rose-800 border-rose-300'
                                    : isPref
                                      ? 'bg-teal-100 text-teal-900 border-teal-300'
                                      : 'bg-white text-navy-600 border-warm-200 hover:bg-warm-100'
                                }`}
                              >
                                {!isAvail ? 'UNAVAIL' : isPref ? 'PREFER' : 'OPEN'}
                              </button>
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* STEP 6: CLASSROOMS, LABS & BREAK SLOTS */}
          {step === 6 && (
            <div className="space-y-4">
              <h3 className="text-base font-bold text-navy-900 flex items-center gap-2">
                <Building className="h-4 w-4 text-primary" />
                <span>Classrooms, Laboratories ({rooms.length}) &amp; Fixed College Hours</span>
              </h3>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="p-4 rounded-xl border border-warm-300 bg-white space-y-2.5 text-xs">
                  <div className="font-bold text-navy-900">Configured Rooms &amp; Labs</div>
                  <div className="max-h-48 overflow-y-auto space-y-1.5 pr-1">
                    {rooms.map(r => (
                      <div
                        key={r.id || r._id}
                        className="px-2.5 py-1.5 rounded bg-warm-50 border border-warm-200 flex items-center justify-between"
                      >
                        <span className="font-semibold text-navy-900">{r.name}</span>
                        <span className="font-mono text-[10px] text-navy-600">
                          {r.roomType} · Cap {r.capacity}
                        </span>
                      </div>
                    ))}
                  </div>
                  <form onSubmit={handleAddRoom} className="pt-2 border-t border-warm-200 grid grid-cols-3 gap-2">
                    <input
                      type="text"
                      placeholder="Lab 4 / Hall 305"
                      value={newRoomName}
                      onChange={e => setNewRoomName(e.target.value)}
                      className="px-2 py-1.5 border border-warm-300 rounded text-xs"
                    />
                    <select
                      value={newRoomType}
                      onChange={e => setNewRoomType(e.target.value as any)}
                      className="px-2 py-1.5 border border-warm-300 rounded text-xs bg-white"
                    >
                      <option value="CLASSROOM">Classroom</option>
                      <option value="LABORATORY">Laboratory</option>
                    </select>
                    <div className="flex gap-1">
                      <input
                        type="number"
                        value={newRoomCap}
                        onChange={e => setNewRoomCap(Number(e.target.value))}
                        className="w-14 px-2 py-1.5 border border-warm-300 rounded text-xs font-mono"
                      />
                      <button type="submit" className="px-2.5 py-1.5 rounded bg-navy-900 text-white font-semibold">
                        Add
                      </button>
                    </div>
                  </form>
                </div>

                <div className="p-4 rounded-xl border border-warm-300 bg-white space-y-2 text-xs">
                  <div className="font-bold text-navy-900">Teaching Periods &amp; Break Boundaries</div>
                  <div className="max-h-56 overflow-y-auto space-y-1.5">
                    {timeSlots.map(ts => (
                      <div
                        key={ts.slotIndex}
                        className={`px-2.5 py-1.5 rounded border flex items-center justify-between font-mono text-[11px] ${
                          ts.isBreak || ts.isLunchBreak || ts.isNonTeaching
                            ? 'bg-amber-50 border-amber-200 text-amber-900'
                            : 'bg-warm-50 border-warm-200 text-navy-800'
                        }`}
                      >
                        <span>{ts.label}</span>
                        <span>{ts.isLunchBreak ? 'LUNCH BREAK' : ts.isBreak ? 'RECESS' : 'TEACHING'}</span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* STEP 7: SOFT WEIGHTS, PRE-VALIDATION & GENERATE */}
          {step === 7 && (
            <div className="space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <h3 className="text-base font-bold text-navy-900">
                  Soft Constraint Weights &amp; Pre-Solve Validation
                </h3>
                <button
                  type="button"
                  onClick={runPreSolveValidation}
                  disabled={validating}
                  className="px-3 py-1.5 rounded-lg border border-warm-300 bg-warm-50 hover:bg-warm-100 text-xs font-semibold text-navy-800 inline-flex items-center gap-1.5"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${validating ? 'animate-spin' : ''}`} />
                  <span>{validating ? 'Validating Inputs...' : 'Run Pre-Solve Check'}</span>
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
                {(
                  [
                    ['minimizeStudentGaps', 'Minimize Student Free Gaps'],
                    ['minimizeFacultyGaps', 'Minimize Faculty Free Gaps'],
                    ['balanceFacultyWorkload', 'Balance Faculty Workload'],
                    ['spreadSubjectAcrossDays', 'Spread Subject Across Days'],
                    ['spreadPracticalsAcrossWeek', 'Spread Practicals Across Week'],
                    ['respectFacultyPreferences', 'Faculty Preferred Slots'],
                    ['avoidExcessiveConsecutiveLectures', 'Avoid Excessive Consecutive'],
                    ['preferDesignatedRooms', 'Prefer Designated Rooms/Labs']
                  ] as Array<[keyof SoftWeightsConfig, string]>
                ).map(([key, label]) => (
                  <div key={key} className="p-3 rounded-lg bg-warm-50 border border-warm-200 space-y-1">
                    <div className="flex justify-between font-semibold text-navy-800">
                      <span>{label}</span>
                      <span className="font-mono text-primary">{softWeights[key]}</span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={40}
                      value={softWeights[key]}
                      onChange={e =>
                        setSoftWeights(prev => ({ ...prev, [key]: Number(e.target.value) }))
                      }
                      className="w-full accent-primary"
                    />
                  </div>
                ))}
              </div>

              {preValidation && (
                <div
                  className={`p-4 rounded-xl border text-xs space-y-1.5 ${
                    preValidation.valid
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                      : 'bg-rose-50 border-rose-200 text-rose-900'
                  }`}
                >
                  <div className="font-bold flex items-center gap-1.5">
                    {preValidation.valid ? (
                      <>
                        <CheckCircle2 className="h-4 w-4 text-emerald-700" />
                        <span>Pre-Solve Input Validation Passed — Ready for CP-SAT Optimization</span>
                      </>
                    ) : (
                      <>
                        <AlertTriangle className="h-4 w-4 text-rose-700" />
                        <span>Input Validation Found {preValidation.hardConflicts} Blocking Issue(s)</span>
                      </>
                    )}
                  </div>
                  {!preValidation.valid && (
                    <ul className="list-disc list-inside space-y-0.5 text-[11px]">
                      {preValidation.issues.map((i, idx) => (
                        <li key={idx}>{i.message}</li>
                      ))}
                    </ul>
                  )}
                </div>
              )}

              {activeJob && (
                <div className="p-4 rounded-xl bg-navy-900 text-white space-y-2 text-xs">
                  <div className="flex items-center justify-between font-mono">
                    <span>CP-SAT Async Job Status: {activeJob.status}</span>
                    <span>{activeJob.progress}%</span>
                  </div>
                  <div className="h-2 rounded-full bg-white/20 overflow-hidden">
                    <div
                      className="h-full bg-teal-400 transition-all duration-300"
                      style={{ width: `${activeJob.progress}%` }}
                    />
                  </div>
                  {activeJob.status === 'INFEASIBLE' && (
                    <p className="text-rose-300 text-[11px]">
                      Solver reported INFEASIBLE. Opening diagnostics on the report tab.
                    </p>
                  )}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer Navigation */}
        <div className="px-6 py-4 bg-warm-50 border-t border-warm-300 flex items-center justify-between shrink-0">
          <button
            type="button"
            disabled={step === 1}
            onClick={() => setStep(s => Math.max(1, s - 1))}
            className="px-4 py-2 rounded-lg border border-warm-300 text-xs font-semibold text-navy-700 hover:bg-warm-100 disabled:opacity-40 inline-flex items-center gap-1.5"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>Previous</span>
          </button>

          {step < 7 ? (
            <button
              type="button"
              onClick={() => {
                const next = Math.min(7, step + 1);
                setStep(next);
                if (next === 7) runPreSolveValidation();
              }}
              className="px-4 py-2 rounded-lg bg-navy-900 hover:bg-navy-800 text-white text-xs font-semibold inline-flex items-center gap-1.5"
            >
              <span>Next Step</span>
              <ArrowRight className="h-3.5 w-3.5 text-primary" />
            </button>
          ) : (
            <button
              type="button"
              disabled={Boolean(activeJob && !['COMPLETED', 'INFEASIBLE', 'FAILED'].includes(activeJob.status))}
              onClick={handleLaunchGeneration}
              className="px-5 py-2.5 rounded-lg bg-primary hover:bg-primary-hover text-white text-xs font-bold shadow-subtle inline-flex items-center gap-2 disabled:opacity-50"
            >
              <Cpu className="h-4 w-4" />
              <span>GENERATE TIMETABLE WITH CP-SAT</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
