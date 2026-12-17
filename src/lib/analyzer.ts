import { ErrorCategory, Severity } from '../types';

export interface AnalysisInput {
  projectName: string;
  projectDescription?: string;
  repoUrl?: string;
  category: ErrorCategory;
  severity: Severity;
  errorMessage: string;
  stackTrace?: string;
  logs?: string;
  codeSnippet?: string;
  screenshotBase64?: string;
  reproductionSteps?: string;
  expectedBehavior?: string;
  observedBehavior?: string;
  userNotes?: string;
  suspectedFilesInput?: string;
}

export function autoDetectCategoryAndSeverity(rawText: string): {
  suggestedCategory?: ErrorCategory;
  suggestedSeverity?: Severity;
} {
  const text = rawText.toLowerCase();

  let suggestedCategory: ErrorCategory | undefined;
  let suggestedSeverity: Severity | undefined;

  // Category detection
  if (text.includes('cors') || text.includes('failed to fetch') || text.includes('axioserror') || text.includes('networkerror') || text.includes('status code 502') || text.includes('rest api')) {
    suggestedCategory = 'api';
  } else if (text.includes('permission-denied') || text.includes('jwt') || text.includes('bearer') || text.includes('oauth') || text.includes('unauthorized') || text.includes('forbidden') || text.includes('401') || text.includes('403')) {
    suggestedCategory = 'auth';
  } else if (text.includes('firestore') || text.includes('postgres') || text.includes('sql') || text.includes('database') || text.includes('drizzle') || text.includes('prisma') || text.includes('foreign key') || text.includes('table not found')) {
    suggestedCategory = 'database';
  } else if (text.includes('xss') || text.includes('csrf') || text.includes('injection') || text.includes('vulnerability') || text.includes('secret') || text.includes('security')) {
    suggestedCategory = 'security';
  } else if (text.includes('build failed') || text.includes('docker') || text.includes('cloud run') || text.includes('exit code 1') || text.includes('container') || text.includes('npm run build') || text.includes('vite v')) {
    suggestedCategory = 'deployment';
  } else if (text.includes('express') || text.includes('server.ts') || text.includes('econnrefused') || text.includes('port 3000') || text.includes('middleware') || text.includes('node:')) {
    suggestedCategory = 'backend';
  } else if (text.includes('react') || text.includes('usestate') || text.includes('useeffect') || text.includes('cannot read properties') || text.includes('hydration') || text.includes('dom') || text.includes('jsx')) {
    suggestedCategory = 'frontend';
  }

  // Severity detection
  if (text.includes('fatal') || text.includes('crash') || text.includes('sigkill') || text.includes('unhandledrejection') || text.includes('panic') || text.includes('data corruption')) {
    suggestedSeverity = 'critical';
  } else if (text.includes('permission-denied') || text.includes('rejected') || text.includes('syntaxerror') || text.includes('referenceerror') || text.includes('typeerror') || text.includes('500 internal')) {
    suggestedSeverity = 'high';
  } else if (text.includes('warning') || text.includes('deprecated') || text.includes('style') || text.includes('lint')) {
    suggestedSeverity = 'low';
  } else {
    suggestedSeverity = 'medium';
  }

  return { suggestedCategory, suggestedSeverity };
}

export function extractFilesFromStack(stack?: string, code?: string): string[] {
  const files = new Set<string>();
  if (stack) {
    const matches = stack.matchAll(/(?:at\s+(?:.*?\s+\()?)?([a-zA-Z0-9_\-./\\]+\.(?:tsx|ts|jsx|js|vue|svelte|css|json|html|go|py|rs|java|kt))(?::\d+(?::\d+)?)?/g);
    for (const match of matches) {
      const file = match[1];
      if (file && !file.includes('node_modules') && !file.startsWith('internal/') && !file.startsWith('node:')) {
        files.add(file);
      }
    }
  }
  if (code && files.size === 0) {
    const match = code.match(/(?:\/\/|#|\/\*)\s*([a-zA-Z0-9_\-./\\]+\.(?:tsx|ts|jsx|js|json|css|html))/);
    if (match && match[1]) {
      files.add(match[1]);
    }
  }
  return Array.from(files).slice(0, 5);
}

export function buildDeterministicStudioPrompt(input: AnalysisInput, analysis: {
  likelyRootCause: string;
  uncertainties: string;
  suspectedFiles: string[];
  exactRepairRequirements: string[];
  preservedFunctionality: string[];
  verificationTests: string[];
}): string {
  return `# GOOGLE AI STUDIO REPAIR DIRECTIVE

## 1. PROJECT CONTEXT
- Project: ${input.projectName}
${input.repoUrl ? `- Repository: ${input.repoUrl}` : ''}
${input.projectDescription ? `- Purpose: ${input.projectDescription}` : ''}
- Category: ${input.category.toUpperCase()}

## 2. ERROR SUMMARY & SEVERITY
- Severity: ${input.severity.toUpperCase()}
- Category: ${input.category}
- Error: ${input.errorMessage.trim()}
${input.observedBehavior ? `- Observed Behavior: ${input.observedBehavior}` : ''}
${input.expectedBehavior ? `- Expected Behavior: ${input.expectedBehavior}` : ''}

## 3. OBSERVED EVIDENCE & TRACE
\`\`\`
${input.stackTrace ? input.stackTrace.trim() : (input.logs ? input.logs.trim() : input.errorMessage.trim())}
\`\`\`
${input.codeSnippet ? `\n### Relevant Code Snippet:\n\`\`\`\n${input.codeSnippet.trim()}\n\`\`\`` : ''}

## 4. ROOT CAUSE DIAGNOSIS
- Likely Cause: ${analysis.likelyRootCause}
- Evidence & Uncertainty: ${analysis.uncertainties}

## 5. SUSPECTED FILES & MODULES
${analysis.suspectedFiles.map(f => `- ${f}`).join('\n')}

## 6. EXACT REPAIR REQUIREMENTS
${analysis.exactRepairRequirements.map((r, i) => `${i + 1}. ${r}`).join('\n')}

## 7. PRESERVED FUNCTIONALITY (CRITICAL)
${analysis.preservedFunctionality.map(p => `- ${p}`).join('\n')}

## 8. STRICT BOUNDARY RULES
- Make minimal, targeted repairs strictly addressing the error above.
- Do NOT refactor working modules, add unrequested libraries, or change database schemas unless explicitly instructed.
- Preserve all existing imports, styling, and mobile responsiveness.

## 9. VERIFICATION TESTS
${analysis.verificationTests.map((t, i) => `${i + 1}. ${t}`).join('\n')}
`;
}

export async function runInvestigation(input: AnalysisInput, authToken?: string | null): Promise<{
  mode: 'gemini-4-hydrogen' | 'deterministic-rules' | 'fallback-rules';
  likelyRootCause: string;
  evidenceAnalysis: string;
  uncertainties: string;
  suspectedFiles: string[];
  exactRepairRequirements: string[];
  preservedFunctionality: string[];
  verificationTests: string[];
  studioRepairPrompt: string;
  warning?: string;
}> {
  // Try server API first
  try {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (authToken) {
      headers.Authorization = `Bearer ${authToken}`;
    }

    const res = await fetch('/api/analyze-error', {
      method: 'POST',
      headers,
      body: JSON.stringify(input),
    });

    if (res.ok) {
      const data = await res.json();
      if (data && data.data) {
        return {
          mode: data.mode || 'gemini-4-hydrogen',
          likelyRootCause: data.data.likelyRootCause,
          evidenceAnalysis: data.data.evidenceAnalysis,
          uncertainties: data.data.uncertainties,
          suspectedFiles: data.data.suspectedFiles || extractFilesFromStack(input.stackTrace, input.codeSnippet),
          exactRepairRequirements: data.data.exactRepairRequirements || [],
          preservedFunctionality: data.data.preservedFunctionality || [],
          verificationTests: data.data.verificationTests || [],
          studioRepairPrompt: data.data.studioRepairPrompt,
          warning: data.warning,
        };
      }
    }
  } catch (err) {
    console.warn('Network call to /api/analyze-error failed or server offline; running local deterministic engine:', err);
  }

  // Heuristic rule engine execution
  const suspected = extractFilesFromStack(input.stackTrace, input.codeSnippet);
  if (input.suspectedFilesInput) {
    input.suspectedFilesInput.split(/[\n,]+/).forEach(f => {
      const trimmed = f.trim();
      if (trimmed && !suspected.includes(trimmed)) suspected.push(trimmed);
    });
  }

  const err = input.errorMessage.trim();
  let rootCause = `Diagnostic diagnosis for ${input.category} failure: "${err}".`;
  let evidence = `Reported error: ${err}`;

  if (input.stackTrace) {
    const firstLines = input.stackTrace.split('\n').slice(0, 3).join(' ');
    evidence += ` | Top stack frame: ${firstLines}`;
  }

  if (err.includes('Cannot read') || err.includes('undefined') || err.includes('null')) {
    rootCause = `Null or undefined object reference during render or asynchronous lifecycle execution.`;
  } else if (err.includes('Failed to fetch') || err.includes('Network') || err.includes('CORS') || err.includes('Cross-Origin')) {
    rootCause = `Cross-origin resource sharing (CORS) restriction or unreachable remote API endpoint.`;
  } else if (err.includes('401') || err.includes('403') || err.includes('permission') || err.includes('Unauthorized')) {
    rootCause = `Insufficient user session authentication or backend/database security rules rejection.`;
  } else if (err.includes('SyntaxError') || err.includes('Unexpected token')) {
    rootCause = `Syntax or serialization mismatch. Likely received HTML instead of JSON or malformed tokens.`;
  }

  const suspectedResult = suspected.length > 0 ? suspected : ['Relevant component or route module'];
  const analysis = {
    likelyRootCause: rootCause,
    uncertainties: input.userNotes || 'Evaluated via built-in deterministic heuristic rule engine. Verify against active branch and network logs.',
    suspectedFiles: suspectedResult,
    exactRepairRequirements: [
      `Add defensive validation and state checks in ${suspectedResult[0]}.`,
      `Implement error boundary and clear fallback UI states for "${err}".`,
      `Ensure API response shapes align with TypeScript definitions.`,
      `Add targeted logging to isolate any lingering edge cases.`
    ],
    preservedFunctionality: [
      `Existing component navigation and user data workflows.`,
      `Established API contracts and database records.`,
      `Mobile viewport responsiveness and styling consistency.`
    ],
    verificationTests: [
      `Re-execute the exact flow to verify "${err}" no longer occurs.`,
      `Test with null, undefined, and empty payload states to ensure defensive guards work.`,
      `Run TypeScript compile check to confirm zero breaking changes.`
    ],
  };

  const prompt = buildDeterministicStudioPrompt(input, analysis);

  return {
    mode: 'deterministic-rules',
    likelyRootCause: analysis.likelyRootCause,
    evidenceAnalysis: evidence,
    uncertainties: analysis.uncertainties,
    suspectedFiles: analysis.suspectedFiles,
    exactRepairRequirements: analysis.exactRepairRequirements,
    preservedFunctionality: analysis.preservedFunctionality,
    verificationTests: analysis.verificationTests,
    studioRepairPrompt: prompt,
  };
}

export async function scanWebsite(url: string, authToken?: string | null) {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (authToken) {
    headers.Authorization = `Bearer ${authToken}`;
  }

  const res = await fetch('/api/scan-website', {
    method: 'POST',
    headers,
    body: JSON.stringify({ url }),
  });

  const data = await res.json();
  if (!res.ok || !data.success) {
    throw new Error(data.error || `Inspection failed (HTTP ${res.status})`);
  }

  return data;
}

export function generateScanRepairPrompt(
  projectName: string,
  scannedUrl: string,
  findings: Array<{
    title: string;
    severity: string;
    evidence: string;
    likelyCause: string;
    suggestedFix: string;
    affectedUrl: string;
    reproductionSteps?: string[];
  }>
): string {
  const repairs = findings.slice(0, 8).map((f, i) => `${i + 1}. [${f.title}]: ${f.suggestedFix}`);

  return `# GOOGLE AI STUDIO REPAIR DIRECTIVE — WEBSITE AUDIT

## 1. PROJECT CONTEXT
- Project: ${projectName}
- Target Website: ${scannedUrl}
- Audit Scope: Real Chromium browser inspection (Desktop 1280x800 + Mobile 390x844, Console/Network, Headers, SEO, Accessibility, Broken Assets)

## 2. DETECTED ISSUES SUMMARY (${findings.length} findings)
${findings
  .map(
    (f, i) =>
      `${i + 1}. [${f.severity.toUpperCase()}] ${f.title}\n   - Affected URL: ${f.affectedUrl}\n   - Evidence: ${f.evidence}\n   - Cause: ${f.likelyCause}${
        f.reproductionSteps?.length ? `\n   - Reproduction: ${f.reproductionSteps.join(' -> ')}` : ''
      }`
  )
  .join('\n\n')}

## 3. SUSPECTED FILES & CONFIGURATIONS
- index.html (Head tags, lang attributes, meta description, title)
- Web server configuration / reverse proxy (Security headers: CSP, HSTS, X-Content-Type-Options)
- Application router and internal navigation components
- Media assets and <img> components

## 4. EXACT REPAIR REQUIREMENTS
${repairs.join('\n')}

## 5. PRESERVED FUNCTIONALITY (CRITICAL)
- Do NOT break existing page layout, typography, or visual branding.
- Preserve all existing client-side state, form handling, and navigation.
- Ensure all external API integrations remain functional.

## 6. STRICT BOUNDARY RULES
- Make minimal, surgical edits to resolve the specific findings above.
- Do NOT add unnecessary external libraries or heavy dependencies.
- Ensure all HTML attributes and response headers are standard and valid.

## 7. VERIFICATION & TEST PLAN
1. Re-run live website inspection to verify 0 critical or high severity errors remain.
2. Confirm all internal same-domain links return 200 OK without redirect loops.
3. Verify all images load properly with descriptive alt attributes.
4. Verify response headers in browser Network devtools contain modern security headers.
`;
}

