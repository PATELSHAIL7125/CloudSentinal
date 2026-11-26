const API_BASE_URL = import.meta.env.VITE_API_BASE_URL || "http://127.0.0.1:8000";
const WS_BASE_URL  = API_BASE_URL.replace(/^http/, "ws");

async function request(path, options = {}) {
  const response = await fetch(`${API_BASE_URL}${path}`, {
    headers: { "Content-Type": "application/json", ...options.headers },
    ...options,
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(body.detail || "The backend request failed.");
  }
  return body;
}

export const api = {
  health:    () => request("/health"),
  tests:     () => request("/tests"),
  testRuns:  () => request("/test-runs"),
  testRun:   (runId)    => request(`/test-runs/${runId}`),
  report:    (runId)    => request(`/reports/${runId}`),
  runTest:   (testName) => request(`/run-test/${testName}`, {
    method: "POST",
    body: JSON.stringify({ confirm: true }),
  }),
  cancelRun: (runId) => request(`/run-test/${runId}`, { method: "DELETE" }),
};

/**
 * Open a WebSocket that streams live log lines for a run.
 * onLine(line: string) called per log line.
 * onDone(status: "passed"|"failed") called when run finishes.
 * Returns a close() function.
 */
export function streamRunLogs(runId, { onLine, onDone }) {
  const ws = new WebSocket(`${WS_BASE_URL}/ws/runs/${runId}/logs`);
  ws.onmessage = (evt) => {
    try {
      const msg = JSON.parse(evt.data);
      if (msg.done) {
        onDone?.(msg.status);
      } else if (msg.line !== undefined) {
        onLine?.(msg.line);
      }
    } catch {}
  };
  ws.onerror = () => {};
  return () => { try { ws.close(); } catch {} };
}
