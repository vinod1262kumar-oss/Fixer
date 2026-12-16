import React, { useState } from 'react';
import { Project, InvestigationReport, WebsiteScanReport, IssueStatus } from '../types';
import { 
  Search, 
  Trash2, 
  ChevronRight, 
  Plus, 
  Download, 
  Globe, 
  Bug, 
  FileCode2, 
  CheckCircle2, 
  Clock, 
  AlertTriangle,
  ExternalLink,
  Sparkles
} from 'lucide-react';

interface ReportHistoryProps {
  reports: InvestigationReport[];
  scans: WebsiteScanReport[];
  projects: Project[];
  activeProjectId: string;
  onSelectReport: (report: InvestigationReport) => void;
  onSelectScan: (scan: WebsiteScanReport) => void;
  onUpdateStatus: (id: string, status: IssueStatus) => void;
  onUpdateScanStatus: (id: string, status: IssueStatus) => void;
  onDeleteReport: (id: string) => void;
  onDeleteScan: (id: string) => void;
  onNewInvestigation: () => void;
  onNewScan: () => void;
  onExportData: () => void;
  onImportData: (jsonStr: string) => void;
  onResetData: () => void;
}

export const ReportHistory: React.FC<ReportHistoryProps> = ({
  reports,
  scans,
  projects,
  activeProjectId,
  onSelectReport,
  onSelectScan,
  onUpdateStatus,
  onUpdateScanStatus,
  onDeleteReport,
  onDeleteScan,
  onNewInvestigation,
  onNewScan,
  onExportData,
  onImportData,
  onResetData,
}) => {
  const [historyType, setHistoryType] = useState<'all' | 'bugs' | 'scans'>('all');
  const [filter, setFilter] = useState<string>('all');
  const [search, setSearch] = useState('');
  const [showBackup, setShowBackup] = useState(false);

  // Filter bug reports
  const filteredReports = reports.filter(r => {
    if (historyType === 'scans') return false;
    if (filter === 'fixed' && r.status !== 'fixed') return false;
    if (filter === 'unresolved' && (r.status === 'fixed' || r.status === 'rejected')) return false;
    if (filter.startsWith('proj-') && r.projectId !== filter) return false;

    if (search.trim()) {
      const q = search.toLowerCase();
      const match =
        r.title.toLowerCase().includes(q) ||
        r.errorMessage.toLowerCase().includes(q) ||
        r.likelyRootCause.toLowerCase().includes(q) ||
        r.projectName.toLowerCase().includes(q);
      if (!match) return false;
    }
    return true;
  });

  // Filter website scans
  const filteredScans = scans.filter(s => {
    if (historyType === 'bugs') return false;
    if (filter === 'fixed' && s.status !== 'fixed') return false;
    if (filter === 'unresolved' && (s.status === 'fixed' || s.status === 'rejected')) return false;
    if (filter.startsWith('proj-') && s.projectId !== filter) return false;

    if (search.trim()) {
      const q = search.toLowerCase();
      const match =
        s.scannedUrl.toLowerCase().includes(q) ||
        s.projectName.toLowerCase().includes(q) ||
        s.findings.some(f => f.title.toLowerCase().includes(q));
      if (!match) return false;
    }
    return true;
  });

  return (
    <div className="space-y-3.5 max-w-3xl mx-auto">
      {/* Search Bar & Quick Action */}
      <div className="flex items-center gap-2">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-[#6A7C5C] absolute left-3 top-2.5" />
          <input
            type="text"
            value={search}
            onChange={e => setSearch(e.target.value)}
            placeholder="Search bugs, scans, URLs, or files..."
            className="w-full pl-9 pr-3 py-2 text-xs rounded-xl bg-white/90 border border-[#CCD8C4] focus:outline-hidden focus:ring-2 focus:ring-[#445533] text-[#1E2818]"
          />
          {search && (
            <button
              onClick={() => setSearch('')}
              className="absolute right-2.5 top-2 text-xs text-[#718461]"
            >
              ✕
            </button>
          )}
        </div>

        <button
          onClick={onNewScan}
          className="flex items-center gap-1 px-3 py-2 rounded-xl bg-white border border-[#CAD6C2] hover:bg-[#EEF3EA] text-[#344525] text-xs font-semibold shadow-2xs shrink-0"
        >
          <Globe className="w-3.5 h-3.5 text-[#445533]" />
          <span className="hidden sm:inline">Scan Site</span>
        </button>

        <button
          onClick={onNewInvestigation}
          className="flex items-center gap-1 px-3 py-2 rounded-xl bg-[#445533] hover:bg-[#344226] text-white text-xs font-semibold shadow-xs shrink-0"
        >
          <Plus className="w-3.5 h-3.5" />
          <span>New Bug</span>
        </button>
      </div>

      {/* Type Toggle & Pill Filters */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-[#E3ECE0] pb-2">
        {/* Type toggle */}
        <div className="flex items-center gap-1 bg-[#EAEFE6] p-0.5 rounded-xl border border-[#D5DFCE] self-start">
          <button
            onClick={() => setHistoryType('all')}
            className={`px-2.5 py-1 rounded-lg text-xs font-semibold transition-all ${
              historyType === 'all'
                ? 'bg-white text-[#293520] shadow-2xs'
                : 'text-[#586A4C] hover:text-[#293520]'
            }`}
          >
            All History ({reports.length + scans.length})
          </button>
          <button
            onClick={() => setHistoryType('bugs')}
            className={`px-2.5 py-1 rounded-lg text-xs font-semibold transition-all ${
              historyType === 'bugs'
                ? 'bg-white text-[#293520] shadow-2xs'
                : 'text-[#586A4C] hover:text-[#293520]'
            }`}
          >
            Bugs ({reports.length})
          </button>
          <button
            onClick={() => setHistoryType('scans')}
            className={`px-2.5 py-1 rounded-lg text-xs font-semibold transition-all ${
              historyType === 'scans'
                ? 'bg-white text-[#293520] shadow-2xs'
                : 'text-[#586A4C] hover:text-[#293520]'
            }`}
          >
            Website Scans ({scans.length})
          </button>
        </div>

        {/* Status / Project Pills */}
        <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 text-xs no-scrollbar">
          <button
            onClick={() => setFilter('all')}
            className={`px-2.5 py-0.5 rounded-lg font-medium shrink-0 transition-all ${
              filter === 'all'
                ? 'bg-[#445533] text-white'
                : 'bg-white border border-[#CCD8C4] text-[#47573A] hover:bg-[#EEF3EA]'
            }`}
          >
            All
          </button>
          <button
            onClick={() => setFilter('unresolved')}
            className={`px-2.5 py-0.5 rounded-lg font-medium shrink-0 transition-all ${
              filter === 'unresolved'
                ? 'bg-[#445533] text-white'
                : 'bg-white border border-[#CCD8C4] text-[#47573A] hover:bg-[#EEF3EA]'
            }`}
          >
            Open
          </button>
          <button
            onClick={() => setFilter('fixed')}
            className={`px-2.5 py-0.5 rounded-lg font-medium shrink-0 transition-all ${
              filter === 'fixed'
                ? 'bg-[#445533] text-white'
                : 'bg-white border border-[#CCD8C4] text-[#47573A] hover:bg-[#EEF3EA]'
            }`}
          >
            Fixed
          </button>
          {projects.map(p => (
            <button
              key={p.id}
              onClick={() => setFilter(p.id)}
              className={`px-2.5 py-0.5 rounded-lg font-medium shrink-0 transition-all ${
                filter === p.id
                  ? 'bg-[#445533] text-white'
                  : 'bg-white border border-[#CCD8C4] text-[#47573A] hover:bg-[#EEF3EA]'
              }`}
            >
              {p.name}
            </button>
          ))}
        </div>
      </div>

      {/* Empty State */}
      {filteredReports.length === 0 && filteredScans.length === 0 ? (
        <div className="bg-white/80 rounded-2xl border border-[#D5DFCE] p-8 text-center space-y-2">
          <p className="text-xs text-[#5D6F50]">No investigations or website scans match your filter.</p>
          <div className="flex items-center justify-center gap-2 pt-1">
            <button
              onClick={onNewScan}
              className="px-3 py-1.5 rounded-xl border border-[#CCD8C4] text-xs font-semibold text-[#344525] hover:bg-[#EEF3EA]"
            >
              Scan a Website
            </button>
            <button
              onClick={onNewInvestigation}
              className="px-3 py-1.5 rounded-xl bg-[#445533] text-white text-xs font-semibold hover:bg-[#344226]"
            >
              Diagnose Bug
            </button>
          </div>
        </div>
      ) : (
        <div className="space-y-3">
          {/* Website Scans List */}
          {filteredScans.length > 0 && (
            <div className="space-y-2">
              {historyType === 'all' && (
                <div className="text-[11px] font-bold text-[#556947] uppercase tracking-wider px-1">
                  Website Inspection Scans
                </div>
              )}
              {filteredScans.map(scan => (
                <div
                  key={scan.id}
                  className="bg-white/95 backdrop-blur-md rounded-2xl border border-[#D5DFCE] p-3.5 hover:border-[#ADC2A2] transition-all shadow-2xs space-y-2"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-[#445533] text-white">
                        {scan.projectName}
                      </span>
                      <span className="text-[10px] font-semibold px-2 py-0.5 rounded-md bg-[#E8EFE3] text-[#2F4420] flex items-center gap-1">
                        <Globe className="w-3 h-3 text-[#445533]" />
                        <span>HTTP {scan.summary.statusCode}</span>
                      </span>
                      <span className="text-[10px] text-[#697C5B]">
                        {scan.summary.responseTimeMs}ms
                      </span>
                      <span
                        className={`text-[10px] font-semibold px-1.5 py-0.5 rounded-md ${
                          scan.findings.length > 0
                            ? 'bg-[#FFF4E5] text-[#9A5B18]'
                            : 'bg-[#EAF3E4] text-[#2D5A1E]'
                        }`}
                      >
                        {scan.findings.length} Finding{scan.findings.length === 1 ? '' : 's'}
                      </span>
                    </div>

                    <span className="text-[10px] text-[#718461]">
                      {new Date(scan.scannedAt).toLocaleDateString()}
                    </span>
                  </div>

                  {/* Scanned URL */}
                  <div className="cursor-pointer" onClick={() => onSelectScan(scan)}>
                    <h3 className="text-xs sm:text-sm font-bold text-[#1C2618] font-mono break-all hover:text-[#38482A]">
                      {scan.scannedUrl}
                    </h3>
                    <div className="flex items-center gap-2 text-[11px] text-[#556947] mt-1">
                      <span>Security: {scan.summary.securityHeadersScore.passed}/{scan.summary.securityHeadersScore.total}</span>
                      <span>·</span>
                      <span>Links: {scan.summary.brokenLinksCount} broken</span>
                      <span>·</span>
                      <span>Images: {scan.summary.missingAltCount} missing alt</span>
                    </div>
                  </div>

                  {/* Actions */}
                  <div className="flex items-center justify-between pt-2 border-t border-[#E8EFE3]">
                    <select
                      value={scan.status}
                      onChange={e => onUpdateScanStatus(scan.id, e.target.value as IssueStatus)}
                      className="text-[11px] px-2 py-0.5 rounded-lg bg-[#FAFBF9] border border-[#CCD8C4] text-[#2C3822] font-medium"
                    >
                      <option value="pending">Pending</option>
                      <option value="investigating">Investigating</option>
                      <option value="awaiting_approval">Awaiting Approval</option>
                      <option value="fixed">Fixed</option>
                      <option value="rejected">Rejected</option>
                    </select>

                    <div className="flex items-center gap-1.5">
                      <button
                        onClick={() => {
                          if (confirm('Delete this website scan?')) onDeleteScan(scan.id);
                        }}
                        className="p-1 text-[#839578] hover:text-[#9A2D2D] rounded-lg"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>

                      <button
                        onClick={() => onSelectScan(scan)}
                        className="flex items-center gap-1 px-3 py-1 rounded-xl bg-[#445533] hover:bg-[#344226] text-white text-xs font-semibold"
                      >
                        <span>View Findings</span>
                        <ChevronRight className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Bug Reports List */}
          {filteredReports.length > 0 && (
            <div className="space-y-2">
              {historyType === 'all' && (
                <div className="text-[11px] font-bold text-[#556947] uppercase tracking-wider px-1 pt-1">
                  Error & Bug Diagnoses
                </div>
              )}
              {filteredReports.map(report => (
                <div
                  key={report.id}
                  className="bg-white/90 backdrop-blur-md rounded-2xl border border-[#D5DFCE] p-3.5 hover:border-[#ADC2A2] transition-all shadow-2xs space-y-2"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-[#445533] text-white">
                        {report.projectName}
                      </span>
                      <span className="text-[10px] font-medium px-2 py-0.5 rounded-md bg-[#EEF3EA] text-[#344525] uppercase">
                        {report.category}
                      </span>
                      <span
                        className={`text-[10px] font-semibold px-1.5 py-0.5 rounded-md ${
                          report.status === 'fixed'
                            ? 'bg-[#EAF3E4] text-[#2D5A1E]'
                            : 'bg-[#F2F4EF] text-[#506045]'
                        }`}
                      >
                        {report.status.replace('_', ' ')}
                      </span>
                    </div>

                    <span className="text-[10px] text-[#718461]">
                      {new Date(report.createdAt).toLocaleDateString()}
                    </span>
                  </div>

                  <div
                    className="cursor-pointer space-y-1"
                    onClick={() => onSelectReport(report)}
                  >
                    <h3 className="text-xs sm:text-sm font-bold text-[#1C2618] line-clamp-1 hover:text-[#38482A]">
                      {report.title}
                    </h3>
                    <p className="text-[11px] font-mono text-[#546746] bg-[#FAFBF9] p-2 rounded-lg border border-[#E3EBE0] line-clamp-1">
                      {report.errorMessage}
                    </p>
                  </div>

                  <div className="flex items-center justify-between pt-2 border-t border-[#E8EFE3]">
                    <select
                      value={report.status}
                      onChange={e => onUpdateStatus(report.id, e.target.value as IssueStatus)}
                      className="text-[11px] px-2 py-0.5 rounded-lg bg-[#FAFBF9] border border-[#CCD8C4] text-[#2C3822] font-medium"
                    >
                      <option value="pending">Pending</option>
                      <option value="investigating">Investigating</option>
                      <option value="awaiting_approval">Awaiting Approval</option>
                      <option value="fixed">Fixed</option>
                      <option value="rejected">Rejected</option>
                    </select>

                    <div className="flex items-center gap-1.5">
                      <button
                        onClick={() => {
                          if (confirm('Delete this report?')) onDeleteReport(report.id);
                        }}
                        className="p-1 text-[#839578] hover:text-[#9A2D2D] rounded-lg"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>

                      <button
                        onClick={() => onSelectReport(report)}
                        className="flex items-center gap-1 px-3 py-1 rounded-xl bg-[#445533] hover:bg-[#344226] text-white text-xs font-semibold"
                      >
                        <span>View Prompt</span>
                        <ChevronRight className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Backup Footer link */}
      <div className="pt-2 text-center">
        <button
          onClick={() => setShowBackup(true)}
          className="text-[11px] text-[#697C5B] hover:text-[#232F1A] underline"
        >
          Data Backup & Reset Options
        </button>
      </div>

      {/* Backup Modal */}
      {showBackup && (
        <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-[#CCD8C4] max-w-sm w-full p-4 space-y-3 shadow-xl">
            <div className="flex items-center justify-between border-b border-[#E3ECE0] pb-2">
              <h3 className="text-xs font-bold text-[#1C2618]">Backup & Reset</h3>
              <button onClick={() => setShowBackup(false)} className="text-xs text-[#6F8261]">✕</button>
            </div>

            <button
              onClick={() => {
                onExportData();
                setShowBackup(false);
              }}
              className="w-full py-2 rounded-xl bg-[#445533] text-white text-xs font-semibold hover:bg-[#344226] flex items-center justify-center gap-1.5"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Export All to JSON</span>
            </button>

            <button
              onClick={() => {
                if (confirm('Reset to initial WinterShield and Hackera projects?')) {
                  onResetData();
                  setShowBackup(false);
                }
              }}
              className="w-full py-2 rounded-xl border border-[#E3C6C6] text-[#9A2121] text-xs font-semibold hover:bg-[#FEEFEF]"
            >
              Reset Initial Projects
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
