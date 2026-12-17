import React, { useState, useEffect, useCallback } from 'react';
import { 
  Project, 
  InvestigationReport, 
  WebsiteScanReport, 
  IssueStatus, 
  ServerStatus,
  AgentDashboardState,
  AfterFixTask
} from './types';
import { storage } from './lib/storage';
import { Navbar } from './components/Navbar';
import { MobileBottomNav, TabType } from './components/MobileBottomNav';
import { ErrorIntakeForm } from './components/ErrorIntakeForm';
import { WebsiteScanner } from './components/WebsiteScanner';
import { PromptViewer } from './components/PromptViewer';
import { ReportHistory } from './components/ReportHistory';
import { ProjectManager } from './components/ProjectManager';
import { AgentDashboard } from './components/AgentDashboard';
import { TaskManager } from './components/TaskManager';
import { 
  Bot,
  CheckSquare,
  Sparkles, 
  Globe, 
  FileCode2, 
  ListFilter, 
  FolderGit2,
  Lock,
  ShieldAlert
} from 'lucide-react';

const initialDashboardState: AgentDashboardState = {
  status: 'idle',
  currentStage: 'IDLE',
  activeProjectId: 'proj-wintershield',
  activeProjectName: 'WinterShield',
  submissionMode: 'manual_handoff',
  activeSession: undefined,
  issues: [],
  detectedBugsCount: 0,
  confirmedBugsCount: 0,
  verifiedFixesCount: 0,
  remainingIssuesCount: 0,
  promptsGeneratedCount: 0,
  pendingApprovalsCount: 0,
  retryCount: 0,
  unresolvedTasksCount: 0,
  aiStudioConnection: {
    available: false,
    method: 'manual_handoff',
    buildModeApiSupported: false,
    model: 'gemini-4-hydrogen',
    lastPing: new Date().toISOString(),
    notes: 'Checking backend integration status...',
  },
  schedule: {
    enabled: false,
    intervalMinutes: 60,
    lastRunStatus: 'never',
    runCount: 0,
    recoveredInterruptedJobsCount: 0,
  },
  recentAuditLogs: [],
};

export default function App() {
  const [projects, setProjects] = useState<Project[]>([]);
  const [activeProjectId, setActiveProjectId] = useState<string>('');
  const [reports, setReports] = useState<InvestigationReport[]>([]);
  const [scans, setScans] = useState<WebsiteScanReport[]>([]);
  const [activeReport, setActiveReport] = useState<InvestigationReport | null>(null);
  const [activeTab, setActiveTab] = useState<TabType>('agent');
  const [serverStatus, setServerStatus] = useState<ServerStatus | null>(null);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  // Operator Authentication State (Token held strictly in React memory, never persisted to localStorage)
  const [authToken, setAuthToken] = useState<string | null>(null);
  const [authNeedsSetup, setAuthNeedsSetup] = useState<boolean>(false);
  const [authStatusLoaded, setAuthStatusLoaded] = useState<boolean>(false);
  const [passcodeInput, setPasscodeInput] = useState<string>('');
  const [authSubmitting, setAuthSubmitting] = useState<boolean>(false);
  const [authError, setAuthError] = useState<string | null>(null);

  // Autonomous Agent and Task State
  const [dashboardState, setDashboardState] = useState<AgentDashboardState>(initialDashboardState);
  const [tasks, setTasks] = useState<AfterFixTask[]>([]);

  const showToast = (msg: string) => {
    setToastMessage(msg);
    setTimeout(() => {
      setToastMessage(null);
    }, 2500);
  };

  const authHeaders = useCallback(
    (includeJson = true): Record<string, string> => {
      const headers: Record<string, string> = {};
      if (includeJson) headers['Content-Type'] = 'application/json';
      if (authToken) headers.Authorization = `Bearer ${authToken}`;
      return headers;
    },
    [authToken]
  );

  // Sync Agent State and Task State from Backend when authenticated
  const fetchAgentStateAndTasks = useCallback(async () => {
    if (!authToken) return;
    try {
      const [agentRes, tasksRes] = await Promise.all([
        fetch('/api/agent/state', { headers: { Authorization: `Bearer ${authToken}` } }),
        fetch('/api/tasks', { headers: { Authorization: `Bearer ${authToken}` } }),
      ]);

      if (agentRes.status === 401 || tasksRes.status === 401) {
        setAuthToken(null);
        setAuthError('Session expired. Please enter your operator passcode.');
        return;
      }

      if (agentRes.ok) {
        const agentData = await agentRes.json();
        setDashboardState(agentData);
      }

      if (tasksRes.ok) {
        const tasksData = await tasksRes.json();
        if (Array.isArray(tasksData.tasks)) {
          setTasks(tasksData.tasks);
        }
      }
    } catch {
      // Background retry on next tick
    }
  }, [authToken]);

  // Initialize local state and check backend health/auth status on mount
  useEffect(() => {
    const loadedProjects = storage.getProjects();
    const activeId = storage.getActiveProjectId();
    const loadedReports = storage.getReports();
    const loadedScans = storage.getScans();

    setProjects(loadedProjects);
    setActiveProjectId(activeId);
    setReports(loadedReports);
    setScans(loadedScans);

    if (loadedReports.length > 0) {
      setActiveReport(loadedReports[0]);
    }

    fetch('/api/status')
      .then(res => res.json())
      .then(data => {
        setServerStatus(data);
        if (data?.auth) {
          setAuthNeedsSetup(Boolean(data.auth.needsSetup));
        }
        setAuthStatusLoaded(true);
      })
      .catch(err => {
        console.warn('Backend status check returned error:', err);
        setServerStatus({
          status: 'fallback',
          hasGeminiKey: false,
          model: 'deterministic-rules',
          timestamp: new Date().toISOString(),
        });
        setAuthStatusLoaded(true);
      });
  }, []);

  // Poll agent state & tasks while authenticated
  useEffect(() => {
    if (!authToken) return;
    fetchAgentStateAndTasks();
    const interval = setInterval(fetchAgentStateAndTasks, 3500);
    return () => clearInterval(interval);
  }, [authToken, fetchAgentStateAndTasks]);

  const handleAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!passcodeInput.trim()) return;
    setAuthSubmitting(true);
    setAuthError(null);
    try {
      const endpoint = authNeedsSetup ? '/api/auth/setup' : '/api/auth/login';
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ passcode: passcodeInput }),
      });
      const data = await res.json();
      if (!res.ok || !data.success || !data.token) {
        setAuthError(data.error || 'Authentication failed.');
        return;
      }
      setAuthToken(data.token);
      setAuthNeedsSetup(false);
      setPasscodeInput('');
      showToast('Operator session unlocked.');
    } catch (err: unknown) {
      setAuthError(err instanceof Error ? err.message : 'Unable to reach authentication server.');
    } finally {
      setAuthSubmitting(false);
    }
  };

  // Project Actions
  const handleSelectProject = (id: string) => {
    setActiveProjectId(id);
    storage.setActiveProjectId(id);
    const p = projects.find(proj => proj.id === id);
    if (p) {
      showToast(`Active project: ${p.name}`);
      if (authToken) {
        fetch('/api/agent/control', {
          method: 'POST',
          headers: authHeaders(true),
          body: JSON.stringify({ action: 'set_project', projectId: id, projectName: p.name }),
        }).catch(() => {});
      }
    }
  };

  const handleAddProject = (projectData: Omit<Project, 'id' | 'createdAt' | 'updatedAt'>) => {
    const newProj = storage.addProject(projectData);
    setProjects(storage.getProjects());
    handleSelectProject(newProj.id);
    showToast(`Project "${newProj.name}" created.`);
  };

  const handleUpdateProject = (id: string, updates: Partial<Omit<Project, 'id' | 'createdAt'>>) => {
    storage.updateProject(id, updates);
    setProjects(storage.getProjects());
    showToast('Project updated.');
  };

  const handleDeleteProject = (id: string) => {
    storage.deleteProject(id);
    setProjects(storage.getProjects());
    setReports(storage.getReports());
    setScans(storage.getScans());
    setActiveProjectId(storage.getActiveProjectId());
    showToast('Project deleted.');
  };

  // Agent Dashboard Actions
  const handleAgentControl = async (
    action: 'start' | 'pause' | 'resume' | 'stop' | 'step' | 'approve' | 'reject' | 'set_mode',
    payload?: { target?: string; targetType?: 'website_url' | 'error_report'; mode?: 'auto_gemini_api' | 'manual_handoff'; reason?: string }
  ) => {
    try {
      const activeProj = projects.find(p => p.id === activeProjectId);
      const res = await fetch('/api/agent/control', {
        method: 'POST',
        headers: authHeaders(true),
        body: JSON.stringify({
          action,
          projectId: activeProjectId || 'proj-wintershield',
          projectName: activeProj?.name || 'WinterShield',
          ...payload,
        }),
      });
      if (res.status === 401) {
        setAuthToken(null);
        return;
      }
      const data = await res.json();
      if (data.success) {
        if (data.state) setDashboardState(data.state);
        showToast(`Agent action: ${action.replace('_', ' ').toUpperCase()}`);
        await fetchAgentStateAndTasks();
      } else {
        showToast(`Agent error: ${data.error || 'Failed'}`);
      }
    } catch (err: unknown) {
      showToast(`Network error: ${err instanceof Error ? err.message : 'Unknown'}`);
    }
  };

  const handleAgentSubmitResponse = async (responseText: string) => {
    try {
      const res = await fetch('/api/agent/submit-response', {
        method: 'POST',
        headers: authHeaders(true),
        body: JSON.stringify({
          responseText,
          source: 'ai_studio_manual',
        }),
      });
      if (res.status === 401) {
        setAuthToken(null);
        return;
      }
      const data = await res.json();
      if (data.success) {
        if (data.state) setDashboardState(data.state);
        showToast('AI Studio response submitted & analyzed.');
        await fetchAgentStateAndTasks();
      } else {
        showToast(`Analysis error: ${data.error || 'Failed'}`);
      }
    } catch (err: unknown) {
      showToast(`Submit error: ${err instanceof Error ? err.message : 'Unknown'}`);
    }
  };

  const handleAgentRunVerification = async () => {
    try {
      showToast('Running automated verification checks...');
      const res = await fetch('/api/agent/verify', {
        method: 'POST',
        headers: authHeaders(true),
      });
      if (res.status === 401) {
        setAuthToken(null);
        return;
      }
      const data = await res.json();
      if (data.success) {
        if (data.state) setDashboardState(data.state);
        showToast('Verification executed.');
        await fetchAgentStateAndTasks();
      } else {
        showToast(`Verification failed: ${data.error || 'Failed'}`);
      }
    } catch (err: unknown) {
      showToast(`Verification error: ${err instanceof Error ? err.message : 'Unknown'}`);
    }
  };

  const handleAgentUpdateSchedule = async (schedule: { enabled: boolean; intervalMinutes: number; targetUrl?: string }) => {
    try {
      const res = await fetch('/api/agent/schedule', {
        method: 'POST',
        headers: authHeaders(true),
        body: JSON.stringify({
          ...schedule,
          projectId: activeProjectId,
        }),
      });
      if (res.status === 401) {
        setAuthToken(null);
        return;
      }
      const data = await res.json();
      if (data.success) {
        if (data.state) setDashboardState(data.state);
        showToast(schedule.enabled ? `Schedule enabled: every ${schedule.intervalMinutes}m` : 'Schedule disabled');
      } else {
        showToast(`Schedule error: ${data.error || 'Failed'}`);
      }
    } catch (err: unknown) {
      showToast(`Schedule error: ${err instanceof Error ? err.message : 'Unknown'}`);
    }
  };

  const handleRunSchedulerNow = async () => {
    try {
      showToast('Executing background scheduler cycle...');
      const res = await fetch('/api/agent/scheduler/run-now', {
        method: 'POST',
        headers: authHeaders(true),
      });
      if (res.status === 401) {
        setAuthToken(null);
        return;
      }
      const data = await res.json();
      if (data.success) {
        if (data.state) setDashboardState(data.state);
        showToast('Scheduled inspection executed.');
        await fetchAgentStateAndTasks();
      } else {
        showToast(`Scheduler error: ${data.error || 'Failed'}`);
      }
    } catch (err: unknown) {
      showToast(`Scheduler error: ${err instanceof Error ? err.message : 'Unknown'}`);
    }
  };

  // Task Manager Actions
  const handleAddTask = async (taskData: Omit<AfterFixTask, 'id' | 'createdAt' | 'updatedAt'>) => {
    try {
      const res = await fetch('/api/tasks', {
        method: 'POST',
        headers: authHeaders(true),
        body: JSON.stringify(taskData),
      });
      if (res.status === 401) {
        setAuthToken(null);
        return;
      }
      const data = await res.json();
      if (data.success) {
        showToast(`Task created: "${taskData.title.slice(0, 25)}..."`);
        await fetchAgentStateAndTasks();
      } else {
        showToast(`Failed: ${data.error}`);
      }
    } catch (err: unknown) {
      showToast(`Task error: ${err instanceof Error ? err.message : 'Unknown'}`);
    }
  };

  const handleUpdateTask = async (id: string, updates: Partial<Omit<AfterFixTask, 'id' | 'createdAt'>>) => {
    try {
      const res = await fetch('/api/tasks/update', {
        method: 'POST',
        headers: authHeaders(true),
        body: JSON.stringify({ id, updates }),
      });
      if (res.status === 401) {
        setAuthToken(null);
        return;
      }
      const data = await res.json();
      if (data.success) {
        showToast('Task updated.');
        await fetchAgentStateAndTasks();
      } else {
        showToast(`Update failed: ${data.error}`);
      }
    } catch (err: unknown) {
      showToast(`Update error: ${err instanceof Error ? err.message : 'Unknown'}`);
    }
  };

  const handleVerifyTask = async (id: string) => {
    try {
      showToast('Verifying task requirements...');
      const res = await fetch('/api/tasks/verify', {
        method: 'POST',
        headers: authHeaders(true),
        body: JSON.stringify({ id }),
      });
      if (res.status === 401) {
        setAuthToken(null);
        return;
      }
      const data = await res.json();
      if (data.success) {
        showToast(`Task verified: ${data.task?.title?.slice(0, 20)}...`);
        await fetchAgentStateAndTasks();
      } else {
        showToast(`Verification failed: ${data.error}`);
      }
    } catch (err: unknown) {
      showToast(`Verification error: ${err instanceof Error ? err.message : 'Unknown'}`);
    }
  };

  const handleDeleteTask = async (id: string) => {
    try {
      const res = await fetch('/api/tasks/delete', {
        method: 'POST',
        headers: authHeaders(true),
        body: JSON.stringify({ id }),
      });
      if (res.status === 401) {
        setAuthToken(null);
        return;
      }
      const data = await res.json();
      if (data.success) {
        showToast('Task removed.');
        await fetchAgentStateAndTasks();
      } else {
        showToast(`Delete failed: ${data.error}`);
      }
    } catch (err: unknown) {
      showToast(`Delete error: ${err instanceof Error ? err.message : 'Unknown'}`);
    }
  };

  // Report Actions
  const handleReportCreated = (newReport: InvestigationReport) => {
    storage.saveReport(newReport);
    const updated = storage.getReports();
    setReports(updated);
    setActiveReport(newReport);
    setActiveTab('prompt');
    showToast('Fix prompt generated! Ready to copy.');
  };

  const handleScanCompleted = (newScan: WebsiteScanReport) => {
    storage.saveScan(newScan);
    setScans(storage.getScans());
    showToast(`Website scan complete: ${newScan.findings.length} findings.`);
  };

  const handleOpenPromptWithDirective = (promptMarkdown: string, title: string) => {
    const syntheticReport: InvestigationReport = {
      id: `rep-scan-${Date.now()}`,
      projectId: activeProjectId,
      projectName: projects.find(p => p.id === activeProjectId)?.name || 'WinterShield',
      title,
      category: 'frontend',
      severity: 'high',
      status: 'pending',
      errorMessage: `Website Inspection Audit Directive for ${title}`,
      analysisMode: 'deterministic-rules',
      likelyRootCause: 'Automated audit identified security headers, SEO, accessibility, or broken asset issues.',
      evidenceAnalysis: 'Observed during live HTTP website scanning.',
      uncertainties: 'Verify against web server routing and production CDN rules.',
      suspectedFiles: ['index.html', 'server routing', 'assets'],
      exactRepairRequirements: ['Apply suggested fixes outlined in the prompt directive.'],
      preservedFunctionality: ['Maintain existing styling, layouts, and data contracts.'],
      verificationTests: ['Re-scan website to assert zero critical/high findings.'],
      studioRepairPrompt: promptMarkdown,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    storage.saveReport(syntheticReport);
    setReports(storage.getReports());
    setActiveReport(syntheticReport);
    setActiveTab('prompt');
    showToast('AI Studio Prompt prepared from scan findings.');
  };

  const handleUpdateStatus = (reportId: string, status: IssueStatus) => {
    const updated = storage.updateReportStatus(reportId, status);
    if (updated) {
      setReports(storage.getReports());
      if (activeReport?.id === reportId) {
        setActiveReport(updated);
      }
      showToast(`Status: ${status.replace('_', ' ')}`);
    }
  };

  const handleUpdateScanStatus = (scanId: string, status: IssueStatus) => {
    const updated = storage.updateScanStatus(scanId, status);
    if (updated) {
      setScans(storage.getScans());
      showToast(`Scan status: ${status.replace('_', ' ')}`);
    }
  };

  const handleUpdatePrompt = (reportId: string, updatedPrompt: string) => {
    const report = storage.getReportById(reportId);
    if (report) {
      report.studioRepairPrompt = updatedPrompt;
      storage.saveReport(report);
      setReports(storage.getReports());
      setActiveReport(report);
      showToast('Prompt edits saved.');
    }
  };

  const handleDeleteReport = (reportId: string) => {
    storage.deleteReport(reportId);
    const updated = storage.getReports();
    setReports(updated);
    if (activeReport?.id === reportId) {
      setActiveReport(updated[0] || null);
    }
    showToast('Report deleted.');
  };

  const handleDeleteScan = (scanId: string) => {
    storage.deleteScan(scanId);
    setScans(storage.getScans());
    showToast('Scan deleted.');
  };

  // Export / Import
  const handleExportData = () => {
    const jsonStr = storage.exportAllData();
    const blob = new Blob([jsonStr], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `StudioFix-Backup-${new Date().toISOString().split('T')[0]}.json`;
    link.click();
    URL.revokeObjectURL(url);
    showToast('Backup downloaded.');
  };

  const handleImportData = (jsonStr: string) => {
    const res = storage.importAllData(jsonStr);
    if (res.success) {
      setProjects(storage.getProjects());
      setReports(storage.getReports());
      setScans(storage.getScans());
      setActiveProjectId(storage.getActiveProjectId());
      showToast(res.message);
    } else {
      showToast(`Error: ${res.message}`);
    }
  };

  const handleResetData = () => {
    storage.resetToInitialData();
    setProjects(storage.getProjects());
    const r = storage.getReports();
    setReports(r);
    setScans([]);
    setActiveReport(r[0] || null);
    setActiveProjectId('proj-wintershield');
    showToast('Reset to WinterShield & Hackera defaults.');
  };

  const pendingTasksCount = tasks.filter(t => t.status !== 'completed' && t.status !== 'verified').length;

  return (
    <div className="min-h-screen bg-[#F8FAF6] text-[#1D2619] flex flex-col font-sans selection:bg-[#445533]/20 selection:text-[#283618]">
      {/* Top Navbar */}
      <Navbar
        projects={projects}
        activeProjectId={activeProjectId}
        onSelectProject={handleSelectProject}
        serverStatus={serverStatus}
        agentStatus={dashboardState.status}
        activeStage={dashboardState.currentStage}
        isAuthenticated={Boolean(authToken)}
        onSignOut={() => setAuthToken(null)}
        onOpenNewReport={() => setActiveTab('investigate')}
        onOpenScanSite={() => setActiveTab('scan')}
        onOpenAgent={() => setActiveTab('agent')}
        onOpenProjects={() => setActiveTab('projects')}
      />

      {/* Main Content Area */}
      <main className="flex-1 max-w-4xl w-full mx-auto p-3.5 sm:p-5 pb-20 md:pb-8">
        {!authToken ? (
          <div className="max-w-md mx-auto mt-8 bg-white/95 backdrop-blur-md rounded-2xl border border-[#D5DFCE] p-6 shadow-sm space-y-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-[#445533] text-white flex items-center justify-center shrink-0">
                <Lock className="w-5 h-5 text-[#E2EBD8]" />
              </div>
              <div>
                <h1 className="text-base font-bold text-[#1C2618]">
                  {authNeedsSetup ? 'Set Operator Passcode' : 'Operator Sign In'}
                </h1>
                <p className="text-xs text-[#5D6F50]">
                  {authNeedsSetup
                    ? 'First-run security setup: claim an operator passcode (min 8 chars) to protect browser automation and repair controls.'
                    : 'Enter your StudioFix operator passcode to access automation, website scans, and repair tools.'}
                </p>
              </div>
            </div>

            {authError && (
              <div className="p-3 rounded-xl bg-[#FDEEEE] border border-[#F3C4C4] text-[#A22222] text-xs flex items-center gap-2">
                <ShieldAlert className="w-4 h-4 shrink-0" />
                <span>{authError}</span>
              </div>
            )}

            <form onSubmit={handleAuthSubmit} className="space-y-3">
              <div>
                <label className="block text-xs font-semibold text-[#293620] mb-1">
                  Operator Passcode
                </label>
                <input
                  type="password"
                  required
                  minLength={authNeedsSetup ? 8 : 1}
                  autoFocus
                  value={passcodeInput}
                  onChange={e => setPasscodeInput(e.target.value)}
                  placeholder={authNeedsSetup ? 'Create passcode (8+ characters)' : 'Enter operator passcode'}
                  className="w-full px-3.5 py-2.5 text-sm rounded-xl bg-[#FAFBF9] border border-[#CCD8C4] focus:outline-hidden focus:ring-2 focus:ring-[#445533] text-[#1D2719]"
                />
              </div>

              <button
                type="submit"
                disabled={authSubmitting || !authStatusLoaded || !passcodeInput.trim()}
                className="w-full py-2.5 rounded-xl bg-[#445533] hover:bg-[#344226] text-white text-xs font-bold shadow-xs transition-colors disabled:opacity-50"
              >
                {authSubmitting
                  ? 'Verifying...'
                  : authNeedsSetup
                  ? 'Claim Operator Passcode & Unlock'
                  : 'Unlock StudioFix Console'}
              </button>
            </form>
          </div>
        ) : (
        <>
        {/* Desktop Segmented Navigation Tabs */}
        <div className="hidden md:flex items-center justify-between mb-4 border-b border-[#E3ECE0] pb-2">
          <div className="overflow-x-auto no-scrollbar flex items-center gap-1 bg-[#EAEFE6] p-1 rounded-xl border border-[#D5DFCE] max-w-full">
            {/* Autonomous Agent Tab */}
            <button
              onClick={() => setActiveTab('agent')}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap transition-all ${
                activeTab === 'agent'
                  ? 'bg-white text-[#293520] shadow-2xs font-bold'
                  : 'text-[#586A4C] hover:text-[#293520]'
              }`}
            >
              <Bot className="w-3.5 h-3.5" />
              <span>Repair Agent</span>
              {dashboardState.status === 'running' && (
                <span className="w-2 h-2 rounded-full bg-[#4E7535] animate-ping" />
              )}
              {dashboardState.status === 'awaiting_approval' && (
                <span className="w-2 h-2 rounded-full bg-[#B26A20]" />
              )}
            </button>

            {/* Task Manager Tab */}
            <button
              onClick={() => setActiveTab('tasks')}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap transition-all ${
                activeTab === 'tasks'
                  ? 'bg-white text-[#293520] shadow-2xs font-bold'
                  : 'text-[#586A4C] hover:text-[#293520]'
              }`}
            >
              <CheckSquare className="w-3.5 h-3.5" />
              <span>Tasks</span>
              {pendingTasksCount > 0 && (
                <span className="px-1.5 py-0.2 rounded-full bg-[#445533] text-white text-[9px] font-bold">
                  {pendingTasksCount}
                </span>
              )}
            </button>

            {/* Diagnose Error */}
            <button
              onClick={() => setActiveTab('investigate')}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap transition-all ${
                activeTab === 'investigate'
                  ? 'bg-white text-[#293520] shadow-2xs font-bold'
                  : 'text-[#586A4C] hover:text-[#293520]'
              }`}
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>Diagnose</span>
            </button>

            {/* Scan Website */}
            <button
              onClick={() => setActiveTab('scan')}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap transition-all ${
                activeTab === 'scan'
                  ? 'bg-white text-[#293520] shadow-2xs font-bold'
                  : 'text-[#586A4C] hover:text-[#293520]'
              }`}
            >
              <Globe className="w-3.5 h-3.5" />
              <span>Scan Site</span>
            </button>

            {/* Fix Prompt */}
            <button
              onClick={() => setActiveTab('prompt')}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap transition-all ${
                activeTab === 'prompt'
                  ? 'bg-white text-[#293520] shadow-2xs font-bold'
                  : 'text-[#586A4C] hover:text-[#293520]'
              }`}
            >
              <FileCode2 className="w-3.5 h-3.5" />
              <span>Fix Prompt</span>
              {activeReport && (
                <span className="w-1.5 h-1.5 rounded-full bg-[#4E7535]" />
              )}
            </button>

            {/* History */}
            <button
              onClick={() => setActiveTab('reports')}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap transition-all ${
                activeTab === 'reports'
                  ? 'bg-white text-[#293520] shadow-2xs font-bold'
                  : 'text-[#586A4C] hover:text-[#293520]'
              }`}
            >
              <ListFilter className="w-3.5 h-3.5" />
              <span>History ({reports.length + scans.length})</span>
            </button>

            {/* Projects */}
            <button
              onClick={() => setActiveTab('projects')}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap transition-all ${
                activeTab === 'projects'
                  ? 'bg-white text-[#293520] shadow-2xs font-bold'
                  : 'text-[#586A4C] hover:text-[#293520]'
              }`}
            >
              <FolderGit2 className="w-3.5 h-3.5" />
              <span>Projects</span>
            </button>
          </div>
        </div>

        {/* Tab 0: Autonomous Repair Agent Dashboard */}
        {activeTab === 'agent' && (
          <AgentDashboard
            dashboard={dashboardState}
            projects={projects}
            reports={reports}
            activeProjectId={activeProjectId}
            authToken={authToken}
            onControl={handleAgentControl}
            onSubmitResponse={handleAgentSubmitResponse}
            onRunVerification={handleAgentRunVerification}
            onUpdateSchedule={handleAgentUpdateSchedule}
            onRunSchedulerNow={handleRunSchedulerNow}
          />
        )}

        {/* Tab: After-Fix Task Manager */}
        {activeTab === 'tasks' && (
          <TaskManager
            tasks={tasks}
            projects={projects}
            reports={reports}
            activeProjectId={activeProjectId}
            activeSessionId={dashboardState.activeSession?.id}
            onAddTask={handleAddTask}
            onUpdateTask={handleUpdateTask}
            onVerifyTask={handleVerifyTask}
            onDeleteTask={handleDeleteTask}
          />
        )}

        {/* Tab 1: Diagnose Error (Bug intake) */}
        {activeTab === 'investigate' && (
          <ErrorIntakeForm
            projects={projects}
            activeProjectId={activeProjectId}
            authToken={authToken}
            onReportCreated={handleReportCreated}
            onCancel={reports.length > 0 ? () => setActiveTab('reports') : undefined}
          />
        )}

        {/* Tab 2: Website Scanner */}
        {activeTab === 'scan' && (
          <WebsiteScanner
            projects={projects}
            activeProjectId={activeProjectId}
            authToken={authToken}
            onScanCompleted={handleScanCompleted}
            onOpenPromptWithDirective={handleOpenPromptWithDirective}
          />
        )}

        {/* Tab 3: Prompt Viewer */}
        {activeTab === 'prompt' && (
          <div>
            {activeReport ? (
              <PromptViewer
                report={activeReport}
                onUpdateStatus={handleUpdateStatus}
                onUpdatePrompt={handleUpdatePrompt}
                onClose={() => setActiveTab('reports')}
              />
            ) : (
              <div className="bg-white/80 rounded-2xl border border-[#D5E0CD] p-8 text-center space-y-2.5 max-w-lg mx-auto">
                <FileCode2 className="w-8 h-8 text-[#556947] mx-auto" />
                <h3 className="text-sm font-bold text-[#1C2618]">No Active Prompt Yet</h3>
                <p className="text-xs text-[#5C6F50]">
                  Diagnose an error or scan a website to produce a ready-to-copy Google AI Studio repair directive.
                </p>
                <div className="flex items-center justify-center gap-2 pt-1">
                  <button
                    onClick={() => setActiveTab('investigate')}
                    className="px-4 py-2 rounded-xl bg-[#445533] text-white text-xs font-bold hover:bg-[#344226]"
                  >
                    Diagnose An Error
                  </button>
                  <button
                    onClick={() => setActiveTab('scan')}
                    className="px-4 py-2 rounded-xl bg-white border border-[#CAD6C2] text-[#344525] text-xs font-bold hover:bg-[#EEF3EA]"
                  >
                    Scan A Website
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Tab 4: History (Reports & Scans) */}
        {activeTab === 'reports' && (
          <ReportHistory
            reports={reports}
            scans={scans}
            projects={projects}
            activeProjectId={activeProjectId}
            onSelectReport={report => {
              setActiveReport(report);
              setActiveTab('prompt');
            }}
            onSelectScan={scan => {
              if (scan.studioRepairPrompt) {
                handleOpenPromptWithDirective(scan.studioRepairPrompt, `Website Audit — ${scan.scannedUrl}`);
              } else {
                setActiveTab('scan');
              }
            }}
            onUpdateStatus={handleUpdateStatus}
            onUpdateScanStatus={handleUpdateScanStatus}
            onDeleteReport={handleDeleteReport}
            onDeleteScan={handleDeleteScan}
            onNewInvestigation={() => setActiveTab('investigate')}
            onNewScan={() => setActiveTab('scan')}
            onExportData={handleExportData}
            onImportData={handleImportData}
            onResetData={handleResetData}
          />
        )}

        {/* Tab 5: Projects Management */}
        {activeTab === 'projects' && (
          <ProjectManager
            projects={projects}
            activeProjectId={activeProjectId}
            reports={reports}
            onSelectProject={handleSelectProject}
            onAddProject={handleAddProject}
            onUpdateProject={handleUpdateProject}
            onDeleteProject={handleDeleteProject}
          />
        )}
        </>
        )}
      </main>

      {/* Android Mobile Bottom Navigation Bar */}
      {authToken && (
        <MobileBottomNav
          activeTab={activeTab}
          onChangeTab={setActiveTab}
          hasActivePrompt={Boolean(activeReport)}
          totalHistoryCount={reports.filter(r => r.status !== 'fixed' && r.status !== 'rejected').length + scans.filter(s => s.status !== 'fixed' && s.status !== 'rejected').length}
          agentStatus={dashboardState.status}
          pendingTasksCount={pendingTasksCount}
        />
      )}

      {/* Clean Toast Notification */}
      {toastMessage && (
        <div className="fixed bottom-14 md:bottom-5 left-1/2 -translate-x-1/2 z-50 px-3.5 py-1.5 rounded-xl bg-[#1F2718] text-white text-xs font-semibold shadow-lg animate-fadeIn flex items-center gap-2">
          <span className="w-1.5 h-1.5 rounded-full bg-[#6EB247]" />
          <span>{toastMessage}</span>
        </div>
      )}
    </div>
  );
}
