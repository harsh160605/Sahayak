import React from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { AuthProvider, useAuth } from './context/AuthContext';
import { DataProvider } from './context/DataContext';
import { Layout } from './components/Layout';
import { Login } from './pages/Login';
import { TeacherDashboard } from './pages/TeacherDashboard';
import { StudentDashboard } from './pages/StudentDashboard';
import { StudentCourses } from './pages/student/StudentCourses';
import { LiveAttendanceScreen } from './pages/teacher/LiveAttendanceScreen';
import { StudentQRScanner } from './pages/student/StudentQRScanner';
import { TeacherCourses } from './pages/teacher/TeacherCourses';
import { TeacherEnrollmentRequests } from './pages/teacher/TeacherEnrollmentRequests';
import { TakeAttendance } from './pages/teacher/TakeAttendance';
import { ManageStudents } from './pages/teacher/ManageStudents';
import { AttendanceHistory } from './pages/teacher/AttendanceHistory';
import { AttendanceReports } from './pages/teacher/AttendanceReports';
import { JoinCourse } from './pages/student/JoinCourse';
import { Profile } from './pages/Profile';
import { IntelligentTimetableModule } from './pages/timetable/IntelligentTimetableModule';
import { InstituteDirectory } from './pages/InstituteDirectory';
import { AdminDashboard } from './pages/admin/AdminDashboard';
import { DepartmentAdminDashboard } from './pages/admin/DepartmentAdminDashboard';
import { InstituteOnboardingWizard } from './pages/onboarding/InstituteOnboardingWizard';
import { HomePage } from './pages/HomePage';
import { GfmMentorHub } from './pages/teacher/GfmMentorHub';
import { StudentLeaveOd } from './pages/student/StudentLeaveOd';
import { UserRole } from './types';

const ProtectedRoute: React.FC<{ children: React.ReactNode; allowedRole?: UserRole }> = ({ 
  children, 
  allowedRole 
}) => {
  const { currentUser } = useAuth();

  if (!currentUser) {
    return <Navigate to="/login" replace />;
  }

  if (allowedRole) {
    if (allowedRole === 'admin' && currentUser.role !== 'admin') {
      return <Navigate to={currentUser.role === 'dept_admin' || currentUser.isHOD ? '/dept-admin' : currentUser.role === 'teacher' ? '/teacher' : '/student'} replace />;
    }
    if (allowedRole === 'dept_admin' && currentUser.role !== 'dept_admin' && !currentUser.isHOD && currentUser.role !== 'admin') {
      return <Navigate to={currentUser.role === 'teacher' ? '/teacher' : '/student'} replace />;
    }
    if (allowedRole === 'teacher' && currentUser.role !== 'teacher' && currentUser.role !== 'dept_admin' && currentUser.role !== 'admin') {
      return <Navigate to="/student" replace />;
    }
    if (allowedRole === 'student' && currentUser.role !== 'student') {
      return <Navigate to={currentUser.role === 'admin' ? '/admin' : currentUser.role === 'dept_admin' || currentUser.isHOD ? '/dept-admin' : '/teacher'} replace />;
    }
  }

  return <>{children}</>;
};

const DefaultRedirect: React.FC = () => {
  const { currentUser } = useAuth();
  if (!currentUser) return <Navigate to="/login" replace />;
  if (currentUser.role === 'admin') return <Navigate to="/admin" replace />;
  if (currentUser.role === 'dept_admin' || currentUser.isHOD) return <Navigate to="/dept-admin" replace />;
  if (currentUser.role === 'teacher') return <Navigate to="/teacher" replace />;
  return <Navigate to="/student" replace />;
};

export const App: React.FC = () => {
  return (
    <AuthProvider>
      <DataProvider>
        <BrowserRouter>
          <Routes>
            {/* Public Product Homepage (Standalone layout) */}
            <Route path="/" element={<HomePage />} />
            <Route path="/home" element={<HomePage />} />
            <Route path="/landing" element={<HomePage />} />
            <Route path="/login" element={<Login />} />
            <Route path="/onboarding" element={<InstituteOnboardingWizard />} />

            {/* Main Application Shell */}
            <Route element={<Layout />}>
              {/* Default Dynamic Redirect to Role Console */}
              <Route path="/app" element={<DefaultRedirect />} />

              {/* Admin Routes (Principal) */}
              <Route path="/admin" element={
                <ProtectedRoute allowedRole="admin">
                  <AdminDashboard />
                </ProtectedRoute>
              } />

              {/* Department Admin Routes (HOD) */}
              <Route path="/dept-admin" element={
                <ProtectedRoute allowedRole="dept_admin">
                  <DepartmentAdminDashboard />
                </ProtectedRoute>
              } />

              {/* Institute Directory (Shared across all members) */}
              <Route path="/institute-directory" element={
                <ProtectedRoute>
                  <InstituteDirectory />
                </ProtectedRoute>
              } />

              {/* Teacher Routes */}
              <Route path="/teacher" element={
                <ProtectedRoute allowedRole="teacher">
                  <TeacherDashboard />
                </ProtectedRoute>
              } />
              <Route path="/teacher/courses" element={
                <ProtectedRoute allowedRole="teacher">
                  <TeacherCourses />
                </ProtectedRoute>
              } />
              <Route path="/teacher/timetable" element={
                <ProtectedRoute allowedRole="teacher">
                  <IntelligentTimetableModule />
                </ProtectedRoute>
              } />
              <Route path="/teacher/students" element={
                <ProtectedRoute allowedRole="teacher">
                  <ManageStudents />
                </ProtectedRoute>
              } />
              <Route path="/teacher/take-attendance" element={
                <ProtectedRoute allowedRole="teacher">
                  <TakeAttendance />
                </ProtectedRoute>
              } />
              <Route path="/teacher/live-session" element={
                <ProtectedRoute allowedRole="teacher">
                  <LiveAttendanceScreen />
                </ProtectedRoute>
              } />
              <Route path="/teacher/history" element={
                <ProtectedRoute allowedRole="teacher">
                  <AttendanceHistory />
                </ProtectedRoute>
              } />
              <Route path="/teacher/reports" element={
                <ProtectedRoute allowedRole="teacher">
                  <AttendanceReports />
                </ProtectedRoute>
              } />
              <Route path="/teacher/requests" element={
                <ProtectedRoute allowedRole="teacher">
                  <TeacherEnrollmentRequests />
                </ProtectedRoute>
              } />
              <Route path="/teacher/gfm" element={
                <ProtectedRoute allowedRole="teacher">
                  <GfmMentorHub />
                </ProtectedRoute>
              } />

              {/* Student Routes */}
              <Route path="/student" element={
                <ProtectedRoute allowedRole="student">
                  <StudentDashboard />
                </ProtectedRoute>
              } />
              <Route path="/student/timetable" element={
                <ProtectedRoute allowedRole="student">
                  <IntelligentTimetableModule />
                </ProtectedRoute>
              } />
              <Route path="/student/courses" element={
                <ProtectedRoute allowedRole="student">
                  <StudentCourses />
                </ProtectedRoute>
              } />
              <Route path="/student/scan" element={
                <ProtectedRoute allowedRole="student">
                  <StudentQRScanner />
                </ProtectedRoute>
              } />
              <Route path="/student/join" element={
                <ProtectedRoute allowedRole="student">
                  <JoinCourse />
                </ProtectedRoute>
              } />
              <Route path="/student/history" element={
                <ProtectedRoute allowedRole="student">
                  <AttendanceHistory />
                </ProtectedRoute>
              } />
              <Route path="/student/leave-od" element={
                <ProtectedRoute allowedRole="student">
                  <StudentLeaveOd />
                </ProtectedRoute>
              } />

              {/* Shared Routes */}
              <Route path="/profile" element={
                <ProtectedRoute>
                  <Profile />
                </ProtectedRoute>
              } />
            </Route>
          </Routes>
        </BrowserRouter>
      </DataProvider>
    </AuthProvider>
  );
};

export default App;

