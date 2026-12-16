import { Project, InvestigationReport, IssueStatus, WebsiteScanReport } from '../types';

const STORAGE_KEYS = {
  PROJECTS: 'studiofix_projects_v2',
  ACTIVE_PROJECT: 'studiofix_active_project_id_v2',
  REPORTS: 'studiofix_reports_v2',
  SCANS: 'studiofix_website_scans_v1',
};

const INITIAL_PROJECTS: Project[] = [
  {
    id: 'proj-wintershield',
    name: 'WinterShield',
    description: 'Threat detection and cold-storage security monitor for decentralized endpoints.',
    repoUrl: 'https://github.com/ay4248088/wintershield',
    targetStack: 'Vite + React + Express + Firestore',
    environmentNotes: 'Requires Firestore rules audit and TLS endpoint certificates.',
    createdAt: new Date(Date.now() - 86400000 * 3).toISOString(),
    updatedAt: new Date(Date.now() - 86400000 * 2).toISOString(),
  },
  {
    id: 'proj-hackera',
    name: 'Hackera',
    description: 'Cybersecurity CTF platform and vulnerability playground app built in Google AI Studio.',
    repoUrl: 'https://github.com/ay4248088/hackera',
    targetStack: 'Fullstack Node.js + React + Tailwind',
    environmentNotes: 'Sandboxed code execution containers and challenge state routing.',
    createdAt: new Date(Date.now() - 86400000 * 5).toISOString(),
    updatedAt: new Date(Date.now() - 86400000 * 1).toISOString(),
  },
];

const INITIAL_REPORTS: InvestigationReport[] = [
  {
    id: 'rep-ws-001',
    projectId: 'proj-wintershield',
    projectName: 'WinterShield',
    title: 'Firestore permission-denied on endpoint telemetry sync',
    category: 'security',
    severity: 'high',
    status: 'investigating',
    errorMessage: 'FirebaseError: [code=permission-denied]: Missing or insufficient permissions.',
    stackTrace: `FirebaseError: Missing or insufficient permissions.
    at FirestoreClient.write (node_modules/@firebase/firestore/dist/index.esm2017.js:14820:16)
    at syncTelemetryBatch (/src/services/telemetry.ts:88:24)
    at async processEndpointHeartbeat (/src/controllers/monitor.ts:142:9)`,
    logs: `[WARN] 2026-12-14T19:30:12Z - Heartbeat received from agent node-042
[ERROR] 2026-12-14T19:30:13Z - Batch write to /telemetry_records rejected by Firestore security rules. Auth UID: unverified_worker_node`,
    codeSnippet: `// src/services/telemetry.ts
export async function syncTelemetryBatch(nodeId: string, payload: TelemetryData) {
  const docRef = doc(db, 'telemetry_records', \`\${nodeId}_\${Date.now()}\`);
  await setDoc(docRef, { ...payload, syncedAt: serverTimestamp() });
}`,
    expectedBehavior: 'Telemetry batches from certified agent nodes should authenticate via service account token and write securely to telemetry_records.',
    observedBehavior: 'Write operation is rejected with permission-denied error 403.',
    userNotes: 'Happened right after updating firestore.rules to require request.auth != null.',
    suspectedFilesInput: 'firestore.rules, src/services/telemetry.ts, src/controllers/monitor.ts',
    analysisMode: 'deterministic-rules',
    likelyRootCause: 'Firestore security rules require authenticated sessions (request.auth != null), but the telemetry background worker in monitor.ts is invoking the client SDK without authenticating or passing node credentials.',
    evidenceAnalysis: 'Logs show Auth UID: unverified_worker_node and Firestore client write error in /src/services/telemetry.ts line 88.',
    uncertainties: 'Need to verify if worker nodes have access to Firebase Admin SDK or if they should authenticate with custom token.',
    suspectedFiles: ['firestore.rules', 'src/services/telemetry.ts', 'src/controllers/monitor.ts'],
    exactRepairRequirements: [
      'In firestore.rules, define granular rule for /telemetry_records allowing verified worker nodes or route telemetry ingestion through backend API.',
      'Refactor /src/services/telemetry.ts to route writes through Express /api/telemetry endpoint rather than direct client SDK with unauthenticated rules.',
      'Add error handling and exponential backoff retry in processEndpointHeartbeat.'
    ],
    preservedFunctionality: [
      'Existing telemetry data schema (timestamp, nodeId, metrics).',
      'Client-side dashboard real-time reader permissions.'
    ],
    verificationTests: [
      'Simulate node heartbeat write via /api/telemetry and assert 200 OK.',
      'Run firestore.rules emulator tests to verify unauthenticated public writes remain blocked while worker writes succeed.'
    ],
    studioRepairPrompt: `# GOOGLE AI STUDIO REPAIR DIRECTIVE

## 1. PROJECT CONTEXT
- Project: WinterShield
- Repository: https://github.com/ay4248088/wintershield
- Target: Fullstack Security Telemetry (Vite + Node + Firestore)

## 2. ERROR SUMMARY & SEVERITY
- Severity: HIGH
- Category: security
- Error: FirebaseError: [code=permission-denied]: Missing or insufficient permissions.
- Observed: Batch telemetry writes are rejected with 403 permission-denied when worker nodes attempt to sync.
- Expected: Node heartbeats and telemetry records must persist successfully under authenticated worker authorization.

## 3. OBSERVED EVIDENCE & TRACE
\`\`\`
FirebaseError: Missing or insufficient permissions.
    at FirestoreClient.write (node_modules/@firebase/firestore/dist/index.esm2017.js:14820:16)
    at syncTelemetryBatch (/src/services/telemetry.ts:88:24)
    at async processEndpointHeartbeat (/src/controllers/monitor.ts:142:9)
\`\`\`

## 4. ROOT CAUSE DIAGNOSIS
- Likely Cause: Firestore rules enforce authentication, but the background worker in monitor.ts writes directly to client Firestore SDK without a valid auth context.
- Evidence: Worker UID logged as unverified_worker_node during write call.

## 5. SUSPECTED FILES & MODULES
- firestore.rules
- src/services/telemetry.ts
- src/controllers/monitor.ts

## 6. EXACT REPAIR REQUIREMENTS
1. Route worker telemetry ingestion through backend route \`/api/telemetry/heartbeat\` using server credentials instead of client-side unauthenticated SDK calls.
2. Update \`firestore.rules\` to maintain strict access control while permitting authenticated backend service writes.
3. Add try/catch with status code translation and retry backoff in \`src/services/telemetry.ts\`.

## 7. PRESERVED FUNCTIONALITY (DO NOT BREAK)
- Telemetry record schema structure (nodeId, metrics, timestamp).
- Read permissions on dashboard for viewing node statuses.

## 8. STRICT BOUNDARY RULES
- Make minimal surgical updates to telemetry ingestion and security rules.
- Do NOT rewrite unrelated authentication modules or database listeners.

## 9. VERIFICATION TESTS
1. Deploy updated rules to emulator and submit test payload.
2. Confirm 200 OK response with write confirmation in console.`,
    createdAt: new Date(Date.now() - 86400000 * 2).toISOString(),
    updatedAt: new Date(Date.now() - 86400000 * 1).toISOString(),
  },
  {
    id: 'rep-hk-001',
    projectId: 'proj-hackera',
    projectName: 'Hackera',
    title: 'CORS header missing on challenge submission endpoint',
    category: 'api',
    severity: 'medium',
    status: 'awaiting_approval',
    errorMessage: 'TypeError: Failed to fetch: Cross-Origin Request Blocked (Reason: CORS header Missing)',
    stackTrace: `TypeError: Failed to fetch
    at submitFlag (/src/components/ChallengeModal.tsx:64:18)
    at HTMLFormElement.handleSubmit (/src/components/ChallengeModal.tsx:92:5)`,
    logs: `[CLIENT] POST https://api.hackera.internal/v1/submit 403 (Forbidden)
[CLIENT] Access to fetch at 'https://api.hackera.internal/v1/submit' from origin 'https://hackera.web.app' has been blocked by CORS policy: No 'Access-Control-Allow-Origin' header is present on the requested resource.`,
    codeSnippet: `// src/server/routes/challenges.ts
router.post('/v1/submit', (req, res) => {
  const { flag, challengeId } = req.body;
  const isCorrect = verifyFlag(challengeId, flag);
  res.json({ success: isCorrect });
});`,
    expectedBehavior: 'Challenge flag submission from client applet domain should be accepted with proper CORS headers.',
    observedBehavior: 'Browser blocks the request with CORS header missing error.',
    userNotes: 'Only happens when frontend runs on preview domain.',
    suspectedFilesInput: 'src/server/index.ts, src/server/routes/challenges.ts, src/components/ChallengeModal.tsx',
    analysisMode: 'deterministic-rules',
    likelyRootCause: 'The Express server lacks CORS middleware configuration for preview domains or preflight OPTIONS requests on the /v1/submit endpoint.',
    evidenceAnalysis: 'Browser network error states No Access-Control-Allow-Origin header is present on https://api.hackera.internal/v1/submit.',
    uncertainties: 'Verify whether cookies or Authorization headers are being sent (requires credentials: true).',
    suspectedFiles: ['src/server/index.ts', 'src/server/routes/challenges.ts', 'src/components/ChallengeModal.tsx'],
    exactRepairRequirements: [
      'In src/server/index.ts, configure express cors() middleware to allow APP_URL and origin whitelist including preview domains.',
      'Handle HTTP OPTIONS preflight explicitly with 204 No Content and appropriate Access-Control-Allow-Headers.',
      'In ChallengeModal.tsx, ensure fetch headers include Content-Type: application/json.'
    ],
    preservedFunctionality: [
      'Challenge flag verification logic and score tracking.',
      'Challenge modal UI layout and modal open/close states.'
    ],
    verificationTests: [
      'Send OPTIONS preflight request to /v1/submit and assert Access-Control-Allow-Origin header is returned.',
      'Submit valid and invalid flags from frontend and assert response body is parsed properly.'
    ],
    studioRepairPrompt: `# GOOGLE AI STUDIO REPAIR DIRECTIVE

## 1. PROJECT CONTEXT
- Project: Hackera
- Repository: https://github.com/ay4248088/hackera
- Target: Fullstack CTF Platform (Express Backend + React Frontend)

## 2. ERROR SUMMARY & SEVERITY
- Severity: MEDIUM
- Category: api
- Error: TypeError: Failed to fetch: Cross-Origin Request Blocked (Reason: CORS header Missing)
- Observed: Submitting challenge flags fails with CORS blocking.
- Expected: Cross-origin requests from configured preview origins must succeed.

## 3. OBSERVED EVIDENCE & TRACE
\`\`\`
Cross-Origin Request Blocked: The Same Origin Policy disallows reading the remote resource at https://api.hackera.internal/v1/submit. (Reason: CORS header 'Access-Control-Allow-Origin' missing). Status code: 403.
\`\`\`

## 4. ROOT CAUSE DIAGNOSIS
- Likely Cause: Express server is missing CORS middleware configuration for frontend origin.
- Evidence: Browser preflight/POST blocked due to missing Access-Control-Allow-Origin header.

## 5. SUSPECTED FILES & MODULES
- src/server/index.ts
- src/server/routes/challenges.ts
- src/components/ChallengeModal.tsx

## 6. EXACT REPAIR REQUIREMENTS
1. Add \`cors({ origin: process.env.APP_URL || true, credentials: true })\` in \`src/server/index.ts\`.
2. Ensure OPTIONS preflight requests return 204 with \`Access-Control-Allow-Methods: GET, POST, OPTIONS\`.
3. Verify \`fetch\` in \`ChallengeModal.tsx\` handles error responses with user-friendly messages.

## 7. PRESERVED FUNCTIONALITY (DO NOT BREAK)
- Flag verification algorithm and database scoring.
- Challenge modal user interface.

## 8. STRICT BOUNDARY RULES
- Make minimal updates to CORS middleware configuration only.
- Do NOT disable security headers globally or rewrite route handlers.

## 9. VERIFICATION TESTS
1. Inspect response headers on POST /v1/submit to confirm Access-Control-Allow-Origin is present.
2. Submit a test flag and verify score updates in UI without console errors.`,
    createdAt: new Date(Date.now() - 86400000 * 1).toISOString(),
    updatedAt: new Date(Date.now() - 86400000 * 0.5).toISOString(),
  },
];

export const storage = {
  getProjects(): Project[] {
    try {
      const data = localStorage.getItem(STORAGE_KEYS.PROJECTS);
      if (!data) {
        this.saveProjects(INITIAL_PROJECTS);
        return INITIAL_PROJECTS;
      }
      const parsed = JSON.parse(data);
      if (!Array.isArray(parsed) || parsed.length === 0) {
        this.saveProjects(INITIAL_PROJECTS);
        return INITIAL_PROJECTS;
      }
      return parsed;
    } catch (e) {
      console.error('Failed to read projects from localStorage', e);
      return INITIAL_PROJECTS;
    }
  },

  saveProjects(projects: Project[]): void {
    try {
      localStorage.setItem(STORAGE_KEYS.PROJECTS, JSON.stringify(projects));
    } catch (e) {
      console.error('Failed to save projects to localStorage', e);
    }
  },

  addProject(project: Omit<Project, 'id' | 'createdAt' | 'updatedAt'>): Project {
    const projects = this.getProjects();
    const newProj: Project = {
      ...project,
      id: `proj-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    projects.push(newProj);
    this.saveProjects(projects);
    return newProj;
  },

  updateProject(id: string, updates: Partial<Omit<Project, 'id' | 'createdAt'>>): Project | null {
    const projects = this.getProjects();
    const index = projects.findIndex(p => p.id === id);
    if (index === -1) return null;
    projects[index] = {
      ...projects[index],
      ...updates,
      updatedAt: new Date().toISOString(),
    };
    this.saveProjects(projects);
    return projects[index];
  },

  deleteProject(id: string): boolean {
    const projects = this.getProjects();
    const filtered = projects.filter(p => p.id !== id);
    if (filtered.length === projects.length) return false;
    this.saveProjects(filtered);
    
    // Also remove reports belonging to this project
    const reports = this.getReports();
    const updatedReports = reports.filter(r => r.projectId !== id);
    this.saveReports(updatedReports);

    // If active project was deleted, reset active project
    if (this.getActiveProjectId() === id) {
      const remaining = filtered[0]?.id || '';
      this.setActiveProjectId(remaining);
    }
    return true;
  },

  getActiveProjectId(): string {
    try {
      const active = localStorage.getItem(STORAGE_KEYS.ACTIVE_PROJECT);
      const projects = this.getProjects();
      if (active && projects.some(p => p.id === active)) {
        return active;
      }
      const defaultId = projects[0]?.id || 'proj-wintershield';
      this.setActiveProjectId(defaultId);
      return defaultId;
    } catch {
      return 'proj-wintershield';
    }
  },

  setActiveProjectId(id: string): void {
    try {
      localStorage.setItem(STORAGE_KEYS.ACTIVE_PROJECT, id);
    } catch (e) {
      console.error('Failed to save active project id', e);
    }
  },

  getReports(projectId?: string): InvestigationReport[] {
    try {
      const data = localStorage.getItem(STORAGE_KEYS.REPORTS);
      let list: InvestigationReport[] = [];
      if (!data) {
        this.saveReports(INITIAL_REPORTS);
        list = INITIAL_REPORTS;
      } else {
        const parsed = JSON.parse(data);
        list = Array.isArray(parsed) ? parsed : INITIAL_REPORTS;
      }

      if (projectId) {
        return list.filter(r => r.projectId === projectId);
      }
      return list;
    } catch (e) {
      console.error('Failed to get reports from localStorage', e);
      return INITIAL_REPORTS;
    }
  },

  saveReports(reports: InvestigationReport[]): void {
    try {
      localStorage.setItem(STORAGE_KEYS.REPORTS, JSON.stringify(reports));
    } catch (e) {
      console.error('Failed to save reports to localStorage', e);
    }
  },

  getReportById(id: string): InvestigationReport | null {
    const reports = this.getReports();
    return reports.find(r => r.id === id) || null;
  },

  saveReport(report: InvestigationReport): void {
    const reports = this.getReports();
    const index = reports.findIndex(r => r.id === report.id);
    if (index >= 0) {
      reports[index] = { ...report, updatedAt: new Date().toISOString() };
    } else {
      reports.unshift({ ...report, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() });
    }
    this.saveReports(reports);
  },

  updateReportStatus(id: string, status: IssueStatus): InvestigationReport | null {
    const reports = this.getReports();
    const index = reports.findIndex(r => r.id === id);
    if (index === -1) return null;
    reports[index] = {
      ...reports[index],
      status,
      updatedAt: new Date().toISOString(),
    };
    this.saveReports(reports);
    return reports[index];
  },

  deleteReport(id: string): boolean {
    const reports = this.getReports();
    const filtered = reports.filter(r => r.id !== id);
    if (filtered.length === reports.length) return false;
    this.saveReports(filtered);
    return true;
  },

  getScans(projectId?: string): WebsiteScanReport[] {
    try {
      const data = localStorage.getItem(STORAGE_KEYS.SCANS);
      if (!data) return [];
      const parsed = JSON.parse(data);
      const list = Array.isArray(parsed) ? parsed : [];
      if (projectId) {
        return list.filter((s: WebsiteScanReport) => s.projectId === projectId);
      }
      return list;
    } catch (e) {
      console.error('Failed to read scans from localStorage', e);
      return [];
    }
  },

  saveScans(scans: WebsiteScanReport[]): void {
    try {
      localStorage.setItem(STORAGE_KEYS.SCANS, JSON.stringify(scans));
    } catch (e) {
      console.error('Failed to save scans to localStorage', e);
    }
  },

  saveScan(scan: WebsiteScanReport): void {
    const scans = this.getScans();
    const index = scans.findIndex(s => s.id === scan.id);
    if (index >= 0) {
      scans[index] = scan;
    } else {
      scans.unshift(scan);
    }
    this.saveScans(scans);
  },

  updateScanStatus(id: string, status: IssueStatus): WebsiteScanReport | null {
    const scans = this.getScans();
    const index = scans.findIndex(s => s.id === id);
    if (index === -1) return null;
    scans[index] = {
      ...scans[index],
      status,
    };
    this.saveScans(scans);
    return scans[index];
  },

  deleteScan(id: string): boolean {
    const scans = this.getScans();
    const filtered = scans.filter(s => s.id !== id);
    if (filtered.length === scans.length) return false;
    this.saveScans(filtered);
    return true;
  },

  exportAllData(): string {
    const data = {
      version: '2.0',
      exportedAt: new Date().toISOString(),
      projects: this.getProjects(),
      reports: this.getReports(),
      scans: this.getScans(),
    };
    return JSON.stringify(data, null, 2);
  },

  importAllData(jsonStr: string): { success: boolean; message: string } {
    try {
      const parsed = JSON.parse(jsonStr);
      if (!parsed.projects || !Array.isArray(parsed.projects)) {
        return { success: false, message: 'Invalid data format: missing projects array' };
      }
      this.saveProjects(parsed.projects);
      if (parsed.reports && Array.isArray(parsed.reports)) {
        this.saveReports(parsed.reports);
      }
      if (parsed.scans && Array.isArray(parsed.scans)) {
        this.saveScans(parsed.scans);
      }
      return { 
        success: true, 
        message: `Imported ${parsed.projects.length} projects, ${parsed.reports?.length || 0} reports, and ${parsed.scans?.length || 0} scans.` 
      };
    } catch (e: unknown) {
      return { success: false, message: e instanceof Error ? e.message : 'Invalid JSON file' };
    }
  },

  resetToInitialData(): void {
    this.saveProjects(INITIAL_PROJECTS);
    this.saveReports(INITIAL_REPORTS);
    this.saveScans([]);
    this.setActiveProjectId('proj-wintershield');
  }
};
