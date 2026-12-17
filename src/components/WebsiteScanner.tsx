import React, { useState } from 'react';
import { Project, WebsiteScanReport, ScanFinding } from '../types';
import { scanWebsite, generateScanRepairPrompt } from '../lib/analyzer';
import { AuthImage } from './AuthImage';
import {
  Globe,
  Search,
  AlertTriangle,
  CheckCircle2,
  Sparkles,
  Info,
  Zap,
  Lock,
  RefreshCw,
  Monitor,
  Smartphone,
} from 'lucide-react';

interface WebsiteScannerProps {
  projects: Project[];
  activeProjectId: string;
  authToken: string | null;
  onScanCompleted: (report: WebsiteScanReport) => void;
  onOpenPromptWithDirective: (promptMarkdown: string, title: string) => void;
}

export const WebsiteScanner: React.FC<WebsiteScannerProps> = ({
  projects,
  activeProjectId,
  authToken,
  onScanCompleted,
  onOpenPromptWithDirective,
}) => {
  const [url, setUrl] = useState('');
  const [selectedProjectId, setSelectedProjectId] = useState(activeProjectId);
  const [isScanning, setIsScanning] = useState(false);
  const [scanStep, setScanStep] = useState<string>('');
  const [error, setError] = useState<string | null>(null);
  const [activeReport, setActiveReport] = useState<WebsiteScanReport | null>(null);
  const [copiedFindingId, setCopiedFindingId] = useState<string | null>(null);
  const [filterSeverity, setFilterSeverity] = useState<string>('all');

  const currentProject = projects.find(p => p.id === selectedProjectId) || projects[0];

  const handleQuickUrl = (sampleUrl: string) => {
    setUrl(sampleUrl);
    setError(null);
  };

  const handleStartScan = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = url.trim();
    if (!trimmed) {
      setError('Please enter a public website URL to inspect.');
      return;
    }

    setError(null);
    setIsScanning(true);
    setScanStep('Validating URL & SSRF policy before launching Chromium...');

    const t1 = setTimeout(() => {
      setScanStep('Opening desktop (1280x800) browser context & capturing telemetry...');
    }, 800);
    const t2 = setTimeout(() => {
      setScanStep('Checking console errors, network requests, images & accessibility...');
    }, 1900);
    const t3 = setTimeout(() => {
      setScanStep('Rendering mobile (390x844) viewport & capturing visual evidence...');
    }, 3200);

    try {
      const data = await scanWebsite(trimmed, authToken);

      const generatedPrompt = generateScanRepairPrompt(
        currentProject.name,
        data.summary.finalUrl || trimmed,
        data.findings
      );

      const scanReport: WebsiteScanReport = {
        id: data.scanId || `scan-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
        projectId: selectedProjectId,
        projectName: currentProject.name,
        scannedUrl: data.summary.finalUrl || trimmed,
        scannedAt: data.scannedAt,
        summary: data.summary,
        findings: data.findings,
        status: data.findings.length === 0 ? 'fixed' : 'pending',
        studioRepairPrompt: generatedPrompt,
      };

      setActiveReport(scanReport);
      onScanCompleted(scanReport);
    } catch (err: unknown) {
      console.error('Scan error:', err);
      setError(err instanceof Error ? err.message : 'Website scan failed. Please verify the URL.');
    } finally {
      clearTimeout(t1);
      clearTimeout(t2);
      clearTimeout(t3);
      setIsScanning(false);
      setScanStep('');
    }
  };

  const handleCopyFinding = (finding: ScanFinding) => {
    const text = `Issue: ${finding.title}\nSeverity: ${finding.severity.toUpperCase()} (${(finding.confidence || 'confirmed').toUpperCase()})\nAffected URL: ${finding.affectedUrl}\nEvidence: ${finding.evidence}\nLikely Cause: ${finding.likelyCause}\nSuggested Fix: ${finding.suggestedFix}`;
    navigator.clipboard.writeText(text);
    setCopiedFindingId(finding.id);
    setTimeout(() => setCopiedFindingId(null), 2000);
  };

  const handleGeneratePromptFromScan = () => {
    if (!activeReport) return;
    const prompt =
      activeReport.studioRepairPrompt ||
      generateScanRepairPrompt(activeReport.projectName, activeReport.scannedUrl, activeReport.findings);
    onOpenPromptWithDirective(prompt, `Website Audit Fix — ${activeReport.scannedUrl}`);
  };

  const filteredFindings = (activeReport?.findings || []).filter(f => {
    if (filterSeverity === 'all') return true;
    return f.severity === filterSeverity;
  });

  return (
    <div className="space-y-4 max-w-3xl mx-auto">
      {/* Search / Scan Intake Card */}
      <div className="bg-white/95 backdrop-blur-md rounded-2xl border border-[#D5DFCE] p-4 sm:p-5 shadow-sm space-y-3.5">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-xl bg-[#445533] text-white flex items-center justify-center">
              <Globe className="w-4 h-4 text-[#E2EBD8]" />
            </div>
            <div>
              <h2 className="text-sm sm:text-base font-bold text-[#1C2618]">Real Browser Website Inspector</h2>
              <p className="text-xs text-[#5D6F50]">
                Playwright Chromium desktop &amp; mobile audit: JS errors, failed requests, broken images, layout overflow &amp; security headers.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 text-[11px] text-[#4F6440] font-medium bg-[#EEF3EA] px-2.5 py-1 rounded-lg shrink-0">
            <Lock className="w-3 h-3 text-[#445533]" />
            <span>SSRF Safe</span>
          </div>
        </div>

        <form onSubmit={handleStartScan} className="space-y-3">
          <div className="flex flex-col sm:flex-row items-center gap-2">
            <div className="relative flex-1 w-full">
              <Globe className="w-4 h-4 text-[#6A7C5C] absolute left-3 top-3" />
              <input
                type="url"
                required
                value={url}
                onChange={e => setUrl(e.target.value)}
                placeholder="https://example.com"
                disabled={isScanning}
                className="w-full pl-9 pr-3 py-2.5 text-xs sm:text-sm font-mono rounded-xl bg-[#FAFBF9] border border-[#CCD8C4] focus:outline-hidden focus:ring-2 focus:ring-[#445533] focus:bg-white text-[#1D2719] transition-all"
              />
            </div>

            <div className="w-full sm:w-auto flex items-center gap-2">
              <select
                value={selectedProjectId}
                onChange={e => setSelectedProjectId(e.target.value)}
                disabled={isScanning}
                className="w-1/2 sm:w-auto px-2.5 py-2.5 text-xs rounded-xl bg-white border border-[#CAD6C2] text-[#1E2818] font-medium"
              >
                {projects.map(p => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>

              <button
                type="submit"
                disabled={isScanning || !url.trim()}
                className="w-1/2 sm:w-auto px-4 py-2.5 rounded-xl bg-[#445533] hover:bg-[#344226] text-white text-xs sm:text-sm font-bold shadow-xs transition-all flex items-center justify-center gap-1.5 disabled:opacity-50 shrink-0"
              >
                {isScanning ? (
                  <>
                    <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                    <span>Inspecting...</span>
                  </>
                ) : (
                  <>
                    <Search className="w-3.5 h-3.5 text-[#E2EBD8]" />
                    <span>Inspect Site</span>
                  </>
                )}
              </button>
            </div>
          </div>

          <div className="flex items-center gap-1.5 flex-wrap text-[11px] pt-1">
            <span className="text-[#647656] flex items-center gap-1 font-medium">
              <Zap className="w-3 h-3 text-[#445533]" /> Quick test:
            </span>
            <button
              type="button"
              onClick={() => handleQuickUrl('https://example.com')}
              className="px-2 py-0.5 rounded-md bg-[#EEF3EA] text-[#344525] hover:bg-[#E2EBD9] transition-colors"
            >
              example.com
            </button>
            <button
              type="button"
              onClick={() => handleQuickUrl('https://httpbin.org/html')}
              className="px-2 py-0.5 rounded-md bg-[#EEF3EA] text-[#344525] hover:bg-[#E2EBD9] transition-colors"
            >
              httpbin.org
            </button>
            <button
              type="button"
              onClick={() => handleQuickUrl('https://news.ycombinator.com')}
              className="px-2 py-0.5 rounded-md bg-[#EEF3EA] text-[#344525] hover:bg-[#E2EBD9] transition-colors"
            >
              news.ycombinator.com
            </button>
          </div>
        </form>

        {isScanning && (
          <div className="p-3.5 rounded-xl bg-[#F4F7F2] border border-[#D8E2D2] space-y-2 animate-fadeIn">
            <div className="flex items-center justify-between text-xs font-semibold text-[#324523]">
              <span className="flex items-center gap-2">
                <span className="w-2 h-2 rounded-full bg-[#445533] animate-ping" />
                <span>Real Browser Inspection in Progress</span>
              </span>
              <span className="text-[11px] text-[#5C704E]">Playwright Chromium</span>
            </div>
            <p className="text-xs text-[#556947] font-mono">{scanStep}</p>
            <div className="w-full h-1.5 bg-[#E1EAD8] rounded-full overflow-hidden">
              <div className="h-full bg-[#445533] rounded-full animate-pulse w-3/4" />
            </div>
          </div>
        )}

        {error && (
          <div className="p-3 rounded-xl bg-[#FDEEEE] border border-[#F3C4C4] text-[#A22222] text-xs flex items-start gap-2 animate-fadeIn">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <div className="space-y-0.5">
              <span className="font-bold">Scan Request Rejected or Failed:</span>
              <p>{error}</p>
            </div>
          </div>
        )}
      </div>

      {/* Active Scan Results View */}
      {activeReport && (
        <div className="bg-white/95 backdrop-blur-md rounded-2xl border border-[#D5DFCE] p-4 sm:p-5 shadow-sm space-y-4 animate-fadeIn">
          {/* Summary Banner */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-[#E5ECE0]">
            <div>
              <div className="flex items-center gap-1.5 flex-wrap mb-1">
                <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-[#445533] text-white">
                  {activeReport.projectName}
                </span>
                <span className="text-[10px] font-mono px-2 py-0.5 rounded-md bg-[#EEF3EA] text-[#344525] font-semibold">
                  HTTP {activeReport.summary.statusCode}
                </span>
                <span className="text-[10px] font-mono px-2 py-0.5 rounded-md bg-[#F4F7F1] border border-[#D5DFCE] text-[#344525]">
                  {activeReport.summary.inspectionEngine === 'playwright-chromium' ? 'Playwright Chromium' : 'HTTP Audit'}
                </span>
                <span className="text-[10px] text-[#6B7D5D]">{activeReport.summary.responseTimeMs}ms</span>
              </div>
              <h3 className="text-sm font-bold text-[#1C2618] font-mono break-all">
                {activeReport.scannedUrl}
              </h3>
            </div>

            <button
              onClick={handleGeneratePromptFromScan}
              className="flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#445533] hover:bg-[#344226] text-white text-xs font-bold shadow-xs shrink-0"
            >
              <Sparkles className="w-3.5 h-3.5 text-[#E2EBD8]" />
              <span>Generate AI Studio Repair Prompt</span>
            </button>
          </div>

          {/* Metrics Grid */}
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-6 gap-2">
            <div className="p-2.5 rounded-xl bg-[#F7FAF4] border border-[#DEE6D8]">
              <span className="text-[10px] text-[#556947] block font-medium">Page Title</span>
              <span className="text-xs font-semibold text-[#1F2918] truncate block" title={activeReport.summary.pageTitle || 'None'}>
                {activeReport.summary.pageTitle || 'Missing'}
              </span>
            </div>

            <div className="p-2.5 rounded-xl bg-[#F7FAF4] border border-[#DEE6D8]">
              <span className="text-[10px] text-[#556947] block font-medium">Security Headers</span>
              <span className="text-xs font-semibold text-[#1F2918] block">
                {activeReport.summary.securityHeadersScore.passed}/{activeReport.summary.securityHeadersScore.total} Passed
              </span>
            </div>

            <div className="p-2.5 rounded-xl bg-[#F7FAF4] border border-[#DEE6D8]">
              <span className="text-[10px] text-[#556947] block font-medium">Console Errors</span>
              <span className={`text-xs font-semibold block ${(activeReport.summary.consoleErrorsCount || 0) > 0 ? 'text-[#9A2222]' : 'text-[#2D5A1E]'}`}>
                {activeReport.summary.consoleErrorsCount ?? 0}
              </span>
            </div>

            <div className="p-2.5 rounded-xl bg-[#F7FAF4] border border-[#DEE6D8]">
              <span className="text-[10px] text-[#556947] block font-medium">Failed Requests</span>
              <span className={`text-xs font-semibold block ${(activeReport.summary.failedRequestsCount || 0) > 0 ? 'text-[#9A2222]' : 'text-[#2D5A1E]'}`}>
                {activeReport.summary.failedRequestsCount ?? 0}
              </span>
            </div>

            <div className="p-2.5 rounded-xl bg-[#F7FAF4] border border-[#DEE6D8]">
              <span className="text-[10px] text-[#556947] block font-medium">Broken Assets</span>
              <span className={`text-xs font-semibold block ${activeReport.summary.brokenLinksCount > 0 || activeReport.summary.brokenImagesCount > 0 ? 'text-[#9A2222]' : 'text-[#2D5A1E]'}`}>
                {activeReport.summary.brokenLinksCount} links · {activeReport.summary.brokenImagesCount} imgs
              </span>
            </div>

            <div className="p-2.5 rounded-xl bg-[#F7FAF4] border border-[#DEE6D8]">
              <span className="text-[10px] text-[#556947] block font-medium">Responsive Issues</span>
              <span className={`text-xs font-semibold block ${(activeReport.summary.responsiveIssuesCount || 0) > 0 ? 'text-[#9A5B18]' : 'text-[#2D5A1E]'}`}>
                {activeReport.summary.responsiveIssuesCount ?? 0} overflow
              </span>
            </div>
          </div>

          {/* Visual Screenshots Captured */}
          {(activeReport.summary.desktopScreenshotUrl || activeReport.summary.mobileScreenshotUrl) && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
              {activeReport.summary.desktopScreenshotUrl && (
                <div className="p-2.5 rounded-xl bg-[#FAFBF9] border border-[#DEE6D8] space-y-1.5">
                  <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[#2C3822]">
                    <Monitor className="w-3.5 h-3.5 text-[#445533]" />
                    <span>Desktop Viewport (1280x800)</span>
                  </div>
                  <AuthImage
                    src={activeReport.summary.desktopScreenshotUrl}
                    alt="Desktop capture"
                    authToken={authToken}
                    className="w-full h-36 object-cover object-top rounded-lg border border-[#D5DFCE]"
                  />
                </div>
              )}
              {activeReport.summary.mobileScreenshotUrl && (
                <div className="p-2.5 rounded-xl bg-[#FAFBF9] border border-[#DEE6D8] space-y-1.5">
                  <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[#2C3822]">
                    <Smartphone className="w-3.5 h-3.5 text-[#445533]" />
                    <span>Mobile Viewport (390x844)</span>
                  </div>
                  <AuthImage
                    src={activeReport.summary.mobileScreenshotUrl}
                    alt="Mobile capture"
                    authToken={authToken}
                    className="w-full h-36 object-cover object-top rounded-lg border border-[#D5DFCE]"
                  />
                </div>
              )}
            </div>
          )}

          {/* Audit Findings Header & Filter */}
          <div className="flex items-center justify-between border-b border-[#E5ECE0] pb-2">
            <div className="flex items-center gap-1.5">
              <h4 className="text-xs font-bold text-[#1C2618]">
                Audit Findings ({activeReport.findings.length})
              </h4>
            </div>

            <div className="flex items-center gap-1 text-[11px]">
              <span className="text-[#657958] font-medium">Severity:</span>
              <select
                value={filterSeverity}
                onChange={e => setFilterSeverity(e.target.value)}
                className="px-2 py-0.5 rounded-lg bg-[#FAFBF9] border border-[#CCD8C4] text-[#2C3822] text-xs font-medium"
              >
                <option value="all">All ({activeReport.findings.length})</option>
                <option value="critical">Critical ({activeReport.findings.filter(f => f.severity === 'critical').length})</option>
                <option value="high">High ({activeReport.findings.filter(f => f.severity === 'high').length})</option>
                <option value="medium">Medium ({activeReport.findings.filter(f => f.severity === 'medium').length})</option>
                <option value="low">Low ({activeReport.findings.filter(f => f.severity === 'low').length})</option>
              </select>
            </div>
          </div>

          {filteredFindings.length === 0 ? (
            <div className="p-6 text-center rounded-xl bg-[#F7FAF4] border border-[#DEE6D8] space-y-1">
              <CheckCircle2 className="w-6 h-6 text-[#445533] mx-auto" />
              <p className="text-xs font-bold text-[#23311B]">
                {activeReport.findings.length === 0
                  ? 'All Audited Automated Checks Passed!'
                  : 'No findings for selected severity filter.'}
              </p>
              <p className="text-[11px] text-[#607252]">
                Verified browser console, network responses, headers, internal links, images, responsive layout, and SEO.
              </p>
            </div>
          ) : (
            <div className="space-y-2.5">
              {filteredFindings.map(finding => {
                const isCopied = copiedFindingId === finding.id;
                return (
                  <div
                    key={finding.id}
                    className="p-3.5 rounded-xl border border-[#D5DFCE] bg-[#FAFBF8] space-y-2 text-xs"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="space-y-0.5 min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span
                            className={`text-[9px] font-bold px-1.5 py-0.5 rounded ${
                              finding.severity === 'critical'
                                ? 'bg-[#FDEEEE] text-[#9A2121]'
                                : finding.severity === 'high'
                                ? 'bg-[#FFF4E5] text-[#9A5B18]'
                                : 'bg-[#EFF4EA] text-[#425932]'
                            }`}
                          >
                            {finding.severity.toUpperCase()}
                          </span>
                          <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-[#EDF3E8] text-[#344525] uppercase">
                            {finding.category}
                          </span>
                          {finding.confidence && (
                            <span className="text-[9px] font-mono px-1.5 py-0.5 rounded bg-white border border-[#D5DFCE] text-[#526444] uppercase">
                              {finding.confidence}
                            </span>
                          )}
                          <span className="font-bold text-[#1E2719]">{finding.title}</span>
                        </div>
                        <p className="text-[11px] font-mono text-[#526444] truncate" title={finding.affectedUrl}>
                          {finding.affectedUrl}
                        </p>
                      </div>

                      <button
                        onClick={() => handleCopyFinding(finding)}
                        title="Copy finding details"
                        className="px-2 py-1 rounded-lg bg-white border border-[#CCD8C4] text-[11px] font-medium text-[#38482A] hover:bg-[#EEF3EA] transition-colors shrink-0"
                      >
                        {isCopied ? 'Copied!' : 'Copy'}
                      </button>
                    </div>

                    <div className="bg-white p-2.5 rounded-lg border border-[#E3EBE0] space-y-1 text-[11px]">
                      <div>
                        <strong className="text-[#2C3822]">Observed Evidence: </strong>
                        <span className="text-[#4E6140] font-mono break-words">{finding.evidence}</span>
                      </div>
                      {finding.reproductionSteps && finding.reproductionSteps.length > 0 && (
                        <div>
                          <strong className="text-[#2C3822]">Reproduction: </strong>
                          <span className="text-[#4E6140]">{finding.reproductionSteps.join(' → ')}</span>
                        </div>
                      )}
                      <div>
                        <strong className="text-[#2C3822]">Likely Cause: </strong>
                        <span className="text-[#4E6140]">{finding.likelyCause}</span>
                      </div>
                      <div className="pt-0.5">
                        <strong className="text-[#2C3822]">Suggested Fix: </strong>
                        <span className="text-[#324525] font-mono bg-[#F2F6EF] px-1.5 py-0.5 rounded inline-block">
                          {finding.suggestedFix}
                        </span>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          <div className="p-3 rounded-xl bg-[#FAFBF9] border border-[#DEE6D8] text-[11px] text-[#556947] flex items-start gap-2">
            <Info className="w-4 h-4 text-[#445533] shrink-0 mt-0.5" />
            <div>
              <strong>Important Audit Notice:</strong> This inspection performs non-destructive, read-only real browser verification. Passing automated checks does not certify that a website is free from uninspected defects or authenticated-route issues.
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
