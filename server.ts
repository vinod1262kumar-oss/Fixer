import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';
import { GoogleGenAI } from '@google/genai';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const isProd = process.env.NODE_ENV === 'production';
const PORT = process.env.PORT || 3000;

const app = express();
app.use(express.json({ limit: '25mb' }));

// Initialize Gemini client if API key is provided
const apiKey = process.env.GEMINI_API_KEY;
const isKeyConfigured = Boolean(apiKey && apiKey !== 'MY_GEMINI_API_KEY' && apiKey.trim().length > 0);

let ai: GoogleGenAI | null = null;
if (isKeyConfigured) {
  ai = new GoogleGenAI({
    apiKey: apiKey!,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

// Health & Status endpoint
app.get('/api/status', (_req, res) => {
  res.json({
    status: 'ok',
    hasGeminiKey: isKeyConfigured,
    model: 'gemini-4-hydrogen',
    timestamp: new Date().toISOString(),
  });
});

// Helper for deterministic manual prompt generation and analysis fallback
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

function extractSuspectedFiles(stackTrace?: string, codeSnippet?: string, userFiles?: string): string[] {
  const files = new Set<string>();
  
  if (userFiles && userFiles.trim()) {
    userFiles.split(/[\n,]+/).forEach(f => {
      const trimmed = f.trim();
      if (trimmed) files.add(trimmed);
    });
  }

  if (stackTrace) {
    // Match common file path formats in stack traces: at ... (/path/to/file.tsx:12:34) or at file.ts:10
    const matches = stackTrace.matchAll(/(?:at\s+(?:.*?\s+\()?)?([a-zA-Z0-9_\-./\\]+\.(?:tsx|ts|jsx|js|vue|svelte|css|json|html|go|py|rs|java|kt))(?::\d+(?::\d+)?)?/g);
    for (const match of matches) {
      const file = match[1];
      if (file && !file.includes('node_modules') && !file.startsWith('internal/')) {
        files.add(file);
      }
    }
  }

  if (codeSnippet && files.size === 0) {
    // Check for comment headers like // src/App.tsx
    const headerMatch = codeSnippet.match(/(?:\/\/|#|\/\*)\s*([a-zA-Z0-9_\-./\\]+\.(?:tsx|ts|jsx|js|json|css|html))/);
    if (headerMatch && headerMatch[1]) {
      files.add(headerMatch[1]);
    }
  }

  return Array.from(files).slice(0, 5);
}

function generateDeterministicPrompt(payload: ErrorReportPayload, files: string[]): {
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
  const cat = payload.category;
  let rootCause = `Uncaught runtime failure during ${cat} operation: "${err}".`;
  let evidence = `Reported error: ${err}`;

  if (payload.stackTrace) {
    const firstLines = payload.stackTrace.split('\n').slice(0, 3).join(' ');
    evidence += ` | Top stack frame: ${firstLines}`;
  }

  if (err.includes('Cannot read properties of undefined') || err.includes('is not defined') || err.includes('null')) {
    rootCause = `Null/undefined reference error. An object or property was accessed before being initialized or received from asynchronous state.`;
  } else if (err.includes('NetworkError') || err.includes('Failed to fetch') || err.includes('ECONNREFUSED') || err.includes('404')) {
    rootCause = `Endpoint connectivity or routing mismatch. The requested route is unavailable, malformed, or the server is not binding to the expected port/path.`;
  } else if (err.includes('401') || err.includes('403') || err.includes('permission-denied') || err.includes('Unauthorized')) {
    rootCause = `Authentication or security permission restriction. Credentials, security rules, or session headers failed validation.`;
  } else if (err.includes('SyntaxError') || err.includes('Unexpected token')) {
    rootCause = `Syntax or serialization mismatch. Likely received non-JSON payload or unbalanced markup/tokens.`;
  }

  const suspected = files.length > 0 ? files : ['Relevant component or route handler'];
  const repairs = [
    `Validate input and state guards before accessing properties in ${suspected[0]}.`,
    `Implement explicit error handling and fallback UI states for "${err}".`,
    `Ensure API payloads and responses match the expected TypeScript interfaces without implicit any.`,
    `Add defensive checks and logging to isolate future edge cases.`
  ];

  const preserved = [
    `Existing component layouts, navigation, and user data flow.`,
    `Established API route contracts and request/response shapes.`,
    `Mobile responsiveness and styling consistency.`
  ];

  const tests = [
    `Trigger the exact failure path to verify "${err}" no longer occurs.`,
    `Verify with empty, null, and malformed inputs to test edge-case defensive guards.`,
    `Run application linter and build check to confirm no regression.`
  ];

  const studioRepairPrompt = `# GOOGLE AI STUDIO REPAIR DIRECTIVE

## 1. PROJECT CONTEXT
- Project: ${payload.projectName}
${payload.repoUrl ? `- Repository: ${payload.repoUrl}` : ''}
${payload.projectDescription ? `- Purpose: ${payload.projectDescription}` : ''}
- Target Domain: ${payload.category.toUpperCase()}

## 2. ERROR SUMMARY & SEVERITY
- Severity: ${payload.severity.toUpperCase()}
- Category: ${payload.category}
- Error: ${err}
${payload.observedBehavior ? `- Observed Behavior: ${payload.observedBehavior}` : ''}
${payload.expectedBehavior ? `- Expected Behavior: ${payload.expectedBehavior}` : ''}

## 3. OBSERVED EVIDENCE & TRACE
\`\`\`
${payload.stackTrace ? payload.stackTrace.trim() : (payload.logs ? payload.logs.trim() : err)}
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
    uncertainties: payload.userNotes || 'Standard analysis based on error signature. Inspect full network request payload if problem persists.',
    suspectedFiles: suspected,
    exactRepairRequirements: repairs,
    preservedFunctionality: preserved,
    verificationTests: tests,
    studioRepairPrompt,
  };
}

// POST /api/analyze-error
app.post('/api/analyze-error', async (req, res) => {
  const payload: ErrorReportPayload = req.body;

  if (!payload || !payload.errorMessage || !payload.errorMessage.trim()) {
    return res.status(400).json({
      error: 'Error message is required for investigation.',
    });
  }

  const suspectedFiles = extractSuspectedFiles(payload.stackTrace, payload.codeSnippet, payload.suspectedFilesInput);

  // If Gemini API is not configured or fails, use high-precision deterministic template
  if (!isKeyConfigured || !ai) {
    const analysis = generateDeterministicPrompt(payload, suspectedFiles);
    return res.json({
      success: true,
      mode: 'deterministic-rules',
      data: analysis,
      note: 'Analyzed using StudioFix rule engine. Connect GEMINI_API_KEY for deep AI multi-source synthesis.',
    });
  }

  try {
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

Project: ${payload.projectName}
${payload.projectDescription ? `Description: ${payload.projectDescription}` : ''}
${payload.repoUrl ? `Repository: ${payload.repoUrl}` : ''}
Category: ${payload.category}
Assigned Severity: ${payload.severity}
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

    // Construct input blocks (supporting multimodal image if screenshot provided)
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

    inputBlocks.push({
      type: 'text',
      text: userPrompt,
    });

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
            likelyRootCause: {
              type: 'string',
              description: 'Clear, technically sound diagnosis of why this error is happening.',
            },
            evidenceAnalysis: {
              type: 'string',
              description: 'Explanation of specific lines, error codes, and trace frames that support the root cause.',
            },
            uncertainties: {
              type: 'string',
              description: 'Known unknowns, missing reproduction details, or alternative hypotheses.',
            },
            severityAssessment: {
              type: 'string',
              description: 'Confirmed severity rating (low, medium, high, critical) and brief rationale.',
            },
            suspectedFiles: {
              type: 'array',
              items: { type: 'string' },
              description: 'Specific files or modules that need to be investigated or edited.',
            },
            exactRepairRequirements: {
              type: 'array',
              items: { type: 'string' },
              description: 'Numbered step-by-step requirements for the fix.',
            },
            preservedFunctionality: {
              type: 'array',
              items: { type: 'string' },
              description: 'List of features and contracts that must not be altered.',
            },
            verificationTests: {
              type: 'array',
              items: { type: 'string' },
              description: 'Specific test checks to prove the fix works.',
            },
            studioRepairPrompt: {
              type: 'string',
              description: 'The complete Google AI Studio prompt formatted in clean Markdown with clear sections.',
            },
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
    return res.json({
      success: true,
      mode: 'gemini-4-hydrogen',
      data: parsedData,
    });
  } catch (err: unknown) {
    console.error('Gemini error analysis failed, falling back to deterministic engine:', err);
    const fallbackData = generateDeterministicPrompt(payload, suspectedFiles);
    return res.json({
      success: true,
      mode: 'fallback-rules',
      data: fallbackData,
      warning: err instanceof Error ? err.message : 'AI model call timed out or returned error; generated via rule engine.',
    });
  }
});

// Serve frontend assets
if (isProd) {
  app.use(express.static(path.resolve(__dirname, 'dist')));
  app.get('*', (_req, res) => {
    res.sendFile(path.resolve(__dirname, 'dist/index.html'));
  });
} else {
  // Vite dev middleware
  const { createServer } = await import('vite');
  const vite = await createServer({
    server: { middlewareMode: true, hmr: process.env.DISABLE_HMR !== 'true' },
    appType: 'spa',
  });
  app.use(vite.middlewares);
}

app.listen(Number(PORT), '0.0.0.0', () => {
  console.log(`StudioFix AI server running on http://0.0.0.0:${PORT}`);
});
