/**
 * ERP Role-Based Authentication Middleware.
 * Reads authenticated ERP user headers (reusing Firebase/ERP UserProfile context).
 */
export function authenticateErpUser(req, res, next) {
  const uid = req.headers['x-erp-user-id'];
  const role = req.headers['x-erp-user-role'];
  const name = req.headers['x-erp-user-name'] || 'ERP User';
  const departmentId = req.headers['x-erp-department-id'] || '';
  const isHodHeader = req.headers['x-erp-is-hod'] === 'true';

  if (!uid || !role) {
    return res.status(401).json({
      error: 'Authentication required. Missing ERP user identity headers.',
    });
  }

  req.erpUser = {
    uid: String(uid),
    role: String(role),
    name: String(name),
    departmentId: String(departmentId),
    isHOD: isHodHeader || role === 'dept_admin',
  };
  return next();
}

export function requireTimetableManager(req, res, next) {
  const user = req.erpUser;
  if (!user) {
    return res.status(401).json({ error: 'Unauthenticated request.' });
  }
  const allowed = user.role === 'admin' || user.role === 'dept_admin' || user.isHOD;
  if (!allowed) {
    return res.status(403).json({
      error: 'Forbidden: Only HOD or Principal/Admin can configure, generate, approve, or publish timetables.',
    });
  }
  return next();
}
