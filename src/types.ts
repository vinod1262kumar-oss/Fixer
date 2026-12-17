export type IssueStatus = 'pending' | 'investigating' | 'awaiting_approval' | 'fixed' | 'rejected';

export type ErrorCategory =
  | 'frontend'
  | 'backend'
  | 'api'
  | 'database'
  | 'auth'
  | 'security'
  | 'deployment';

export type Severity = 'low' | 'medium' | 'high' | 'critical';

export interface Project {
  id: string;
  name: string;
  description: string;
  repoUrl: string;
  targetStack?: string;
  environmentNotes?: string;
  targetUrl?: string;
  createdAt: string;
  updatedAt: string;
}

export interface InvestigationReport {
  id: string;
  projectId: string;
  projectName: string;
  title: string;
  category: ErrorCategory;
  severity: Severity;
  status: IssueStatus;
  
  // Intake evidence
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

  // Analysis & Synthesis
  analysisMode: 'gemini-4-hydrogen' | 'deterministic-rules' | 'fallback-rules' | 'manual-custom';
  likelyRootCause: string;
  evidenceAnalysis: string;
  uncertainties: string;
  suspectedFiles: string[];
  exactRepairRequirements: string[];
  preservedFunctionality: string[];
  verificationTests: string[];
  studioRepairPrompt: string;

  // Lifecycle
  createdAt: string;
  updatedAt: string;
  resolutionNotes?: string;
}

export interface ScanFinding {
  id: string;
  category:
    | 'security'
    | 'accessibility'
    | 'seo'
    | 'broken-links'
    | 'performance'
    | 'http'
    | 'javascript'
    | 'network'
    | 'responsive'
    | 'interactive';
  severity: Severity;
  title: string;
  description?: string;
  affectedUrl: string;
  evidence: string;
  reproductionSteps?: string[];
  screenshotRef?: string;
  logRef?: string;
  likelyCause: string;
  confidence?: 'confirmed' | 'possible';
  suggestedFix: string;
}

export interface WebsiteScanSummary {
  url: string;
  finalUrl: string;
  statusCode: number;
  statusText: string;
  responseTimeMs: number;
  contentType: string;
  inspectionEngine?: 'playwright-chromium' | 'http-fallback';
  pageTitle?: string;
  metaDescription?: string;
  htmlLang?: string;
  linksChecked: number;
  brokenLinksCount: number;
  imagesChecked: number;
  brokenImagesCount: number;
  missingAltCount: number;
  consoleErrorsCount?: number;
  failedRequestsCount?: number;
  responsiveIssuesCount?: number;
  interactiveChecksCount?: number;
  formsAuditedCount?: number;
  desktopScreenshotUrl?: string;
  mobileScreenshotUrl?: string;
  securityHeadersScore: {
    passed: number;
    total: number;
    headers: Record<string, { present: boolean; value?: string }>;
  };
  accessibilityChecks: {
    hasHtmlLang: boolean;
    hasTitle: boolean;
    hasViewport: boolean;
    inputsMissingLabelsCount: number;
    buttonsMissingTextCount: number;
  };
}

export interface WebsiteScanReport {
  id: string;
  projectId: string;
  projectName: string;
  scannedUrl: string;
  scannedAt: string;
  summary: WebsiteScanSummary;
  findings: ScanFinding[];
  status: IssueStatus;
  studioRepairPrompt?: string;
}

export interface ServerStatus {
  status: string;
  hasGeminiKey: boolean;
  model: string;
  timestamp: string;
}

// -------------------------------------------------------------
// Autonomous Repair Cycle & Task Manager Types
// -------------------------------------------------------------

export type RepairStage =
  | 'IDLE'
  | 'INSPECT'
  | 'DETECT'
  | 'PRIORITIZE'
  | 'GENERATE_PROMPT'
  | 'SUBMIT'
  | 'COLLECT_RESPONSE'
  | 'ANALYZE'
  | 'VERIFY'
  | 'REPEAT'
  | 'PAUSED'
  | 'COMPLETED'
  | 'FAILED';

export type AgentStatus = 'idle' | 'running' | 'paused' | 'awaiting_approval' | 'stopped' | 'error';

export type TrackedIssueStatus =
  | 'open'
  | 'investigating'
  | 'awaiting_approval'
  | 'awaiting_verification'
  | 'fixed'
  | 'unresolved'
  | 'needs_review';

export interface TrackedIssue {
  id: string;
  dedupKey: string;
  projectId: string;
  sessionId: string;
  targetType: 'website_url' | 'error_report';
  target: string;
  title: string;
  category: string;
  severity: Severity;
  status: TrackedIssueStatus;
  affectedUrl?: string;
  likelyCause?: string;
  suggestedFix?: string;
  confidence?: 'confirmed' | 'possible';
  screenshotRef?: string;
  beforeEvidence?: string;
  afterEvidence?: string;
  attemptsCount: number;
  lastResponseSummary?: string;
  createdAt: string;
  updatedAt: string;
  fixedAt?: string;
}

export interface RepairAuditEntry {
  id: string;
  timestamp: string;
  stage: RepairStage;
  action: string;
  details: string;
  actor: 'agent' | 'user' | 'system';
  sessionId?: string;
}

export interface ResponseAnalysis {
  filesChanged: string[];
  reportedFixes: string[];
  proposedTests: string[];
  unresolvedErrors: string[];
  missingTests: string[];
  diffBlocksCount: number;
  validProposedChange?: boolean;
  withinAuthorizedScope?: boolean;
  scopeViolations?: string[];
  secretExposureDetected?: boolean;
  secretFindings?: string[];
  comparisonNotes: string;
  needsFollowupCycle: boolean;
  codeDiffSummary?: string;
}

export interface VerificationEvidence {
  verifiedAt: string;
  testsRun: string[];
  passed: boolean;
  evidence: string;
  beforeEvidence?: string;
  afterEvidence?: string;
  beforeScreenshotUrl?: string;
  afterScreenshotUrl?: string;
  remainingErrorsCount?: number;
  reinspectedUrl?: string;
  regressionsFound: string[];
  outcome: 'FIXED' | 'UNRESOLVED' | 'NEEDS_REVIEW';
}

export interface WorkspaceApplyResult {
  applied: boolean;
  workspacePath: string;
  branchOrPatchId: string;
  filesWritten: string[];
  summary: string;
  requiresManualSync: boolean;
}

export interface RepairAttempt {
  attemptNumber: number;
  issueId?: string;
  prompt: string;
  submissionMethod: 'gemini_api' | 'ai_studio_manual';
  submittedAt: string;
  responseReceivedAt?: string;
  responseText?: string;
  approvalStatus?: 'pending' | 'approved' | 'rejected';
  analysis?: ResponseAnalysis;
  workspaceApply?: WorkspaceApplyResult;
  verification?: VerificationEvidence;
}

export interface RepairSession {
  id: string;
  projectId: string;
  projectName: string;
  targetType: 'website_url' | 'error_report';
  target: string;
  stage: RepairStage;
  status: AgentStatus;
  currentIssueId?: string;
  currentIssueTitle?: string;
  detectedIssues?: ScanFinding[];
  beforeScreenshotUrl?: string;
  attempts: RepairAttempt[];
  maxAttempts: number;
  promptsGeneratedCount?: number;
  detectedIssuesCount: number;
  verifiedFixesCount: number;
  remainingIssuesCount: number;
  auditLog: RepairAuditEntry[];
  pauseReason?: string;
  autoProcessApproved: boolean;
  requiresHumanInput?: boolean;
  requiresProductionApproval?: boolean;
  createdAt: string;
  updatedAt: string;
}

export type TaskPriority = 'critical' | 'high' | 'medium' | 'low';
export type TaskStatus = 'pending' | 'in_progress' | 'blocked' | 'completed' | 'verified';

export interface AfterFixTask {
  id: string;
  projectId: string;
  sessionId?: string;
  issueId?: string;
  reportId?: string;
  title: string;
  description: string;
  priority: TaskPriority;
  status: TaskStatus;
  dueDate?: string;
  dependsOn: string[]; // task IDs
  suggestedBy: 'agent_followup' | 'user' | 'verification_failure';
  verificationNotes?: string;
  verifiedAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface AgentDashboardState {
  status: AgentStatus;
  currentStage: RepairStage;
  activeProjectId: string;
  activeProjectName: string;
  submissionMode: 'auto_gemini_api' | 'manual_handoff';
  activeSession?: RepairSession;
  recentSessions?: RepairSession[];
  issues: TrackedIssue[];
  detectedBugsCount: number;
  confirmedBugsCount: number;
  verifiedFixesCount: number;
  remainingIssuesCount: number;
  promptsGeneratedCount: number;
  pendingApprovalsCount: number;
  retryCount: number;
  unresolvedTasksCount: number;
  aiStudioConnection: {
    available: boolean;
    method: 'server_gemini_api' | 'manual_handoff';
    buildModeApiSupported: boolean;
    model: string;
    lastPing: string;
    notes: string;
  };
  schedule: {
    enabled: boolean;
    intervalMinutes: number;
    nextRunAt?: string;
    targetUrl?: string;
    lastRunAt?: string;
    lastRunStatus: 'never' | 'running' | 'success' | 'failed';
    lastRunSummary?: string;
    lastRunDurationMs?: number;
    runCount: number;
    workerHeartbeatAt?: string;
    recoveredInterruptedJobsCount: number;
  };
  recentAuditLogs: RepairAuditEntry[];
}
