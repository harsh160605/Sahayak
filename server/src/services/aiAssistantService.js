/**
 * Section 11: AI Assistant Supporting Service.
 * Strictly assists with NL constraint parsing, schedule Q&A grounded in actual
 * solver/entry data, and soft-constraint weight extraction.
 * NEVER generates timetable assignments or bypasses CP-SAT hard constraints.
 */
const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

function findMentionedFaculty(text, faculty = []) {
  const lower = text.toLowerCase();
  const matches = faculty.filter((f) => {
    const full = (f.name || '').toLowerCase();
    const tokens = full.replace(/^(dr\.?|prof\.?|mr\.?|ms\.?)\s*/i, '').trim().split(/\s+/);
    return full && (lower.includes(full) || tokens.some((t) => t.length >= 3 && lower.includes(t)));
  });
  return matches;
}

function findMentionedDays(text, workingDays = DAYS) {
  const lower = text.toLowerCase();
  return workingDays.filter((d) => lower.includes(d.toLowerCase()));
}

export async function parseNaturalLanguageConstraint({
  prompt,
  semesterId,
  faculty = [],
  workingDays = DAYS,
  timeSlots = [],
}) {
  const lower = (prompt || '').toLowerCase();

  // Optional live Gemini API call if backend key is configured in env
  const geminiKey = process.env.GEMINI_API_KEY;
  if (geminiKey) {
    try {
      const resp = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${encodeURIComponent(geminiKey)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [
              {
                parts: [
                  {
                    text: `Extract academic timetable constraint JSON ONLY (no markdown) for instruction: "${prompt}".
Available faculty: ${JSON.stringify(faculty.map((f) => ({ id: f.id || f._id, name: f.name })))}.
Working days: ${JSON.stringify(workingDays)}.
Time slots: ${JSON.stringify(timeSlots.map((t) => ({ slotIndex: t.slotIndex, label: t.label, isLunchBreak: t.isLunchBreak })))}.
Return JSON: { "clarificationNeeded": boolean, "clarificationQuestion": string|null, "constraints": [{ "constraintType": "FACULTY_UNAVAILABLE"|"PRACTICAL_AFTER_LUNCH"|"PREFERRED_SLOT"|"SOFT_WEIGHTS", "hardness": "HARD"|"SOFT", "facultyId": string|null, "facultyName": string|null, "days": string[], "slotIndices": number[], "softWeightUpdates": object }] }`,
                  },
                ],
              },
            ],
          }),
        }
      );
      if (resp.ok) {
        const json = await resp.json();
        const raw = json?.candidates?.[0]?.content?.parts?.[0]?.text || '';
        const cleaned = raw.replace(/```json|```/g, '').trim();
        const parsed = JSON.parse(cleaned);
        return { engine: 'gemini_api', semesterId, ...parsed };
      }
    } catch {
      // Fall through cleanly to validated deterministic parser
    }
  }

  const matchedFaculty = findMentionedFaculty(prompt, faculty);
  const matchedDays = findMentionedDays(prompt, workingDays);
  const constraints = [];
  const clarifications = [];

  const mentionsUnavailable = /(unavailable|not available|off|free on|leave|no class|don't schedule|do not schedule)/i.test(lower);
  const mentionsAfterLunch = /(after lunch|post[- ]?lunch|afternoon)/i.test(lower);
  const mentionsMorning = /(before lunch|morning)/i.test(lower);

  const lunchSlot = timeSlots.find((t) => t.isLunchBreak);
  const lunchIdx = lunchSlot ? lunchSlot.slotIndex : 2;
  const teachingSlots = timeSlots.filter((t) => !t.isBreak && !t.isLunchBreak && !t.isNonTeaching);
  const afternoonIndices = teachingSlots.filter((t) => t.slotIndex > lunchIdx).map((t) => t.slotIndex);
  const morningIndices = teachingSlots.filter((t) => t.slotIndex < lunchIdx).map((t) => t.slotIndex);

  if (mentionsUnavailable) {
    if (matchedFaculty.length === 0) {
      clarifications.push('Which faculty member should be marked unavailable? Please include their name.');
    } else if (matchedFaculty.length > 1) {
      clarifications.push(
        `Multiple faculty matched (${matchedFaculty.map((f) => f.name).join(', ')}). Please specify one faculty member.`
      );
    } else {
      const targetFac = matchedFaculty[0];
      const days = matchedDays.length > 0 ? matchedDays : [];
      if (days.length === 0) {
        clarifications.push(`Which working day(s) is ${targetFac.name} unavailable (e.g. Wednesday)?`);
      } else {
        const slotIndices = mentionsAfterLunch
          ? afternoonIndices
          : mentionsMorning
            ? morningIndices
            : teachingSlots.map((t) => t.slotIndex);
        constraints.push({
          constraintType: 'FACULTY_UNAVAILABLE',
          hardness: lower.includes('prefer') ? 'SOFT' : 'HARD',
          facultyId: targetFac.id || targetFac._id,
          facultyName: targetFac.name,
          semesterId,
          days,
          slotIndices,
        });
      }
    }
  }

  if (/practical|lab/i.test(lower) && (mentionsAfterLunch || mentionsMorning)) {
    const blockedIndices = mentionsAfterLunch ? morningIndices : afternoonIndices;
    constraints.push({
      constraintType: mentionsAfterLunch ? 'PRACTICAL_AFTER_LUNCH' : 'PRACTICAL_BEFORE_LUNCH',
      hardness: lower.includes('must') || lower.includes('keep') || lower.includes('always') ? 'HARD' : 'SOFT',
      semesterId,
      days: matchedDays.length > 0 ? matchedDays : workingDays,
      slotIndices: blockedIndices,
      recommendedAction: mentionsAfterLunch
        ? 'Prefer scheduling 2-hour practicals in afternoon slots after lunch.'
        : 'Prefer scheduling practicals before lunch.',
    });
  }

  const softWeightUpdates = {};
  if (/gap|free period|idle/i.test(lower)) {
    softWeightUpdates.minimizeStudentGaps = 25;
    softWeightUpdates.minimizeFacultyGaps = 20;
  }
  if (/balance|workload|fair/i.test(lower)) {
    softWeightUpdates.balanceFacultyWorkload = 28;
  }
  if (/consecutive|back[- ]to[- ]back/i.test(lower)) {
    softWeightUpdates.avoidExcessiveConsecutiveLectures = 26;
  }
  if (/spread|different day/i.test(lower)) {
    softWeightUpdates.spreadSubjectAcrossDays = 26;
  }

  if (Object.keys(softWeightUpdates).length > 0) {
    constraints.push({
      constraintType: 'SOFT_WEIGHTS',
      hardness: 'SOFT',
      semesterId,
      softWeightUpdates,
    });
  }

  if (constraints.length === 0 && clarifications.length === 0) {
    clarifications.push(
      'Could not extract a specific timetable constraint. Specify faculty name, day, time window (e.g. "Keep Prof. Sharma unavailable on Wednesday"), or an optimization priority (e.g. "Minimize student gaps and balance faculty workload").'
    );
  }

  return {
    engine: 'structured_validator',
    semesterId,
    clarificationNeeded: clarifications.length > 0,
    clarificationQuestion: clarifications.join(' ') || null,
    constraints,
  };
}

export function explainTimetableDecision({
  question,
  version,
  entries = [],
  rooms = [],
  timeSlots = [],
}) {
  const q = (question || '').toLowerCase();
  const slotMap = new Map(timeSlots.map((t) => [t.slotIndex, t]));

  // Answer infeasibility / diagnostic questions directly from solver & validator output
  if (/why couldn't|infeasible|fail|couldn't.*generat/i.test(q)) {
    const diags = version?.diagnostics || [];
    const hardIssues = (version?.validationReport?.issues || []).map((i) => i.message);
    const combined = [...new Set([...diags, ...hardIssues])];
    return {
      answer:
        combined.length > 0
          ? `Solver status is ${version?.solverStatus}. Diagnostic findings: ${combined.join(' | ')}`
          : `Version ${version?.versionNumber} solved cleanly with status ${version?.solverStatus} and ${version?.validationReport?.hardConflicts ?? 0} hard conflict(s).`,
      referencedEntries: [],
    };
  }

  // Answer lab / room utilization questions from actual scheduled slots
  if (/lab|room|underutiliz|utiliz/i.test(q)) {
    const labs = rooms.filter((r) => r.roomType === 'LABORATORY');
    const teachingSlotsCount = timeSlots.filter((t) => !t.isBreak && !t.isLunchBreak && !t.isNonTeaching).length * 5;
    const stats = (labs.length > 0 ? labs : rooms).map((r) => {
      const occPeriods = entries
        .filter((e) => e.roomId === (r.id || r._id))
        .reduce((sum, e) => sum + (e.durationSlots || 1), 0);
      const pct = teachingSlotsCount > 0 ? Math.round((occPeriods / teachingSlotsCount) * 100) : 0;
      return `${r.name}: ${occPeriods} occupied slot(s) (~${pct}%)`;
    });
    return {
      answer:
        stats.length > 0
          ? `Actual room/lab utilization in v${version?.versionNumber || 1}: ${stats.join('; ')}. Underutilization typically occurs when weekly practical batch sessions are fewer than total afternoon lab slots or designated rooms concentrate sessions.`
          : 'No room records found for this version.',
      referencedEntries: [],
    };
  }

  // Answer faculty consecutive lecture questions
  if (/consecutive|back[- ]to[- ]back/i.test(q)) {
    const facNames = Array.from(new Set(entries.map((e) => e.facultyName).filter(Boolean)));
    const matchedName = facNames.find((n) => q.includes(n.toLowerCase()) || n.toLowerCase().split(/\s+/).some((p) => p.length >= 3 && q.includes(p.toLowerCase())));
    const facEntries = matchedName ? entries.filter((e) => e.facultyName === matchedName) : entries;
    const byDay = {};
    for (const e of facEntries) {
      byDay[e.day] = byDay[e.day] || [];
      byDay[e.day].push(e);
    }
    const consecutiveNotes = [];
    for (const [day, list] of Object.entries(byDay)) {
      list.sort((a, b) => a.startSlot - b.startSlot);
      for (let i = 0; i < list.length - 1; i++) {
        if (list[i].startSlot + (list[i].durationSlots || 1) === list[i + 1].startSlot) {
          consecutiveNotes.push(
            `${day}: ${list[i].subjectCode} (${slotMap.get(list[i].startSlot)?.label || list[i].startSlot}) followed by ${list[i + 1].subjectCode}`
          );
        }
      }
    }
    return {
      answer:
        consecutiveNotes.length > 0
          ? `Found ${consecutiveNotes.length} consecutive pair(s)${matchedName ? ` for ${matchedName}` : ''}: ${consecutiveNotes.slice(0, 4).join('; ')}. CP-SAT allowed this within faculty maxConsecutivePeriods to satisfy all division hard constraints without faculty overlaps.`
          : `Zero consecutive lecture runs detected${matchedName ? ` for ${matchedName}` : ''} in this timetable version.`,
      referencedEntries: facEntries.slice(0, 6),
    };
  }

  // Answer subject/day placement questions
  const matchedDay = DAYS.find((d) => q.includes(d.toLowerCase()));
  const matchedEntries = entries.filter((e) => {
    const subjMatch =
      (e.subjectCode && q.includes(e.subjectCode.toLowerCase())) ||
      (e.subjectName && q.includes(e.subjectName.toLowerCase()));
    const dayMatch = matchedDay ? e.day === matchedDay : true;
    return subjMatch && dayMatch;
  });

  if (matchedEntries.length > 0) {
    const summary = matchedEntries
      .slice(0, 5)
      .map(
        (e) =>
          `${e.subjectCode || e.subjectId} (${e.divisionName}${e.batchName ? ` · ${e.batchName}` : ''}) on ${e.day} at ${slotMap.get(e.startSlot)?.label || `slot ${e.startSlot}`} with ${e.facultyName} in ${e.roomName} [${e.lockState}]`
      )
      .join('; ');
    return {
      answer: `Actual scheduled assignment(s): ${summary}. CP-SAT chose these slots to satisfy zero-conflict faculty/room availability and spread lectures across the week (objective score: ${version?.objectiveScore ?? 0}).`,
      referencedEntries: matchedEntries.slice(0, 5),
    };
  }

  return {
    answer: `Version v${version?.versionNumber || 1} (${version?.status || 'DRAFT'}) contains ${entries.length} scheduled sessions (${version?.solverStatus || 'OPTIMAL'}, ${version?.validationReport?.hardConflicts ?? 0} hard conflicts). Ask about a specific subject, faculty member, day, lab utilization, or optimization weights.`,
    referencedEntries: [],
  };
}
