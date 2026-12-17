import fs from 'fs';
import express, { type Request, type Response, type NextFunction } from 'express';
import { GoogleGenAI } from '@google/genai';
import {
  getAuthStatus,
  claimInitialAdminPasscode,
  verifyPasscodeAndLogin,
  requireOperatorAuth,
} from './auth.ts';
import { performWebsiteScan, validatePublicUrl } from './scanner.ts';
import { isPlaywrightAvailable, resolveSafeEvidenceFile } from './browserInspector.ts';
import { agentWorker } from './agentWorker.ts';
import { logStructured, redactSensitiveText } from './logger.ts';
import type { TaskPriority, TaskStatus } from '../types.ts';

interface ErrorReportPayload {
  projectName: string;
  projectDescription?: string;
  repoUrl?: string;
  category: string;
  severity: string;
  errorMessage: string;
  stackTrace?: string;
  logs?: string;
  codeSnippet?: string;
  screenshotBase64?: string;
  userNotes?: string;
  reproductionSteps?: string;
  expectedBehavior?: string;
  observedBehavior?: string;
  suspectedFilesInput?: string;
}

function getGeminiConfig(): { apiKey: string; isConfigured: boolean } {
  const apiKey = process.env.GEMINI_API_KEY || '';
  const isConfigured = Boolean(apiKey && apiKey !== 'MY_GEMINI_API_KEY' && apiKey.trim().length > 0);
  return { apiKey, isConfigured };
}

function extractSuspectedFiles(stackTrace?: string, codeSnippet?: string, userFiles?: string): string[] {
  const files = new Set<string>();

  if (userFiles && userFiles.trim()) {
    userFiles.split(/[\n,]+/).forEach(f => {
      const trimmed = f.trim();
      if (trimmed) files.add(trimmed);
    });
  }

  if (stackTrace) {
    const matches = stackTrace.matchAll(
      /(?:at\s+(?:.*?\s+\()?)?([a-zA-Z0-9_\-./\\]+\.(?:tsx|ts|jsx|js|vue|svelte|css|json|html|go|py|rs|java|kt))(?::\d+(?::\d+)?)?/g
    );
    for (const match of matches) {
      const file = match[1];
      if (file && !file.includes('node_modules') && !file.startsWith('internal/')) {
        files.add(file);
      }
    }
  }

  if (codeSnippet && files.size === 0) {
    const headerMatch = codeSnippet.match(/(?:\/\/|#|\/\*)\s*([a-zA-Z0-9_\-./\\]+\.(?:tsx|ts|jsx|js|json|css|html))/);
    if (headerMatch && headerMatch[1]) {
      files.add(headerMatch[1]);
    }
  }

  return Array.from(files).slice(0, 5);
}

function generateDeterministicPrompt(
  payload: ErrorReportPayload,
  files: string[]
): {
  likelyRootCause: string;
  evidenceAnalysis: string;
  uncertainties: string;
  suspectedFiles: string[];
  exactRepairRequirements: string[];
  preservedFunctionality: string[];
  verificationTests: string[];
  studioRepairPrompt: string;
} {
  const err = payload.errorMessage.trim();
  const cat = payload.category || 'frontend';
  let rootCause = `Uncaught runtime failure during ${cat} operation: "${err}".`;
  let evidence = `Reported error: ${err}`;

  if (payload.stackTrace) {
    const firstLines = payload.stackTrace.split('\n').slice(0, 3).join(' ');
    evidence += ` | Top stack frame: ${firstLines}`;
  }

  if (err.includes('Cannot read properties of undefined') || err.includes('is not defined') || err.includes('null')) {
    rootCause =
      'Null/undefined reference error. An object or property was accessed before being initialized or received from asynchronous state.';
  } else if (err.includes('NetworkError') || err.includes('Failed to fetch') || err.includes('ECONNREFUSED') || err.includes('404')) {
    rootCause =
      'Endpoint connectivity or routing mismatch. The requested route is unavailable, malformed, or the server is not binding to the expected port/path.';
  } else if (err.includes('401') || err.includes('403') || err.includes('permission-denied') || err.includes('Unauthorized')) {
    rootCause = 'Authentication or security permission restriction. Credentials, security rules, or session headers failed validation.';
  } else if (err.includes('SyntaxError') || err.includes('Unexpected token')) {
    rootCause = 'Syntax or serialization mismatch. Likely received non-JSON payload or unbalanced markup/tokens.';
  }

  const suspected = files.length > 0 ? files : ['Relevant component or route handler'];
  const repairs = [
    `Validate input and state guards before accessing properties in ${suspected[0]}.`,
    `Implement explicit error handling and fallback UI states for "${err}".`,
    'Ensure API payloads and responses match the expected TypeScript interfaces without implicit any.',
    'Add defensive checks and logging to isolate future edge cases.',
  ];

  const preserved = [
    'Existing component layouts, navigation, and user data flow.',
    'Established API route contracts and request/response shapes.',
    'Mobile responsiveness and styling consistency.',
  ];

  const tests = [
    `Trigger the exact failure path to verify "${err}" no longer occurs.`,
    'Verify with empty, null, and malformed inputs to test edge-case defensive guards.',
    'Run application linter and build check to confirm no regression.',
  ];

  const studioRepairPrompt = `# GOOGLE AI STUDIO REPAIR DIRECTIVE

## 1. PROJECT CONTEXT
- Project: ${payload.projectName || 'StudioFix Project'}
${payload.repoUrl ? `- Repository: ${payload.repoUrl}` : ''}
${payload.projectDescription ? `- Purpose: ${payload.projectDescription}` : ''}
- Target Domain: ${cat.toUpperCase()}

## 2. ERROR SUMMARY & SEVERITY
- Severity: ${(payload.severity || 'high').toUpperCase()}
- Category: ${cat}
- Error: ${err}
${payload.observedBehavior ? `- Observed Behavior: ${payload.observedBehavior}` : ''}
${payload.expectedBehavior ? `- Expected Behavior: ${payload.expectedBehavior}` : ''}

## 3. OBSERVED EVIDENCE & TRACE
\`\`\`
${payload.stackTrace ? payload.stackTrace.trim() : payload.logs ? payload.logs.trim() : err}
\`\`\`
${payload.codeSnippet ? `\n### Relevant Code Snippet:\n\`\`\`\n${payload.codeSnippet.trim()}\n\`\`\`` : ''}

## 4. ROOT CAUSE DIAGNOSIS
- Likely Cause: ${rootCause}
- Uncertainty / Context: ${payload.userNotes ? payload.userNotes : 'Based on provided error logs; verify against local environment variables and latest commit.'}

## 5. SUSPECTED FILES & MODULES
${suspected.map(f => `- ${f}`).join('\n')}

## 6. EXACT REPAIR REQUIREMENTS
${repairs.map((r, i) => `${i + 1}. ${r}`).join('\n')}

## 7. PRESERVED FUNCTIONALITY (DO NOT BREAK)
${preserved.map(p => `- ${p}`).join('\n')}

## 8. STRICT BOUNDARY RULES
- Make minimal, targeted repairs strictly addressing the error above.
- Do NOT rewrite unrelated modules, remove functioning code, or install unnecessary packages.
- Ensure all imports, types, and exports remain valid and compile cleanly.

## 9. VERIFICATION TESTS
${tests.map((t, i) => `${i + 1}. ${t}`).join('\n')}
`;

  return {
    likelyRootCause: rootCause,
    evidenceAnalysis: evidence,
    uncertainties:
      payload.userNotes || 'Standard analysis based on error signature. Inspect full network request payload if problem persists.',
    suspectedFiles: suspected,
    exactRepairRequirements: repairs,
    preservedFunctionality: preserved,
    verificationTests: tests,
    studioRepairPrompt,
  };
}

const VALID_ACTIONS = new Set(['start', 'pause', 'resume', 'stop', 'step', 'approve', 'reject', 'set_mode', 'set_project']);
const VALID_PRIORITIES = new Set<TaskPriority>(['critical', 'high', 'medium', 'low']);
const VALID_TASK_STATUSES = new Set<TaskStatus>(['pending', 'in_progress', 'blocked', 'completed', 'verified']);

export function createApiRouter(): express.Router {
  const router = express.Router();

  router.use('/api', express.json({ limit: '25mb' }));

  // Malformed JSON error handler for /api routes
  router.use('/api', (err: unknown, _req: Request, res: Response, next: NextFunction) => {
    if (err instanceof SyntaxError && 'body' in err) {
      res.status(400).json({ success: false, code: 'INVALID_JSON', error: 'Malformed JSON request payload.' });
      return;
    }
    next(err);
  });

  // -----------------------------------------------------------
  // Public Health, Status & Authentication Endpoints
  // -----------------------------------------------------------
  const handleStatusOrHealth = async (_req: Request, res: Response) => {
    const { isConfigured } = getGeminiConfig();
    const playwrightReady = await isPlaywrightAvailable();
    const dash = agentWorker.getDashboardState();
    res.json({
      status: 'ok',
      hasGeminiKey: isConfigured,
      playwrightAvailable: playwrightReady,
      workerStatus: dash.status,
      workerStage: dash.currentStage,
      workerHeartbeatAt: dash.schedule.workerHeartbeatAt,
      auth: getAuthStatus(),
      model: 'gemini-4-hydrogen',
      uptimeSeconds: Math.round(process.uptime()),
      timestamp: new Date().toISOString(),
    });
  };

  router.get('/api/health', handleStatusOrHealth);
  router.get('/api/status', handleStatusOrHealth);

  router.get('/api/auth/status', (_req, res) => {
    res.json({ success: true, ...getAuthStatus() });
  });

  router.post('/api/auth/setup', (req, res) => {
    const passcode = typeof req.body?.passcode === 'string' ? req.body.passcode : '';
    const result = claimInitialAdminPasscode(passcode);
    if (!result.success) {
      const status = result.error?.includes('already') ? 409 : 400;
      res.status(status).json({ success: false, code: 'AUTH_SETUP_ERROR', error: result.error });
      return;
    }
    res.json({ success: true, token: result.token });
  });

  router.post('/api/auth/login', (req, res) => {
    const passcode = typeof req.body?.passcode === 'string' ? req.body.passcode : '';
    if (!passcode.trim()) {
      res.status(400).json({ success: false, code: 'VALIDATION_ERROR', error: 'Passcode is required.' });
      return;
    }
    const result = verifyPasscodeAndLogin(passcode);
    if (!result.success) {
      res.status(401).json({ success: false, code: 'INVALID_CREDENTIALS', error: result.error });
      return;
    }
    res.json({ success: true, token: result.token });
  });

  // -----------------------------------------------------------
  // Authenticated Sensitive Routes
  // -----------------------------------------------------------
  router.get('/api/evidence/:scanId/:filename', requireOperatorAuth, (req, res) => {
    const scanId = Array.isArray(req.params.scanId) ? req.params.scanId[0] : req.params.scanId;
    const filename = Array.isArray(req.params.filename) ? req.params.filename[0] : req.params.filename;
    const safePath = resolveSafeEvidenceFile(scanId, filename);
    if (!safePath) {
      res.status(400).json({ success: false, code: 'INVALID_EVIDENCE_PATH', error: 'Invalid screenshot reference.' });
      return;
    }
    if (!fs.existsSync(safePath)) {
      res.status(404).json({ success: false, code: 'NOT_FOUND', error: 'Evidence screenshot not found.' });
      return;
    }
    res.setHeader('Content-Type', 'image/png');
    res.setHeader('Cache-Control', 'private, max-age=3600');
    res.sendFile(safePath);
  });

  router.post('/api/scan-website', requireOperatorAuth, async (req, res) => {
    const rawUrl = typeof req.body?.url === 'string' ? req.body.url.trim() : '';
    if (!rawUrl || rawUrl.length > 2048) {
      res.status(400).json({ success: false, code: 'VALIDATION_ERROR', error: 'A valid public website URL is required.' });
      return;
    }

    try {
      // Strictly never accept internalTestOrigin from HTTP payloads
      const scanResult = await performWebsiteScan(rawUrl, {
        forceRefresh: Boolean(req.body?.forceRefresh),
        captureScreenshots: req.body?.captureScreenshots !== false,
      });
      res.json(scanResult);
    } catch (err: unknown) {
      const msg = redactSensitiveText(err instanceof Error ? err.message : 'Website scan failed.');
      logStructured('warn', 'api', 'scan_website_failed', { url: rawUrl, error: msg });
      res.status(400).json({ success: false, code: 'SCAN_FAILED', error: msg });
    }
  });

  router.post('/api/analyze-error', requireOperatorAuth, async (req, res) => {
    const payload = (req.body || {}) as ErrorReportPayload;
    if (!payload || typeof payload.errorMessage !== 'string' || !payload.errorMessage.trim()) {
      res.status(400).json({
        success: false,
        code: 'VALIDATION_ERROR',
        error: 'Error message is required for investigation.',
      });
      return;
    }

    const suspectedFiles = extractSuspectedFiles(payload.stackTrace, payload.codeSnippet, payload.suspectedFilesInput);
    const { apiKey, isConfigured } = getGeminiConfig();

    if (!isConfigured) {
      const analysis = generateDeterministicPrompt(payload, suspectedFiles);
      res.json({
        success: true,
        mode: 'deterministic-rules',
        data: analysis,
        note: 'Analyzed using StudioFix rule engine. Configure GEMINI_API_KEY for deep AI multi-source synthesis.',
      });
      return;
    }

    try {
      const ai = new GoogleGenAI({
        apiKey,
        httpOptions: { headers: { 'User-Agent': 'aistudio-build' }, timeout: 15000 },
      });

      const systemInstruction = `You are StudioFix AI, a staff-level principal debugging engineer for Google AI Studio applications.
Your job is to analyze error reports, stack traces, logs, and code snippets, determine the probable root cause, identify evidence and uncertainties, prioritize severity, and generate a surgical, battle-tested prompt formatted specifically for Google AI Studio assistant.
You must never make wild assumptions without citing evidence. Clearly separate observed facts from uncertainties.
Ensure the prompt includes:
1. Project context
2. Error description
3. Observed evidence
4. Likely root cause
5. Files or components to investigate
6. Exact repair requirements
7. Existing functionality that must be preserved
8. Tests required to verify the fix
9. Explicit boundary instructions not to introduce unrelated changes.`;

      const userPrompt = `Investigate this application error and generate a repair directive for Google AI Studio:

Project: ${payload.projectName || 'StudioFix Project'}
${payload.projectDescription ? `Description: ${payload.projectDescription}` : ''}
${payload.repoUrl ? `Repository: ${payload.repoUrl}` : ''}
Category: ${payload.category || 'frontend'}
Assigned Severity: ${payload.severity || 'high'}
Error Message: ${payload.errorMessage}
${payload.observedBehavior ? `Observed Behavior: ${payload.observedBehavior}` : ''}
${payload.expectedBehavior ? `Expected Behavior: ${payload.expectedBehavior}` : ''}
${payload.userNotes ? `User Notes / Context: ${payload.userNotes}` : ''}
${payload.reproductionSteps ? `Reproduction Steps: ${payload.reproductionSteps}` : ''}
${payload.stackTrace ? `Stack Trace:\n\`\`\`\n${payload.stackTrace}\n\`\`\`` : ''}
${payload.logs ? `Runtime Logs:\n\`\`\`\n${payload.logs}\n\`\`\`` : ''}
${payload.codeSnippet ? `Code Snippet:\n\`\`\`\n${payload.codeSnippet}\n\`\`\`` : ''}
${suspectedFiles.length > 0 ? `Identified files from trace: ${suspectedFiles.join(', ')}` : ''}

Respond with valid JSON following the schema.`;

      const inputBlocks: Array<{ type: 'text'; text: string } | { type: 'image'; mime_type: string; data: string }> = [];
      if (payload.screenshotBase64 && payload.screenshotBase64.includes('base64,')) {
        const match = payload.screenshotBase64.match(/^data:([^;]+);base64,(.+)$/);
        if (match && match[1] && match[2]) {
          inputBlocks.push({
            type: 'image',
            mime_type: match[1],
            data: match[2],
          });
        }
      }
      inputBlocks.push({ type: 'text', text: userPrompt });

      const interaction = await ai.interactions.create({
        model: 'gemini-4-hydrogen',
        input: inputBlocks,
        system_instruction: systemInstruction,
        store: false,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              likelyRootCause: { type: 'string' },
              evidenceAnalysis: { type: 'string' },
              uncertainties: { type: 'string' },
              severityAssessment: { type: 'string' },
              suspectedFiles: { type: 'array', items: { type: 'string' } },
              exactRepairRequirements: { type: 'array', items: { type: 'string' } },
              preservedFunctionality: { type: 'array', items: { type: 'string' } },
              verificationTests: { type: 'array', items: { type: 'string' } },
              studioRepairPrompt: { type: 'string' },
            },
            required: [
              'likelyRootCause',
              'evidenceAnalysis',
              'uncertainties',
              'suspectedFiles',
              'exactRepairRequirements',
              'preservedFunctionality',
              'verificationTests',
              'studioRepairPrompt',
            ],
          },
        },
      });

      const outputText = interaction.output_text?.trim();
      if (!outputText) {
        throw new Error('Gemini returned empty response text.');
      }

      const parsedData = JSON.parse(outputText);
      res.json({
        success: true,
        mode: 'gemini-4-hydrogen',
        data: parsedData,
      });
    } catch (err: unknown) {
      const safeWarn = redactSensitiveText(
        err instanceof Error ? err.message : 'AI model call failed; generated via rule engine.'
      );
      logStructured('warn', 'api', 'analyze_error_fallback', { error: safeWarn });
      const fallbackData = generateDeterministicPrompt(payload, suspectedFiles);
      res.json({
        success: true,
        mode: 'fallback-rules',
        data: fallbackData,
        warning: safeWarn,
      });
    }
  });

  // -----------------------------------------------------------
  // Autonomous Repair Agent Endpoints
  // -----------------------------------------------------------
  router.get('/api/agent/state', requireOperatorAuth, (_req, res) => {
    res.json(agentWorker.getDashboardState());
  });

  router.post('/api/agent/control', requireOperatorAuth, async (req, res) => {
    const payload = req.body || {};
    const action = typeof payload.action === 'string' ? payload.action : '';

    if (!VALID_ACTIONS.has(action)) {
      res.status(400).json({ success: false, code: 'VALIDATION_ERROR', error: 'Unknown or missing control action.' });
      return;
    }

    try {
      if (action === 'start') {
        const target = typeof payload.target === 'string' ? payload.target.trim() : '';
        const targetType = payload.targetType === 'error_report' ? 'error_report' : 'website_url';
        if (!target) {
          res.status(400).json({ success: false, code: 'VALIDATION_ERROR', error: 'Target URL or error report is required.' });
          return;
        }
        if (targetType === 'website_url') {
          const urlCheck = await validatePublicUrl(target);
          if (!urlCheck.valid) {
            res.status(400).json({ success: false, code: 'SSRF_OR_URL_REJECTED', error: urlCheck.error || 'Invalid public URL.' });
            return;
          }
        }
        const maxAttempts =
          typeof payload.maxAttempts === 'number' && Number.isFinite(payload.maxAttempts)
            ? Math.min(5, Math.max(1, Math.floor(payload.maxAttempts)))
            : undefined;
        const projectId = typeof payload.projectId === 'string' ? payload.projectId : undefined;
        const projectName = typeof payload.projectName === 'string' ? payload.projectName : undefined;
        const session = await agentWorker.startSession(target, targetType, projectId, projectName, { maxAttempts });
        res.json({ success: true, session, state: agentWorker.getDashboardState() });
      } else if (action === 'pause') {
        const reason = typeof payload.reason === 'string' ? payload.reason : undefined;
        agentWorker.pause(reason);
        res.json({ success: true, state: agentWorker.getDashboardState() });
      } else if (action === 'resume') {
        const session = await agentWorker.resume();
        res.json({ success: true, session, state: agentWorker.getDashboardState() });
      } else if (action === 'approve') {
        const session = await agentWorker.approveCurrentGate();
        res.json({ success: true, session, state: agentWorker.getDashboardState() });
      } else if (action === 'reject') {
        const reason = typeof payload.reason === 'string' ? payload.reason : undefined;
        agentWorker.rejectCurrentGate(reason);
        res.json({ success: true, state: agentWorker.getDashboardState() });
      } else if (action === 'set_mode') {
        if (payload.mode !== 'auto_gemini_api' && payload.mode !== 'manual_handoff') {
          res.status(400).json({ success: false, code: 'VALIDATION_ERROR', error: 'Mode must be auto_gemini_api or manual_handoff.' });
          return;
        }
        agentWorker.setSubmissionMode(payload.mode);
        res.json({ success: true, state: agentWorker.getDashboardState() });
      } else if (action === 'stop') {
        agentWorker.stop();
        res.json({ success: true, state: agentWorker.getDashboardState() });
      } else if (action === 'step') {
        const session = await agentWorker.stepForward();
        res.json({ success: true, session, state: agentWorker.getDashboardState() });
      } else if (action === 'set_project') {
        if (typeof payload.projectId !== 'string' || typeof payload.projectName !== 'string') {
          res.status(400).json({ success: false, code: 'VALIDATION_ERROR', error: 'projectId and projectName are required.' });
          return;
        }
        agentWorker.setActiveProject(payload.projectId, payload.projectName);
        res.json({ success: true, state: agentWorker.getDashboardState() });
      }
    } catch (err: unknown) {
      const msg = redactSensitiveText(err instanceof Error ? err.message : 'Control operation failed.');
      logStructured('error', 'api', 'agent_control_error', { action, error: msg });
      res.status(500).json({ success: false, code: 'AGENT_CONTROL_ERROR', error: msg });
    }
  });

  router.post('/api/agent/submit-response', requireOperatorAuth, async (req, res) => {
    const responseText = typeof req.body?.responseText === 'string' ? req.body.responseText.trim() : '';
    if (!responseText) {
      res.status(400).json({ success: false, code: 'VALIDATION_ERROR', error: 'Response text is required.' });
      return;
    }
    const source = req.body?.source === 'gemini_api' ? 'gemini_api' : 'ai_studio_manual';

    try {
      const session = await agentWorker.collectAndAnalyzeResponse(responseText, source);
      res.json({ success: true, session, state: agentWorker.getDashboardState() });
    } catch (err: unknown) {
      const msg = redactSensitiveText(err instanceof Error ? err.message : 'Response analysis failed.');
      const status = msg.includes('No active repair session') ? 409 : 500;
      res.status(status).json({ success: false, code: 'SUBMIT_RESPONSE_ERROR', error: msg });
    }
  });

  router.post('/api/agent/verify', requireOperatorAuth, async (_req, res) => {
    try {
      const session = await agentWorker.runVerification();
      res.json({ success: true, session, state: agentWorker.getDashboardState() });
    } catch (err: unknown) {
      const msg = redactSensitiveText(err instanceof Error ? err.message : 'Verification failed.');
      const status = msg.includes('No active repair session') ? 409 : 500;
      res.status(status).json({ success: false, code: 'VERIFICATION_ERROR', error: msg });
    }
  });

  router.post('/api/agent/schedule', requireOperatorAuth, async (req, res) => {
    const payload = req.body || {};
    if (typeof payload.enabled !== 'boolean') {
      res.status(400).json({ success: false, code: 'VALIDATION_ERROR', error: 'enabled (boolean) is required.' });
      return;
    }
    const intervalMinutes = Number(payload.intervalMinutes);
    if (!Number.isFinite(intervalMinutes) || intervalMinutes < 0.05 || intervalMinutes > 1440) {
      res.status(400).json({
        success: false,
        code: 'VALIDATION_ERROR',
        error: 'intervalMinutes must be between 0.05 and 1440.',
      });
      return;
    }

    const targetUrl = typeof payload.targetUrl === 'string' ? payload.targetUrl.trim() : undefined;
    if (targetUrl) {
      const urlCheck = await validatePublicUrl(targetUrl);
      if (!urlCheck.valid) {
        res.status(400).json({ success: false, code: 'SSRF_OR_URL_REJECTED', error: urlCheck.error || 'Invalid targetUrl.' });
        return;
      }
    }

    agentWorker.setSchedule({
      enabled: payload.enabled,
      intervalMinutes,
      targetUrl,
      projectId: typeof payload.projectId === 'string' ? payload.projectId : undefined,
    });
    res.json({ success: true, state: agentWorker.getDashboardState() });
  });

  router.post('/api/agent/scheduler/run-now', requireOperatorAuth, async (_req, res) => {
    try {
      const dash = agentWorker.getDashboardState();
      if (dash.schedule.targetUrl) {
        const urlCheck = await validatePublicUrl(dash.schedule.targetUrl);
        if (!urlCheck.valid) {
          res.status(400).json({ success: false, code: 'SSRF_OR_URL_REJECTED', error: urlCheck.error || 'Invalid scheduled URL.' });
          return;
        }
      }
      const result = await agentWorker.executeScheduledCycle();
      res.json({ success: true, result, state: agentWorker.getDashboardState() });
    } catch (err: unknown) {
      const msg = redactSensitiveText(err instanceof Error ? err.message : 'Scheduled run failed.');
      res.status(500).json({ success: false, code: 'SCHEDULER_RUN_ERROR', error: msg });
    }
  });

  // -----------------------------------------------------------
  // Follow-up & Unresolved Task Manager Endpoints
  // -----------------------------------------------------------
  router.get('/api/tasks', requireOperatorAuth, (req, res) => {
    const rawPid = req.query.projectId;
    const projectId = typeof rawPid === 'string' && rawPid.trim() ? rawPid.trim() : undefined;
    res.json({ tasks: agentWorker.getTasks(projectId) });
  });

  router.post('/api/tasks', requireOperatorAuth, (req, res) => {
    const p = req.body || {};
    const title = typeof p.title === 'string' ? p.title.trim() : '';
    const projectId = typeof p.projectId === 'string' ? p.projectId.trim() : '';
    if (!title || !projectId) {
      res.status(400).json({ success: false, code: 'VALIDATION_ERROR', error: 'Task title and projectId are required.' });
      return;
    }

    const priority: TaskPriority = VALID_PRIORITIES.has(p.priority) ? p.priority : 'medium';
    const status: TaskStatus = VALID_TASK_STATUSES.has(p.status) ? p.status : 'pending';
    const dependsOn = Array.isArray(p.dependsOn) ? p.dependsOn.filter((d: unknown): d is string => typeof d === 'string') : [];
    const suggestedBy =
      p.suggestedBy === 'agent_followup' || p.suggestedBy === 'verification_failure' ? p.suggestedBy : 'user';

    const task = agentWorker.createTask({
      projectId,
      sessionId: typeof p.sessionId === 'string' ? p.sessionId : undefined,
      issueId: typeof p.issueId === 'string' ? p.issueId : undefined,
      reportId: typeof p.reportId === 'string' ? p.reportId : undefined,
      title,
      description: typeof p.description === 'string' ? p.description : '',
      priority,
      status,
      dueDate: typeof p.dueDate === 'string' ? p.dueDate : undefined,
      dependsOn,
      suggestedBy,
    });
    res.json({ success: true, task });
  });

  router.post('/api/tasks/update', requireOperatorAuth, (req, res) => {
    const id = typeof req.body?.id === 'string' ? req.body.id : '';
    const updates = req.body?.updates;
    if (!id || !updates || typeof updates !== 'object') {
      res.status(400).json({ success: false, code: 'VALIDATION_ERROR', error: 'Task id and updates object are required.' });
      return;
    }
    const updated = agentWorker.updateTask(id, updates);
    if (!updated) {
      res.status(404).json({ success: false, code: 'NOT_FOUND', error: 'Task not found.' });
      return;
    }
    res.json({ success: true, task: updated });
  });

  router.post('/api/tasks/verify', requireOperatorAuth, async (req, res) => {
    const id = typeof req.body?.id === 'string' ? req.body.id : '';
    if (!id) {
      res.status(400).json({ success: false, code: 'VALIDATION_ERROR', error: 'Task id is required.' });
      return;
    }
    try {
      const verified = await agentWorker.verifyTask(id);
      if (!verified) {
        res.status(404).json({ success: false, code: 'NOT_FOUND', error: 'Task not found.' });
        return;
      }
      res.json({ success: true, task: verified });
    } catch (err: unknown) {
      const msg = redactSensitiveText(err instanceof Error ? err.message : 'Task verification failed.');
      res.status(500).json({ success: false, code: 'TASK_VERIFY_ERROR', error: msg });
    }
  });

  router.post('/api/tasks/delete', requireOperatorAuth, (req, res) => {
    const id = typeof req.body?.id === 'string' ? req.body.id : '';
    if (!id) {
      res.status(400).json({ success: false, code: 'VALIDATION_ERROR', error: 'Task id is required.' });
      return;
    }
    const deleted = agentWorker.deleteTask(id);
    if (!deleted) {
      res.status(404).json({ success: false, code: 'NOT_FOUND', error: 'Task not found.' });
      return;
    }
    res.json({ success: true });
  });

  // Structured JSON 404 for unknown /api routes
  router.use('/api', (_req, res) => {
    res.status(404).json({ success: false, code: 'NOT_FOUND', error: 'API endpoint not found.' });
  });

  // Global error guard redacting any secrets
  router.use('/api', (err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    const safeMsg = redactSensitiveText(err instanceof Error ? err.message : 'Internal server error');
    logStructured('error', 'api', 'unhandled_api_error', { error: safeMsg });
    res.status(500).json({ success: false, code: 'INTERNAL_ERROR', error: safeMsg });
  });

  return router;
}
