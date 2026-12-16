import React from 'react';
import { 
  Bot, 
  CheckSquare, 
  Sparkles, 
  Globe, 
  FileCode2, 
  ListFilter, 
  FolderGit2 
} from 'lucide-react';
import { AgentStatus } from '../types';

export type TabType = 'agent' | 'tasks' | 'investigate' | 'scan' | 'prompt' | 'reports' | 'projects';

interface MobileBottomNavProps {
  activeTab: TabType;
  onChangeTab: (tab: TabType) => void;
  hasActivePrompt: boolean;
  totalHistoryCount: number;
  agentStatus?: AgentStatus;
  pendingTasksCount?: number;
}

export const MobileBottomNav: React.FC<MobileBottomNavProps> = ({
  activeTab,
  onChangeTab,
  hasActivePrompt,
  totalHistoryCount,
  agentStatus = 'idle',
  pendingTasksCount = 0,
}) => {
  return (
    <nav className="fixed bottom-0 left-0 right-0 z-40 bg-white/95 backdrop-blur-md border-t border-[#DFE7D9] py-1 px-1 md:hidden shadow-[0_-2px_12px_rgba(0,0,0,0.04)]">
      <div className="grid grid-cols-7 max-w-lg mx-auto items-center">
        {/* Agent Tab */}
        <button
          onClick={() => onChangeTab('agent')}
          className={`flex flex-col items-center justify-center py-1 transition-all relative ${
            activeTab === 'agent'
              ? 'text-[#3E4F2E] font-bold'
              : 'text-[#6C7D60] hover:text-[#3E4F2E]'
          }`}
        >
          <div className="relative">
            <Bot className="w-4 h-4" />
            {agentStatus === 'running' && (
              <span className="absolute -top-0.5 -right-1 w-2 h-2 rounded-full bg-[#4E7535] animate-ping" />
            )}
            {agentStatus === 'awaiting_approval' && (
              <span className="absolute -top-0.5 -right-1 w-2 h-2 rounded-full bg-[#B26A20]" />
            )}
          </div>
          <span className="text-[8px] sm:text-[9px] mt-0.5 tracking-tight">Agent</span>
        </button>

        {/* Tasks Tab */}
        <button
          onClick={() => onChangeTab('tasks')}
          className={`flex flex-col items-center justify-center py-1 transition-all relative ${
            activeTab === 'tasks'
              ? 'text-[#3E4F2E] font-bold'
              : 'text-[#6C7D60] hover:text-[#3E4F2E]'
          }`}
        >
          <div className="relative">
            <CheckSquare className="w-4 h-4" />
            {pendingTasksCount > 0 && (
              <span className="absolute -top-1 -right-2 px-1 bg-[#445533] text-white text-[7.5px] font-bold rounded-full min-w-2.5 text-center leading-tight">
                {pendingTasksCount}
              </span>
            )}
          </div>
          <span className="text-[8px] sm:text-[9px] mt-0.5 tracking-tight">Tasks</span>
        </button>

        {/* Diagnose / Bug Intake */}
        <button
          onClick={() => onChangeTab('investigate')}
          className={`flex flex-col items-center justify-center py-1 transition-all ${
            activeTab === 'investigate'
              ? 'text-[#3E4F2E] font-bold'
              : 'text-[#6C7D60] hover:text-[#3E4F2E]'
          }`}
        >
          <Sparkles className="w-4 h-4" />
          <span className="text-[8px] sm:text-[9px] mt-0.5 tracking-tight">Diagnose</span>
        </button>

        {/* Scan Website */}
        <button
          onClick={() => onChangeTab('scan')}
          className={`flex flex-col items-center justify-center py-1 transition-all ${
            activeTab === 'scan'
              ? 'text-[#3E4F2E] font-bold'
              : 'text-[#6C7D60] hover:text-[#3E4F2E]'
          }`}
        >
          <Globe className="w-4 h-4" />
          <span className="text-[8px] sm:text-[9px] mt-0.5 tracking-tight">Scan</span>
        </button>

        {/* Prompt Tab */}
        <button
          onClick={() => onChangeTab('prompt')}
          className={`flex flex-col items-center justify-center py-1 transition-all relative ${
            activeTab === 'prompt'
              ? 'text-[#3E4F2E] font-bold'
              : 'text-[#6C7D60] hover:text-[#3E4F2E]'
          }`}
        >
          <div className="relative">
            <FileCode2 className="w-4 h-4" />
            {hasActivePrompt && (
              <span className="absolute -top-0.5 -right-1 w-2 h-2 rounded-full bg-[#4E7535]" />
            )}
          </div>
          <span className="text-[8px] sm:text-[9px] mt-0.5 tracking-tight">Prompt</span>
        </button>

        {/* History Tab */}
        <button
          onClick={() => onChangeTab('reports')}
          className={`flex flex-col items-center justify-center py-1 transition-all relative ${
            activeTab === 'reports'
              ? 'text-[#3E4F2E] font-bold'
              : 'text-[#6C7D60] hover:text-[#3E4F2E]'
          }`}
        >
          <div className="relative">
            <ListFilter className="w-4 h-4" />
            {totalHistoryCount > 0 && (
              <span className="absolute -top-1 -right-2 px-1 bg-[#5A6E4B] text-white text-[7.5px] font-bold rounded-full min-w-3 text-center leading-tight">
                {totalHistoryCount}
              </span>
            )}
          </div>
          <span className="text-[8px] sm:text-[9px] mt-0.5 tracking-tight">History</span>
        </button>

        {/* Projects Tab */}
        <button
          onClick={() => onChangeTab('projects')}
          className={`flex flex-col items-center justify-center py-1 transition-all ${
            activeTab === 'projects'
              ? 'text-[#3E4F2E] font-bold'
              : 'text-[#6C7D60] hover:text-[#3E4F2E]'
          }`}
        >
          <FolderGit2 className="w-4 h-4" />
          <span className="text-[8px] sm:text-[9px] mt-0.5 tracking-tight">Projects</span>
        </button>
      </div>
    </nav>
  );
};
