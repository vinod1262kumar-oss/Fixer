import React from 'react';
import { Project, ServerStatus, AgentStatus, RepairStage } from '../types';
import { Bug, ExternalLink, Sparkles, Bot, LogOut } from 'lucide-react';

interface NavbarProps {
  projects: Project[];
  activeProjectId: string;
  onSelectProject: (id: string) => void;
  serverStatus: ServerStatus | null;
  agentStatus?: AgentStatus;
  activeStage?: RepairStage;
  isAuthenticated?: boolean;
  onSignOut?: () => void;
  onOpenNewReport: () => void;
  onOpenScanSite: () => void;
  onOpenAgent: () => void;
  onOpenProjects: () => void;
}

export const Navbar: React.FC<NavbarProps> = ({
  projects,
  activeProjectId,
  onSelectProject,
  agentStatus = 'idle',
  activeStage = 'IDLE',
  isAuthenticated = false,
  onSignOut,
  onOpenNewReport,
  onOpenAgent,
}) => {
  return (
    <header className="sticky top-0 z-30 bg-[#F8FAF6]/95 backdrop-blur-md border-b border-[#DDE5D6] px-3.5 py-2">
      <div className="max-w-4xl mx-auto flex items-center justify-between gap-2">
        {/* Brand */}
        <div className="flex items-center gap-2">
          <div className="w-8 h-8 rounded-xl bg-[#445533] text-white flex items-center justify-center shadow-xs">
            <Bug className="w-4 h-4 text-[#E2EBD8]" />
          </div>
          <div>
            <div className="flex items-center gap-1.5 leading-none">
              <span className="font-bold text-sm sm:text-base tracking-tight text-[#1D2618]">StudioFix</span>
              <span className="text-[9px] font-bold uppercase px-1.5 py-0.5 rounded bg-[#E4ECE0] text-[#3D4F2F]">
                AI Studio
              </span>
            </div>
          </div>
        </div>

        {/* Project Selector & Direct Actions */}
        <div className="flex items-center gap-1.5 sm:gap-2">
          {/* Agent Live Status Pill */}
          <button
            onClick={onOpenAgent}
            title="Open Autonomous Repair Agent"
            className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border text-xs font-semibold transition-all ${
              agentStatus === 'running'
                ? 'bg-[#EAF3E4] border-[#8DB976] text-[#2D5A1A]'
                : agentStatus === 'awaiting_approval'
                ? 'bg-[#FFF5E6] border-[#F1C27D] text-[#8C4F00]'
                : 'bg-white border-[#CAD6C2] text-[#3E4F2E] hover:bg-[#EEF3EA]'
            }`}
          >
            <Bot className="w-3.5 h-3.5" />
            <span className="hidden xs:inline sm:inline">
              {agentStatus === 'running'
                ? `Agent: ${activeStage}`
                : agentStatus === 'awaiting_approval'
                ? 'Agent: Review'
                : 'Agent'}
            </span>
            {agentStatus === 'running' && (
              <span className="w-2 h-2 rounded-full bg-[#4E7535] animate-ping" />
            )}
            {agentStatus === 'awaiting_approval' && (
              <span className="w-2 h-2 rounded-full bg-[#D97706]" />
            )}
          </button>

          {/* Quick Project Switcher Dropdown */}
          <select
            value={activeProjectId}
            onChange={e => onSelectProject(e.target.value)}
            className="px-2.5 py-1.5 rounded-xl bg-white border border-[#CAD6C2] text-xs font-semibold text-[#293520] cursor-pointer max-w-[110px] sm:max-w-[145px] truncate"
          >
            {projects.map(p => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>

          {/* Direct Link to Google AI Studio */}
          <a
            href="https://aistudio.google.com/"
            target="_blank"
            rel="noopener noreferrer"
            title="Open Google AI Studio"
            className="hidden md:flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-white border border-[#CAD6C2] text-xs font-semibold text-[#38482A] hover:bg-[#EEF3EA] transition-colors"
          >
            <span>AI Studio</span>
            <ExternalLink className="w-3.5 h-3.5 text-[#526643]" />
          </a>

          {/* New Bug Button */}
          <button
            onClick={onOpenNewReport}
            className="flex items-center gap-1 px-3 py-1.5 rounded-xl bg-[#445533] hover:bg-[#344226] text-white text-xs font-bold shadow-xs transition-colors"
          >
            <Sparkles className="w-3 h-3 text-[#E2EBD8]" />
            <span className="hidden sm:inline">+ Fix Bug</span>
            <span className="sm:hidden">+ Bug</span>
          </button>

          {isAuthenticated && onSignOut && (
            <button
              onClick={onSignOut}
              title="Lock operator session"
              className="p-1.5 rounded-xl bg-white border border-[#CAD6C2] text-[#435534] hover:bg-[#EEF3EA] transition-colors"
            >
              <LogOut className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>
    </header>
  );
};
