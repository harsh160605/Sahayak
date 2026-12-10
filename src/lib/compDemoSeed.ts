import {
  AttendanceRecord,
  AttendanceSession,
  Course,
  CourseEnrollment,
  Division,
  SubjectAllocation,
  UserProfile,
  YearOfStudy
} from '../types';
import { buildDivisionJoinCode } from './joinCodes';

export interface CompDemoSeedBundle {
  divisions: Division[];
  faculty: UserProfile[];
  students: UserProfile[];
  courses: Course[];
  allocations: SubjectAllocation[];
  enrollments: CourseEnrollment[];
  sessions: AttendanceSession[];
  attendanceRecords: AttendanceRecord[];
  timetableSyncPayload: {
    divisions: Array<{
      id: string;
      academicYearId: string;
      academicYearCode: string;
      name: string;
      studentCount: number;
      designatedRoomId: string;
    }>;
    batches: Array<{
      id: string;
      divisionId: string;
      name: string;
      studentCount: number;
      designatedLabId: string;
    }>;
    subjects: Array<{ id: string; code: string; name: string; credits: number }>;
    faculty: Array<{
      id: string;
      name: string;
      email: string;
      facultyCode: string;
      eligibleSubjectIds: string[];
      minWeeklyPeriods: number;
      maxWeeklyPeriods: number;
      maxConsecutivePeriods: number;
    }>;
    rooms: Array<{
      id: string;
      name: string;
      code: string;
      roomType: 'CLASSROOM' | 'LABORATORY';
      capacity: number;
      designatedForDivisionIds: string[];
    }>;
    requirements: Array<{
      id: string;
      subjectId: string;
      subjectCode: string;
      subjectName: string;
      divisionId: string;
      academicYearCode: string;
      theorySessionsPerWeek: number;
      theoryDurationSlots: number;
      practicalSessionsPerWeek: number;
      practicalDurationSlots: number;
      practicalBatchIds: string[];
      requiredRoomType: 'CLASSROOM';
      requiredLabType: 'LABORATORY';
      eligibleFacultyIds: string[];
      preassignedTheoryFacultyId: string;
      preassignedBatchFacultyMap: Record<string, string>;
    }>;
  };
}

export function buildCompEngineeringSeedPayload(params: {
  organizationId: string;
  organizationCode: string;
  organizationName: string;
  departmentId: string;
  departmentName?: string;
  departmentCode?: string;
  academicYear?: string;
}): CompDemoSeedBundle {
  const orgCode = (params.organizationCode || 'TAE27').trim().toUpperCase();
  const orgSlug = orgCode.toLowerCase();
  const orgId = params.organizationId || `org_${orgSlug}`;
  const orgName = params.organizationName || `Institute (${orgCode})`;
  const deptId = params.departmentId;
  const deptName = params.departmentName || 'Computer Engineering';
  const deptCode = (params.departmentCode || 'COMP').toUpperCase();
  const academicYear = params.academicYear || '2026–27';
  const now = new Date().toISOString();

  // 1. Faculty (5 Computer Engineering Professors)
  const facultyDefs = [
    { key: '1', name: 'Prof. Sneha Kulkarni', email: `sneha.kulkarni@${orgSlug}.edu`, facId: `${orgCode}-${deptCode}-FAC-001`, divKey: 'se_a' },
    { key: '2', name: 'Prof. Rohan Deshmukh', email: `rohan.deshmukh@${orgSlug}.edu`, facId: `${orgCode}-${deptCode}-FAC-002`, divKey: 'te_a' },
    { key: '3', name: 'Prof. Anjali Joshi', email: `anjali.joshi@${orgSlug}.edu`, facId: `${orgCode}-${deptCode}-FAC-003`, divKey: 'be_a' },
    { key: '4', name: 'Prof. Vikram Patil', email: `vikram.patil@${orgSlug}.edu`, facId: `${orgCode}-${deptCode}-FAC-004`, divKey: null },
    { key: '5', name: 'Prof. Meera Nair', email: `meera.nair@${orgSlug}.edu`, facId: `${orgCode}-${deptCode}-FAC-005`, divKey: null }
  ];

  const divSpecs: Array<{
    key: string;
    yrCode: 'SE' | 'TE' | 'BE';
    yearOfStudy: YearOfStudy;
    semester: string;
    room: string;
    roomId: string;
    teacherIdx: number;
  }> = [
    { key: 'se_a', yrCode: 'SE', yearOfStudy: 'Second Year', semester: '4th Semester', room: 'Hall 301', roomId: `room_${orgSlug}_c1`, teacherIdx: 0 },
    { key: 'te_a', yrCode: 'TE', yearOfStudy: 'Third Year', semester: '6th Semester', room: 'Hall 302', roomId: `room_${orgSlug}_c2`, teacherIdx: 1 },
    { key: 'be_a', yrCode: 'BE', yearOfStudy: 'Fourth Year', semester: '8th Semester', room: 'Hall 303', roomId: `room_${orgSlug}_c3`, teacherIdx: 2 }
  ];

  const divisions: Division[] = divSpecs.map(spec => {
    const teacher = facultyDefs[spec.teacherIdx];
    const divId = `div_${orgSlug}_${deptCode.toLowerCase()}_${spec.key}`;
    return {
      id: divId,
      organizationId: orgId,
      organizationCode: orgCode,
      departmentId: deptId,
      departmentCode: deptCode,
      departmentName: deptName,
      name: 'Division A',
      yearOfStudy: spec.yearOfStudy,
      divisionCode: buildDivisionJoinCode({
        organizationCode: orgCode,
        departmentCode: deptCode,
        yearOfStudy: spec.yearOfStudy,
        divisionName: 'Division A'
      }),
      academicYear,
      roomNumber: spec.room,
      classTeacherId: `fac_${orgSlug}_${deptCode.toLowerCase()}_${teacher.key}`,
      classTeacherName: teacher.name,
      classTeacherEmail: teacher.email,
      studentCount: 6,
      enrolledCount: 6,
      createdAt: now
    };
  });

  const faculty: UserProfile[] = facultyDefs.map(f => {
    const assignedDiv = f.divKey
      ? divisions.find(d => d.id === `div_${orgSlug}_${deptCode.toLowerCase()}_${f.divKey}`)
      : undefined;
    return {
      uid: `fac_${orgSlug}_${deptCode.toLowerCase()}_${f.key}`,
      fullName: f.name,
      email: f.email,
      role: 'teacher',
      organizationId: orgId,
      organizationCode: orgCode,
      organizationName: orgName,
      facultyId: f.facId,
      department: deptName,
      departmentId: deptId,
      isHOD: false,
      isClassTeacher: Boolean(assignedDiv),
      ...(assignedDiv ? { divisionId: assignedDiv.id, divisionName: assignedDiv.name } : {}),
      createdAt: now,
      updatedAt: now
    };
  });

  // 2. Computer Engineering Courses & Faculty Assignments across SE, TE, BE
  const courseDefs = [
    { code: 'CS201', name: 'Data Structures & Algorithms', divKey: 'se_a', facKey: '1', fac2Key: '4', theory: 3, prac: 1 },
    { code: 'CS202', name: 'Computer Networks', divKey: 'se_a', facKey: '4', fac2Key: '5', theory: 3, prac: 1 },
    { code: 'CS203', name: 'Digital Logic & Microprocessors', divKey: 'se_a', facKey: '5', fac2Key: '1', theory: 3, prac: 0 },
    { code: 'CS301', name: 'Database Management Systems', divKey: 'te_a', facKey: '2', fac2Key: '4', theory: 3, prac: 1 },
    { code: 'CS302', name: 'Operating Systems', divKey: 'te_a', facKey: '1', fac2Key: '2', theory: 3, prac: 1 },
    { code: 'CS303', name: 'Software Engineering', divKey: 'te_a', facKey: '3', fac2Key: '5', theory: 3, prac: 0 },
    { code: 'CS401', name: 'Artificial Intelligence & ML', divKey: 'be_a', facKey: '3', fac2Key: '2', theory: 3, prac: 1 },
    { code: 'CS402', name: 'Cloud Computing', divKey: 'be_a', facKey: '4', fac2Key: '3', theory: 3, prac: 1 },
    { code: 'CS403', name: 'Distributed Systems', divKey: 'be_a', facKey: '5', fac2Key: '1', theory: 3, prac: 0 }
  ];

  const courses: Course[] = [];
  const allocations: SubjectAllocation[] = [];

  for (const cd of courseDefs) {
    const spec = divSpecs.find(s => s.key === cd.divKey)!;
    const div = divisions.find(d => d.id === `div_${orgSlug}_${deptCode.toLowerCase()}_${cd.divKey}`)!;
    const fac = faculty.find(f => f.uid === `fac_${orgSlug}_${deptCode.toLowerCase()}_${cd.facKey}`)!;
    const courseId = `course_${orgSlug}_${cd.code.toLowerCase()}`;

    courses.push({
      id: courseId,
      organizationId: orgId,
      organizationCode: orgCode,
      courseCode: cd.code,
      courseName: cd.name,
      teacherId: fac.uid,
      teacherName: fac.fullName,
      department: deptName,
      departmentId: deptId,
      departmentCode: deptCode,
      yearOfStudy: spec.yearOfStudy,
      divisionId: div.id,
      divisionName: div.name,
      semester: spec.semester,
      academicYear,
      description: `${cd.name} (${deptName} · ${spec.yearOfStudy})`,
      enrolledCount: 6,
      status: 'active',
      createdAt: now
    });

    allocations.push({
      id: `alloc_${orgSlug}_${cd.code.toLowerCase()}`,
      organizationId: orgId,
      organizationCode: orgCode,
      departmentId: deptId,
      departmentName: deptName,
      academicYear,
      yearOfStudy: spec.yearOfStudy,
      semester: spec.semester,
      divisionId: div.id,
      divisionName: div.name,
      batch: 'All',
      courseId,
      courseCode: cd.code,
      courseName: cd.name,
      teacherId: fac.uid,
      teacherName: fac.fullName,
      teacherEmail: fac.email,
      weeklyHours: cd.theory + (cd.prac > 0 ? 2 : 0),
      assignedAt: now,
      status: 'active'
    });
  }

  // 3. Students (18 Students: 6 in SE-A, 6 in TE-A, 6 in BE-A; gfmTeacherId intentionally empty so GFM batch claiming can be tested)
  const studentNamesByYear: Record<string, string[]> = {
    se_a: ['Aarav Shinde', 'Diya Kulkarni', 'Kabir Verma', 'Neha More', 'Siddharth Rao', 'Tanvi Gokhale'],
    te_a: ['Aditya Jadhav', 'Ishita Pawar', 'Pranav Joshi', 'Riya Chavan', 'Saurabh Sawant', 'Vaishnavi Kale'],
    be_a: ['Ananya Bhosale', 'Devansh Patwardhan', 'Gauri Kadam', 'Omkar Phadke', 'Ritika Salunkhe', 'Yashwant Thorat']
  };

  const students: UserProfile[] = [];
  const enrollments: CourseEnrollment[] = [];

  for (const spec of divSpecs) {
    const div = divisions.find(d => d.id === `div_${orgSlug}_${deptCode.toLowerCase()}_${spec.key}`)!;
    const names = studentNamesByYear[spec.key];
    const divCourses = courses.filter(c => c.divisionId === div.id);

    names.forEach((fullName, idx) => {
      const seq = String(idx + 1).padStart(3, '0');
      const stuId = `${orgCode}-${deptCode}-${spec.yrCode}-${seq}`;
      const uid = `stu_${orgSlug}_${spec.key}_${seq}`;
      const firstToken = fullName.split(' ')[0].toLowerCase();

      const stu: UserProfile = {
        uid,
        fullName,
        email: `${firstToken}.${spec.yrCode.toLowerCase()}${seq}@${orgSlug}.edu`,
        role: 'student',
        organizationId: orgId,
        organizationCode: orgCode,
        organizationName: orgName,
        studentId: stuId,
        rollNo: stuId,
        department: deptName,
        departmentId: deptId,
        yearOfStudy: spec.yearOfStudy,
        divisionId: div.id,
        divisionName: div.name,
        semester: spec.semester,
        academicYear,
        createdAt: now,
        updatedAt: now
      };
      students.push(stu);

      for (const c of divCourses) {
        enrollments.push({
          id: `enr_${uid}_${c.courseCode.toLowerCase()}`,
          organizationId: orgId,
          organizationCode: orgCode,
          courseId: c.id,
          studentUid: stu.uid,
          studentName: stu.fullName,
          studentRollNo: stuId,
          studentEmail: stu.email,
          enrolledAt: now,
          status: 'active'
        });
      }
    });
  }

  // 4. Sample Conducted Attendance Sessions & Records (4 DBMS sessions in TE-A so GFM/Reports/Analytics show realistic numbers)
  const dbmsCourse = courses.find(c => c.courseCode === 'CS301')!;
  const teDivision = divisions.find(d => d.id.endsWith('_te_a'))!;
  const teStudents = students.filter(s => s.divisionId === teDivision.id);

  const sessions: AttendanceSession[] = [1, 2, 3, 4].map(n => {
    const started = new Date(Date.now() - (5 - n) * 86400000).toISOString();
    return {
      id: `sess_${orgSlug}_cs301_${n}`,
      organizationId: orgId,
      organizationCode: orgCode,
      courseId: dbmsCourse.id,
      courseCode: dbmsCourse.courseCode,
      courseName: dbmsCourse.courseName,
      divisionId: teDivision.id,
      divisionName: teDivision.name,
      teacherId: dbmsCourse.teacherId,
      teacherName: dbmsCourse.teacherName,
      lectureTopic: `DBMS Unit ${n}`,
      qrToken: `SEED_${orgCode}_${n}`,
      qrExpiresAt: now,
      qrRefreshIntervalSeconds: 5,
      status: 'ended',
      createdAt: started,
      startedAt: started,
      endedAt: new Date(Date.now() - (5 - n) * 86400000 + 3600000).toISOString(),
      totalPresent: n === 4 ? 4 : 5
    };
  });

  const attendanceRecords: AttendanceRecord[] = [];
  sessions.forEach((sess, sIdx) => {
    teStudents.forEach((stu, stuIdx) => {
      // Student 0 attends 1/4 (defaulter), Student 1 attends 2/4, others attend 4/4
      const present = stuIdx === 0 ? sIdx === 0 : stuIdx === 1 ? sIdx < 2 : true;
      if (present) {
        attendanceRecords.push({
          id: `att_${sess.id}_${stu.uid}`,
          sessionId: sess.id,
          courseId: dbmsCourse.id,
          studentUid: stu.uid,
          studentName: stu.fullName,
          studentRollNo: stu.studentId || stu.rollNo || '',
          markedAt: sess.startedAt,
          status: 'present',
          source: 'qr_scan',
          verified: true
        });
      }
    });
  });

  // 5. Complete MongoDB / CP-SAT Timetable Engine Configuration Payload
  const ttRooms = [
    { id: `room_${orgSlug}_c1`, name: 'Hall 301', code: 'CR-301', roomType: 'CLASSROOM' as const, capacity: 75, designatedForDivisionIds: [divisions[0].id] },
    { id: `room_${orgSlug}_c2`, name: 'Hall 302', code: 'CR-302', roomType: 'CLASSROOM' as const, capacity: 75, designatedForDivisionIds: [divisions[1].id] },
    { id: `room_${orgSlug}_c3`, name: 'Hall 303', code: 'CR-303', roomType: 'CLASSROOM' as const, capacity: 75, designatedForDivisionIds: [divisions[2].id] },
    { id: `lab_${orgSlug}_1`, name: `${deptCode} Lab 1`, code: 'LAB-1', roomType: 'LABORATORY' as const, capacity: 35, designatedForDivisionIds: [] },
    { id: `lab_${orgSlug}_2`, name: `${deptCode} Lab 2`, code: 'LAB-2', roomType: 'LABORATORY' as const, capacity: 35, designatedForDivisionIds: [] },
    { id: `lab_${orgSlug}_3`, name: `${deptCode} Lab 3`, code: 'LAB-3', roomType: 'LABORATORY' as const, capacity: 35, designatedForDivisionIds: [] }
  ];

  const ttBatches = divisions.flatMap((d, dIdx) => [
    { id: `batch_${d.id}_a`, divisionId: d.id, name: 'Batch A', studentCount: 30, designatedLabId: `lab_${orgSlug}_${(dIdx % 2) + 1}` },
    { id: `batch_${d.id}_b`, divisionId: d.id, name: 'Batch B', studentCount: 30, designatedLabId: `lab_${orgSlug}_${((dIdx + 1) % 2) + 1}` }
  ]);

  const ttFaculty = faculty.map(f => {
    const primaryCourses = courseDefs.filter(cd => `fac_${orgSlug}_${deptCode.toLowerCase()}_${cd.facKey}` === f.uid);
    const secondaryCourses = courseDefs.filter(cd => `fac_${orgSlug}_${deptCode.toLowerCase()}_${cd.fac2Key}` === f.uid);
    const eligibleIds = Array.from(
      new Set([...primaryCourses, ...secondaryCourses].map(cd => `course_${orgSlug}_${cd.code.toLowerCase()}`))
    );
    return {
      id: f.uid,
      name: f.fullName,
      email: f.email,
      facultyCode: f.facultyId || f.uid,
      eligibleSubjectIds: eligibleIds.length > 0 ? eligibleIds : courses.map(c => c.id),
      minWeeklyPeriods: 0,
      maxWeeklyPeriods: 20,
      maxConsecutivePeriods: 3
    };
  });

  const ttRequirements = courseDefs.map(cd => {
    const spec = divSpecs.find(s => s.key === cd.divKey)!;
    const div = divisions.find(d => d.id === `div_${orgSlug}_${deptCode.toLowerCase()}_${cd.divKey}`)!;
    const f1 = `fac_${orgSlug}_${deptCode.toLowerCase()}_${cd.facKey}`;
    const f2 = `fac_${orgSlug}_${deptCode.toLowerCase()}_${cd.fac2Key}`;
    const divBatchIds = ttBatches.filter(b => b.divisionId === div.id).map(b => b.id);

    return {
      id: `req_${div.id}_${cd.code.toLowerCase()}`,
      subjectId: `course_${orgSlug}_${cd.code.toLowerCase()}`,
      subjectCode: cd.code,
      subjectName: cd.name,
      divisionId: div.id,
      academicYearCode: spec.yrCode,
      theorySessionsPerWeek: cd.theory,
      theoryDurationSlots: 1,
      practicalSessionsPerWeek: cd.prac,
      practicalDurationSlots: 2,
      practicalBatchIds: cd.prac > 0 ? divBatchIds : [],
      requiredRoomType: 'CLASSROOM' as const,
      requiredLabType: 'LABORATORY' as const,
      eligibleFacultyIds: [f1, f2],
      preassignedTheoryFacultyId: f1,
      preassignedBatchFacultyMap:
        cd.prac > 0 && divBatchIds.length >= 2
          ? { [divBatchIds[0]]: f1, [divBatchIds[1]]: f2 }
          : {}
    };
  });

  return {
    divisions,
    faculty,
    students,
    courses,
    allocations,
    enrollments,
    sessions,
    attendanceRecords,
    timetableSyncPayload: {
      divisions: divisions.map((d, idx) => ({
        id: d.id,
        academicYearId: academicYear,
        academicYearCode: divSpecs[idx].yrCode,
        name: `${divSpecs[idx].yrCode}-A`,
        studentCount: 60,
        designatedRoomId: divSpecs[idx].roomId
      })),
      batches: ttBatches,
      subjects: courses.map(c => ({ id: c.id, code: c.courseCode, name: c.courseName, credits: 4 })),
      faculty: ttFaculty,
      rooms: ttRooms,
      requirements: ttRequirements
    }
  };
}
