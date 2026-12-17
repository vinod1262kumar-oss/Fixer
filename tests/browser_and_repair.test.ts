import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';

import { performWebsiteScan, validatePublicUrl } from '../src/server/scanner.ts';
import { closeSharedBrowser } from '../src/server/browserInspector.ts';
import { validateAiResponseSafety, applyApprovedPatchToSandbox } from '../src/server/workspacePatcher.ts';
import { agentWorker, analyzeRepairResponse } from '../src/server/agentWorker.ts';
import { redactSensitiveText } from '../src/server/logger.ts';

const execFileAsync = promisify(execFile);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROJECT_ROOT = path.resolve(__dirname, '..');
const DATA_DIR = path.resolve(PROJECT_ROOT, 'data');

// 1x1 valid transparent PNG buffer
const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64'
);

let server: http.Server;
let baseUrl = '';
let fixedBrokenPage = false;

function securityHeaders(res: http.ServerResponse) {
  res.setHeader('Content-Security-Policy', "default-src 'self' 'unsafe-inline'; img-src 'self' data:;");
  res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
}

function cleanPageHtml(title = 'Clean Test Application Page') {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta name="description" content="A clean test page with full accessibility, headers, and valid image." />
  <title>${title}</title>
</head>
<body style="margin:0;padding:16px;font-family:sans-serif;max-width:100%;">
  <main>
    <h1>Healthy Page</h1>
    <img src="/assets/logo.png" alt="Healthy Logo" width="16" height="16" />
    <button type="button">Inspect</button>
  </main>
</body>
</html>`;
}

describe('StudioFix AI — Browser Automation, Repair Pipeline & Recovery Scenarios (A-K)', () => {
  before(async () => {
    server = http.createServer((req, res) => {
      const reqUrl = (req.url || '/').split('?')[0];

      if (reqUrl === '/assets/logo.png') {
        res.writeHead(200, { 'Content-Type': 'image/png' });
        res.end(TINY_PNG);
        return;
      }

      if (reqUrl === '/clean') {
        securityHeaders(res);
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(cleanPageHtml());
        return;
      }

      if (reqUrl === '/js-error') {
        securityHeaders(res);
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(`<!doctype html><html lang="en"><head>
          <meta name="viewport" content="width=device-width, initial-scale=1.0" />
          <meta name="description" content="JS error fixture" />
          <title>JS Error Fixture Page</title></head>
          <body><h1>JS Error</h1>
          <script>window.addEventListener('DOMContentLoaded', () => { brokenWidgetInit(); });</script>
          </body></html>`);
        return;
      }

      if (reqUrl === '/api/fail-subrequest') {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Upstream subrequest failed' }));
        return;
      }

      if (reqUrl === '/network-error') {
        securityHeaders(res);
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(`<!doctype html><html lang="en"><head>
          <meta name="viewport" content="width=device-width, initial-scale=1.0" />
          <meta name="description" content="Network failure fixture" />
          <title>Network Failure Fixture</title></head>
          <body><h1>Network Failure</h1>
          <script>fetch('/api/fail-subrequest');</script>
          </body></html>`);
        return;
      }

      if (reqUrl === '/broken-image') {
        securityHeaders(res);
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(`<!doctype html><html lang="en"><head>
          <meta name="viewport" content="width=device-width, initial-scale=1.0" />
          <meta name="description" content="Broken image fixture" />
          <title>Broken Image Fixture</title></head>
          <body><h1>Broken Image</h1><img src="/does-not-exist.png" alt="Missing asset" /></body></html>`);
        return;
      }

      if (reqUrl === '/mobile-overflow') {
        securityHeaders(res);
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(`<!doctype html><html lang="en"><head>
          <meta name="viewport" content="width=device-width, initial-scale=1.0" />
          <meta name="description" content="Mobile overflow fixture" />
          <title>Mobile Overflow Fixture</title></head>
          <body><div style="width:920px;height:40px;background:#445533;">Wide Container</div></body></html>`);
        return;
      }

      if (reqUrl === '/toggle-fix') {
        securityHeaders(res);
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        if (fixedBrokenPage) {
          res.end(cleanPageHtml('Fixed Application Page'));
        } else {
          res.end(`<!doctype html><html lang="en"><head>
            <meta name="viewport" content="width=device-width, initial-scale=1.0" />
            <meta name="description" content="Broken page before fix" />
            <title>Broken Before Fix</title></head>
            <body><img src="/missing-banner.png" alt="Missing banner" /></body></html>`);
        }
        return;
      }

      res.writeHead(404, { 'Content-Type': 'text/plain' });
      res.end('Not found');
    });

    await new Promise<void>(resolve => {
      server.listen(0, '127.0.0.1', () => resolve());
    });
    const addr = server.address();
    assert(addr && typeof addr === 'object');
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  after(async () => {
    agentWorker.stop();
    await closeSharedBrowser();
    await new Promise<void>(resolve => server.close(() => resolve()));

    // Remove temporary QA artifacts created during tests so production workspace starts clean
    const evidenceDir = path.resolve(DATA_DIR, 'evidence');
    const sandboxesDir = path.resolve(DATA_DIR, 'sandboxes');
    const stateFile = path.resolve(DATA_DIR, 'agent-state.json');
    const lockFile = path.resolve(DATA_DIR, 'worker.lock');
    fs.rmSync(evidenceDir, { recursive: true, force: true });
    fs.rmSync(sandboxesDir, { recursive: true, force: true });
    fs.rmSync(stateFile, { force: true });
    fs.rmSync(lockFile, { force: true });
  });

  it('Scenario A: Clean page passes real Playwright Chromium inspection with 0 findings', async () => {
    const res = await performWebsiteScan(`${baseUrl}/clean`, {
      internalTestOrigin: baseUrl,
      forceRefresh: true,
    });
    assert.equal(res.success, true);
    assert.equal(res.engine, 'playwright-chromium');
    assert.equal(res.summary.statusCode, 200);
    assert.equal(res.findings.length, 0);
    assert.ok(res.summary.desktopScreenshotUrl?.startsWith('/api/evidence/'));
    assert.ok(res.summary.mobileScreenshotUrl?.startsWith('/api/evidence/'));
  });

  it('Scenario B: Real browser detects runtime JavaScript ReferenceError', async () => {
    const res = await performWebsiteScan(`${baseUrl}/js-error`, {
      internalTestOrigin: baseUrl,
      forceRefresh: true,
    });
    const jsFinding = res.findings.find(f => f.category === 'javascript');
    assert.ok(jsFinding, 'Expected JavaScript runtime finding');
    assert.equal(jsFinding.severity, 'high');
    assert.equal(jsFinding.confidence, 'confirmed');
    assert.match(jsFinding.evidence, /brokenWidgetInit/);
    assert.ok(jsFinding.screenshotRef);
    assert.ok(jsFinding.reproductionSteps && jsFinding.reproductionSteps.length > 0);
  });

  it('Scenario C: Real browser detects HTTP 500 failed subresource/network request', async () => {
    const res = await performWebsiteScan(`${baseUrl}/network-error`, {
      internalTestOrigin: baseUrl,
      forceRefresh: true,
    });
    const netFinding = res.findings.find(f => f.category === 'network');
    assert.ok(netFinding, 'Expected failed network finding');
    assert.equal(netFinding.severity, 'critical');
    assert.match(netFinding.evidence, /500/);
  });

  it('Scenario D: Real browser detects broken image (naturalWidth === 0 / HTTP 404)', async () => {
    const res = await performWebsiteScan(`${baseUrl}/broken-image`, {
      internalTestOrigin: baseUrl,
      forceRefresh: true,
    });
    const imgFinding = res.findings.find(
      f => f.category === 'broken-links' && f.affectedUrl.includes('does-not-exist.png')
    );
    assert.ok(imgFinding, 'Expected broken image finding');
    assert.equal(imgFinding.severity, 'high');
  });

  it('Scenario E: Real mobile viewport (390x844) detects horizontal layout overflow', async () => {
    const res = await performWebsiteScan(`${baseUrl}/mobile-overflow`, {
      internalTestOrigin: baseUrl,
      forceRefresh: true,
    });
    const respFinding = res.findings.find(f => f.category === 'responsive');
    assert.ok(respFinding, 'Expected mobile responsive overflow finding');
    assert.equal(respFinding.severity, 'high');
    assert.match(respFinding.evidence, /920|exceeds/);
  });

  it('Scenario F & G: Validates 10-section directive, secret/scope rejection, approval gates, and isolated sandbox diff apply', () => {
    // Secret & path traversal rejection
    const unsafeAiText = `
### Files Changed
- ../../etc/passwd
- .env

### Proposed Fixes
- Hardcoded key: AIzaSyDTestSecretKey123456789012345

\`\`\`diff
--- a/.env
+++ b/.env
@@ -1 +1 @@
+SECRET_KEY=hunter2
\`\`\`
`;
    const safety = validateAiResponseSafety(unsafeAiText, ['../../etc/passwd', '.env']);
    assert.equal(safety.withinAuthorizedScope, false);
    assert.equal(safety.secretExposureDetected, true);
    assert.ok(safety.scopeViolations.length >= 2);
    assert.ok(safety.secretFindings.length >= 1);

    // Safe unified diff sandbox patch application
    const safeDiff = `
### Files Changed
- src/demoSandboxTarget.txt

### Proposed Fixes
- Updated header text safely

\`\`\`diff
--- a/src/demoSandboxTarget.txt
+++ b/src/demoSandboxTarget.txt
@@ -1,2 +1,2 @@
-old line
+new fixed line
 same line
\`\`\`

### Verification Tests
- Assert new fixed line renders cleanly
`;
    const safeAnalysis = analyzeRepairResponse(safeDiff, '- Issue: demo target');
    assert.equal(safeAnalysis.validProposedChange, true);
    assert.equal(safeAnalysis.withinAuthorizedScope, true);
    assert.equal(safeAnalysis.secretExposureDetected, false);
    assert.equal(safeAnalysis.unresolvedErrors.length, 0);

    const sandboxSource = path.resolve(DATA_DIR, 'sandboxes/src-seed-test');
    fs.mkdirSync(path.resolve(sandboxSource, 'src'), { recursive: true });
    fs.writeFileSync(path.resolve(sandboxSource, 'src/demoSandboxTarget.txt'), 'old line\nsame line\n', 'utf-8');

    const rejectedBatch = applyApprovedPatchToSandbox('sess-qa-reject', safeDiff, ['src/demoSandboxTarget.txt', '../../escape.txt'], {
      sourceRootDir: sandboxSource,
    });
    assert.equal(rejectedBatch.applied, false);
    assert.match(rejectedBatch.summary, /traversal|Out-of-scope/i);

    const applyResult = applyApprovedPatchToSandbox('sess-qa-patch', safeDiff, ['src/demoSandboxTarget.txt'], {
      sourceRootDir: sandboxSource,
    });
    assert.equal(applyResult.applied, true);
    assert.ok(applyResult.filesWritten.includes('src/demoSandboxTarget.txt'));

    const patchedContent = fs.readFileSync(path.resolve(applyResult.workspacePath, 'src/demoSandboxTarget.txt'), 'utf-8');
    assert.match(patchedContent, /new fixed line/);
    fs.rmSync(sandboxSource, { recursive: true, force: true });
  });

  it('Scenario H & I: Bounded retries (max 3), unresolved task creation on failure/rejection, and full FIXED verification after repair', async () => {
    fixedBrokenPage = false;
    agentWorker.setSubmissionMode('manual_handoff');

    const session = await agentWorker.startSession(`${baseUrl}/toggle-fix`, 'website_url', 'proj-qa', 'QA Project', {
      maxAttempts: 2,
      internalTestOrigin: baseUrl,
    });

    assert.equal(session.attempts.length, 1);
    const prompt = session.attempts[0].prompt;
    assert.match(prompt, /## 1\. PROBLEM DESCRIPTION/);
    assert.match(prompt, /## 10\. TESTING REQUIREMENTS/);

    // Submit a fix response that touches a protected file to test approval gate & rejection
    const sensitiveResponse = `
### Files Changed
- src/server/auth.ts

### Proposed Fixes
- Modify auth.ts token handler

\`\`\`diff
--- a/src/server/auth.ts
+++ b/src/server/auth.ts
@@ -1 +1 @@
-old
+new
\`\`\`

### Verification Tests
- Check /broken-image missing asset route
`;
    const gatedSession = await agentWorker.collectAndAnalyzeResponse(sensitiveResponse, 'ai_studio_manual');
    assert.equal(gatedSession.status, 'awaiting_approval');
    agentWorker.rejectCurrentGate('Rejected unsafe auth edit');
    const tasksAfterReject = agentWorker.getTasks('proj-qa');
    assert.ok(tasksAfterReject.some(t => t.suggestedBy === 'verification_failure'), 'Rejected gate must queue unresolved task');

    // Now test verification failure -> retry -> maxAttempts -> unresolved task, then flip fix and verify pass
    fixedBrokenPage = false;
    const retrySession = await agentWorker.startSession(`${baseUrl}/toggle-fix`, 'website_url', 'proj-qa2', 'QA Retry', {
      maxAttempts: 2,
      internalTestOrigin: baseUrl,
    });
    assert.equal(retrySession.attempts.length, 1);

    const normalPatchResponse = `
### Files Changed
- public/index.html

### Proposed Fixes
- Replace missing-banner.png path

\`\`\`diff
--- a/public/index.html
+++ b/public/index.html
@@ -1 +1 @@
-<img src="/missing-banner.png" />
+<img src="/assets/logo.png" alt="Logo" />
\`\`\`

### Verification Tests
- Verify missing-banner.png returns 0 broken images
`;
    const afterFirstFail = await agentWorker.collectAndAnalyzeResponse(normalPatchResponse, 'ai_studio_manual');
    assert.equal(afterFirstFail.status, 'awaiting_approval');

    // Approve gate while site is STILL broken -> runs verification, fails, awaits retry or queues after maxAttempts
    const approvedFail = await agentWorker.approveCurrentGate();
    assert.ok(approvedFail);
    assert.equal(approvedFail.attempts.length, 2, 'Failed verification on attempt 1 should advance to attempt 2');

    // Submit again & approve while STILL broken -> reaches maxAttempts (2) -> stage FAILED & unresolved task created
    await agentWorker.collectAndAnalyzeResponse(normalPatchResponse, 'ai_studio_manual');
    const maxReached = await agentWorker.approveCurrentGate();
    assert.ok(maxReached);
    assert.equal(maxReached.stage, 'FAILED');
    const unresolvedQueue = agentWorker.getTasks('proj-qa2');
    assert.ok(unresolvedQueue.some(t => t.suggestedBy === 'verification_failure'));

    // Now apply the actual fix on the target server and run verification again -> FIXED!
    fixedBrokenPage = true;
    const verifiedSession = await agentWorker.runVerification();
    assert.equal(verifiedSession.stage, 'COMPLETED');
    assert.equal(verifiedSession.verifiedFixesCount, 1);
    assert.equal(verifiedSession.remainingIssuesCount, 0);
  });

  it('Scenario J & K: Worker restarts recover interrupted running jobs cleanly & secrets are redacted in logs', async () => {
    const stateFile = path.resolve(DATA_DIR, 'agent-state.json');
    const interruptedState = {
      status: 'running',
      currentStage: 'INSPECT',
      activeProjectId: 'proj-recover',
      activeProjectName: 'RecoveryApp',
      submissionMode: 'manual_handoff',
      activeSession: {
        id: 'rep-recover-1',
        projectId: 'proj-recover',
        projectName: 'RecoveryApp',
        targetType: 'website_url',
        target: 'https://example.com',
        stage: 'INSPECT',
        status: 'running',
        attempts: [],
        maxAttempts: 3,
        detectedIssuesCount: 0,
        verifiedFixesCount: 0,
        remainingIssuesCount: 0,
        auditLog: [],
        autoProcessApproved: false,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
      issues: [],
      tasks: [],
      sessionsHistory: [],
      globalAuditLogs: [],
      schedule: {
        enabled: false,
        intervalMinutes: 60,
        lastRunStatus: 'running',
        runCount: 1,
        recoveredInterruptedJobsCount: 0,
      },
    };
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(stateFile, JSON.stringify(interruptedState, null, 2), 'utf-8');

    // Run fresh child process importing agentWorker.ts to verify durable disk recovery
    const script = `import { agentWorker } from './src/server/agentWorker.ts'; const d = agentWorker.getDashboardState(); console.log(JSON.stringify({ status: d.status, stage: d.currentStage, recovered: d.schedule.recoveredInterruptedJobsCount }));`;
    const { stdout } = await execFileAsync('node', ['--input-type=module', '-e', script], { cwd: PROJECT_ROOT });
    const parsed = JSON.parse(stdout.trim().split('\n').pop() || '{}');
    assert.equal(parsed.status, 'paused');
    assert.equal(parsed.stage, 'PAUSED');
    assert.ok(parsed.recovered >= 1);

    // Verify SSRF block even with validatePublicUrl directly
    const localhostCheck = await validatePublicUrl('http://127.0.0.1:3000');
    assert.equal(localhostCheck.valid, false);
    const metadataCheck = await validatePublicUrl('http://169.254.169.254/latest/meta-data/');
    assert.equal(metadataCheck.valid, false);

    // Verify log redaction
    const redacted = redactSensitiveText('token=abc12345 AIzaSyA12345678901234567890123456 Bearer mysecrettoken123');
    assert.equal(redacted.includes('AIzaSyA12345678901234567890123456'), false);
    assert.equal(redacted.includes('mysecrettoken123'), false);
  });
});
