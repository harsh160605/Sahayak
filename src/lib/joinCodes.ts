import { Department, Division, UserProfile, UserRole, YearOfStudy } from '../types';

export function getYearShortCode(yearOfStudy?: YearOfStudy): string {
  if (yearOfStudy === 'First Year') return 'FE';
  if (yearOfStudy === 'Second Year') return 'SE';
  if (yearOfStudy === 'Third Year') return 'TE';
  return 'BE';
}

export function generateInstituteUserId(params: {
  organizationCode?: string;
  departmentCode?: string;
  departmentName?: string;
  role: UserRole;
  yearOfStudy?: YearOfStudy;
  existingUsers?: Array<Pick<UserProfile, 'studentId' | 'rollNo' | 'facultyId'>>;
  existingIds?: string[];
}): string {
  const orgPrefix =
    (params.organizationCode || 'ORG').trim().toUpperCase().replace(/[^A-Z0-9]/g, '') || 'ORG';
  const rawDept =
    params.departmentCode ||
    (params.departmentName ? params.departmentName.replace(/[^A-Za-z0-9]/g, '').slice(0, 4) : 'GEN');
  const deptShort = rawDept.trim().toUpperCase() || 'GEN';

  let prefix: string;
  if (params.role === 'student') {
    prefix = `${orgPrefix}-${deptShort}-${getYearShortCode(params.yearOfStudy)}`;
  } else if (params.role === 'dept_admin') {
    prefix = `${orgPrefix}-${deptShort}-HOD`;
  } else if (params.role === 'admin') {
    prefix = `${orgPrefix}-ADM`;
  } else {
    prefix = `${orgPrefix}-${deptShort}-FAC`;
  }

  const taken = new Set<string>();
  for (const id of params.existingIds || []) {
    if (id) taken.add(id.trim().toUpperCase());
  }
  for (const u of params.existingUsers || []) {
    if (u.studentId) taken.add(u.studentId.trim().toUpperCase());
    if (u.rollNo) taken.add(u.rollNo.trim().toUpperCase());
    if (u.facultyId) taken.add(u.facultyId.trim().toUpperCase());
  }

  let seq = 1;
  taken.forEach(existing => {
    if (existing.startsWith(`${prefix}-`)) {
      const tail = Number.parseInt(existing.slice(prefix.length + 1), 10);
      if (Number.isFinite(tail) && tail >= seq) {
        seq = tail + 1;
      }
    }
  });

  let candidate = `${prefix}-${String(seq).padStart(3, '0')}`;
  while (taken.has(candidate)) {
    seq += 1;
    candidate = `${prefix}-${String(seq).padStart(3, '0')}`;
  }
  return candidate;
}

export function buildDepartmentJoinCodes(orgCode: string, deptCode: string): {
  hodJoinCode: string;
  facultyJoinCode: string;
} {
  const cleanOrg = (orgCode || 'ORG').trim().toUpperCase();
  const cleanDept = (deptCode || 'DEPT').trim().toUpperCase();
  return {
    hodJoinCode: `${cleanOrg}-${cleanDept}-HOD`,
    facultyJoinCode: `${cleanOrg}-${cleanDept}-FAC`
  };
}

export function getDepartmentCodes(dept: Pick<Department, 'code' | 'organizationCode' | 'hodJoinCode' | 'facultyJoinCode'>, fallbackOrgCode = 'APEX101') {
  const defaults = buildDepartmentJoinCodes(dept.organizationCode || fallbackOrgCode, dept.code);
  return {
    hodJoinCode: (dept.hodJoinCode || defaults.hodJoinCode).toUpperCase(),
    facultyJoinCode: (dept.facultyJoinCode || defaults.facultyJoinCode).toUpperCase()
  };
}

export function buildDivisionJoinCode(params: {
  organizationCode?: string;
  departmentCode: string;
  yearOfStudy: YearOfStudy;
  divisionName: string;
}): string {
  const orgPrefix = (params.organizationCode || '').trim().toUpperCase();
  const deptCode = (params.departmentCode || 'DEPT').trim().toUpperCase();
  const yrShort =
    params.yearOfStudy === 'First Year'
      ? 'FE'
      : params.yearOfStudy === 'Second Year'
        ? 'SE'
        : params.yearOfStudy === 'Third Year'
          ? 'TE'
          : 'BE';
  const divLetter = params.divisionName.replace(/Division\s*/i, '').trim().toUpperCase() || 'A';
  const baseCode = `${deptCode}-${yrShort}-${divLetter}`;
  return orgPrefix && orgPrefix !== 'APEX101' ? `${orgPrefix}-${baseCode}` : baseCode;
}

export type ResolvedInviteMatch =
  | { kind: 'hod'; department: Department; code: string }
  | { kind: 'faculty'; department: Department; code: string }
  | { kind: 'student'; division: Division; code: string }
  | null;

/**
 * Strictly resolves an invite code into exactly one role:
 * - HOD Code ({ORG}-{DEPT}-HOD) -> kind: 'hod'
 * - Faculty Code ({ORG}-{DEPT}-FAC) -> kind: 'faculty'
 * - Division Class Code ({ORG}-{DEPT}-{YR}-{DIV} or {DEPT}-{YR}-{DIV}) -> kind: 'student'
 */
export function resolveInviteCode(
  rawCode: string,
  departments: Department[],
  divisions: Division[]
): ResolvedInviteMatch {
  const clean = rawCode.trim().toUpperCase();
  if (!clean) return null;

  // 1. Check HOD Codes (strict match)
  for (const dept of departments) {
    const { hodJoinCode } = getDepartmentCodes(dept);
    if (hodJoinCode === clean) {
      return { kind: 'hod', department: dept, code: hodJoinCode };
    }
  }

  // 2. Check Faculty Codes (strict match)
  for (const dept of departments) {
    const { facultyJoinCode } = getDepartmentCodes(dept);
    if (facultyJoinCode === clean) {
      return { kind: 'faculty', department: dept, code: facultyJoinCode };
    }
  }

  // 3. Check Student Division Codes
  for (const div of divisions) {
    const baseCode = buildDivisionJoinCode({
      departmentCode: div.departmentCode,
      yearOfStudy: div.yearOfStudy,
      divisionName: div.name
    });
    const orgPrefixed = div.organizationCode
      ? `${div.organizationCode.toUpperCase()}-${baseCode}`
      : baseCode;

    if (
      div.divisionCode?.toUpperCase() === clean ||
      baseCode === clean ||
      orgPrefixed === clean ||
      div.id.toUpperCase() === clean
    ) {
      return {
        kind: 'student',
        division: div,
        code: (div.divisionCode || orgPrefixed).toUpperCase()
      };
    }
  }

  return null;
}
