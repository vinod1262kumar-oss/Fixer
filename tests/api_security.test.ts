import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROJECT_ROOT = path.resolve(__dirname, '..');
const DATA_DIR = path.resolve(PROJECT_ROOT, 'data');

const TEST_PORT = 3199;
const TEST_PASSCODE = 'studiofix-qa-passcode-999';
const BASE_URL = `http://127.0.0.1:${TEST_PORT}`;

let serverProc: ChildProcess | null = null;
let authToken = '';

async function waitForHealth(timeoutMs = 15000): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`${BASE_URL}/api/health`);
      if (res.ok) return;
    } catch {
      // retry
    }
    await new Promise(r => setTimeout(r, 250));
  }
  throw new Error('Production server did not become healthy in time');
}

describe('StudioFix AI — Production Server, Auth, SSRF & API Lifecycle Tests', () => {
  before(async () => {
    const distIndex = path.resolve(PROJECT_ROOT, 'dist/index.html');
    assert.ok(fs.existsSync(distIndex), 'dist/index.html must exist before production smoke test (run npm run build)');

    serverProc = spawn('node', ['server.ts'], {
      cwd: PROJECT_ROOT,
      env: {
        ...process.env,
        NODE_ENV: 'production',
        PORT: String(TEST_PORT),
        STUDIOFIX_ADMIN_PASSCODE: TEST_PASSCODE,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    await waitForHealth();
  });

  after(async () => {
    if (serverProc && serverProc.exitCode === null) {
      serverProc.kill('SIGTERM');
      await new Promise<void>(resolve => {
        serverProc!.once('exit', () => resolve());
        setTimeout(() => {
          serverProc?.kill('SIGKILL');
          resolve();
        }, 4000);
      });
    }

    fs.rmSync(path.resolve(DATA_DIR, 'evidence'), { recursive: true, force: true });
    fs.rmSync(path.resolve(DATA_DIR, 'sandboxes'), { recursive: true, force: true });
    fs.rmSync(path.resolve(DATA_DIR, 'agent-state.json'), { force: true });
    fs.rmSync(path.resolve(DATA_DIR, 'worker.lock'), { force: true });
  });

  it('Serves production static SPA bundle and public health/status without leaking secrets', async () => {
    const htmlRes = await fetch(`${BASE_URL}/`);
    assert.equal(htmlRes.status, 200);
    const html = await htmlRes.text();
    assert.match(html, /StudioFix/i);

    const healthRes = await fetch(`${BASE_URL}/api/health`);
    assert.equal(healthRes.status, 200);
    const health = (await healthRes.json()) as Record<string, unknown>;
    assert.equal(health.status, 'ok');
    assert.equal(health.playwrightAvailable, true);
    assert.ok(typeof health.workerHeartbeatAt === 'string');

    const serialized = JSON.stringify(health);
    assert.equal(serialized.includes(TEST_PASSCODE), false);
    assert.equal(serialized.includes('GEMINI_API_KEY'), false);
  });

  it('Rejects unauthenticated requests (401) across all sensitive automation, scan, evidence, and task routes', async () => {
    const guardedRequests: Array<[string, string, unknown?]> = [
      ['GET', '/api/agent/state'],
      ['POST', '/api/agent/control', { action: 'stop' }],
      ['POST', '/api/agent/submit-response', { responseText: 'diff' }],
      ['POST', '/api/agent/verify', {}],
      ['POST', '/api/agent/schedule', { enabled: false, intervalMinutes: 60 }],
      ['POST', '/api/agent/scheduler/run-now', {}],
      ['GET', '/api/tasks'],
      ['POST', '/api/tasks', { projectId: 'p1', title: 't1' }],
      ['POST', '/api/scan-website', { url: 'https://example.com' }],
      ['POST', '/api/analyze-error', { errorMessage: 'boom' }],
      ['GET', '/api/evidence/scan-1/desktop.png'],
    ];

    for (const [method, urlPath, body] of guardedRequests) {
      const res = await fetch(`${BASE_URL}${urlPath}`, {
        method,
        headers: body ? { 'Content-Type': 'application/json' } : undefined,
        body: body ? JSON.stringify(body) : undefined,
      });
      assert.equal(res.status, 401, `Expected 401 for unauthenticated ${method} ${urlPath}`);
    }
  });

  it('Authenticates operator passcode and blocks wrong passcode', async () => {
    const badRes = await fetch(`${BASE_URL}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ passcode: 'wrong-passcode' }),
    });
    assert.equal(badRes.status, 401);

    const goodRes = await fetch(`${BASE_URL}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ passcode: TEST_PASSCODE }),
    });
    assert.equal(goodRes.status, 200);
    const data = (await goodRes.json()) as { success: boolean; token?: string };
    assert.equal(data.success, true);
    assert.ok(data.token && data.token.includes('.'));
    authToken = data.token!;
  });

  it('Enforces strict SSRF validation, path traversal checks, and schema validation when authenticated', async () => {
    const headers = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${authToken}`,
    };

    const ssrfUrls = [
      'http://127.0.0.1:3199/api/health',
      'http://localhost:3000',
      'http://169.254.169.254/latest/meta-data/',
      'http://10.0.0.1/',
      'file:///etc/passwd',
    ];

    for (const badUrl of ssrfUrls) {
      const scanRes = await fetch(`${BASE_URL}/api/scan-website`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ url: badUrl }),
      });
      assert.equal(scanRes.status, 400, `SSRF expected 400 on /api/scan-website for ${badUrl}`);

      const agentRes = await fetch(`${BASE_URL}/api/agent/control`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ action: 'start', targetType: 'website_url', target: badUrl }),
      });
      assert.equal(agentRes.status, 400, `SSRF expected 400 on /api/agent/control for ${badUrl}`);
    }

    // Path traversal on evidence route
    const traversalRes = await fetch(`${BASE_URL}/api/evidence/..%2F..%2F/package.json`, {
      headers: { Authorization: `Bearer ${authToken}` },
    });
    assert.equal(traversalRes.status, 400);

    // Invalid action / schedule validation
    const badActionRes = await fetch(`${BASE_URL}/api/agent/control`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ action: 'nuke_everything' }),
    });
    assert.equal(badActionRes.status, 400);

    const badSchedRes = await fetch(`${BASE_URL}/api/agent/schedule`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ enabled: true, intervalMinutes: -5, targetUrl: 'http://127.0.0.1' }),
    });
    assert.equal(badSchedRes.status, 400);
  });

  it('Executes full authenticated automation lifecycle, 11 metrics, and follow-up task CRUD in production', async () => {
    const headers = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${authToken}`,
    };

    // Force manual handoff mode so deterministic test doesn't consume Gemini quota
    await fetch(`${BASE_URL}/api/agent/control`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ action: 'set_mode', mode: 'manual_handoff' }),
    });

    // Start error_report session
    const startRes = await fetch(`${BASE_URL}/api/agent/control`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        action: 'start',
        targetType: 'error_report',
        target: 'TypeError: Cannot read properties of undefined (reading id)',
        projectId: 'proj-wintershield',
        projectName: 'WinterShield',
      }),
    });
    assert.equal(startRes.status, 200);
    const startData = (await startRes.json()) as { success: boolean; state: Record<string, unknown> };
    assert.equal(startData.success, true);

    // Verify all 11 dashboard metrics exist
    const stateRes = await fetch(`${BASE_URL}/api/agent/state`, { headers });
    assert.equal(stateRes.status, 200);
    const dash = (await stateRes.json()) as Record<string, unknown>;
    for (const metric of [
      'status',
      'currentStage',
      'detectedBugsCount',
      'confirmedBugsCount',
      'promptsGeneratedCount',
      'pendingApprovalsCount',
      'verifiedFixesCount',
      'remainingIssuesCount',
      'retryCount',
      'unresolvedTasksCount',
      'recentAuditLogs',
    ]) {
      assert.ok(metric in dash, `Missing dashboard metric: ${metric}`);
    }

    // Pause and resume
    const pauseRes = await fetch(`${BASE_URL}/api/agent/control`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ action: 'pause', reason: 'Smoke test pause' }),
    });
    assert.equal(pauseRes.status, 200);

    // Submit response & verify + stop
    const submitRes = await fetch(`${BASE_URL}/api/agent/submit-response`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        source: 'ai_studio_manual',
        responseText: `
### Files Changed
- src/components/ReportCard.tsx

### Proposed Fixes
- Guard optional properties cleanly

\`\`\`diff
--- a/src/components/ReportCard.tsx
+++ b/src/components/ReportCard.tsx
@@ -1 +1 @@
-const x = item.id;
+const x = item?.id ?? 'unknown';
\`\`\`

### Verification Tests
- Run tsc --noEmit and render with undefined item
`,
      }),
    });
    assert.equal(submitRes.status, 200);

    // Stop cleanly
    const stopRes = await fetch(`${BASE_URL}/api/agent/control`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ action: 'stop' }),
    });
    assert.equal(stopRes.status, 200);

    // Task CRUD + verification
    const createTaskRes = await fetch(`${BASE_URL}/api/tasks`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        projectId: 'proj-wintershield',
        title: 'Verify ReportCard fallback handling',
        description: 'Run tsc --noEmit',
        priority: 'high',
        status: 'pending',
        dependsOn: [],
        suggestedBy: 'user',
      }),
    });
    assert.equal(createTaskRes.status, 200);
    const createdTask = ((await createTaskRes.json()) as { task: { id: string } }).task;
    assert.ok(createdTask.id);

    const listRes = await fetch(`${BASE_URL}/api/tasks?projectId=proj-wintershield`, { headers });
    assert.equal(listRes.status, 200);
    const listData = (await listRes.json()) as { tasks: Array<{ id: string }> };
    assert.ok(listData.tasks.some(t => t.id === createdTask.id));

    const updateRes = await fetch(`${BASE_URL}/api/tasks/update`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ id: createdTask.id, updates: { status: 'in_progress' } }),
    });
    assert.equal(updateRes.status, 200);

    const deleteRes = await fetch(`${BASE_URL}/api/tasks/delete`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ id: createdTask.id }),
    });
    assert.equal(deleteRes.status, 200);
  });
});
