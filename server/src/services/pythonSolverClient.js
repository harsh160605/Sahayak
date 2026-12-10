function getEngineUrl() {
  return process.env.TIMETABLE_ENGINE_URL || 'http://127.0.0.1:8001';
}

async function postJson(path, payload) {
  const resp = await fetch(`${getEngineUrl()}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const body = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    throw new Error(body?.detail || `CP-SAT engine error (${resp.status})`);
  }
  return body;
}

export async function checkPythonEngineHealth() {
  try {
    const resp = await fetch(`${getEngineUrl()}/health`);
    if (!resp.ok) return { healthy: false };
    const data = await resp.json();
    return { healthy: true, ...data };
  } catch (err) {
    return { healthy: false, error: err.message };
  }
}

export function validateInputsWithEngine(payload) {
  return postJson('/validate-inputs', payload);
}

export function solveWithCpSatEngine(payload) {
  return postJson('/solve', payload);
}

export function regenerateWithCpSatEngine(payload) {
  return postJson('/regenerate', payload);
}
