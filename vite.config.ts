import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import { defineConfig, Plugin } from 'vite';
import { GoogleGenAI } from '@google/genai';

function studioFixApiPlugin(): Plugin {
  return {
    name: 'studiofix-api-plugin',
    configureServer(server) {
      // Boot background cloud worker and scheduler autonomously without requiring an open browser tab
      void import('./src/server/agentWorker.ts').catch(err => {
        console.error('[CloudWorker] Boot error:', err);
      });

      server.middlewares.use(async (req, res, next) => {
        if (!req.url) return next();

        if (req.url === '/api/status' && req.method === 'GET') {
          res.setHeader('Content-Type', 'application/json');
          const apiKey = process.env.GEMINI_API_KEY;
          const hasKey = Boolean(apiKey && apiKey !== 'MY_GEMINI_API_KEY' && apiKey.trim().length > 0);
          res.end(JSON.stringify({
            status: 'ok',
            hasGeminiKey: hasKey,
            model: 'gemini-4-hydrogen',
            timestamp: new Date().toISOString(),
          }));
          return;
        }

        // --- Autonomous Agent API ---
        if (req.url === '/api/agent/state' && req.method === 'GET') {
          res.setHeader('Content-Type', 'application/json');
          const { agentWorker } = await import('./src/server/agentWorker.ts');
          res.end(JSON.stringify(agentWorker.getDashboardState()));
          return;
        }

        if (req.url === '/api/agent/control' && req.method === 'POST') {
          let bodyStr = '';
          req.on('data', chunk => { bodyStr += chunk; });
          req.on('end', async () => {
            res.setHeader('Content-Type', 'application/json');
            try {
              const payload = JSON.parse(bodyStr || '{}');
              const { agentWorker } = await import('./src/server/agentWorker.ts');
              const action = payload.action;

              if (action === 'start') {
                const target = payload.target || 'https://example.com';
                const targetType = payload.targetType || 'website_url';
                const session = await agentWorker.startSession(target, targetType, payload.projectId, payload.projectName);
                res.end(JSON.stringify({ success: true, session, state: agentWorker.getDashboardState() }));
              } else if (action === 'pause') {
                agentWorker.pause(payload.reason);
                res.end(JSON.stringify({ success: true, state: agentWorker.getDashboardState() }));
              } else if (action === 'resume') {
                const session = await agentWorker.resume();
                res.end(JSON.stringify({ success: true, session, state: agentWorker.getDashboardState() }));
              } else if (action === 'approve') {
                const session = await agentWorker.approveCurrentGate();
                res.end(JSON.stringify({ success: true, session, state: agentWorker.getDashboardState() }));
              } else if (action === 'reject') {
                agentWorker.rejectCurrentGate(payload.reason);
                res.end(JSON.stringify({ success: true, state: agentWorker.getDashboardState() }));
              } else if (action === 'set_mode') {
                const mode = payload.mode === 'auto_gemini_api' ? 'auto_gemini_api' : 'manual_handoff';
                agentWorker.setSubmissionMode(mode);
                res.end(JSON.stringify({ success: true, state: agentWorker.getDashboardState() }));
              } else if (action === 'stop') {
                agentWorker.stop();
                res.end(JSON.stringify({ success: true, state: agentWorker.getDashboardState() }));
              } else if (action === 'step') {
                const session = await agentWorker.stepForward();
                res.end(JSON.stringify({ success: true, session, state: agentWorker.getDashboardState() }));
              } else if (action === 'set_project') {
                if (payload.projectId && payload.projectName) {
                  agentWorker.setActiveProject(payload.projectId, payload.projectName);
                }
                res.end(JSON.stringify({ success: true, state: agentWorker.getDashboardState() }));
              } else {
                res.statusCode = 400;
                res.end(JSON.stringify({ success: false, error: 'Unknown action' }));
              }
            } catch (err: unknown) {
              res.statusCode = 500;
              res.end(JSON.stringify({ success: false, error: err instanceof Error ? err.message : 'Control failed' }));
            }
          });
          return;
        }

        if (req.url === '/api/agent/submit-response' && req.method === 'POST') {
          let bodyStr = '';
          req.on('data', chunk => { bodyStr += chunk; });
          req.on('end', async () => {
            res.setHeader('Content-Type', 'application/json');
            try {
              const payload = JSON.parse(bodyStr || '{}');
              const { agentWorker } = await import('./src/server/agentWorker.ts');
              const responseText = (payload.responseText || '').trim();
              if (!responseText) {
                res.statusCode = 400;
                res.end(JSON.stringify({ success: false, error: 'Response text is required' }));
                return;
              }
              const session = await agentWorker.collectAndAnalyzeResponse(responseText, payload.source || 'ai_studio_manual');
              res.end(JSON.stringify({ success: true, session, state: agentWorker.getDashboardState() }));
            } catch (err: unknown) {
              res.statusCode = 500;
              res.end(JSON.stringify({ success: false, error: err instanceof Error ? err.message : 'Analysis failed' }));
            }
          });
          return;
        }

        if (req.url === '/api/agent/verify' && req.method === 'POST') {
          let bodyStr = '';
          req.on('data', chunk => { bodyStr += chunk; });
          req.on('end', async () => {
            res.setHeader('Content-Type', 'application/json');
            try {
              const { agentWorker } = await import('./src/server/agentWorker.ts');
              const session = await agentWorker.runVerification();
              res.end(JSON.stringify({ success: true, session, state: agentWorker.getDashboardState() }));
            } catch (err: unknown) {
              res.statusCode = 500;
              res.end(JSON.stringify({ success: false, error: err instanceof Error ? err.message : 'Verification failed' }));
            }
          });
          return;
        }

        if (req.url === '/api/agent/schedule' && req.method === 'POST') {
          let bodyStr = '';
          req.on('data', chunk => { bodyStr += chunk; });
          req.on('end', async () => {
            res.setHeader('Content-Type', 'application/json');
            try {
              const payload = JSON.parse(bodyStr || '{}');
              const { agentWorker } = await import('./src/server/agentWorker.ts');
              agentWorker.setSchedule(payload);
              res.end(JSON.stringify({ success: true, state: agentWorker.getDashboardState() }));
            } catch (err: unknown) {
              res.statusCode = 500;
              res.end(JSON.stringify({ success: false, error: err instanceof Error ? err.message : 'Failed to save schedule' }));
            }
          });
          return;
        }

        if (req.url === '/api/agent/scheduler/run-now' && req.method === 'POST') {
          let bodyStr = '';
          req.on('data', chunk => { bodyStr += chunk; });
          req.on('end', async () => {
            res.setHeader('Content-Type', 'application/json');
            try {
              const { agentWorker } = await import('./src/server/agentWorker.ts');
              const result = await agentWorker.executeScheduledCycle();
              res.end(JSON.stringify({ success: true, result, state: agentWorker.getDashboardState() }));
            } catch (err: unknown) {
              res.statusCode = 500;
              res.end(JSON.stringify({ success: false, error: err instanceof Error ? err.message : 'Scheduled run failed' }));
            }
          });
          return;
        }

        // --- After-Fix Task Manager API ---
        if (req.url?.startsWith('/api/tasks') && req.method === 'GET') {
          res.setHeader('Content-Type', 'application/json');
          const { agentWorker } = await import('./src/server/agentWorker.ts');
          const urlObj = new URL(req.url, 'http://localhost');
          const projectId = urlObj.searchParams.get('projectId') || undefined;
          res.end(JSON.stringify({ tasks: agentWorker.getTasks(projectId) }));
          return;
        }

        if (req.url === '/api/tasks' && req.method === 'POST') {
          let bodyStr = '';
          req.on('data', chunk => { bodyStr += chunk; });
          req.on('end', async () => {
            res.setHeader('Content-Type', 'application/json');
            try {
              const payload = JSON.parse(bodyStr || '{}');
              const { agentWorker } = await import('./src/server/agentWorker.ts');
              const task = agentWorker.createTask(payload);
              res.end(JSON.stringify({ success: true, task }));
            } catch (err: unknown) {
              res.statusCode = 500;
              res.end(JSON.stringify({ success: false, error: err instanceof Error ? err.message : 'Failed to create task' }));
            }
          });
          return;
        }

        if (req.url === '/api/tasks/update' && req.method === 'POST') {
          let bodyStr = '';
          req.on('data', chunk => { bodyStr += chunk; });
          req.on('end', async () => {
            res.setHeader('Content-Type', 'application/json');
            try {
              const payload = JSON.parse(bodyStr || '{}');
              const { agentWorker } = await import('./src/server/agentWorker.ts');
              const updated = agentWorker.updateTask(payload.id, payload.updates);
              res.end(JSON.stringify({ success: true, task: updated }));
            } catch (err: unknown) {
              res.statusCode = 500;
              res.end(JSON.stringify({ success: false, error: err instanceof Error ? err.message : 'Failed to update task' }));
            }
          });
          return;
        }

        if (req.url === '/api/tasks/verify' && req.method === 'POST') {
          let bodyStr = '';
          req.on('data', chunk => { bodyStr += chunk; });
          req.on('end', async () => {
            res.setHeader('Content-Type', 'application/json');
            try {
              const payload = JSON.parse(bodyStr || '{}');
              const { agentWorker } = await import('./src/server/agentWorker.ts');
              const verified = await agentWorker.verifyTask(payload.id);
              res.end(JSON.stringify({ success: true, task: verified }));
            } catch (err: unknown) {
              res.statusCode = 500;
              res.end(JSON.stringify({ success: false, error: err instanceof Error ? err.message : 'Failed to verify task' }));
            }
          });
          return;
        }

        if (req.url === '/api/tasks/delete' && req.method === 'POST') {
          let bodyStr = '';
          req.on('data', chunk => { bodyStr += chunk; });
          req.on('end', async () => {
            res.setHeader('Content-Type', 'application/json');
            try {
              const payload = JSON.parse(bodyStr || '{}');
              const { agentWorker } = await import('./src/server/agentWorker.ts');
              agentWorker.deleteTask(payload.id);
              res.end(JSON.stringify({ success: true }));
            } catch (err: unknown) {
              res.statusCode = 500;
              res.end(JSON.stringify({ success: false, error: err instanceof Error ? err.message : 'Failed to delete task' }));
            }
          });
          return;
        }

        if (req.url === '/api/scan-website' && req.method === 'POST') {
          let bodyStr = '';
          req.on('data', chunk => {
            bodyStr += chunk;
          });
          req.on('end', async () => {
            res.setHeader('Content-Type', 'application/json');
            try {
              const payload = JSON.parse(bodyStr || '{}');
              const url = (payload.url || '').trim();
              if (!url) {
                res.statusCode = 400;
                res.end(JSON.stringify({ success: false, error: 'A valid website URL is required.' }));
                return;
              }

              const { performWebsiteScan } = await import('./src/server/scanner.ts');
              const scanResult = await performWebsiteScan(url);
              res.end(JSON.stringify(scanResult));
            } catch (err: unknown) {
              res.statusCode = 400;
              res.end(JSON.stringify({
                success: false,
                error: err instanceof Error ? err.message : 'Website scan failed.',
              }));
            }
          });
          return;
        }

        if (req.url === '/api/analyze-error' && req.method === 'POST') {
          let bodyStr = '';
          req.on('data', chunk => {
            bodyStr += chunk;
          });
          req.on('end', async () => {
            res.setHeader('Content-Type', 'application/json');
            try {
              const payload = JSON.parse(bodyStr || '{}');
              const apiKey = process.env.GEMINI_API_KEY;
              const hasKey = Boolean(apiKey && apiKey !== 'MY_GEMINI_API_KEY' && apiKey.trim().length > 0);

              if (!payload.errorMessage || !payload.errorMessage.trim()) {
                res.statusCode = 400;
                res.end(JSON.stringify({ error: 'Error message is required.' }));
                return;
              }

              if (!hasKey) {
                res.end(JSON.stringify({
                  success: true,
                  mode: 'deterministic-rules',
                  message: 'Generated using StudioFix rule engine (No GEMINI_API_KEY detected).',
                }));
                return;
              }

              const ai = new GoogleGenAI({
                apiKey: apiKey!,
                httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
              });

              const systemInstruction = `You are StudioFix AI, a staff-level principal debugging engineer for Google AI Studio applications.
Your job is to analyze error reports, stack traces, logs, and code snippets, determine the probable root cause, identify evidence and uncertainties, prioritize severity, and generate a surgical, battle-tested prompt formatted specifically for Google AI Studio assistant.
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

              const promptText = `Investigate this application error and generate a repair directive for Google AI Studio:

Project: ${payload.projectName}
${payload.projectDescription ? `Description: ${payload.projectDescription}` : ''}
${payload.repoUrl ? `Repository: ${payload.repoUrl}` : ''}
Category: ${payload.category}
Assigned Severity: ${payload.severity}
Error Message: ${payload.errorMessage}
${payload.observedBehavior ? `Observed Behavior: ${payload.observedBehavior}` : ''}
${payload.expectedBehavior ? `Expected Behavior: ${payload.expectedBehavior}` : ''}
${payload.userNotes ? `User Notes: ${payload.userNotes}` : ''}
${payload.reproductionSteps ? `Reproduction Steps: ${payload.reproductionSteps}` : ''}
${payload.stackTrace ? `Stack Trace:\n\`\`\`\n${payload.stackTrace}\n\`\`\`` : ''}
${payload.logs ? `Runtime Logs:\n\`\`\`\n${payload.logs}\n\`\`\`` : ''}
${payload.codeSnippet ? `Code Snippet:\n\`\`\`\n${payload.codeSnippet}\n\`\`\`` : ''}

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

              inputBlocks.push({
                type: 'text',
                text: promptText,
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

              const output = interaction.output_text?.trim();
              if (output) {
                res.end(JSON.stringify({
                  success: true,
                  mode: 'gemini-4-hydrogen',
                  data: JSON.parse(output),
                }));
              } else {
                throw new Error('Empty AI response');
              }
            } catch (err: unknown) {
              console.error('Server AI analysis error:', err);
              res.end(JSON.stringify({
                success: false,
                error: err instanceof Error ? err.message : 'Unknown AI analysis failure',
              }));
            }
          });
          return;
        }

        next();
      });
    },
  };
}

export default defineConfig(() => {
  return {
    plugins: [
      react(),
      tailwindcss(),
      studioFixApiPlugin(),
      // Copies src/assets into dist/ so root-relative URLs like
      // "/src/assets/images/..." (e.g. generate_image output) still resolve
      // in production builds. Do not remove.
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(__dirname, 'dist');
          const srcAssets = path.resolve(__dirname, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, {recursive: true, force: true});
          }
        },
      },
    ],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
