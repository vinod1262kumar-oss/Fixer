import React, { useState } from 'react';
import { InvestigationReport, IssueStatus } from '../types';
import { 
  Copy, 
  Check, 
  ExternalLink, 
  Sparkles, 
  Edit2, 
  Save, 
  CheckCircle2, 
  Clock, 
  AlertTriangle, 
  XCircle, 
  Search,
  FileCode,
  Download
} from 'lucide-react';

interface PromptViewerProps {
  report: InvestigationReport;
  onUpdateStatus: (id: string, status: IssueStatus) => void;
  onUpdatePrompt: (id: string, updatedPrompt: string) => void;
  onClose?: () => void;
}

export const PromptViewer: React.FC<PromptViewerProps> = ({
  report,
  onUpdateStatus,
  onUpdatePrompt,
  onClose,
}) => {
  const [copied, setCopied] = useState(false);
  const [isEditing, setIsEditing] = useState(false);
  const [editedPrompt, setEditedPrompt] = useState(report.studioRepairPrompt);
  const [tab, setTab] = useState<'prompt' | 'details'>('prompt');

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(editedPrompt);
      setCopied(true);
      setTimeout(() => setCopied(false), 2200);
    } catch {
      const textarea = document.createElement('textarea');
      textarea.value = editedPrompt;
      document.body.appendChild(textarea);
      textarea.select();
      document.execCommand('copy');
      document.body.removeChild(textarea);
      setCopied(true);
      setTimeout(() => setCopied(false), 2200);
    }
  };

  const handleSave = () => {
    onUpdatePrompt(report.id, editedPrompt);
    setIsEditing(false);
  };

  const handleExport = () => {
    const blob = new Blob([editedPrompt], { type: 'text/markdown;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `StudioFix-${report.projectName}-${report.id}.md`;
    link.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="bg-white/95 backdrop-blur-md rounded-2xl border border-[#D5DFCE] p-4 sm:p-6 space-y-4 max-w-3xl mx-auto shadow-sm">
      {/* Top Header Card */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-[#E5ECE0]">
        <div>
          <div className="flex items-center gap-1.5 flex-wrap mb-1">
            <span className="text-[11px] font-bold px-2 py-0.5 rounded-md bg-[#445533] text-white">
              {report.projectName}
            </span>
            <span className="text-[11px] font-medium px-2 py-0.5 rounded-md bg-[#EEF3EA] text-[#344525] uppercase">
              {report.category}
            </span>
            <span className="text-[11px] text-[#6B7D5D]">
              {new Date(report.createdAt).toLocaleDateString()}
            </span>
          </div>

          <h2 className="text-sm sm:text-base font-bold text-[#1C2618] line-clamp-1">
            {report.title}
          </h2>
        </div>

        {/* Status Dropdown */}
        <div className="flex items-center gap-2 shrink-0">
          <span className="text-xs text-[#526444] font-medium">Status:</span>
          <select
            value={report.status}
            onChange={e => onUpdateStatus(report.id, e.target.value as IssueStatus)}
            className="text-xs font-semibold px-2.5 py-1.5 rounded-xl border border-[#CAD6C2] bg-[#FAFBF9] text-[#2C3822] cursor-pointer"
          >
            <option value="pending">Pending</option>
            <option value="investigating">Investigating</option>
            <option value="awaiting_approval">Awaiting Approval</option>
            <option value="fixed">Fixed</option>
            <option value="rejected">Rejected</option>
          </select>
        </div>
      </div>

      {/* Two Prominent Action Buttons (Clear, Uncluttered, Front & Center) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
        <button
          onClick={handleCopy}
          className={`py-3 px-4 rounded-xl font-bold text-xs sm:text-sm transition-all flex items-center justify-center gap-2 shadow-sm ${
            copied
              ? 'bg-[#2E541E] text-white'
              : 'bg-[#445533] hover:bg-[#344226] text-white shadow-[#445533]/20'
          }`}
        >
          {copied ? (
            <>
              <Check className="w-4 h-4 text-white" />
              <span>Copied to Clipboard!</span>
            </>
          ) : (
            <>
              <Copy className="w-4 h-4 text-[#E2EBD8]" />
              <span>Copy Fix Prompt</span>
            </>
          )}
        </button>

        <a
          href="https://aistudio.google.com/"
          target="_blank"
          rel="noopener noreferrer"
          className="py-3 px-4 rounded-xl bg-white hover:bg-[#EEF3EA] border border-[#CCD8C4] text-[#283620] font-bold text-xs sm:text-sm transition-all flex items-center justify-center gap-2 shadow-2xs"
        >
          <span>Open Google AI Studio</span>
          <ExternalLink className="w-4 h-4 text-[#445533]" />
        </a>
      </div>

      {/* Tabs: Prompt vs Details */}
      <div className="flex items-center justify-between border-b border-[#E5ECE0] pb-2">
        <div className="flex items-center gap-1">
          <button
            onClick={() => setTab('prompt')}
            className={`px-3 py-1 rounded-lg text-xs font-semibold transition-all ${
              tab === 'prompt'
                ? 'bg-[#445533] text-white'
                : 'text-[#566849] hover:bg-[#EEF3EA]'
            }`}
          >
            Ready Prompt
          </button>
          <button
            onClick={() => setTab('details')}
            className={`px-3 py-1 rounded-lg text-xs font-semibold transition-all ${
              tab === 'details'
                ? 'bg-[#445533] text-white'
                : 'text-[#566849] hover:bg-[#EEF3EA]'
            }`}
          >
            Diagnosis & Files
          </button>
        </div>

        <div className="flex items-center gap-1.5">
          {tab === 'prompt' && !isEditing && (
            <button
              onClick={() => setIsEditing(true)}
              className="flex items-center gap-1 px-2.5 py-1 text-xs text-[#485B3A] hover:bg-[#EEF3EA] rounded-lg border border-[#CCD8C4]"
            >
              <Edit2 className="w-3 h-3" />
              <span>Edit</span>
            </button>
          )}

          {isEditing && (
            <button
              onClick={handleSave}
              className="flex items-center gap-1 px-2.5 py-1 text-xs text-white bg-[#445533] rounded-lg font-semibold"
            >
              <Save className="w-3 h-3" />
              <span>Save</span>
            </button>
          )}

          <button
            onClick={handleExport}
            title="Download markdown file"
            className="p-1.5 text-[#5B6D4E] hover:bg-[#EEF3EA] rounded-lg border border-[#CCD8C4]"
          >
            <Download className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Tab 1: Clean Monospace Prompt */}
      {tab === 'prompt' && (
        <div className="space-y-2">
          {isEditing ? (
            <textarea
              rows={16}
              value={editedPrompt}
              onChange={e => setEditedPrompt(e.target.value)}
              className="w-full p-3 text-xs font-mono rounded-xl bg-[#FAFBF9] border border-[#CCD8C4] text-[#1D2719]"
            />
          ) : (
            <div className="bg-[#1D251A] text-[#E5EFE1] p-4 rounded-xl font-mono text-xs overflow-x-auto border border-[#CCD8C4]/60 leading-relaxed max-h-[480px] overflow-y-auto select-all">
              <pre className="whitespace-pre-wrap">{editedPrompt}</pre>
            </div>
          )}
          <p className="text-[11px] text-[#6E8160]">
            Paste this prompt directly into Google AI Studio chat to execute the repair safely.
          </p>
        </div>
      )}

      {/* Tab 2: Clean Details Breakdown */}
      {tab === 'details' && (
        <div className="space-y-3 animate-fadeIn text-xs text-[#3E5033]">
          <div className="p-3 rounded-xl bg-[#F6F8F3] border border-[#DEE6D8]">
            <h3 className="font-bold text-[#232F1A] mb-1">Likely Root Cause</h3>
            <p className="leading-relaxed">{report.likelyRootCause}</p>
          </div>

          <div className="p-3 rounded-xl bg-[#F6F8F3] border border-[#DEE6D8]">
            <h3 className="font-bold text-[#232F1A] mb-1.5">Suspected Files & Modules</h3>
            <div className="flex flex-wrap gap-1.5">
              {report.suspectedFiles.map((file, i) => (
                <span
                  key={i}
                  className="font-mono text-[11px] px-2 py-0.5 rounded-md bg-white border border-[#CCD8C4] text-[#293620]"
                >
                  {file}
                </span>
              ))}
            </div>
          </div>

          <div className="p-3 rounded-xl bg-[#F6F8F3] border border-[#DEE6D8]">
            <h3 className="font-bold text-[#232F1A] mb-1.5">Repair Requirements</h3>
            <ol className="list-decimal list-inside space-y-1">
              {report.exactRepairRequirements.map((r, i) => (
                <li key={i}>{r}</li>
              ))}
            </ol>
          </div>

          <div className="p-3 rounded-xl bg-[#F6F8F3] border border-[#DEE6D8]">
            <h3 className="font-bold text-[#232F1A] mb-1.5">Verification Checks</h3>
            <ul className="list-disc list-inside space-y-1">
              {report.verificationTests.map((t, i) => (
                <li key={i}>{t}</li>
              ))}
            </ul>
          </div>
        </div>
      )}
    </div>
  );
};
