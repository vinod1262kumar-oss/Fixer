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
  FolderGit2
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
  verifiedFixesCount: 0,
  remainingIssuesCount: 0,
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

  // Autonomous Agent and Task State
  const [dashboardState, setDashboardState] = useState<AgentDashboardState>(initialDashboardState);
  const [tasks, setTasks] = useState<AfterFixTask[]>([]);

  const showToast = (msg: string) => {
    setToastMessage(msg);
    setTimeout(() => {
      setToastMessage(null);
    }, 2500);
  };

  // Sync Agent State and Task State from Backend
  const fetchAgentStateAndTasks = useCallback(async () => {
    try {
      const [agentRes, tasksRes] = await Promise.all([
        fetch('/api/agent/state'),
        fetch('/api/tasks'),
      ]);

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
  }, []);

  // Initialize data on mount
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

    // Check backend API status
    fetch('/api/status')
      .then(res => res.json())
      .then(data => {
        setServerStatus(data);
      })
      .catch(err => {
        console.warn('Backend status check returned error, using local fallback:', err);
        setServerStatus({
          status: 'fallback',
          hasGeminiKey: false,
          model: 'deterministic-rules',
          timestamp: new Date().toISOString(),
        });
      });

    // Initial agent sync and polling interval (3.5s)
    fetchAgentStateAndTasks();
    const interval = setInterval(fetchAgentStateAndTasks, 3500);
    return () => clearInterval(interval);
  }, [fetchAgentStateAndTasks]);

  // Project Actions
  const handleSelectProject = (id: string) => {
    setActiveProjectId(id);
    storage.setActiveProjectId(id);
    const p = projects.find(proj => proj.id === id);
    if (p) {
      showToast(`Active project: ${p.name}`);
      // Notify backend agent worker of active project change
      fetch('/api/agent/control', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'set_project', projectId: id, projectName: p.name }),
      }).catch(() => {});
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
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action,
          projectId: activeProjectId || 'proj-wintershield',
          projectName: activeProj?.name || 'WinterShield',
          ...payload,
        }),
      });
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
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          responseText,
          source: 'ai_studio_manual',
        }),
      });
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
        headers: { 'Content-Type': 'application/json' },
      });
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
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...schedule,
          projectId: activeProjectId,
        }),
      });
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
        headers: { 'Content-Type': 'application/json' },
      });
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
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(taskData),
      });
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
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, updates }),
      });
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
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id }),
      });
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
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id }),
      });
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
        onOpenNewReport={() => setActiveTab('investigate')}
        onOpenScanSite={() => setActiveTab('scan')}
        onOpenAgent={() => setActiveTab('agent')}
        onOpenProjects={() => setActiveTab('projects')}
      />

      {/* Main Content Area */}
      <main className="flex-1 max-w-4xl w-full mx-auto p-3.5 sm:p-5 pb-20 md:pb-8">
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
            onReportCreated={handleReportCreated}
            onCancel={reports.length > 0 ? () => setActiveTab('reports') : undefined}
          />
        )}

        {/* Tab 2: Website Scanner */}
        {activeTab === 'scan' && (
          <WebsiteScanner
            projects={projects}
            activeProjectId={activeProjectId}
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
      </main>

      {/* Android Mobile Bottom Navigation Bar */}
      <MobileBottomNav
        activeTab={activeTab}
        onChangeTab={setActiveTab}
        hasActivePrompt={Boolean(activeReport)}
        totalHistoryCount={reports.filter(r => r.status !== 'fixed' && r.status !== 'rejected').length + scans.filter(s => s.status !== 'fixed' && s.status !== 'rejected').length}
        agentStatus={dashboardState.status}
        pendingTasksCount={pendingTasksCount}
      />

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
