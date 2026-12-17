import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { GoogleGenAI } from '@google/genai';
import { performWebsiteScan } from './scanner.ts';
import { validateAiResponseSafety, applyApprovedPatchToSandbox } from './workspacePatcher.ts';
import { logStructured, redactSensitiveText } from './logger.ts';
import type {
  RepairStage,
  AgentStatus,
  RepairSession,
  RepairAttempt,
  RepairAuditEntry,
  ResponseAnalysis,
  VerificationEvidence,
  AfterFixTask,
  AgentDashboardState,
  ScanFinding,
  TrackedIssue
} from '../types.ts';

const execFileAsync = promisify(execFile);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROJECT_ROOT = path.resolve(__dirname, '../..');
const STATE_FILE_PATH = path.resolve(PROJECT_ROOT, 'data/agent-state.json');
const WORKER_LOCK_PATH = path.resolve(PROJECT_ROOT, 'data/worker.lock');

const SEVERITY_RANK: Record<string, number> = {
  critical: 4,
  high: 3,
  medium: 2,
  low: 1,
};

const DEFAULT_MAX_RETRIES = Math.min(5, Math.max(1, Number(process.env.STUDIOFIX_MAX_RETRIES || 3) || 3));

// Strictly internal map for programmatic QA test origins (never exposed via HTTP API)
const sessionInternalTestOrigins = new Map<string, string>();
let activeAbortController: AbortController | null = null;
let schedulerExecuting = false;

const globalWorkerRef = globalThis as unknown as {
  __studioFixSchedulerInterval?: NodeJS.Timeout | null;
  __studioFixWorkerBooted?: boolean;
};

function hasSensitiveOrArchitecturalGate(text: string): { reason: string; isProductionGate: boolean } | null {
  const lower = text.toLowerCase();
  if (/(password|cookie|session_token|private_key|oauth_secret|secret_key|credit_card|api_secret|secret management|auth\.ts|firestore\.rules)/i.test(lower)) {
    return {
      reason: 'Sensitive credential, authentication, or security rule change detected; paused for explicit human approval.',
      isProductionGate: false,
    };
  }
  if (/(drop table|schema migration|database migration|production deploy|deploy to production|merge to main|architectural rewrite|delete database|destructive operation)/i.test(lower)) {
    return {
      reason: 'Production deployment, database migration, or destructive change detected; explicit human approval required.',
      isProductionGate: true,
    };
  }
  return null;
}

// Single authoritative worker state persisted on disk
interface WorkerState {
  status: AgentStatus;
  currentStage: RepairStage;
  activeProjectId: string;
  activeProjectName: string;
  submissionMode: 'auto_gemini_api' | 'manual_handoff';
  activeSession: RepairSession | null;
  issues: TrackedIssue[]; // Authoritative single source of truth across Dashboard, Tasks, History, Audit Log
  tasks: AfterFixTask[];
  sessionsHistory: RepairSession[];
  globalAuditLogs: RepairAuditEntry[];
  schedule: {
    enabled: boolean;
    intervalMinutes: number;
    nextRunAt?: string;
    targetUrl?: string;
    projectId?: string;
    lastRunAt?: string;
    lastRunStatus: 'never' | 'running' | 'success' | 'failed';
    lastRunSummary?: string;
    lastRunDurationMs?: number;
    runCount: number;
    workerHeartbeatAt?: string;
    recoveredInterruptedJobsCount: number;
  };
}

function getDefaultState(): WorkerState {
  const apiKey = process.env.GEMINI_API_KEY;
  const hasKey = Boolean(apiKey && apiKey !== 'MY_GEMINI_API_KEY' && apiKey.trim().length > 0);
  return {
    status: 'idle',
    currentStage: 'IDLE',
    activeProjectId: 'proj-wintershield',
    activeProjectName: 'WinterShield',
    submissionMode: hasKey ? 'auto_gemini_api' : 'manual_handoff',
    activeSession: null,
    issues: [],
    tasks: [],
    sessionsHistory: [],
    globalAuditLogs: [],
    schedule: {
      enabled: false,
      intervalMinutes: 60,
      targetUrl: 'https://example.com',
      projectId: 'proj-wintershield',
      lastRunStatus: 'never',
      runCount: 0,
      recoveredInterruptedJobsCount: 0,
    },
  };
}

let workerState: WorkerState = getDefaultState();
let stateLoaded = false;

function addAuditEntry(
  stage: RepairStage,
  action: string,
  details: string,
  actor: 'agent' | 'user' | 'system' = 'agent'
): void {
  const entry: RepairAuditEntry = {
    id: `audit-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
    timestamp: new Date().toISOString(),
    stage,
    action,
    details,
    actor,
    sessionId: workerState.activeSession?.id,
  };

  workerState.globalAuditLogs.unshift(entry);
  if (workerState.globalAuditLogs.length > 100) {
    workerState.globalAuditLogs = workerState.globalAuditLogs.slice(0, 100);
  }

  if (workerState.activeSession) {
    workerState.activeSession.auditLog.unshift(entry);
    workerState.activeSession.updatedAt = new Date().toISOString();
  }
  saveState();
}

function syncSessionCountersFromIssues(session: RepairSession): void {
  const sessionIssues = workerState.issues.filter(
    i => i.projectId === session.projectId && i.target === session.target
  );
  session.detectedIssuesCount = sessionIssues.length;
  session.verifiedFixesCount = sessionIssues.filter(i => i.status === 'fixed').length;
  session.remainingIssuesCount = sessionIssues.filter(i => i.status !== 'fixed').length;
}

function loadState(forceFromDisk = false): void {
  if (stateLoaded && !forceFromDisk) return;

  const defaults = getDefaultState();
  try {
    if (fs.existsSync(STATE_FILE_PATH)) {
      const raw = fs.readFileSync(STATE_FILE_PATH, 'utf-8');
      const parsed = JSON.parse(raw);

      workerState = {
        ...defaults,
        ...parsed,
        issues: Array.isArray(parsed.issues) ? parsed.issues : [],
        tasks: Array.isArray(parsed.tasks) ? parsed.tasks : [],
        sessionsHistory: Array.isArray(parsed.sessionsHistory) ? parsed.sessionsHistory : [],
        globalAuditLogs: Array.isArray(parsed.globalAuditLogs) ? parsed.globalAuditLogs : [],
        schedule: { ...defaults.schedule, ...(parsed.schedule || {}) },
      };
      delete (workerState as unknown as Record<string, unknown>).metrics;

      // Recover interrupted jobs if the server restarted mid-execution
      let recovered = false;
      if (workerState.status === 'running') {
        workerState.status = 'paused';
        workerState.currentStage = 'PAUSED';
        if (workerState.activeSession) {
          workerState.activeSession.status = 'paused';
          workerState.activeSession.stage = 'PAUSED';
          workerState.activeSession.pauseReason = 'Recovered interrupted autonomous repair job after worker restart. Click Resume to continue.';
        }
        workerState.schedule.recoveredInterruptedJobsCount = (workerState.schedule.recoveredInterruptedJobsCount || 0) + 1;
        recovered = true;
      }
      if (workerState.schedule.lastRunStatus === 'running') {
        workerState.schedule.lastRunStatus = 'failed';
        workerState.schedule.lastRunSummary = 'Scheduled job interrupted by worker restart and recovered.';
        workerState.schedule.recoveredInterruptedJobsCount = (workerState.schedule.recoveredInterruptedJobsCount || 0) + 1;
        recovered = true;
      }

      stateLoaded = true;
      if (recovered) {
        addAuditEntry('PAUSED', 'Recovered interrupted job', 'Worker reboot detected mid-run; state recovered safely from disk and paused for review.', 'system');
      }
    } else {
      stateLoaded = true;
      saveState();
    }
  } catch (err) {
    console.warn('Failed to load agent-state.json, initializing clean defaults:', err);
    workerState = defaults;
    stateLoaded = true;
    saveState();
  }
}

function saveState(): void {
  try {
    const dir = path.dirname(STATE_FILE_PATH);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    fs.writeFileSync(STATE_FILE_PATH, JSON.stringify(workerState, null, 2), 'utf-8');
  } catch (err) {
    console.error('Failed to save agent state to disk:', err);
  }
}

// -------------------------------------------------------------
// Real Google AI Studio / Gemini API Integration Layer
// -------------------------------------------------------------
export function getAiStudioIntegrationStatus(): {
  available: boolean;
  method: 'server_gemini_api' | 'manual_handoff';
  buildModeApiSupported: boolean;
  model: string;
  lastPing: string;
  notes: string;
} {
  const apiKey = process.env.GEMINI_API_KEY;
  const isKeyPresent = Boolean(apiKey && apiKey !== 'MY_GEMINI_API_KEY' && apiKey.trim().length > 0);

  return {
    available: isKeyPresent,
    method: isKeyPresent ? 'server_gemini_api' : 'manual_handoff',
    buildModeApiSupported: false,
    model: 'gemini-4-hydrogen',
    lastPing: new Date().toISOString(),
    notes: isKeyPresent
      ? 'Authenticated Gemini Interactions API connected server-side for repair generation. Google AI Studio Build workspace has no external write API; manual Build handoff handles workspace application.'
      : 'No GEMINI_API_KEY configured. Using manual Google AI Studio handoff.',
  };
}

async function callGeminiApiForRepair(promptText: string, signal?: AbortSignal): Promise<string> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new Error('GEMINI_API_KEY not configured. Falling back to manual AI Studio handoff.');
  }

  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: { 'User-Agent': 'aistudio-build' },
      timeout: 15000,
    },
  });

  const maxTransientAttempts = 2;
  let lastError: unknown;

  for (let i = 0; i < maxTransientAttempts; i++) {
    if (signal?.aborted) {
      throw new Error('Repair generation aborted by operator.');
    }

    try {
      const timeoutPromise = new Promise<never>((_, reject) => {
        const timer = setTimeout(() => reject(new Error('Gemini API request timed out after 16s.')), 16000);
        if (signal) {
          signal.addEventListener('abort', () => {
            clearTimeout(timer);
            reject(new Error('Repair generation aborted by operator.'));
          }, { once: true });
        }
      });

      const interaction = await Promise.race([
        ai.interactions.create({
          model: 'gemini-4-hydrogen',
          input: promptText,
          system_instruction: `You are an autonomous software repair engineer integrated via the Google Gemini API.
Inspect the repair directive and return surgical code diffs and verification steps.
Do NOT claim files were already applied to production; provide exact diffs for review.
Never include secrets, tokens, or arbitrary shell execution commands.
Use these exact markdown headings:
### Files Changed
### Proposed Fixes
### Code Diffs
### Verification Tests`,
          store: false,
        }),
        timeoutPromise,
      ]);

      const text = interaction.output_text?.trim() || '';
      if (!text) {
        throw new Error('Gemini API returned an empty response.');
      }
      return text;
    } catch (err: unknown) {
      lastError = err;
      const msg = err instanceof Error ? err.message : String(err);
      // Never retry daily quota exhaustion (429) or abort or auth failures
      if (signal?.aborted || /429|rate limit|quota|unauthorized|401|403/i.test(msg)) {
        throw err;
      }
      if (i < maxTransientAttempts - 1) {
        const backoffMs = 1000 * Math.pow(2, i);
        await new Promise(resolve => setTimeout(resolve, backoffMs));
      }
    }
  }

  throw lastError instanceof Error ? lastError : new Error('Gemini API call failed.');
}

// -------------------------------------------------------------
// Enhanced Response & Code Diff Parser
// -------------------------------------------------------------
export function analyzeRepairResponse(responseText: string, originalPrompt: string): ResponseAnalysis {
  const filesSet = new Set<string>();

  // 1. Parse unified diff headers (--- a/path, +++ b/path)
  const diffHeaderMatches = responseText.matchAll(/^(?:---|\+\+\+)\s+(?:[ab]\/)?([a-zA-Z0-9_\-./]+\.[a-zA-Z0-9]+)/gm);
  for (const m of diffHeaderMatches) {
    if (m[1] && !m[1].includes('node_modules')) filesSet.add(m[1].trim());
  }

  // 2. Parse fenced code block file comments (e.g., ```ts:src/App.tsx or // File: src/App.tsx)
  const codeHeaderMatches = responseText.matchAll(/(?:file|path|update|modify|in)\s*[:`'"]\s*([a-zA-Z0-9_\-./]+\.(?:tsx|ts|jsx|js|html|css|json|rules|md|py|yml|yaml))/gi);
  for (const m of codeHeaderMatches) {
    if (m[1] && !m[1].includes('node_modules')) filesSet.add(m[1].trim());
  }

  // 3. Parse bulleted file lists (- `src/server/scanner.ts` or - src/index.html)
  const bulletFileMatches = responseText.matchAll(/^[*-]\s+`?([a-zA-Z0-9_\-./]+\.(?:tsx|ts|jsx|js|html|css|json|rules|md|py))`?/gm);
  for (const m of bulletFileMatches) {
    if (m[1] && !m[1].includes('node_modules')) filesSet.add(m[1].trim());
  }

  // 4. Count code / diff blocks
  const codeBlockMatches = responseText.match(/```[\s\S]*?```/g) || [];
  const diffHunkMatches = responseText.match(/^@@\s+-\d+(?:,\d+)?\s+\+\d+(?:,\d+)?\s+@@/gm) || [];
  const diffBlocksCount = codeBlockMatches.length + diffHunkMatches.length;

  // 5. Extract Proposed Fixes section
  const fixes: string[] = [];
  const fixSectionMatch = responseText.match(/(?:###?\s*(?:Reported Fixes|Proposed Fixes|Fixes Applied|Changes Made)|Fix:)([\s\S]*?)(?:###|$)/i);
  if (fixSectionMatch && fixSectionMatch[1]) {
    const lines = fixSectionMatch[1]
      .split('\n')
      .filter(l => l.trim().startsWith('-') || l.trim().startsWith('*') || /^\d+\./.test(l.trim()));
    lines.forEach(l => {
      const cleaned = l.replace(/^[*\-\d.]+\s*/, '').trim();
      if (cleaned) fixes.push(cleaned);
    });
  }
  if (fixes.length === 0 && diffBlocksCount > 0) {
    fixes.push(`Provided ${diffBlocksCount} code/diff block(s) addressing the directive.`);
  } else if (fixes.length === 0) {
    fixes.push('Textual repair guidance provided without structured fix bullets.');
  }

  // 6. Extract Proposed Verification Tests
  const proposedTests: string[] = [];
  const testSectionMatch = responseText.match(/(?:###?\s*(?:Verification Tests|Tests|Test Plan|Testing))([\s\S]*?)(?:###|$)/i);
  if (testSectionMatch && testSectionMatch[1]) {
    const lines = testSectionMatch[1]
      .split('\n')
      .filter(l => l.trim().startsWith('-') || l.trim().startsWith('*') || /^\d+\./.test(l.trim()) || l.includes('curl ') || l.includes('npm '));
    lines.forEach(l => {
      const cleaned = l.replace(/^[*\-\d.]+\s*/, '').trim();
      if (cleaned) proposedTests.push(cleaned);
    });
  }

  // 7. Detect Unresolved Issues / Incomplete Markers
  const unresolved: string[] = [];
  if (/\b(todo|fixme|tbd|cannot complete|unable to verify|still failing|unresolved|manual configuration required)\b/i.test(responseText)) {
    unresolved.push('AI response contains TODO/FIXME or explicitly flagged unresolved steps.');
  }
  if (filesSet.size === 0 && diffBlocksCount === 0) {
    unresolved.push('Response did not include concrete file paths or code diffs.');
  }

  // 8. Missing tests detection
  const missingTests: string[] = [];
  if (proposedTests.length === 0 && !/\b(test|assert|expect|verify|curl|tsc|vitest|jest)\b/i.test(responseText)) {
    missingTests.push('No verification tests or assertions were specified in the response.');
  }

  // 9. Compare against original directive keywords
  const issueLine = originalPrompt.match(/- Issue:\s*(.+)/)?.[1]?.trim() || '';
  const coversIssueKeywords = issueLine
    ? issueLine.toLowerCase().split(/\s+/).filter(w => w.length > 4).some(w => responseText.toLowerCase().includes(w))
    : true;

  if (!coversIssueKeywords) {
    unresolved.push(`Response does not clearly reference the target issue ("${issueLine}").`);
  }

  const safety = validateAiResponseSafety(responseText, Array.from(filesSet));
  if (!safety.validProposedChange) {
    unresolved.push('Response lacks a concrete file path and code diff/patch block.');
  }
  if (!safety.withinAuthorizedScope) {
    unresolved.push(...safety.scopeViolations);
  }
  if (safety.secretExposureDetected) {
    unresolved.push(...safety.secretFindings);
  }

  const needsFollowup = unresolved.length > 0;

  return {
    filesChanged: Array.from(filesSet).slice(0, 12),
    reportedFixes: fixes.slice(0, 8),
    proposedTests: proposedTests.slice(0, 8),
    unresolvedErrors: unresolved,
    missingTests,
    diffBlocksCount,
    validProposedChange: safety.validProposedChange,
    withinAuthorizedScope: safety.withinAuthorizedScope,
    scopeViolations: safety.scopeViolations,
    secretExposureDetected: safety.secretExposureDetected,
    secretFindings: safety.secretFindings,
    comparisonNotes: `Parsed ${filesSet.size} file(s), ${diffBlocksCount} code/diff block(s), ${fixes.length} proposed fix(es), ${proposedTests.length} test(s). Scope=${safety.withinAuthorizedScope ? 'OK' : 'VIOLATION'}, Secrets=${safety.secretExposureDetected ? 'EXPOSED' : 'CLEAN'}.`,
    needsFollowupCycle: needsFollowup,
    codeDiffSummary: redactSensitiveText(responseText.slice(0, 360)) + (responseText.length > 360 ? '...' : ''),
  };
}

// -------------------------------------------------------------
// Real Automated Verification with Before/After & Regression Checks
// -------------------------------------------------------------
export async function verifyRepair(
  session: RepairSession,
  trackedIssue?: TrackedIssue,
  reinspectUrl?: string,
  internalTestOrigin?: string
): Promise<VerificationEvidence> {
  const testsRun: string[] = [];
  let passed = false;
  let evidence = '';
  const beforeEvidence = trackedIssue?.beforeEvidence || 'No prior baseline evidence captured.';
  const beforeScreenshotUrl = trackedIssue?.screenshotRef || session.beforeScreenshotUrl;
  let afterEvidence = '';
  let afterScreenshotUrl: string | undefined;
  let remainingErrorsCount: number | undefined;
  const regressions: string[] = [];

  if (session.targetType === 'website_url' || reinspectUrl) {
    const target = reinspectUrl || session.target;
    testsRun.push(`Playwright Browser Re-inspection on ${target}`);
    testsRun.push('Regression & Screenshot Comparison Check');

    try {
      const scanResult = await performWebsiteScan(target, {
        forceRefresh: true,
        captureScreenshots: true,
        signal: activeAbortController?.signal,
        internalTestOrigin: internalTestOrigin || sessionInternalTestOrigins.get(session.id),
      });
      const remainingFindings = scanResult.findings;
      remainingErrorsCount = remainingFindings.length;
      afterScreenshotUrl = scanResult.summary.desktopScreenshotUrl || scanResult.summary.mobileScreenshotUrl;

      afterEvidence = `[${scanResult.engine}] HTTP ${scanResult.summary.statusCode} (${scanResult.summary.responseTimeMs}ms), ${remainingFindings.length} open finding(s), Console Errors=${scanResult.summary.consoleErrorsCount ?? 0}, Failed Requests=${scanResult.summary.failedRequestsCount ?? 0}, Security Headers=${scanResult.summary.securityHeadersScore.passed}/${scanResult.summary.securityHeadersScore.total}.`;

      if (scanResult.summary.statusCode >= 500) {
        regressions.push(`HTTP server error ${scanResult.summary.statusCode} detected during verification`);
      }

      // Check for new findings not present in baseline session issues
      const knownTitles = new Set(
        workerState.issues
          .filter(i => i.projectId === session.projectId && i.target === target)
          .map(i => i.title.toLowerCase())
      );

      for (const f of remainingFindings) {
        if (!knownTitles.has(f.title.toLowerCase())) {
          regressions.push(`New regression finding detected: ${f.title} (${f.severity})`);
        }
      }

      if (session.currentIssueTitle) {
        const matchingIssue = remainingFindings.find(
          f => f.title.toLowerCase() === session.currentIssueTitle?.toLowerCase()
        );
        if (!matchingIssue && regressions.length === 0) {
          passed = true;
          evidence = `Verified RESOLVED on browser re-inspection: "${session.currentIssueTitle}" is no longer detected and 0 regressions were found.`;
        } else if (matchingIssue) {
          passed = false;
          afterEvidence += ` Original finding still present: ${matchingIssue.evidence}`;
          evidence = `Issue "${session.currentIssueTitle}" is still detected on ${target}. (${matchingIssue.evidence})`;
        } else {
          passed = false;
          evidence = `Original issue cleared, but ${regressions.length} regression(s) detected: ${regressions.join('; ')}`;
        }
      } else {
        passed = remainingFindings.length === 0 && regressions.length === 0;
        evidence = `Re-scanned ${target}: ${remainingFindings.length} remaining finding(s).`;
      }
    } catch (err: unknown) {
      passed = false;
      afterEvidence = `Re-inspection failed: ${err instanceof Error ? err.message : 'Network error'}`;
      evidence = afterEvidence;
      regressions.push('Target endpoint unreachable during verification');
    }
  } else {
    // Error report verification: audit response completeness, scope/secret safety + TypeScript check
    const latestAttempt = session.attempts[session.attempts.length - 1];
    const analysis = latestAttempt?.analysis;
    testsRun.push('AI Response & Scope/Secret Safety Check');

    if (!analysis) {
      passed = false;
      afterEvidence = 'No analyzed response available.';
      evidence = afterEvidence;
    } else if (analysis.secretExposureDetected || analysis.withinAuthorizedScope === false) {
      passed = false;
      regressions.push(...(analysis.scopeViolations || []), ...(analysis.secretFindings || []));
      afterEvidence = `Safety policy violation: ${regressions.join('; ')}`;
      evidence = afterEvidence;
    } else if (analysis.unresolvedErrors.length > 0) {
      passed = false;
      afterEvidence = `Unresolved errors: ${analysis.unresolvedErrors.join('; ')}`;
      evidence = afterEvidence;
    } else {
      testsRun.push('tsc --noEmit (Workspace TypeScript Regression Check)');
      try {
        await execFileAsync('npx', ['tsc', '--noEmit'], { cwd: PROJECT_ROOT, timeout: 20000 });
        afterEvidence = `tsc --noEmit exited 0. Files analyzed: ${analysis.filesChanged.join(', ') || 'none'}. Tests specified: ${analysis.proposedTests.length}.`;

        if (analysis.missingTests.length > 0 || latestAttempt.approvalStatus !== 'approved') {
          passed = false;
          evidence =
            latestAttempt.approvalStatus !== 'approved'
              ? 'Static check passed, awaiting human approval & sandbox patch review before marking FIXED.'
              : `Static check passed, but response is missing explicit verification tests (${analysis.missingTests[0]}). Marked NEEDS_REVIEW.`;
        } else {
          passed = true;
          evidence = `Passed TypeScript static check, scope/secret checks, ${analysis.proposedTests.length} test(s) defined, and human approval granted.${latestAttempt.workspaceApply?.applied ? ` Applied in isolated sandbox: ${latestAttempt.workspaceApply.workspacePath}` : ''}`;
        }
      } catch (tscErr: unknown) {
        passed = false;
        regressions.push('TypeScript compilation check failed');
        afterEvidence = `tsc --noEmit failed: ${tscErr instanceof Error ? tscErr.message : 'Compile error'}`;
        evidence = afterEvidence;
      }
    }
  }

  const outcome = passed
    ? 'FIXED'
    : regressions.length > 0 || (session.targetType === 'error_report' && !passed)
    ? 'NEEDS_REVIEW'
    : 'UNRESOLVED';

  return {
    verifiedAt: new Date().toISOString(),
    testsRun,
    passed,
    evidence,
    beforeEvidence,
    afterEvidence,
    beforeScreenshotUrl,
    afterScreenshotUrl,
    remainingErrorsCount,
    reinspectedUrl: reinspectUrl || (session.targetType === 'website_url' ? session.target : undefined),
    regressionsFound: regressions,
    outcome,
  };
}

// -------------------------------------------------------------
// Autonomous Engine Controller
// -------------------------------------------------------------
export const agentWorker = {
  getState(): WorkerState {
    loadState();
    return workerState;
  },

  getDashboardState(): AgentDashboardState {
    loadState();
    const integration = getAiStudioIntegrationStatus();
    const issues = workerState.issues;
    const detectedBugsCount = issues.length;
    const confirmedBugsCount = issues.filter(i => i.confidence !== 'possible').length;
    const verifiedFixesCount = issues.filter(i => i.status === 'fixed').length;
    const remainingIssuesCount = issues.filter(i => i.status !== 'fixed').length;

    const allSessions = [
      ...(workerState.activeSession ? [workerState.activeSession] : []),
      ...(workerState.sessionsHistory || []),
    ];
    const promptsGeneratedCount = allSessions.reduce(
      (sum, s) => sum + (s.attempts?.length || 0),
      0
    );
    const pendingApprovalsCount =
      (workerState.status === 'awaiting_approval' ? 1 : 0) +
      issues.filter(i => i.status === 'awaiting_approval').length;
    const retryCount = workerState.activeSession
      ? Math.max(0, (workerState.activeSession.attempts?.length || 0) - 1)
      : 0;
    const unresolvedTasksCount = workerState.tasks.filter(
      t => t.status !== 'completed' && t.status !== 'verified'
    ).length;

    if (workerState.activeSession) {
      syncSessionCountersFromIssues(workerState.activeSession);
      workerState.activeSession.promptsGeneratedCount = workerState.activeSession.attempts.length;
    }

    return {
      status: workerState.status,
      currentStage: workerState.currentStage,
      activeProjectId: workerState.activeProjectId,
      activeProjectName: workerState.activeProjectName,
      submissionMode: workerState.submissionMode,
      activeSession: workerState.activeSession || undefined,
      recentSessions: (workerState.sessionsHistory || []).slice(0, 10),
      issues,
      detectedBugsCount,
      confirmedBugsCount,
      verifiedFixesCount,
      remainingIssuesCount,
      promptsGeneratedCount,
      pendingApprovalsCount,
      retryCount,
      unresolvedTasksCount,
      aiStudioConnection: integration,
      schedule: {
        enabled: workerState.schedule.enabled,
        intervalMinutes: workerState.schedule.intervalMinutes,
        nextRunAt: workerState.schedule.nextRunAt,
        targetUrl: workerState.schedule.targetUrl,
        lastRunAt: workerState.schedule.lastRunAt,
        lastRunStatus: workerState.schedule.lastRunStatus,
        lastRunSummary: workerState.schedule.lastRunSummary,
        lastRunDurationMs: workerState.schedule.lastRunDurationMs,
        runCount: workerState.schedule.runCount,
        workerHeartbeatAt: workerState.schedule.workerHeartbeatAt,
        recoveredInterruptedJobsCount: workerState.schedule.recoveredInterruptedJobsCount,
      },
      recentAuditLogs: workerState.globalAuditLogs.slice(0, 30),
    };
  },

  setActiveProject(projectId: string, projectName: string): void {
    loadState();
    workerState.activeProjectId = projectId;
    workerState.activeProjectName = projectName;
    saveState();
  },

  setSubmissionMode(mode: 'auto_gemini_api' | 'manual_handoff'): void {
    loadState();
    workerState.submissionMode = mode;
    addAuditEntry(workerState.currentStage, 'Updated submission mode', `Switched submission mode to ${mode}.`, 'user');
    saveState();
  },

  setSchedule(config: { enabled: boolean; intervalMinutes: number; targetUrl?: string; projectId?: string }): void {
    loadState();
    workerState.schedule = {
      ...workerState.schedule,
      ...config,
      nextRunAt: config.enabled ? new Date(Date.now() + config.intervalMinutes * 60000).toISOString() : undefined,
    };
    addAuditEntry(
      workerState.currentStage,
      config.enabled ? 'Scheduled background inspection enabled' : 'Scheduled background inspection disabled',
      config.enabled
        ? `Target: ${workerState.schedule.targetUrl || 'none'}, every ${config.intervalMinutes} min (next run: ${workerState.schedule.nextRunAt}).`
        : 'Automatic schedule turned off.',
      'user'
    );
    saveState();
  },

  async startSession(
    target: string,
    targetType: 'website_url' | 'error_report',
    projectId?: string,
    projectName?: string,
    options: { maxAttempts?: number; internalTestOrigin?: string } = {}
  ): Promise<RepairSession> {
    loadState();
    const pid = projectId || workerState.activeProjectId;
    const pname = projectName || workerState.activeProjectName;

    if (activeAbortController) {
      activeAbortController.abort();
    }
    activeAbortController = new AbortController();

    const maxAttempts = Math.min(5, Math.max(1, options.maxAttempts ?? DEFAULT_MAX_RETRIES));

    const session: RepairSession = {
      id: `rep-sess-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
      projectId: pid,
      projectName: pname,
      targetType,
      target,
      stage: 'INSPECT',
      status: 'running',
      attempts: [],
      maxAttempts,
      promptsGeneratedCount: 0,
      detectedIssuesCount: 0,
      verifiedFixesCount: 0,
      remainingIssuesCount: 0,
      auditLog: [],
      autoProcessApproved: workerState.submissionMode === 'auto_gemini_api',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    if (options.internalTestOrigin) {
      sessionInternalTestOrigins.set(session.id, options.internalTestOrigin);
    }

    workerState.activeSession = session;
    workerState.status = 'running';
    workerState.currentStage = 'INSPECT';
    logStructured('info', 'agentWorker', 'session_started', { sessionId: session.id, targetType, target, projectId: pid });
    addAuditEntry('INSPECT', 'Started autonomous repair session', `Initialized session for ${targetType} "${target}" (${pname}).`, 'user');

    await this.stepForward();
    return workerState.activeSession!;
  },

  pause(reason: string = 'User paused execution'): void {
    loadState();
    if (workerState.status === 'running' || workerState.status === 'awaiting_approval') {
      workerState.status = 'paused';
      workerState.currentStage = 'PAUSED';
      if (workerState.activeSession) {
        workerState.activeSession.status = 'paused';
        workerState.activeSession.stage = 'PAUSED';
        workerState.activeSession.pauseReason = reason;
      }
      addAuditEntry('PAUSED', 'Paused by user', reason, 'user');
      saveState();
    }
  },

  async resume(): Promise<RepairSession | null> {
    loadState();
    if (workerState.status === 'paused' || workerState.status === 'awaiting_approval') {
      if (activeAbortController) {
        activeAbortController.abort();
      }
      activeAbortController = new AbortController();

      workerState.status = 'running';
      if (workerState.activeSession) {
        const session = workerState.activeSession;
        session.status = 'running';
        session.pauseReason = undefined;
        session.requiresHumanInput = false;

        if (session.stage === 'PAUSED') {
          if (session.attempts.length === 0) {
            session.stage = 'GENERATE_PROMPT';
          } else {
            const last = session.attempts[session.attempts.length - 1];
            session.stage = last.responseText ? 'VERIFY' : 'GENERATE_PROMPT';
          }
        }
        workerState.currentStage = session.stage;
        addAuditEntry(session.stage, 'Resumed execution', `Autonomous workflow resumed at stage ${session.stage}.`, 'user');
        saveState();

        if (session.stage === 'VERIFY') {
          return this.runVerification();
        }
        return this.stepForward();
      }
    }
    return workerState.activeSession;
  },

  async approveCurrentGate(options: { sourceRootDir?: string } = {}): Promise<RepairSession | null> {
    loadState();
    const session = workerState.activeSession;
    if (!session) return null;

    if (activeAbortController) {
      activeAbortController.abort();
    }
    activeAbortController = new AbortController();

    const currentAttempt = session.attempts[session.attempts.length - 1];
    if (currentAttempt) {
      currentAttempt.approvalStatus = 'approved';

      // Apply validated patch only inside an isolated sandbox workspace (never directly to live production)
      if (currentAttempt.responseText && currentAttempt.analysis) {
        const applyResult = applyApprovedPatchToSandbox(
          session.id,
          currentAttempt.responseText,
          currentAttempt.analysis.filesChanged,
          { sourceRootDir: options.sourceRootDir }
        );
        currentAttempt.workspaceApply = applyResult;
        addAuditEntry(
          'VERIFY',
          applyResult.applied ? 'Applied approved fix in isolated sandbox' : 'Recorded approved patch artifact in sandbox',
          applyResult.summary,
          'user'
        );
      }
    }

    session.requiresProductionApproval = false;
    session.requiresHumanInput = false;
    session.pauseReason = undefined;
    session.status = 'running';
    workerState.status = 'running';

    addAuditEntry('VERIFY', 'Human approval granted', 'Operator approved change/deployment gate; running verification.', 'user');

    if (session.stage === 'PAUSED' && session.attempts.length === 0) {
      session.stage = 'GENERATE_PROMPT';
      workerState.currentStage = 'GENERATE_PROMPT';
      saveState();
      return this.stepForward();
    }

    session.stage = 'VERIFY';
    workerState.currentStage = 'VERIFY';
    saveState();
    return this.runVerification();
  },

  rejectCurrentGate(reason: string = 'Operator rejected proposed change'): void {
    loadState();
    const session = workerState.activeSession;
    if (!session) return;

    const currentAttempt = session.attempts[session.attempts.length - 1];
    if (currentAttempt) {
      currentAttempt.approvalStatus = 'rejected';
    }
    const targetIssue = session.currentIssueId
      ? workerState.issues.find(i => i.id === session.currentIssueId)
      : undefined;
    if (targetIssue) {
      targetIssue.status = 'needs_review';
      targetIssue.updatedAt = new Date().toISOString();
    }

    // Preserve rejected item in unresolved follow-up task queue (Milestone 03 Step 9)
    this.enqueueUnresolvedTask(session, targetIssue, reason, currentAttempt?.verification?.beforeScreenshotUrl || targetIssue?.screenshotRef);

    session.status = 'paused';
    session.stage = 'PAUSED';
    session.requiresHumanInput = false;
    session.requiresProductionApproval = false;
    session.pauseReason = reason;
    workerState.status = 'paused';
    workerState.currentStage = 'PAUSED';
    addAuditEntry('PAUSED', 'Change rejected by operator', reason, 'user');
    saveState();
  },

  stop(): void {
    loadState();
    if (activeAbortController) {
      activeAbortController.abort();
      activeAbortController = null;
    }
    workerState.status = 'stopped';
    workerState.currentStage = 'IDLE';
    if (workerState.activeSession) {
      workerState.activeSession.status = 'stopped';
      syncSessionCountersFromIssues(workerState.activeSession);
      workerState.sessionsHistory.unshift(workerState.activeSession);
      if (workerState.sessionsHistory.length > 20) {
        workerState.sessionsHistory = workerState.sessionsHistory.slice(0, 20);
      }
    }
    logStructured('info', 'agentWorker', 'session_stopped');
    addAuditEntry('IDLE', 'Stopped session', 'Autonomous workflow stopped and active jobs cancelled by operator.', 'user');
    saveState();
  },

  enqueueUnresolvedTask(
    session: RepairSession,
    issue: TrackedIssue | undefined,
    failureReason: string,
    screenshotRef?: string
  ): AfterFixTask {
    const issueKey = issue?.id;
    const existing = issueKey
      ? workerState.tasks.find(t => t.issueId === issueKey && t.status !== 'verified' && t.status !== 'completed')
      : undefined;

    const evidenceSummary = [
      `Target: ${session.target}`,
      `Reason: ${failureReason}`,
      issue?.beforeEvidence ? `Baseline Evidence: ${issue.beforeEvidence}` : '',
      issue?.afterEvidence ? `Latest Check: ${issue.afterEvidence}` : '',
      screenshotRef ? `Screenshot: ${screenshotRef}` : '',
    ]
      .filter(Boolean)
      .join(' | ');

    if (existing) {
      existing.description = evidenceSummary;
      existing.status = 'pending';
      existing.updatedAt = new Date().toISOString();
      saveState();
      return existing;
    }

    const sev = issue?.severity || 'high';
    const task = this.createTask({
      projectId: session.projectId,
      sessionId: session.id,
      issueId: issue?.id,
      title: `Unresolved: ${issue?.title || session.currentIssueTitle || session.target}`,
      description: evidenceSummary,
      priority: sev === 'critical' ? 'critical' : sev === 'high' ? 'high' : 'medium',
      status: 'pending',
      dependsOn: [],
      suggestedBy: 'verification_failure',
    });
    return task;
  },

  // Advance workflow stage deterministically
  async stepForward(): Promise<RepairSession | null> {
    loadState();
    const session = workerState.activeSession;
    if (!session || workerState.status === 'stopped') return null;

    const stage = session.stage;

    switch (stage) {
      case 'INSPECT': {
        addAuditEntry('INSPECT', 'Running inspection', `Inspecting ${session.target}...`, 'agent');
        const now = new Date().toISOString();

        if (session.targetType === 'website_url') {
          try {
            const scan = await performWebsiteScan(session.target, {
              forceRefresh: true,
              captureScreenshots: true,
              signal: activeAbortController?.signal,
              internalTestOrigin: sessionInternalTestOrigins.get(session.id),
            });
            const sorted = [...scan.findings].sort(
              (a, b) => (SEVERITY_RANK[b.severity] || 0) - (SEVERITY_RANK[a.severity] || 0)
            );
            session.detectedIssues = sorted;
            session.beforeScreenshotUrl = scan.summary.desktopScreenshotUrl || scan.summary.mobileScreenshotUrl;

            // Reconcile into single authoritative issue registry (prevent duplicate accumulation!)
            for (const finding of sorted) {
              const dedupKey = `${session.projectId}::${session.target}::${finding.title.toLowerCase()}`;
              const existing = workerState.issues.find(i => i.dedupKey === dedupKey);
              if (existing) {
                existing.sessionId = session.id;
                existing.beforeEvidence = finding.evidence;
                existing.affectedUrl = finding.affectedUrl;
                existing.likelyCause = finding.likelyCause;
                existing.suggestedFix = finding.suggestedFix;
                existing.confidence = finding.confidence || 'confirmed';
                existing.screenshotRef = finding.screenshotRef || session.beforeScreenshotUrl;
                existing.updatedAt = now;
                if (existing.status === 'fixed') {
                  existing.status = 'unresolved';
                }
              } else {
                workerState.issues.unshift({
                  id: `iss-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
                  dedupKey,
                  projectId: session.projectId,
                  sessionId: session.id,
                  targetType: 'website_url',
                  target: session.target,
                  title: finding.title,
                  category: finding.category,
                  severity: finding.severity,
                  status: 'open',
                  affectedUrl: finding.affectedUrl,
                  likelyCause: finding.likelyCause,
                  suggestedFix: finding.suggestedFix,
                  confidence: finding.confidence || 'confirmed',
                  screenshotRef: finding.screenshotRef || session.beforeScreenshotUrl,
                  beforeEvidence: finding.evidence,
                  attemptsCount: 0,
                  createdAt: now,
                  updatedAt: now,
                });
              }
            }

            syncSessionCountersFromIssues(session);
            session.stage = 'DETECT';
            workerState.currentStage = 'DETECT';
            addAuditEntry(
              'DETECT',
              'Detected issues',
              `[${scan.engine}] Scan returned ${sorted.length} finding(s) (${session.remainingIssuesCount} open in authoritative tracker for ${session.target}).`,
              'agent'
            );
            saveState();

            if (session.remainingIssuesCount === 0) {
              session.stage = 'COMPLETED';
              session.status = 'idle';
              workerState.status = 'idle';
              workerState.currentStage = 'COMPLETED';
              addAuditEntry(
                'COMPLETED',
                'No open issues detected',
                `Scanned ${session.target} (HTTP ${scan.summary.statusCode}, ${scan.summary.responseTimeMs}ms) with 0 open findings. Note: Limited HTTP checks do not guarantee the entire website is bug-free.`,
                'agent'
              );
              workerState.sessionsHistory.unshift(session);
              saveState();
              return session;
            }
          } catch (err: unknown) {
            session.status = 'error';
            session.stage = 'FAILED';
            workerState.status = 'error';
            workerState.currentStage = 'FAILED';
            addAuditEntry('FAILED', 'Inspection error', err instanceof Error ? err.message : 'Failed to inspect', 'system');
            saveState();
            return session;
          }
        } else {
          // Error report target: upsert into authoritative issue registry
          const dedupKey = `${session.projectId}::error_report::${session.target.toLowerCase()}`;
          let issue = workerState.issues.find(i => i.dedupKey === dedupKey);
          if (!issue) {
            issue = {
              id: `iss-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
              dedupKey,
              projectId: session.projectId,
              sessionId: session.id,
              targetType: 'error_report',
              target: session.target,
              title: session.target,
              category: 'application',
              severity: 'high',
              status: 'open',
              beforeEvidence: `Reported error intake: ${session.target}`,
              attemptsCount: 0,
              createdAt: now,
              updatedAt: now,
            };
            workerState.issues.unshift(issue);
          } else {
            issue.sessionId = session.id;
            issue.updatedAt = now;
            if (issue.status === 'fixed') issue.status = 'unresolved';
          }

          syncSessionCountersFromIssues(session);
          session.stage = 'DETECT';
          workerState.currentStage = 'DETECT';
          addAuditEntry('DETECT', 'Registered issue', `Tracking error report "${session.target}" (${session.remainingIssuesCount} open).`, 'agent');
          saveState();
        }

        return this.stepForward();
      }

      case 'DETECT': {
        session.stage = 'PRIORITIZE';
        workerState.currentStage = 'PRIORITIZE';
        addAuditEntry('PRIORITIZE', 'Prioritizing issues', 'Ordering unresolved issues by severity (Critical -> High -> Medium -> Low).', 'agent');
        saveState();
        return this.stepForward();
      }

      case 'PRIORITIZE': {
        const openIssues = workerState.issues
          .filter(i => i.projectId === session.projectId && i.target === session.target && i.status !== 'fixed')
          .sort((a, b) => (SEVERITY_RANK[b.severity] || 0) - (SEVERITY_RANK[a.severity] || 0));

        const topIssue = openIssues[0];
        if (!topIssue) {
          session.stage = 'COMPLETED';
          session.status = 'idle';
          workerState.status = 'idle';
          workerState.currentStage = 'COMPLETED';
          syncSessionCountersFromIssues(session);
          addAuditEntry('COMPLETED', 'All targeted issues resolved', 'No open issues remain for this target.', 'system');
          workerState.sessionsHistory.unshift(session);
          saveState();
          return session;
        }

        topIssue.status = 'investigating';
        topIssue.updatedAt = new Date().toISOString();
        session.currentIssueId = topIssue.id;
        session.currentIssueTitle = topIssue.title;

        // Safety gate check
        const gate = hasSensitiveOrArchitecturalGate(`${session.target} ${topIssue.title} ${topIssue.beforeEvidence || ''}`);
        if (gate) {
          topIssue.status = 'awaiting_approval';
          session.stage = 'PAUSED';
          session.status = 'awaiting_approval';
          session.requiresHumanInput = true;
          session.requiresProductionApproval = gate.isProductionGate;
          session.pauseReason = gate.reason;
          workerState.status = 'awaiting_approval';
          workerState.currentStage = 'PAUSED';
          addAuditEntry('PAUSED', 'Safety gate triggered', gate.reason, 'system');
          saveState();
          return session;
        }

        session.stage = 'GENERATE_PROMPT';
        workerState.currentStage = 'GENERATE_PROMPT';
        addAuditEntry(
          'GENERATE_PROMPT',
          'Selected highest-priority issue',
          `Targeting [${topIssue.severity.toUpperCase()}] ${topIssue.title} (ID: ${topIssue.id}).`,
          'agent'
        );
        saveState();
        return this.stepForward();
      }

      case 'GENERATE_PROMPT': {
        const activeIssue = workerState.issues.find(i => i.id === session.currentIssueId);
        const issueAttempts = session.attempts.filter(a => a.issueId === session.currentIssueId);
        const attemptNum = issueAttempts.length + 1;

        if (attemptNum > session.maxAttempts) {
          if (activeIssue) {
            activeIssue.status = 'needs_review';
            activeIssue.updatedAt = new Date().toISOString();
          }
          session.status = 'awaiting_approval';
          session.stage = 'FAILED';
          session.requiresHumanInput = true;
          session.pauseReason = `Stopped after ${session.maxAttempts} attempts on "${session.currentIssueTitle}" without passing verification. Queued in unresolved tasks.`;
          workerState.status = 'awaiting_approval';
          workerState.currentStage = 'FAILED';
          this.enqueueUnresolvedTask(session, activeIssue, session.pauseReason, activeIssue?.screenshotRef || session.beforeScreenshotUrl);
          addAuditEntry('FAILED', 'Bounded retry limit reached — queued unresolved task', session.pauseReason, 'system');
          saveState();
          return session;
        }

        const previousAttempt = issueAttempts[issueAttempts.length - 1];
        const retryContext = previousAttempt?.verification
          ? `\n## PREVIOUS ATTEMPT FEEDBACK (Attempt ${previousAttempt.attemptNumber})\n- Outcome: ${previousAttempt.verification.outcome}\n- Before Evidence: ${previousAttempt.verification.beforeEvidence || 'N/A'}\n- After Evidence: ${previousAttempt.verification.afterEvidence || previousAttempt.verification.evidence}\n`
          : '';

        const matchingFinding = session.detectedIssues?.find(
          f => f.title.toLowerCase() === (activeIssue?.title || session.currentIssueTitle || '').toLowerCase()
        );
        const reproSteps = matchingFinding?.reproductionSteps?.length
          ? matchingFinding.reproductionSteps
          : [`Navigate to ${activeIssue?.affectedUrl || session.target}`, `Inspect condition matching: ${activeIssue?.title || session.currentIssueTitle}`];

        const promptText = `# GOOGLE AI STUDIO REPAIR DIRECTIVE (Attempt ${attemptNum}/${session.maxAttempts})

## 1. PROBLEM DESCRIPTION
- Project: ${session.projectName}
- Target: ${session.target}
- Issue ID: ${session.currentIssueId}
- Issue: ${session.currentIssueTitle || 'Unresolved Application Error'}
- Category / Severity / Confidence: ${activeIssue?.category || 'application'} / ${(activeIssue?.severity || 'high').toUpperCase()} / ${(activeIssue?.confidence || 'confirmed').toUpperCase()}

## 2. REPRODUCTION STEPS
${reproSteps.map((s, idx) => `${idx + 1}. ${s}`).join('\n')}

## 3. EVIDENCE & REFERENCES
- Affected URL: ${activeIssue?.affectedUrl || session.target}
- Observed Baseline Evidence: ${activeIssue?.beforeEvidence || 'See intake logs'}
${activeIssue?.screenshotRef || session.beforeScreenshotUrl ? `- Screenshot Reference: ${activeIssue?.screenshotRef || session.beforeScreenshotUrl}` : ''}
${matchingFinding?.logRef ? `- Log Reference: ${matchingFinding.logRef}` : ''}
${retryContext}
## 4. RELEVANT AFFECTED FILES
- Review target route/component templates and headers responsible for ${activeIssue?.affectedUrl || session.target}

## 5. ROOT-CAUSE ANALYSIS
- Likely Root Cause: ${activeIssue?.likelyCause || 'Requires code inspection against observed browser/HTTP telemetry'}

## 6. EXPECTED BEHAVIOR
- Resolving "${session.currentIssueTitle || 'target issue'}" removes the defect cleanly with zero new console errors, failed network requests, or layout regressions.

## 7. REQUIRED FIX
1. ${activeIssue?.suggestedFix || 'Resolve the detected issue while maintaining existing architecture and API contracts.'}
2. Provide unified code diffs (\`--- a/...\` / \`+++ b/...\`) or exact file-level patches.

## 8. CONSTRAINTS AGAINST UNNECESSARY CHANGES
- Minimal surgical fix only; do NOT rewrite unrelated architecture or introduce unnecessary dependencies.
- Never include API keys, credentials, or shell execution scripts.
- All production, auth, database migration, and security modifications require explicit human approval.

## 9. ACCEPTANCE CRITERIA
- Original finding "${session.currentIssueTitle || 'target issue'}" does not recur on real browser re-inspection.
- Zero regression findings across desktop (1280x800) and mobile (390x844) viewports.

## 10. TESTING REQUIREMENTS
1. Specify explicit automated tests (browser assertions, curl checks, or \`tsc --noEmit\`) verifying the fix.
2. Confirm edge cases and existing flows pass without console or network errors.
`;

        const newAttempt: RepairAttempt = {
          attemptNumber: attemptNum,
          issueId: session.currentIssueId,
          prompt: promptText,
          submissionMethod: workerState.submissionMode === 'auto_gemini_api' ? 'gemini_api' : 'ai_studio_manual',
          submittedAt: new Date().toISOString(),
          approvalStatus: 'pending',
        };

        session.attempts.push(newAttempt);
        session.promptsGeneratedCount = session.attempts.length;
        if (activeIssue) {
          activeIssue.attemptsCount = attemptNum;
          activeIssue.updatedAt = new Date().toISOString();
        }
        session.stage = 'SUBMIT';
        workerState.currentStage = 'SUBMIT';
        addAuditEntry('SUBMIT', 'Generated 10-section repair directive', `Directive prepared for attempt ${attemptNum}/${session.maxAttempts}.`, 'agent');
        saveState();

        const integration = getAiStudioIntegrationStatus();
        if (integration.available && workerState.submissionMode === 'auto_gemini_api' && session.autoProcessApproved) {
          return this.submitViaAiStudio(promptText);
        } else {
          if (activeIssue) activeIssue.status = 'awaiting_approval';
          session.status = 'awaiting_approval';
          session.requiresHumanInput = true;
          session.pauseReason = integration.available
            ? 'Manual AI Studio handoff mode active: Copy prompt to Google AI Studio Build and paste response.'
            : 'GEMINI_API_KEY not configured: Copy prompt to Google AI Studio and paste response.';
          workerState.status = 'awaiting_approval';
          saveState();
          return session;
        }
      }

      case 'SUBMIT': {
        session.stage = 'COLLECT_RESPONSE';
        workerState.currentStage = 'COLLECT_RESPONSE';
        saveState();
        return session;
      }

      default:
        return session;
    }
  },

  async submitViaAiStudio(promptText: string): Promise<RepairSession> {
    loadState();
    const session = workerState.activeSession;
    if (!session) throw new Error('No active repair session');

    const currentAttempt = session.attempts[session.attempts.length - 1];
    if (currentAttempt) {
      currentAttempt.submissionMethod = 'gemini_api';
    }

    addAuditEntry('SUBMIT', 'Submitting to authenticated Gemini API', 'Calling server-side Google Gemini Interactions API (gemini-4-hydrogen)...', 'agent');

    try {
      const responseText = await callGeminiApiForRepair(promptText, activeAbortController?.signal);
      return this.collectAndAnalyzeResponse(responseText, 'gemini_api');
    } catch (err: unknown) {
      const reasonMsg = redactSensitiveText(err instanceof Error ? err.message : 'API failure');
      addAuditEntry('SUBMIT', 'Gemini API submission failed', `${reasonMsg} — switched to manual AI Studio handoff.`, 'system');
      session.status = 'awaiting_approval';
      session.requiresHumanInput = true;
      session.pauseReason = `Gemini API fallback (${reasonMsg}). Copy the prompt above into Google AI Studio Build and paste the response.`;
      workerState.status = 'awaiting_approval';
      saveState();
      return session;
    }
  },

  async collectAndAnalyzeResponse(responseText: string, source: 'gemini_api' | 'ai_studio_manual'): Promise<RepairSession> {
    loadState();
    const session = workerState.activeSession;
    if (!session) throw new Error('No active repair session');

    const currentAttempt = session.attempts[session.attempts.length - 1];
    const targetIssue = workerState.issues.find(i => i.id === (currentAttempt?.issueId || session.currentIssueId));

    if (currentAttempt) {
      currentAttempt.responseReceivedAt = new Date().toISOString();
      currentAttempt.responseText = responseText;
      currentAttempt.submissionMethod = source;

      session.stage = 'ANALYZE';
      workerState.currentStage = 'ANALYZE';
      addAuditEntry('COLLECT_RESPONSE', 'Collected AI response', `Received ${responseText.length} chars via ${source}. Saved against issue ${targetIssue?.id || 'session'}.`, 'agent');

      const analysis = analyzeRepairResponse(responseText, currentAttempt.prompt);
      currentAttempt.analysis = analysis;

      // Update authoritative issue (NEVER mark fixed just because AI returned a response!)
      if (targetIssue) {
        targetIssue.status = analysis.unresolvedErrors.length > 0 ? 'unresolved' : 'awaiting_verification';
        targetIssue.lastResponseSummary = analysis.comparisonNotes;
        targetIssue.updatedAt = new Date().toISOString();
      }

      addAuditEntry(
        'ANALYZE',
        'Parsed AI response & diffs',
        `${analysis.comparisonNotes} Unresolved flags: ${analysis.unresolvedErrors.length}.`,
        'agent'
      );

      // Check if response touches production/sensitive areas requiring human approval
      const gate = hasSensitiveOrArchitecturalGate(responseText);
      if (gate) {
        if (targetIssue) targetIssue.status = 'awaiting_approval';
        session.stage = 'PAUSED';
        session.status = 'awaiting_approval';
        session.requiresHumanInput = true;
        session.requiresProductionApproval = gate.isProductionGate;
        session.pauseReason = gate.reason;
        workerState.status = 'awaiting_approval';
        workerState.currentStage = 'PAUSED';
        addAuditEntry('PAUSED', 'Approval required for proposed change', gate.reason, 'system');
        saveState();
        return session;
      }

      // If response itself has unresolved errors/missing diffs and attempts remain, retry automatically
      const issueAttemptsCount = session.attempts.filter(a => a.issueId === session.currentIssueId).length;
      if (analysis.needsFollowupCycle && issueAttemptsCount < session.maxAttempts) {
        session.stage = 'GENERATE_PROMPT';
        workerState.currentStage = 'GENERATE_PROMPT';
        addAuditEntry('REPEAT', 'Retrying incomplete AI response', `Analysis flagged: ${analysis.unresolvedErrors.join('; ')}. Retrying attempt ${issueAttemptsCount + 1}/${session.maxAttempts}.`, 'agent');
        saveState();
        return (await this.stepForward()) || session;
      }
    }

    session.stage = 'VERIFY';
    workerState.currentStage = 'VERIFY';
    saveState();

    // Proceed automatically to verification
    return this.runVerification();
  },

  async runVerification(): Promise<RepairSession> {
    loadState();
    const session = workerState.activeSession;
    if (!session) throw new Error('No active repair session');

    const currentAttempt = session.attempts[session.attempts.length - 1];
    const targetIssue = workerState.issues.find(i => i.id === (currentAttempt?.issueId || session.currentIssueId));

    addAuditEntry('VERIFY', 'Running verification checks', `Re-inspecting "${session.currentIssueTitle}" and checking for regressions...`, 'agent');

    const evidence = await verifyRepair(session, targetIssue);
    if (currentAttempt) {
      currentAttempt.verification = evidence;
    }

    if (targetIssue) {
      targetIssue.afterEvidence = evidence.afterEvidence;
      targetIssue.updatedAt = new Date().toISOString();
    }

    if (evidence.passed) {
      if (targetIssue) {
        targetIssue.status = 'fixed';
        targetIssue.fixedAt = new Date().toISOString();
      }
      syncSessionCountersFromIssues(session);

      session.stage = 'REPEAT';
      workerState.currentStage = 'REPEAT';
      addAuditEntry('VERIFY', 'Verification passed — Marked FIXED', `${evidence.evidence} Remaining open for target: ${session.remainingIssuesCount}.`, 'agent');

      // Suggest after-fix follow-up tasks linked to this authoritative issue
      this.createTask({
        projectId: session.projectId,
        sessionId: session.id,
        issueId: targetIssue?.id,
        title: `Regression check for: ${session.currentIssueTitle || 'fixed issue'}`,
        description: `Confirm ${evidence.testsRun.join(', ')} continue passing after deployment.`,
        priority: 'medium',
        status: 'pending',
        dependsOn: [],
        suggestedBy: 'agent_followup',
      });

      this.createTask({
        projectId: session.projectId,
        sessionId: session.id,
        issueId: targetIssue?.id,
        title: `Add automated test for ${currentAttempt?.analysis?.filesChanged[0] || session.currentIssueTitle || 'fix'}`,
        description: currentAttempt?.analysis?.proposedTests[0] || 'Implement automated regression test coverage.',
        priority: 'low',
        status: 'pending',
        dependsOn: [],
        suggestedBy: 'agent_followup',
      });

      // Check remaining unresolved issues for this session/target
      const remaining = workerState.issues.filter(
        i => i.projectId === session.projectId && i.target === session.target && i.status !== 'fixed'
      );

      if (remaining.length > 0 && session.attempts.length < session.maxAttempts * 3) {
        session.stage = 'PRIORITIZE';
        workerState.currentStage = 'PRIORITIZE';
        addAuditEntry('REPEAT', 'Advancing to next priority issue', `${remaining.length} unresolved issue(s) remain for ${session.target}.`, 'agent');
        saveState();
        await this.stepForward();
      } else {
        session.status = 'idle';
        session.stage = 'COMPLETED';
        workerState.status = 'idle';
        workerState.currentStage = 'COMPLETED';
        addAuditEntry('COMPLETED', 'Repair cycle completed', 'All verified checks passed and remaining issues = 0 for target. Session archived.', 'system');
        workerState.sessionsHistory.unshift(session);
      }
    } else {
      if (targetIssue) {
        targetIssue.status = evidence.outcome === 'NEEDS_REVIEW' ? 'needs_review' : 'unresolved';
      }
      syncSessionCountersFromIssues(session);
      addAuditEntry('VERIFY', `Verification ${evidence.outcome}`, evidence.evidence, 'agent');

      const issueAttemptsCount = session.attempts.filter(a => a.issueId === session.currentIssueId).length;
      const hasAnalysisErrors = Boolean(currentAttempt?.analysis && currentAttempt.analysis.unresolvedErrors.length > 0);

      if (issueAttemptsCount >= session.maxAttempts) {
        if (targetIssue) targetIssue.status = 'needs_review';
        session.stage = 'FAILED';
        session.status = 'awaiting_approval';
        session.requiresHumanInput = true;
        session.pauseReason = `Stopped after ${session.maxAttempts} attempts on "${session.currentIssueTitle}" without passing verification. Queued in unresolved task tracker.`;
        workerState.status = 'awaiting_approval';
        workerState.currentStage = 'FAILED';
        this.enqueueUnresolvedTask(session, targetIssue, session.pauseReason, evidence.afterScreenshotUrl || evidence.beforeScreenshotUrl);
        addAuditEntry('FAILED', 'Stopped: max attempts reached — unresolved task created', session.pauseReason, 'system');
      } else if (session.targetType === 'website_url' && !hasAnalysisErrors && currentAttempt?.approvalStatus !== 'approved') {
        // Hold for human approval / Build deployment before final live verification or retry
        if (targetIssue) targetIssue.status = 'awaiting_approval';
        session.stage = 'VERIFY';
        session.status = 'awaiting_approval';
        session.requiresHumanInput = true;
        session.requiresProductionApproval = true;
        session.pauseReason = 'Fix suggestion validated and saved. Apply the change in AI Studio Build / isolated workspace, then click Approve & Re-Verify.';
        workerState.status = 'awaiting_approval';
        workerState.currentStage = 'VERIFY';
        addAuditEntry('PAUSED', 'Awaiting fix deployment & operator approval', session.pauseReason, 'system');
      } else if (session.targetType === 'error_report' && currentAttempt?.approvalStatus !== 'approved') {
        if (targetIssue) targetIssue.status = 'awaiting_approval';
        session.stage = 'VERIFY';
        session.status = 'awaiting_approval';
        session.requiresHumanInput = true;
        session.requiresProductionApproval = true;
        session.pauseReason = 'Static check passed. Review proposed code diffs and click Approve & Re-Verify to confirm fix in sandbox.';
        workerState.status = 'awaiting_approval';
        workerState.currentStage = 'VERIFY';
        addAuditEntry('PAUSED', 'Awaiting production approval', session.pauseReason, 'system');
      } else {
        session.stage = 'GENERATE_PROMPT';
        workerState.currentStage = 'GENERATE_PROMPT';
        addAuditEntry('REPEAT', 'Verification failed — retrying with updated evidence', `Starting retry attempt ${issueAttemptsCount + 1} of ${session.maxAttempts}.`, 'agent');
        saveState();
        await this.stepForward();
      }
    }

    saveState();
    return session;
  },

  // Task Manager Methods
  getTasks(projectId?: string): AfterFixTask[] {
    loadState();
    if (projectId) {
      return workerState.tasks.filter(t => t.projectId === projectId);
    }
    return workerState.tasks;
  },

  createTask(data: Omit<AfterFixTask, 'id' | 'createdAt' | 'updatedAt'>): AfterFixTask {
    loadState();
    const newTask: AfterFixTask = {
      ...data,
      id: `task-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    workerState.tasks.unshift(newTask);
    saveState();
    return newTask;
  },

  updateTask(id: string, updates: Partial<Omit<AfterFixTask, 'id' | 'createdAt'>>): AfterFixTask | null {
    loadState();
    const index = workerState.tasks.findIndex(t => t.id === id);
    if (index === -1) return null;

    workerState.tasks[index] = {
      ...workerState.tasks[index],
      ...updates,
      updatedAt: new Date().toISOString(),
    };
    saveState();
    return workerState.tasks[index];
  },

  async verifyTask(id: string): Promise<AfterFixTask | null> {
    loadState();
    const task = workerState.tasks.find(t => t.id === id);
    if (!task) return null;

    const blockingDeps = task.dependsOn
      .map(depId => workerState.tasks.find(t => t.id === depId))
      .filter((dep): dep is AfterFixTask => Boolean(dep && dep.status !== 'completed' && dep.status !== 'verified'));

    if (blockingDeps.length > 0) {
      task.status = 'blocked';
      task.verificationNotes = `Blocked by unresolved dependencies: ${blockingDeps.map(d => d.title).join(', ')}.`;
      task.updatedAt = new Date().toISOString();
      saveState();
      return task;
    }

    const linkedSession = task.sessionId
      ? (workerState.activeSession?.id === task.sessionId
          ? workerState.activeSession
          : workerState.sessionsHistory.find(s => s.id === task.sessionId))
      : undefined;

    if (linkedSession?.targetType === 'website_url') {
      try {
        const scan = await performWebsiteScan(linkedSession.target);
        task.status = 'verified';
        task.verifiedAt = new Date().toISOString();
        task.verificationNotes = `Verified against ${linkedSession.target}: HTTP ${scan.summary.statusCode} (${scan.summary.responseTimeMs}ms), ${scan.findings.length} open finding(s), 0 blocking dependencies.`;
        addAuditEntry(workerState.currentStage, 'Task verified via live scan', `${task.title}: ${task.verificationNotes}`, 'agent');
      } catch (err: unknown) {
        task.status = 'blocked';
        task.verificationNotes = `Verification re-scan failed: ${err instanceof Error ? err.message : 'Network error'}.`;
      }
    } else {
      try {
        await execFileAsync('npx', ['tsc', '--noEmit'], { cwd: PROJECT_ROOT, timeout: 15000 });
        task.status = 'verified';
        task.verifiedAt = new Date().toISOString();
        task.verificationNotes = `Verified: all ${task.dependsOn.length} dependency task(s) satisfied and tsc --noEmit passed.`;
        addAuditEntry(workerState.currentStage, 'Task verified via static check', `${task.title}: ${task.verificationNotes}`, 'agent');
      } catch (err: unknown) {
        task.status = 'blocked';
        task.verificationNotes = `Verification failed during tsc --noEmit: ${err instanceof Error ? err.message : 'Type error'}.`;
      }
    }

    task.updatedAt = new Date().toISOString();
    saveState();
    return task;
  },

  deleteTask(id: string): boolean {
    loadState();
    const initial = workerState.tasks.length;
    workerState.tasks = workerState.tasks.filter(t => t.id !== id);
    if (workerState.tasks.length !== initial) {
      saveState();
      return true;
    }
    return false;
  },

  async executeScheduledCycle(): Promise<{ ran: boolean; status: string; summary: string }> {
    if (schedulerExecuting) {
      return { ran: false, status: 'skipped', summary: 'Scheduled cycle already executing (duplicate job prevented).' };
    }
    schedulerExecuting = true;
    try {
      loadState();
      const targetUrl = workerState.schedule.targetUrl;
      if (!targetUrl) {
        return { ran: false, status: 'failed', summary: 'No targetUrl configured for scheduled inspection.' };
      }

      const startTime = Date.now();
      workerState.schedule.lastRunAt = new Date().toISOString();
      workerState.schedule.lastRunStatus = 'running';
      workerState.schedule.nextRunAt = new Date(Date.now() + workerState.schedule.intervalMinutes * 60000).toISOString();
      saveState();

      try {
        const session = await this.startSession(
          targetUrl,
          'website_url',
          workerState.schedule.projectId || workerState.activeProjectId,
          workerState.activeProjectName
        );
        const durationMs = Date.now() - startTime;
        workerState.schedule.lastRunStatus = session.status === 'error' ? 'failed' : 'success';
        workerState.schedule.lastRunDurationMs = durationMs;
        workerState.schedule.runCount = (workerState.schedule.runCount || 0) + 1;
        workerState.schedule.lastRunSummary = `Executed at ${new Date().toISOString()} (${durationMs}ms): ${session.remainingIssuesCount} open issue(s), stage=${session.stage}.`;
        addAuditEntry(
          session.stage,
          'Background scheduler executed inspection',
          workerState.schedule.lastRunSummary,
          'system'
        );
        saveState();
        return { ran: true, status: workerState.schedule.lastRunStatus, summary: workerState.schedule.lastRunSummary };
      } catch (err: unknown) {
        const durationMs = Date.now() - startTime;
        const errMsg = err instanceof Error ? err.message : 'Scheduler run error';
        workerState.schedule.lastRunStatus = 'failed';
        workerState.schedule.lastRunDurationMs = durationMs;
        workerState.schedule.runCount = (workerState.schedule.runCount || 0) + 1;
        workerState.schedule.lastRunSummary = `Failed after ${durationMs}ms: ${errMsg}`;
        addAuditEntry('FAILED', 'Background scheduler run failed', errMsg, 'system');
        saveState();
        return { ran: true, status: 'failed', summary: errMsg };
      }
    } finally {
      schedulerExecuting = false;
    }
  }
};

function acquireWorkerPidLock(): boolean {
  try {
    const dir = path.dirname(WORKER_LOCK_PATH);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    if (fs.existsSync(WORKER_LOCK_PATH)) {
      const existingRaw = fs.readFileSync(WORKER_LOCK_PATH, 'utf-8').trim();
      const existingPid = Number(existingRaw.split(':')[0]);
      if (existingPid && existingPid !== process.pid) {
        try {
          process.kill(existingPid, 0);
          // Another live worker process already holds the lock
          return false;
        } catch {
          // Stale lock from dead process — reclaim cleanly
        }
      }
    }
    fs.writeFileSync(WORKER_LOCK_PATH, `${process.pid}:${Date.now()}`, 'utf-8');
    return true;
  } catch {
    return true;
  }
}

export function initScheduler(): void {
  if (globalWorkerRef.__studioFixWorkerBooted && globalWorkerRef.__studioFixSchedulerInterval) {
    return;
  }

  loadState(true);
  if (!acquireWorkerPidLock()) {
    logStructured('warn', 'agentWorker', 'duplicate_worker_prevented', { pid: process.pid });
    return;
  }

  if (globalWorkerRef.__studioFixSchedulerInterval) {
    clearInterval(globalWorkerRef.__studioFixSchedulerInterval);
  }

  globalWorkerRef.__studioFixWorkerBooted = true;
  workerState.schedule.workerHeartbeatAt = new Date().toISOString();
  saveState();

  const timer = setInterval(async () => {
    try {
      loadState();
      workerState.schedule.workerHeartbeatAt = new Date().toISOString();

      if (!workerState.schedule.enabled || !workerState.schedule.nextRunAt) {
        saveState();
        return;
      }

      const nextRun = new Date(workerState.schedule.nextRunAt).getTime();
      if (Date.now() >= nextRun && workerState.schedule.lastRunStatus !== 'running' && !schedulerExecuting) {
        logStructured('info', 'agentWorker', 'scheduled_inspection_triggered', { targetUrl: workerState.schedule.targetUrl });
        await agentWorker.executeScheduledCycle();
      } else {
        saveState();
      }
    } catch (err) {
      logStructured('error', 'agentWorker', 'scheduler_tick_error', {
        error: err instanceof Error ? err.message : 'Unknown error',
      });
    }
  }, 15000);

  if (typeof timer.unref === 'function') {
    timer.unref();
  }
  globalWorkerRef.__studioFixSchedulerInterval = timer;
  logStructured('info', 'agentWorker', 'worker_initialized', { pid: process.pid });
}

initScheduler();
