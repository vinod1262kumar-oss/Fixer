import React, { useState } from 'react';
import { Project, ErrorCategory, Severity, InvestigationReport } from '../types';
import { autoDetectCategoryAndSeverity, runInvestigation, AnalysisInput } from '../lib/analyzer';
import { 
  Sparkles, 
  ChevronDown, 
  ChevronUp, 
  Upload, 
  X, 
  AlertCircle,
  FileCode,
  Terminal,
  Zap,
  Image as ImageIcon
} from 'lucide-react';

interface ErrorIntakeFormProps {
  projects: Project[];
  activeProjectId: string;
  authToken?: string | null;
  onReportCreated: (report: InvestigationReport) => void;
  onCancel?: () => void;
}

export const ErrorIntakeForm: React.FC<ErrorIntakeFormProps> = ({
  projects,
  activeProjectId,
  authToken,
  onReportCreated,
  onCancel,
}) => {
  const [selectedProjectId, setSelectedProjectId] = useState(activeProjectId);
  const [errorMessage, setErrorMessage] = useState('');
  const [category, setCategory] = useState<ErrorCategory>('frontend');
  const [severity, setSeverity] = useState<Severity>('high');
  
  // Collapsible optional details
  const [showDetails, setShowDetails] = useState(false);
  const [codeSnippet, setCodeSnippet] = useState('');
  const [stackTrace, setStackTrace] = useState('');
  const [userNotes, setUserNotes] = useState('');
  const [screenshotBase64, setScreenshotBase64] = useState<string | undefined>(undefined);

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [formError, setFormError] = useState('');

  const currentProject = projects.find(p => p.id === selectedProjectId) || projects[0];

  // Auto-detect category & severity silently as user types/pastes
  const handleInputChange = (text: string) => {
    setErrorMessage(text);
    if (text.trim().length > 15) {
      const detected = autoDetectCategoryAndSeverity(text);
      if (detected.suggestedCategory) setCategory(detected.suggestedCategory);
      if (detected.suggestedSeverity) setSeverity(detected.suggestedSeverity);
    }
  };

  const handlePaste = (e: React.ClipboardEvent) => {
    const items = e.clipboardData.items;
    for (let i = 0; i < items.length; i++) {
      if (items[i].type.indexOf('image') !== -1) {
        const blob = items[i].getAsFile();
        if (blob) {
          const reader = new FileReader();
          reader.onload = ev => {
            setScreenshotBase64(ev.target?.result as string);
            setShowDetails(true);
          };
          reader.readAsDataURL(blob);
          break;
        }
      }
    }
  };

  const handleImageFile = (file: File) => {
    if (!file.type.startsWith('image/')) {
      setFormError('Please attach an image (PNG, JPG, WebP).');
      return;
    }
    const reader = new FileReader();
    reader.onload = e => {
      setScreenshotBase64(e.target?.result as string);
      setFormError('');
    };
    reader.readAsDataURL(file);
  };

  // Quick 1-tap testing presets
  const loadPreset = (type: 'typeerror' | 'cors' | 'firestore') => {
    if (type === 'typeerror') {
      setErrorMessage("TypeError: Cannot read properties of undefined (reading 'map')\n    at ReportCard (src/components/ReportCard.tsx:42:28)");
      setCategory('frontend');
      setSeverity('high');
      setCodeSnippet(`// src/components/ReportCard.tsx\nexport const ReportCard = ({ item }: { item: ReportItem }) => (\n  <div>{item.tags.map(t => <span key={t}>{t}</span>)}</div>\n);`);
    } else if (type === 'cors') {
      setErrorMessage("TypeError: Failed to fetch: Cross-Origin Request Blocked: No 'Access-Control-Allow-Origin' header is present.");
      setCategory('api');
      setSeverity('medium');
      setCodeSnippet(`// src/services/api.ts\nconst res = await fetch('https://api.internal/v1/submit', { method: 'POST' });`);
    } else if (type === 'firestore') {
      setErrorMessage("FirebaseError: [code=permission-denied]: Missing or insufficient permissions on /telemetry_records.");
      setCategory('security');
      setSeverity('high');
      setCodeSnippet(`// firestore.rules\nmatch /telemetry_records/{id} {\n  allow read, write: if request.auth != null;\n}`);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!errorMessage.trim()) {
      setFormError('Paste an error message or terminal log to investigate.');
      return;
    }

    setFormError('');
    setIsSubmitting(true);

    const inputPayload: AnalysisInput = {
      projectName: currentProject.name,
      projectDescription: currentProject.description,
      repoUrl: currentProject.repoUrl,
      category,
      severity,
      errorMessage: errorMessage.trim(),
      stackTrace: stackTrace.trim() || (errorMessage.includes('at ') ? errorMessage.trim() : undefined),
      codeSnippet: codeSnippet.trim() || undefined,
      screenshotBase64,
      userNotes: userNotes.trim() || undefined,
    };

    try {
      const result = await runInvestigation(inputPayload, authToken);

      const firstLine = errorMessage.trim().split('\n')[0];
      const title = firstLine.length > 60 ? `${firstLine.slice(0, 57)}...` : firstLine;

      const newReport: InvestigationReport = {
        id: `rep-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
        projectId: selectedProjectId,
        projectName: currentProject.name,
        title,
        category,
        severity,
        status: 'pending',
        errorMessage: errorMessage.trim(),
        stackTrace: stackTrace.trim() || undefined,
        codeSnippet: codeSnippet.trim() || undefined,
        screenshotBase64,
        userNotes: userNotes.trim() || undefined,

        analysisMode: result.mode,
        likelyRootCause: result.likelyRootCause,
        evidenceAnalysis: result.evidenceAnalysis,
        uncertainties: result.uncertainties,
        suspectedFiles: result.suspectedFiles,
        exactRepairRequirements: result.exactRepairRequirements,
        preservedFunctionality: result.preservedFunctionality,
        verificationTests: result.verificationTests,
        studioRepairPrompt: result.studioRepairPrompt,

        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };

      onReportCreated(newReport);
    } catch (err: unknown) {
      console.error(err);
      setFormError(err instanceof Error ? err.message : 'Analysis failed. Check your inputs.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <form
      onSubmit={handleSubmit}
      onPaste={handlePaste}
      className="bg-white/90 backdrop-blur-md rounded-2xl border border-[#D5DFCE] p-4 sm:p-6 space-y-4 max-w-2xl mx-auto shadow-sm"
    >
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-base font-bold text-[#1B2516]">Diagnose Error</h2>
          <p className="text-xs text-[#596B4D]">
            Paste error to generate an exact repair prompt for Google AI Studio.
          </p>
        </div>

        {onCancel && (
          <button
            type="button"
            onClick={onCancel}
            className="p-1 text-[#6F8161] hover:text-[#212C1A]"
          >
            <X className="w-4 h-4" />
          </button>
        )}
      </div>

      {formError && (
        <div className="p-3 rounded-xl bg-[#FDEEEE] border border-[#F3C4C4] text-[#A22222] text-xs flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{formError}</span>
        </div>
      )}

      {/* Main Error Input Box */}
      <div className="space-y-1.5">
        <div className="flex items-center justify-between">
          <label className="text-xs font-semibold text-[#293620]">
            Error Message, Stack Trace, or Terminal Output *
          </label>
          <span className="text-[11px] text-[#6E8060]">Auto-detects category</span>
        </div>

        <textarea
          rows={5}
          required
          autoFocus
          value={errorMessage}
          onChange={e => handleInputChange(e.target.value)}
          placeholder={`Paste console error or stack trace, e.g.:
TypeError: Cannot read properties of undefined (reading 'map')
  at ReportCard (src/components/ReportCard.tsx:42:28)`}
          className="w-full px-3.5 py-3 text-xs font-mono rounded-xl bg-[#FAFBF9] border border-[#CCD8C4] focus:outline-hidden focus:ring-2 focus:ring-[#445533] focus:bg-white text-[#1D2719] transition-all"
        />
      </div>

      {/* Quick 1-tap Sample Buttons */}
      <div className="flex items-center gap-1.5 flex-wrap text-[11px]">
        <span className="text-[#647656] flex items-center gap-1 font-medium">
          <Zap className="w-3 h-3 text-[#445533]" /> Try sample:
        </span>
        <button
          type="button"
          onClick={() => loadPreset('typeerror')}
          className="px-2 py-0.5 rounded-md bg-[#EEF3EA] text-[#344525] hover:bg-[#E2EBD9] transition-colors font-medium"
        >
          TypeError (undefined)
        </button>
        <button
          type="button"
          onClick={() => loadPreset('cors')}
          className="px-2 py-0.5 rounded-md bg-[#EEF3EA] text-[#344525] hover:bg-[#E2EBD9] transition-colors font-medium"
        >
          CORS Blocked
        </button>
        <button
          type="button"
          onClick={() => loadPreset('firestore')}
          className="px-2 py-0.5 rounded-md bg-[#EEF3EA] text-[#344525] hover:bg-[#E2EBD9] transition-colors font-medium"
        >
          Firestore Rules 403
        </button>
      </div>

      {/* Compact Project & Tag Pickers (Clean inline row) */}
      <div className="grid grid-cols-3 gap-2 pt-2 border-t border-[#E5ECE0]">
        <div>
          <label className="block text-[10px] font-semibold text-[#546746] mb-1">
            Project
          </label>
          <select
            value={selectedProjectId}
            onChange={e => setSelectedProjectId(e.target.value)}
            className="w-full px-2 py-1.5 text-xs rounded-lg bg-white border border-[#CAD6C2] text-[#1E2818] font-medium"
          >
            {projects.map(p => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="block text-[10px] font-semibold text-[#546746] mb-1">
            Category
          </label>
          <select
            value={category}
            onChange={e => setCategory(e.target.value as ErrorCategory)}
            className="w-full px-2 py-1.5 text-xs rounded-lg bg-white border border-[#CAD6C2] text-[#1E2818] font-medium"
          >
            <option value="frontend">Frontend / UI</option>
            <option value="backend">Backend / Node</option>
            <option value="api">API / REST</option>
            <option value="database">Database</option>
            <option value="auth">Authentication</option>
            <option value="security">Security</option>
            <option value="deployment">Build & Deploy</option>
          </select>
        </div>

        <div>
          <label className="block text-[10px] font-semibold text-[#546746] mb-1">
            Severity
          </label>
          <select
            value={severity}
            onChange={e => setSeverity(e.target.value as Severity)}
            className="w-full px-2 py-1.5 text-xs rounded-lg bg-white border border-[#CAD6C2] text-[#1E2818] font-medium"
          >
            <option value="critical">Critical</option>
            <option value="high">High</option>
            <option value="medium">Medium</option>
            <option value="low">Low</option>
          </select>
        </div>
      </div>

      {/* Collapsible "Add Code / Screenshot" disclosure (Zero clutter by default) */}
      <div className="pt-1">
        <button
          type="button"
          onClick={() => setShowDetails(!showDetails)}
          className="flex items-center gap-1.5 text-xs font-semibold text-[#445533] hover:text-[#2E3C20] py-1"
        >
          {showDetails ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
          <span>{showDetails ? 'Hide extra details' : '+ Add code snippet, screenshot, or notes (optional)'}</span>
        </button>

        {showDetails && (
          <div className="space-y-3 pt-2.5 animate-fadeIn">
            <div>
              <label className="block text-xs font-medium text-[#2E3C21] mb-1 flex items-center gap-1">
                <FileCode className="w-3 h-3 text-[#526644]" /> Relevant Code Snippet
              </label>
              <textarea
                rows={3}
                value={codeSnippet}
                onChange={e => setCodeSnippet(e.target.value)}
                placeholder="// Paste component or handler code around the crash"
                className="w-full px-3 py-2 text-[11px] font-mono rounded-xl bg-[#FAFBF9] border border-[#CCD8C4] text-[#1D2719]"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[#2E3C21] mb-1 flex items-center gap-1">
                <ImageIcon className="w-3 h-3 text-[#526644]" /> Screenshot Evidence
              </label>
              {screenshotBase64 ? (
                <div className="relative inline-block border border-[#CCD8C4] rounded-xl p-1 bg-white">
                  <img
                    src={screenshotBase64}
                    alt="Preview"
                    className="max-h-28 rounded-lg object-contain"
                  />
                  <button
                    type="button"
                    onClick={() => setScreenshotBase64(undefined)}
                    className="absolute top-2 right-2 p-1 rounded-full bg-black/60 text-white hover:bg-black"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
              ) : (
                <div className="border border-dashed border-[#CCD8C4] rounded-xl p-2.5 text-center bg-[#FAFBF9]">
                  <input
                    type="file"
                    id="screenshot-file-upload"
                    accept="image/*"
                    onChange={e => {
                      if (e.target.files && e.target.files[0]) {
                        handleImageFile(e.target.files[0]);
                      }
                    }}
                    className="hidden"
                  />
                  <label
                    htmlFor="screenshot-file-upload"
                    className="cursor-pointer text-xs text-[#445533] hover:underline font-medium inline-flex items-center gap-1"
                  >
                    <Upload className="w-3.5 h-3.5" /> Attach screenshot or paste from clipboard (Ctrl+V)
                  </label>
                </div>
              )}
            </div>

            <div>
              <label className="block text-xs font-medium text-[#2E3C21] mb-1">
                Extra Context / Notes (Optional)
              </label>
              <input
                type="text"
                value={userNotes}
                onChange={e => setUserNotes(e.target.value)}
                placeholder="e.g. Only breaks when user is logged out"
                className="w-full px-3 py-1.5 text-xs rounded-xl bg-white border border-[#CCD8C4] text-[#1D2719]"
              />
            </div>
          </div>
        )}
      </div>

      {/* Primary Action Button (Big, Thumb-Friendly, Clear) */}
      <button
        type="submit"
        disabled={isSubmitting || !errorMessage.trim()}
        className="w-full py-3 rounded-xl bg-[#445533] hover:bg-[#344226] text-white text-sm font-bold shadow-md shadow-[#445533]/20 transition-all flex items-center justify-center gap-2 disabled:opacity-50"
      >
        {isSubmitting ? (
          <>
            <span className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
            <span>Analyzing & Generating Prompt...</span>
          </>
        ) : (
          <>
            <Sparkles className="w-4 h-4 text-[#E2EBD8]" />
            <span>Generate AI Studio Prompt</span>
          </>
        )}
      </button>
    </form>
  );
};
