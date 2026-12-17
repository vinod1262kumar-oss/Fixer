import React, { useState } from 'react';
import {
  Project,
  InvestigationReport,
  RepairStage,
  AgentDashboardState,
  RepairSession,
  TrackedIssue
} from '../types';
import { AuthImage } from './AuthImage';
import {
  Sparkles,
  Play,
  Pause,
  Square,
  RefreshCw,
  ExternalLink,
  Copy,
  Check,
  ShieldCheck,
  AlertTriangle,
  Bot,
  Activity,
  FileCode2,
  Calendar,
  Layers,
  CheckCircle2,
  XCircle,
  Cpu
} from 'lucide-react';

interface AgentDashboardProps {
  dashboard: AgentDashboardState;
  projects: Project[];
  reports?: InvestigationReport[];
  activeProjectId: string;
  authToken: string | null;
  onControl: (
    action: 'start' | 'pause' | 'resume' | 'stop' | 'step' | 'approve' | 'reject' | 'set_mode',
    payload?: { target?: string; targetType?: 'website_url' | 'error_report'; mode?: 'auto_gemini_api' | 'manual_handoff'; reason?: string }
  ) => void;
  onSubmitResponse: (responseText: string) => void;
  onRunVerification: () => void;
  onUpdateSchedule: (schedule: { enabled: boolean; intervalMinutes: number; targetUrl?: string }) => void;
  onRunSchedulerNow: () => void;
}

const STAGES: RepairStage[] = [
  'INSPECT',
  'DETECT',
  'PRIORITIZE',
  'GENERATE_PROMPT',
  'SUBMIT',
  'COLLECT_RESPONSE',
  'ANALYZE',
  'VERIFY',
  'REPEAT',
];

export const AgentDashboard: React.FC<AgentDashboardProps> = ({
  dashboard,
  projects,
  reports = [],
  activeProjectId,
  authToken,
  onControl,
  onSubmitResponse,
  onRunVerification,
  onUpdateSchedule,
  onRunSchedulerNow,
}) => {
  const activeProj = projects.find(p => p.id === activeProjectId);
  const projectReports = reports.filter(r => r.projectId === activeProjectId && r.status !== 'fixed' && r.status !== 'rejected');

  const [targetType, setTargetType] = useState<'website_url' | 'error_report'>('website_url');
  const [targetUrl, setTargetUrl] = useState(dashboard.schedule.targetUrl || activeProj?.targetUrl || 'https://example.com');
  const [selectedReportTitle, setSelectedReportTitle] = useState(projectReports[0]?.title || '');
  const [responseInput, setResponseInput] = useState('');
  const [copiedPrompt, setCopiedPrompt] = useState(false);
  const [schedInterval, setSchedInterval] = useState(dashboard.schedule.intervalMinutes || 60);
  const [schedEnabled, setSchedEnabled] = useState(dashboard.schedule.enabled);

  const activeSession = dashboard.activeSession;
  const currentAttempt = activeSession?.attempts?.[activeSession.attempts.length - 1];

  const handleStartCycle = () => {
    const targetValue = targetType === 'website_url'
      ? targetUrl.trim()
      : (selectedReportTitle || projectReports[0]?.title || 'Reported runtime issue');
    if (!targetValue) return;
    onControl('start', { target: targetValue, targetType });
  };

  const handleCopyPrompt = () => {
    if (currentAttempt?.prompt) {
      navigator.clipboard.writeText(currentAttempt.prompt);
      setCopiedPrompt(true);
      setTimeout(() => setCopiedPrompt(false), 2000);
    }
  };

  const handleSaveSchedule = (e: React.FormEvent) => {
    e.preventDefault();
    onUpdateSchedule({
      enabled: schedEnabled,
      intervalMinutes: schedInterval,
      targetUrl,
    });
  };

  const getStageIndex = (stage: RepairStage): number => {
    return STAGES.indexOf(stage);
  };

  const currentStageIndex = getStageIndex(dashboard.currentStage);

  return (
    <div className="space-y-4 max-w-4xl mx-auto">
      {/* Top Status & Controls Banner */}
      <div className="bg-white/95 backdrop-blur-md rounded-2xl border border-[#D5DFCE] p-4 sm:p-5 shadow-sm space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-[#E5ECE0]">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-[#445533] text-white flex items-center justify-center shadow-xs">
              <Bot className="w-5 h-5 text-[#E2EBD8]" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-sm sm:text-base font-bold text-[#1C2618]">Autonomous Repair Agent</h2>
                <span
                  className={`text-[10px] font-bold px-2 py-0.5 rounded-full uppercase ${
                    dashboard.status === 'running'
                      ? 'bg-[#EAF3E4] text-[#245218] animate-pulse ring-1 ring-[#547942]'
                      : dashboard.status === 'paused' || dashboard.status === 'awaiting_approval'
                      ? 'bg-[#FFF6E9] text-[#975819]'
                      : 'bg-[#F2F4EF] text-[#556947]'
                  }`}
                >
                  {dashboard.status.replace('_', ' ')}
                </span>
              </div>
              <p className="text-xs text-[#5D6F50]">
                Project: <strong className="text-[#202919]">{dashboard.activeProjectName}</strong> · Stage: <strong className="text-[#364927]">{dashboard.currentStage}</strong>
              </p>
            </div>
          </div>

          {/* Controls: Start, Pause, Resume, Stop, Re-Verify */}
          <div className="flex items-center gap-1.5 flex-wrap">
            {dashboard.status !== 'running' ? (
              <button
                onClick={handleStartCycle}
                className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#445533] hover:bg-[#344226] text-white text-xs font-bold shadow-xs transition-colors"
              >
                <Play className="w-3.5 h-3.5 fill-current" />
                <span>Start Autonomous Cycle</span>
              </button>
            ) : (
              <button
                onClick={() => onControl('pause')}
                className="flex items-center gap-1 px-3 py-2 rounded-xl bg-[#FFF6E9] border border-[#E8D4B8] text-[#8F4F13] text-xs font-bold hover:bg-[#FEEFD8] transition-colors"
              >
                <Pause className="w-3.5 h-3.5" />
                <span>Pause</span>
              </button>
            )}

            {(dashboard.status === 'paused' || dashboard.status === 'awaiting_approval') && (
              <>
                {(dashboard.status === 'awaiting_approval' || activeSession?.requiresProductionApproval) && (
                  <>
                    <button
                      onClick={() => onControl('approve')}
                      className="flex items-center gap-1 px-3 py-2 rounded-xl bg-[#2D5A1E] text-white text-xs font-bold hover:bg-[#234717] transition-colors"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>Approve & Re-Verify</span>
                    </button>
                    <button
                      onClick={() => onControl('reject', { reason: 'Rejected proposed change in review gate.' })}
                      className="flex items-center gap-1 px-2.5 py-2 rounded-xl bg-white border border-[#E2BDBD] text-[#9A2222] text-xs font-semibold hover:bg-[#FEEFEF]"
                    >
                      <XCircle className="w-3.5 h-3.5" />
                      <span>Reject</span>
                    </button>
                  </>
                )}
                <button
                  onClick={() => onControl('resume')}
                  className="flex items-center gap-1 px-3 py-2 rounded-xl bg-[#445533] text-white text-xs font-bold hover:bg-[#344226] transition-colors"
                >
                  <Play className="w-3.5 h-3.5 fill-current" />
                  <span>Resume</span>
                </button>
              </>
            )}

            {activeSession && currentAttempt && (
              <button
                onClick={onRunVerification}
                title="Re-run verification checks now"
                className="flex items-center gap-1 px-2.5 py-2 rounded-xl bg-white border border-[#CCD8C4] text-[#344525] text-xs font-semibold hover:bg-[#EEF3EA]"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Re-Verify</span>
              </button>
            )}

            {dashboard.status !== 'idle' && dashboard.status !== 'stopped' && (
              <button
                onClick={() => onControl('stop')}
                title="Stop agent session"
                className="flex items-center gap-1 px-2.5 py-2 rounded-xl bg-white border border-[#E2BDBD] text-[#9A2222] text-xs font-semibold hover:bg-[#FEEFEF]"
              >
                <Square className="w-3 h-3 fill-current" />
                <span>Stop</span>
              </button>
            )}
          </div>
        </div>

        {/* Target Input & Execution Mode Selector */}
        <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center bg-[#F8FAF6] p-2.5 rounded-xl border border-[#E2EAD9]">
          <div className="sm:col-span-3">
            <select
              value={targetType}
              onChange={e => setTargetType(e.target.value as 'website_url' | 'error_report')}
              className="w-full px-2.5 py-1.5 rounded-lg bg-white border border-[#CAD6C2] text-xs font-semibold text-[#1E2818]"
            >
              <option value="website_url">Inspect Live Website URL</option>
              <option value="error_report">Investigate Bug Report</option>
            </select>
          </div>
          <div className="sm:col-span-6">
            {targetType === 'website_url' ? (
              <input
                type="url"
                value={targetUrl}
                onChange={e => setTargetUrl(e.target.value)}
                placeholder="https://your-app.example.com"
                className="w-full px-2.5 py-1.5 rounded-lg bg-white border border-[#CAD6C2] text-xs font-mono text-[#1D2719]"
              />
            ) : (
              <select
                value={selectedReportTitle}
                onChange={e => setSelectedReportTitle(e.target.value)}
                className="w-full px-2.5 py-1.5 rounded-lg bg-white border border-[#CAD6C2] text-xs text-[#1E2818]"
              >
                {projectReports.length === 0 ? (
                  <option value="Reported runtime issue">No open bug reports (run default check)</option>
                ) : (
                  projectReports.map(r => (
                    <option key={r.id} value={r.title}>
                      [{r.severity.toUpperCase()}] {r.title}
                    </option>
                  ))
                )}
              </select>
            )}
          </div>
          <div className="sm:col-span-3">
            <select
              value={dashboard.submissionMode}
              onChange={e => onControl('set_mode', { mode: e.target.value as 'auto_gemini_api' | 'manual_handoff' })}
              title="Choose automated Gemini API repair generation or manual AI Studio Build handoff"
              className="w-full px-2.5 py-1.5 rounded-lg bg-white border border-[#CAD6C2] text-xs font-semibold text-[#1E2818]"
            >
              <option value="auto_gemini_api" disabled={!dashboard.aiStudioConnection.available}>
                {dashboard.aiStudioConnection.available ? 'Auto: Gemini API' : 'Auto: Gemini API (No Key)'}
              </option>
              <option value="manual_handoff">Manual AI Studio Handoff</option>
            </select>
          </div>
        </div>

        {/* Integration Capability Disclosure */}
        <div className="px-3 py-2 rounded-xl bg-[#FAFBF9] border border-[#E2EAD9] flex flex-col sm:flex-row sm:items-center justify-between gap-1.5 text-[11px] text-[#526444]">
          <span>
            <strong className="text-[#2C3822]">Integration Layer:</strong> {dashboard.aiStudioConnection.notes}
          </span>
          <span className="font-mono text-[10px] shrink-0 text-[#445533] font-semibold">
            Build Workspace API: {dashboard.aiStudioConnection.buildModeApiSupported ? 'Connected' : 'Unavailable (Manual Fallback Retained)'}
          </span>
        </div>

        {/* Active Repair Task Banner */}
        {activeSession && (
          <div className="p-3 rounded-xl bg-[#F4F8F0] border border-[#C7D7BC] space-y-1">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10px] font-bold uppercase tracking-wide text-[#445533]">
                Active Repair Task
              </span>
              <span className="text-[10px] font-mono text-[#5B6F4C]">
                {activeSession.target}
              </span>
            </div>
            <div className="text-xs font-bold text-[#1D2618]">
              {activeSession.currentIssueTitle || 'Inspecting target...'}
            </div>
            {activeSession.pauseReason && (
              <div className="text-[11px] text-[#8F4F13] bg-[#FFF6E9] border border-[#EDD7B4] px-2.5 py-1.5 rounded-lg flex items-center gap-1.5 mt-1">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                <span>{activeSession.pauseReason}</span>
              </div>
            )}
          </div>
        )}

        {/* 9-Stage Persistent Repair Cycle Pipeline */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-xs text-[#526444] font-semibold px-0.5">
            <span>Persistent Repair Pipeline</span>
            <span>Attempt {currentAttempt?.attemptNumber || 1} of {activeSession?.maxAttempts || 3}</span>
          </div>

          <div className="grid grid-cols-3 sm:grid-cols-9 gap-1 text-[10px] font-bold">
            {STAGES.map((st, i) => {
              const isCurrent = dashboard.currentStage === st;
              const isPassed = currentStageIndex > i && currentStageIndex !== -1;
              return (
                <div
                  key={st}
                  className={`p-2 rounded-lg text-center flex flex-col items-center justify-center transition-all ${
                    isCurrent
                      ? 'bg-[#445533] text-white shadow-xs ring-2 ring-[#709B59]'
                      : isPassed
                      ? 'bg-[#EBF3E6] text-[#294819] border border-[#BCD1B0]'
                      : 'bg-[#F4F6F1] text-[#6E8061] border border-[#DEE6D8]'
                  }`}
                >
                  <span className="text-[9px] opacity-80">{i + 1}</span>
                  <span className="truncate w-full">{st.replace('_', ' ')}</span>
                </div>
              );
            })}
          </div>
        </div>

        {/* Backend-Driven Automation Metrics Grid */}
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 pt-1">
          <div className="p-2.5 rounded-xl bg-[#F7FAF4] border border-[#DEE6D8]">
            <span className="text-[10px] text-[#556947] block font-medium">Issues / Confirmed</span>
            <span className="text-sm font-bold text-[#1F2918]">
              {dashboard.detectedBugsCount} total · {dashboard.confirmedBugsCount} confirmed
            </span>
          </div>
          <div className="p-2.5 rounded-xl bg-[#F7FAF4] border border-[#DEE6D8]">
            <span className="text-[10px] text-[#556947] block font-medium">Verified Fixes</span>
            <span className="text-sm font-bold text-[#2D5A1E]">
              {dashboard.verifiedFixesCount} fixed · {dashboard.remainingIssuesCount} open
            </span>
          </div>
          <div className="p-2.5 rounded-xl bg-[#F7FAF4] border border-[#DEE6D8]">
            <span className="text-[10px] text-[#556947] block font-medium">Prompts &amp; Retries</span>
            <span className="text-sm font-bold text-[#1F2918]">
              {dashboard.promptsGeneratedCount} prompts · {dashboard.retryCount}/{activeSession?.maxAttempts || 3} retry
            </span>
          </div>
          <div className="p-2.5 rounded-xl bg-[#F7FAF4] border border-[#DEE6D8]">
            <span className="text-[10px] text-[#556947] block font-medium">Approvals &amp; Queue</span>
            <span className={`text-sm font-bold ${dashboard.pendingApprovalsCount > 0 ? 'text-[#975819]' : 'text-[#2C3822]'}`}>
              {dashboard.pendingApprovalsCount} pending · {dashboard.unresolvedTasksCount} tasks
            </span>
          </div>
          <div className="p-2.5 rounded-xl bg-[#F7FAF4] border border-[#DEE6D8] col-span-2 sm:col-span-1">
            <span className="text-[10px] text-[#556947] block font-medium">AI &amp; Next Schedule</span>
            <span className="text-xs font-bold text-[#2C3822] truncate block">
              {dashboard.aiStudioConnection.available ? 'Gemini Active' : 'Manual'} ·{' '}
              {dashboard.schedule.enabled && dashboard.schedule.nextRunAt
                ? new Date(dashboard.schedule.nextRunAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
                : 'Manual Only'}
            </span>
          </div>
        </div>
      </div>

      {/* Manual Handoff / Response Collector Card */}
      {(dashboard.status === 'awaiting_approval' || dashboard.currentStage === 'COLLECT_RESPONSE' || dashboard.currentStage === 'SUBMIT') && (
        <div className="bg-white/95 backdrop-blur-md rounded-2xl border-2 border-[#BCD1B0] p-4 sm:p-5 shadow-sm space-y-3.5 animate-fadeIn">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-[#445533]" />
              <h3 className="text-xs sm:text-sm font-bold text-[#1C2618]">
                Google AI Studio Response Handoff
              </h3>
            </div>
            <span className="text-[11px] font-semibold text-[#8F4F13] bg-[#FFF6E9] px-2 py-0.5 rounded">
              Human In The Loop
            </span>
          </div>

          <p className="text-xs text-[#526444]">
            StudioFix generated the repair prompt below. Copy it, open Google AI Studio, and paste the model's fix response here to trigger automated verification.
          </p>

          {currentAttempt?.prompt && (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-mono text-[#6E8061]">Directive for Google AI Studio</span>
                <div className="flex items-center gap-1.5">
                  <button
                    onClick={handleCopyPrompt}
                    className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#445533] text-white text-[11px] font-bold hover:bg-[#344226]"
                  >
                    {copiedPrompt ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                    <span>{copiedPrompt ? 'Copied' : 'Copy Prompt'}</span>
                  </button>

                  <a
                    href="https://aistudio.google.com/"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white border border-[#CCD8C4] text-[#2C3822] text-[11px] font-semibold hover:bg-[#EEF3EA]"
                  >
                    <span>Open AI Studio</span>
                    <ExternalLink className="w-3 h-3" />
                  </a>
                </div>
              </div>

              <div className="bg-[#1D251A] text-[#E2EBD8] p-3 rounded-xl font-mono text-xs max-h-36 overflow-y-auto">
                <pre className="whitespace-pre-wrap">{currentAttempt.prompt}</pre>
              </div>
            </div>
          )}

          <div className="space-y-1.5">
            <label className="block text-[11px] font-semibold text-[#293620]">
              Paste AI Studio Response / Diff:
            </label>
            <textarea
              rows={4}
              value={responseInput}
              onChange={e => setResponseInput(e.target.value)}
              placeholder="Paste the code changes or response output received from Google AI Studio..."
              className="w-full p-2.5 text-xs font-mono rounded-xl bg-[#FAFBF9] border border-[#CCD8C4] focus:outline-hidden focus:ring-2 focus:ring-[#445533] text-[#1D2719]"
            />
          </div>

          <button
            onClick={() => {
              if (responseInput.trim()) {
                onSubmitResponse(responseInput.trim());
                setResponseInput('');
              }
            }}
            disabled={!responseInput.trim()}
            className="w-full py-2.5 rounded-xl bg-[#445533] hover:bg-[#344226] text-white text-xs font-bold shadow-xs transition-colors disabled:opacity-50 flex items-center justify-center gap-1.5"
          >
            <ShieldCheck className="w-4 h-4 text-[#E2EBD8]" />
            <span>Submit Response & Run Automated Verification</span>
          </button>
        </div>
      )}

      {/* Analysis & Verification Details Cards if attempt exists */}
      {currentAttempt?.analysis && (
        <div className="bg-white/95 backdrop-blur-md rounded-2xl border border-[#D5DFCE] p-4 sm:p-5 shadow-sm space-y-3 animate-fadeIn">
          <div className="flex items-center justify-between border-b border-[#E5ECE0] pb-2">
            <h3 className="text-xs sm:text-sm font-bold text-[#1C2618] flex items-center gap-1.5">
              <FileCode2 className="w-4 h-4 text-[#445533]" />
              <span>Response Analysis & Diff Breakdown ({currentAttempt.submissionMethod})</span>
            </h3>
            <span className="text-[10px] text-[#6E8061]">
              Files: {currentAttempt.analysis.filesChanged.length} · Diffs: {currentAttempt.analysis.diffBlocksCount} · Fixes: {currentAttempt.analysis.reportedFixes.length}
            </span>
          </div>

          {currentAttempt.analysis.filesChanged.length > 0 && (
            <div>
              <span className="text-[11px] font-semibold text-[#293620] block mb-1">Affected Files:</span>
              <div className="flex flex-wrap gap-1.5">
                {currentAttempt.analysis.filesChanged.map((f, i) => (
                  <span key={i} className="px-2 py-0.5 rounded-md bg-[#FAFBF9] border border-[#CCD8C4] font-mono text-[11px] text-[#2C3822]">
                    {f}
                  </span>
                ))}
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <span className="text-[11px] font-semibold text-[#293620] block mb-1">Proposed Fixes:</span>
              <ul className="list-disc list-inside space-y-0.5 text-xs text-[#435534]">
                {currentAttempt.analysis.reportedFixes.map((fix, i) => (
                  <li key={i}>{fix}</li>
                ))}
              </ul>
            </div>

            {currentAttempt.analysis.proposedTests && currentAttempt.analysis.proposedTests.length > 0 && (
              <div>
                <span className="text-[11px] font-semibold text-[#293620] block mb-1">Proposed Verification Tests:</span>
                <ul className="list-disc list-inside space-y-0.5 text-xs text-[#435534]">
                  {currentAttempt.analysis.proposedTests.map((t, i) => (
                    <li key={i}>{t}</li>
                  ))}
                </ul>
              </div>
            )}
          </div>

            <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
              <span
                className={`px-2 py-0.5 rounded font-semibold ${
                  currentAttempt.analysis.withinAuthorizedScope === false
                    ? 'bg-[#FDEEEE] text-[#9A2121]'
                    : 'bg-[#EBF3E6] text-[#294819]'
                }`}
              >
                Scope: {currentAttempt.analysis.withinAuthorizedScope === false ? 'VIOLATION' : 'OK'}
              </span>
              <span
                className={`px-2 py-0.5 rounded font-semibold ${
                  currentAttempt.analysis.secretExposureDetected
                    ? 'bg-[#FDEEEE] text-[#9A2121]'
                    : 'bg-[#EBF3E6] text-[#294819]'
                }`}
              >
                Secrets: {currentAttempt.analysis.secretExposureDetected ? 'EXPOSED' : 'CLEAN'}
              </span>
              <span
                className={`px-2 py-0.5 rounded font-semibold ${
                  currentAttempt.analysis.validProposedChange === false
                    ? 'bg-[#FFF4E5] text-[#9A5B18]'
                    : 'bg-[#EBF3E6] text-[#294819]'
                }`}
              >
                Patch Format: {currentAttempt.analysis.validProposedChange === false ? 'INCOMPLETE' : 'VALID'}
              </span>
            </div>

            {currentAttempt.workspaceApply && (
              <div className="p-2.5 rounded-xl bg-[#F4F8F0] border border-[#CCD8C4] text-[11px] text-[#2C3822] space-y-0.5">
                <div className="font-bold">Isolated Sandbox Patch ({currentAttempt.workspaceApply.branchOrPatchId})</div>
                <div className="font-mono text-[10px] break-all">{currentAttempt.workspaceApply.summary}</div>
              </div>
            )}

          {currentAttempt.analysis.unresolvedErrors.length > 0 && (
            <div className="p-2.5 rounded-xl bg-[#FDEEEE] border border-[#ECCACA] text-xs text-[#9A2121]">
              <strong className="block mb-0.5">Unresolved Issues Flagged in Analysis:</strong>
              <ul className="list-disc list-inside space-y-0.5">
                {currentAttempt.analysis.unresolvedErrors.map((err, i) => (
                  <li key={i}>{err}</li>
                ))}
              </ul>
            </div>
          )}

          {/* Verification Evidence */}
          {currentAttempt.verification && (
            <div className="pt-2 border-t border-[#E8EFE3] space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-[#1C2618]">Automated Verification Outcome:</span>
                <span
                  className={`text-[11px] font-bold px-2 py-0.5 rounded-md ${
                    currentAttempt.verification.outcome === 'FIXED'
                      ? 'bg-[#E3EFE0] text-[#1E4E13]'
                      : 'bg-[#FDEEEE] text-[#9A2121]'
                  }`}
                >
                  {currentAttempt.verification.outcome}
                </span>
              </div>
              <p className="text-xs text-[#485B38] font-mono bg-[#FAFBF9] p-2.5 rounded-xl border border-[#CCD8C4]">
                {currentAttempt.verification.evidence}
              </p>
              {(currentAttempt.verification.beforeEvidence || currentAttempt.verification.afterEvidence) && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px]">
                  <div className="p-2 rounded-lg bg-[#FFF8F0] border border-[#EADBBD] space-y-1.5">
                    <span className="font-bold text-[#8A4F13] block">Before Repair Evidence</span>
                    <span className="text-[#5D4424] font-mono break-words block">
                      {currentAttempt.verification.beforeEvidence || 'Not recorded'}
                    </span>
                    {currentAttempt.verification.beforeScreenshotUrl && (
                      <AuthImage
                        src={currentAttempt.verification.beforeScreenshotUrl}
                        alt="Before repair screenshot"
                        authToken={authToken}
                        className="w-full h-28 object-cover object-top rounded border border-[#EADBBD]"
                      />
                    )}
                  </div>
                  <div className="p-2 rounded-lg bg-[#F4F8F0] border border-[#CCD8C4] space-y-1.5">
                    <span className="font-bold text-[#2D5A1E] block">After Repair Evidence</span>
                    <span className="text-[#2C3822] font-mono break-words block">
                      {currentAttempt.verification.afterEvidence || 'Pending check'}
                    </span>
                    {currentAttempt.verification.afterScreenshotUrl && (
                      <AuthImage
                        src={currentAttempt.verification.afterScreenshotUrl}
                        alt="After repair screenshot"
                        authToken={authToken}
                        className="w-full h-28 object-cover object-top rounded border border-[#CCD8C4]"
                      />
                    )}
                  </div>
                </div>
              )}
              {currentAttempt.verification.regressionsFound.length > 0 && (
                <div className="p-2 rounded-lg bg-[#FDEEEE] border border-[#ECCACA] text-[11px] text-[#9A2121]">
                  <strong>Regressions Detected:</strong> {currentAttempt.verification.regressionsFound.join(' | ')}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Authoritative Issue Tracker (Single Source of Truth) */}
      <div className="bg-white/95 backdrop-blur-md rounded-2xl border border-[#D5DFCE] p-4 sm:p-5 shadow-sm space-y-3">
        <div className="flex items-center justify-between border-b border-[#E5ECE0] pb-2">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-[#445533]" />
            <h3 className="text-xs sm:text-sm font-bold text-[#1C2618]">
              Authoritative Issue Tracker
            </h3>
          </div>
          <span className="text-[10px] text-[#6E8061]">
            {dashboard.remainingIssuesCount} remaining · {dashboard.verifiedFixesCount} verified fixed · {dashboard.detectedBugsCount} total
          </span>
        </div>

        {dashboard.issues.length === 0 ? (
          <p className="text-xs text-[#6F8261] text-center py-3">
            No tracked issues yet. Start an autonomous inspection to populate verified issue state.
          </p>
        ) : (
          <div className="space-y-2 max-h-64 overflow-y-auto">
            {dashboard.issues.map((issue: TrackedIssue) => (
              <div
                key={issue.id}
                className="p-2.5 rounded-xl bg-[#FAFBF9] border border-[#E3EBE0] text-xs space-y-1.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className={`text-[9px] font-bold px-1.5 py-0.5 rounded uppercase shrink-0 ${
                      issue.severity === 'critical'
                        ? 'bg-[#FDEEEE] text-[#9A2121]'
                        : issue.severity === 'high'
                        ? 'bg-[#FFF4E5] text-[#9A5B18]'
                        : 'bg-[#EFF4EA] text-[#425932]'
                    }`}>
                      {issue.severity}
                    </span>
                    <span className="font-bold text-[#1C2618] truncate">{issue.title}</span>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <span className="text-[10px] text-[#6E8061]">
                      Try {issue.attemptsCount}/3
                    </span>
                    <span className={`text-[10px] font-bold px-2 py-0.5 rounded uppercase ${
                      issue.status === 'fixed'
                        ? 'bg-[#E3EFE0] text-[#1E4E13]'
                        : issue.status === 'awaiting_approval'
                        ? 'bg-[#FFF6E9] text-[#975819]'
                        : 'bg-[#FDEEEE] text-[#9A2121]'
                    }`}>
                      {issue.status.replace('_', ' ')}
                    </span>
                  </div>
                </div>
                <div className="text-[10px] font-mono text-[#5D6F50] truncate">{issue.target}</div>
                {(issue.beforeEvidence || issue.afterEvidence) && (
                  <div className="text-[10px] text-[#485B38] space-y-0.5 bg-white p-2 rounded-lg border border-[#E5ECE0]">
                    {issue.beforeEvidence && <div><strong>Before:</strong> {issue.beforeEvidence}</div>}
                    {issue.afterEvidence && <div><strong>After:</strong> {issue.afterEvidence}</div>}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Persistent Cloud Scheduler & Inspection Config */}
      <form
        onSubmit={handleSaveSchedule}
        className="bg-white/95 backdrop-blur-md rounded-2xl border border-[#D5DFCE] p-4 sm:p-5 shadow-sm space-y-3"
      >
        <div className="flex items-center justify-between border-b border-[#E5ECE0] pb-2">
          <div className="flex items-center gap-2">
            <Calendar className="w-4 h-4 text-[#445533]" />
            <h3 className="text-xs sm:text-sm font-bold text-[#1C2618]">
              Cloud Inspection Scheduler (Background Worker)
            </h3>
          </div>
          <span className="text-[11px] text-[#556947]">
            {dashboard.schedule.enabled ? `Next: ${new Date(dashboard.schedule.nextRunAt || '').toLocaleTimeString()}` : 'Disabled'}
          </span>
        </div>

        <p className="text-xs text-[#5D6F50]">
          Runs on the server worker independently of your browser session. Re-scans public endpoints on schedule.
        </p>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
          <div className="sm:col-span-2">
            <label className="block text-[10px] font-semibold text-[#546746] mb-1">
              Target Website URL
            </label>
            <input
              type="url"
              value={targetUrl}
              onChange={e => setTargetUrl(e.target.value)}
              placeholder="https://example.com"
              className="w-full px-2.5 py-1.5 text-xs font-mono rounded-lg bg-[#FAFBF9] border border-[#CCD8C4] text-[#1D2719]"
            />
          </div>

          <div>
            <label className="block text-[10px] font-semibold text-[#546746] mb-1">
              Schedule Interval
            </label>
            <select
              value={schedInterval}
              onChange={e => setSchedInterval(Number(e.target.value))}
              className="w-full px-2 py-1.5 text-xs rounded-lg bg-white border border-[#CAD6C2] text-[#1E2818]"
            >
              <option value={15}>Every 15 minutes</option>
              <option value={30}>Every 30 minutes</option>
              <option value={60}>Every 1 hour</option>
              <option value={240}>Every 4 hours</option>
            </select>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <label className="flex items-center gap-2 text-xs font-semibold text-[#2C3822] cursor-pointer">
            <input
              type="checkbox"
              checked={schedEnabled}
              onChange={e => setSchedEnabled(e.target.checked)}
              className="rounded text-[#445533] focus:ring-[#445533]"
            />
            <span>Enable background cloud worker schedule</span>
          </label>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onRunSchedulerNow}
              className="px-3 py-1.5 rounded-xl bg-white border border-[#CCD8C4] text-[#2C3822] hover:bg-[#EEF3EA] text-xs font-semibold"
            >
              Run Scheduled Scan Now
            </button>
            <button
              type="submit"
              className="px-3 py-1.5 rounded-xl bg-[#445533] hover:bg-[#344226] text-white text-xs font-semibold shadow-xs"
            >
              Update Schedule
            </button>
          </div>
        </div>

        {/* Cloud Worker Runtime Telemetry */}
        <div className="p-2.5 rounded-xl bg-[#F8FAF6] border border-[#E2EAD9] grid grid-cols-2 sm:grid-cols-4 gap-2 text-[10px] text-[#526444]">
          <div>
            <span className="block text-[#6E8061]">Worker Heartbeat</span>
            <strong className="text-[#1C2618] flex items-center gap-1">
              <Cpu className="w-3 h-3 text-[#445533]" />
              {dashboard.schedule.workerHeartbeatAt
                ? new Date(dashboard.schedule.workerHeartbeatAt).toLocaleTimeString()
                : 'Booting...'}
            </strong>
          </div>
          <div>
            <span className="block text-[#6E8061]">Last Run Status</span>
            <strong className="text-[#1C2618] uppercase">
              {dashboard.schedule.lastRunStatus} ({dashboard.schedule.runCount} runs)
            </strong>
          </div>
          <div>
            <span className="block text-[#6E8061]">Last Execution</span>
            <strong className="text-[#1C2618]">
              {dashboard.schedule.lastRunAt
                ? `${new Date(dashboard.schedule.lastRunAt).toLocaleTimeString()} (${dashboard.schedule.lastRunDurationMs ?? 0}ms)`
                : 'Not yet executed'}
            </strong>
          </div>
          <div>
            <span className="block text-[#6E8061]">Recovered Jobs</span>
            <strong className="text-[#1C2618]">
              {dashboard.schedule.recoveredInterruptedJobsCount} recovered
            </strong>
          </div>
          {dashboard.schedule.lastRunSummary && (
            <div className="col-span-2 sm:col-span-4 font-mono text-[10px] text-[#435534] pt-1 border-t border-[#E5ECE0]">
              {dashboard.schedule.lastRunSummary}
            </div>
          )}
        </div>
      </form>

      {/* Audit Log / History Card */}
      <div className="bg-white/95 backdrop-blur-md rounded-2xl border border-[#D5DFCE] p-4 sm:p-5 shadow-sm space-y-3">
        <div className="flex items-center justify-between border-b border-[#E5ECE0] pb-2">
          <div className="flex items-center gap-2">
            <Activity className="w-4 h-4 text-[#445533]" />
            <h3 className="text-xs sm:text-sm font-bold text-[#1C2618]">
              Autonomous Audit Log & Activity Trace
            </h3>
          </div>
          <span className="text-[10px] text-[#6E8061]">Immutable chronological audit</span>
        </div>

        {dashboard.recentAuditLogs.length === 0 ? (
          <p className="text-xs text-[#6F8261] text-center py-4">No audit logs recorded yet. Start a session to trace activity.</p>
        ) : (
          <div className="space-y-1.5 max-h-56 overflow-y-auto">
            {dashboard.recentAuditLogs.map(log => (
              <div
                key={log.id}
                className="p-2 rounded-lg bg-[#FAFBF9] border border-[#E3EBE0] text-xs flex items-start gap-2"
              >
                <span className="text-[9px] font-mono text-[#718461] shrink-0 mt-0.5">
                  {new Date(log.timestamp).toLocaleTimeString()}
                </span>
                <span className="text-[9px] font-bold px-1.5 py-0.2 rounded bg-[#EEF3EA] text-[#344525] shrink-0">
                  {log.stage}
                </span>
                <div className="space-y-0.5 min-w-0">
                  <div className="font-semibold text-[#1F2918]">{log.action}</div>
                  <div className="text-[11px] text-[#556947] break-words">{log.details}</div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Repair Activity History (Past Sessions) */}
      {dashboard.recentSessions && dashboard.recentSessions.length > 0 && (
        <div className="bg-white/95 backdrop-blur-md rounded-2xl border border-[#D5DFCE] p-4 sm:p-5 shadow-sm space-y-3">
          <div className="flex items-center justify-between border-b border-[#E5ECE0] pb-2">
            <div className="flex items-center gap-2">
              <Layers className="w-4 h-4 text-[#445533]" />
              <h3 className="text-xs sm:text-sm font-bold text-[#1C2618]">
                Repair Activity History
              </h3>
            </div>
            <span className="text-[10px] text-[#6E8061]">
              {dashboard.recentSessions.length} session{dashboard.recentSessions.length === 1 ? '' : 's'}
            </span>
          </div>

          <div className="space-y-2">
            {dashboard.recentSessions.map((sess: RepairSession) => (
              <div
                key={sess.id}
                className="p-2.5 rounded-xl bg-[#FAFBF9] border border-[#E3EBE0] flex items-center justify-between gap-2 text-xs"
              >
                <div className="min-w-0 space-y-0.5">
                  <div className="flex items-center gap-1.5">
                    <span className="font-bold text-[#1C2618] truncate">{sess.projectName}</span>
                    <span className="text-[10px] px-1.5 py-0.2 rounded bg-[#EBF3E6] text-[#294819] font-semibold">
                      {sess.stage}
                    </span>
                  </div>
                  <div className="text-[11px] font-mono text-[#5D6F50] truncate">{sess.target}</div>
                </div>
                <div className="text-right shrink-0">
                  <div className="text-[11px] font-bold text-[#2D5A1E]">
                    {sess.verifiedFixesCount} fixed / {sess.detectedIssuesCount} detected
                  </div>
                  <div className="text-[10px] text-[#6F8261]">
                    {new Date(sess.updatedAt).toLocaleDateString()} {new Date(sess.updatedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
