import React, { useState } from 'react';
import { Project, InvestigationReport, AfterFixTask, TaskStatus, TaskPriority } from '../types';
import {
  CheckSquare,
  Plus,
  Clock,
  AlertTriangle,
  CheckCircle2,
  XCircle,
  Calendar,
  Layers,
  Sparkles,
  ShieldCheck,
  Trash2,
  Edit2,
  ChevronRight,
  ArrowRight,
  Link2
} from 'lucide-react';

interface TaskManagerProps {
  tasks: AfterFixTask[];
  projects: Project[];
  reports?: InvestigationReport[];
  activeProjectId: string;
  activeSessionId?: string;
  onAddTask: (task: Omit<AfterFixTask, 'id' | 'createdAt' | 'updatedAt'>) => void;
  onUpdateTask: (id: string, updates: Partial<Omit<AfterFixTask, 'id' | 'createdAt'>>) => void;
  onVerifyTask: (id: string) => void;
  onDeleteTask: (id: string) => void;
}

export const TaskManager: React.FC<TaskManagerProps> = ({
  tasks,
  projects,
  reports = [],
  activeProjectId,
  activeSessionId,
  onAddTask,
  onUpdateTask,
  onVerifyTask,
  onDeleteTask,
}) => {
  const [filterProject, setFilterProject] = useState<string>('all');
  const [filterStatus, setFilterStatus] = useState<string>('all');
  const [isAdding, setIsAdding] = useState(false);
  const [selectedTask, setSelectedTask] = useState<AfterFixTask | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  // Form states
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [priority, setPriority] = useState<TaskPriority>('medium');
  const [dueDate, setDueDate] = useState('');
  const [projectId, setProjectId] = useState(activeProjectId);
  const [reportId, setReportId] = useState('');
  const [attachSession, setAttachSession] = useState(Boolean(activeSessionId));
  const [selectedDependencies, setSelectedDependencies] = useState<string[]>([]);

  const resetForm = () => {
    setTitle('');
    setDescription('');
    setPriority('medium');
    setDueDate('');
    setReportId('');
    setAttachSession(Boolean(activeSessionId));
    setSelectedDependencies([]);
    setIsAdding(false);
    setSelectedTask(null);
  };

  const handleCreate = (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;

    onAddTask({
      projectId,
      reportId: reportId || undefined,
      sessionId: attachSession && activeSessionId ? activeSessionId : undefined,
      title: title.trim(),
      description: description.trim(),
      priority,
      status: 'pending',
      dueDate: dueDate || undefined,
      dependsOn: selectedDependencies,
      suggestedBy: 'user',
    });

    resetForm();
  };

  const handleStatusChange = (taskId: string, newStatus: TaskStatus) => {
    onUpdateTask(taskId, { status: newStatus });
    if (newStatus === 'completed') {
      onVerifyTask(taskId);
    }
  };

  const filteredTasks = tasks.filter(t => {
    if (filterProject !== 'all' && t.projectId !== filterProject) return false;
    if (filterStatus !== 'all' && t.status !== filterStatus) return false;
    return true;
  });

  const statusIcons: Record<TaskStatus, React.ReactNode> = {
    pending: <Clock className="w-3.5 h-3.5 text-[#6B7D5D]" />,
    in_progress: <ArrowRight className="w-3.5 h-3.5 text-[#975819]" />,
    blocked: <AlertTriangle className="w-3.5 h-3.5 text-[#9A2222]" />,
    completed: <CheckCircle2 className="w-3.5 h-3.5 text-[#445533]" />,
    verified: <ShieldCheck className="w-3.5 h-3.5 text-[#2D5A1E]" />,
  };

  const statusBadges: Record<TaskStatus, { bg: string; text: string; label: string }> = {
    pending: { bg: 'bg-[#F2F4EF]', text: 'text-[#506045]', label: 'Pending' },
    in_progress: { bg: 'bg-[#FFF6E9]', text: 'text-[#975819]', label: 'In Progress' },
    blocked: { bg: 'bg-[#FDEEEE]', text: 'text-[#9A2121]', label: 'Blocked' },
    completed: { bg: 'bg-[#EDF3E8]', text: 'text-[#344525]', label: 'Completed' },
    verified: { bg: 'bg-[#E3EFE0]', text: 'text-[#204E15]', label: 'Verified ✓' },
  };

  return (
    <div className="space-y-4 max-w-3xl mx-auto">
      {/* Top Header Card */}
      <div className="bg-white/95 backdrop-blur-md rounded-2xl border border-[#D5DFCE] p-4 sm:p-5 shadow-sm space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-xl bg-[#445533] text-white flex items-center justify-center">
              <CheckSquare className="w-4 h-4 text-[#E2EBD8]" />
            </div>
            <div>
              <h2 className="text-sm sm:text-base font-bold text-[#1C2618]">After-Fix Task Manager</h2>
              <p className="text-xs text-[#5D6F50]">
                Track follow-up regression checks, test suites, and verified fixes.
              </p>
            </div>
          </div>

          <button
            onClick={() => {
              resetForm();
              setIsAdding(true);
            }}
            className="flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#445533] hover:bg-[#344226] text-white text-xs font-bold shadow-xs transition-colors shrink-0"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Add Task</span>
          </button>
        </div>

        {/* Filter Bar */}
        <div className="flex items-center gap-2 pt-2 border-t border-[#E8EFE3] overflow-x-auto text-xs">
          <span className="text-[11px] font-semibold text-[#546746] shrink-0">Filter:</span>
          <select
            value={filterProject}
            onChange={e => setFilterProject(e.target.value)}
            className="px-2 py-1 rounded-lg bg-white border border-[#CAD6C2] text-xs font-medium text-[#1E2818]"
          >
            <option value="all">All Projects</option>
            {projects.map(p => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>

          <select
            value={filterStatus}
            onChange={e => setFilterStatus(e.target.value)}
            className="px-2 py-1 rounded-lg bg-white border border-[#CAD6C2] text-xs font-medium text-[#1E2818]"
          >
            <option value="all">All Statuses</option>
            <option value="pending">Pending</option>
            <option value="in_progress">In Progress</option>
            <option value="blocked">Blocked</option>
            <option value="completed">Completed</option>
            <option value="verified">Verified</option>
          </select>

          <span className="text-[11px] text-[#6E8060] ml-auto shrink-0">
            {filteredTasks.length} task{filteredTasks.length === 1 ? '' : 's'}
          </span>
        </div>
      </div>

      {/* Add Task Modal / Card */}
      {isAdding && (
        <form
          onSubmit={handleCreate}
          className="bg-white/95 backdrop-blur-md rounded-2xl border border-[#D5DFCE] p-4 sm:p-5 shadow-sm space-y-3 animate-fadeIn"
        >
          <div className="flex items-center justify-between border-b border-[#E5ECE0] pb-2">
            <h3 className="text-xs font-bold text-[#1C2618]">Create New Follow-Up Task</h3>
            <button
              type="button"
              onClick={resetForm}
              className="text-xs text-[#6F8261] hover:text-[#212C1A]"
            >
              Cancel
            </button>
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-[#293620] mb-1">
              Task Title *
            </label>
            <input
              type="text"
              required
              value={title}
              onChange={e => setTitle(e.target.value)}
              placeholder="e.g. Implement automated unit test for null safety"
              className="w-full px-3 py-2 text-xs rounded-xl bg-[#FAFBF9] border border-[#CCD8C4] focus:outline-hidden focus:ring-2 focus:ring-[#445533] text-[#1D2719]"
            />
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-[#293620] mb-1">
              Description & Verification Criteria
            </label>
            <textarea
              rows={2}
              value={description}
              onChange={e => setDescription(e.target.value)}
              placeholder="Explain what needs to be verified or built..."
              className="w-full px-3 py-2 text-xs rounded-xl bg-[#FAFBF9] border border-[#CCD8C4] focus:outline-hidden focus:ring-2 focus:ring-[#445533] text-[#1D2719]"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <div>
              <label className="block text-[10px] font-semibold text-[#546746] mb-1">
                Project
              </label>
              <select
                value={projectId}
                onChange={e => setProjectId(e.target.value)}
                className="w-full px-2 py-1.5 text-xs rounded-lg bg-white border border-[#CAD6C2] text-[#1E2818]"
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
                Priority
              </label>
              <select
                value={priority}
                onChange={e => setPriority(e.target.value as TaskPriority)}
                className="w-full px-2 py-1.5 text-xs rounded-lg bg-white border border-[#CAD6C2] text-[#1E2818]"
              >
                <option value="critical">Critical</option>
                <option value="high">High</option>
                <option value="medium">Medium</option>
                <option value="low">Low</option>
              </select>
            </div>

            <div>
              <label className="block text-[10px] font-semibold text-[#546746] mb-1">
                Optional Due Date
              </label>
              <input
                type="date"
                value={dueDate}
                onChange={e => setDueDate(e.target.value)}
                className="w-full px-2 py-1 text-xs rounded-lg bg-white border border-[#CAD6C2] text-[#1E2818]"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div>
              <label className="block text-[10px] font-semibold text-[#546746] mb-1">
                Attach Bug Report (Optional)
              </label>
              <select
                value={reportId}
                onChange={e => setReportId(e.target.value)}
                className="w-full px-2 py-1.5 text-xs rounded-lg bg-white border border-[#CAD6C2] text-[#1E2818]"
              >
                <option value="">None</option>
                {reports
                  .filter(r => r.projectId === projectId)
                  .map(r => (
                    <option key={r.id} value={r.id}>
                      {r.title}
                    </option>
                  ))}
              </select>
            </div>

            {activeSessionId && (
              <div className="flex items-end pb-1">
                <label className="flex items-center gap-2 text-xs text-[#2C3822] font-medium cursor-pointer">
                  <input
                    type="checkbox"
                    checked={attachSession}
                    onChange={e => setAttachSession(e.target.checked)}
                    className="rounded text-[#445533] focus:ring-[#445533]"
                  />
                  <span>Link to active repair session</span>
                </label>
              </div>
            )}
          </div>

          {/* Dependencies */}
          {tasks.length > 0 && (
            <div>
              <label className="block text-[10px] font-semibold text-[#546746] mb-1 flex items-center gap-1">
                <Link2 className="w-3 h-3 text-[#556947]" /> Task Dependencies
              </label>
              <div className="flex flex-wrap gap-1.5 max-h-24 overflow-y-auto p-1.5 bg-[#FAFBF9] rounded-xl border border-[#CCD8C4]">
                {tasks.map(t => {
                  const isDep = selectedDependencies.includes(t.id);
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => {
                        if (isDep) {
                          setSelectedDependencies(selectedDependencies.filter(id => id !== t.id));
                        } else {
                          setSelectedDependencies([...selectedDependencies, t.id]);
                        }
                      }}
                      className={`text-[10px] px-2 py-0.5 rounded-md font-medium transition-colors ${
                        isDep
                          ? 'bg-[#445533] text-white'
                          : 'bg-white border border-[#CCD8C4] text-[#344525] hover:bg-[#EEF3EA]'
                      }`}
                    >
                      {t.title}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={resetForm}
              className="px-3 py-1.5 rounded-xl border border-[#CCD8C4] text-xs font-semibold text-[#485B3A] hover:bg-[#EEF3EA]"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="px-4 py-1.5 rounded-xl bg-[#445533] hover:bg-[#344226] text-white text-xs font-bold shadow-xs"
            >
              Save Task
            </button>
          </div>
        </form>
      )}

      {/* Task Details View */}
      {selectedTask && (
        <div className="bg-white/95 backdrop-blur-md rounded-2xl border-2 border-[#7E9F68] p-4 sm:p-5 shadow-md space-y-3 animate-fadeIn">
          <div className="flex items-start justify-between gap-2 border-b border-[#E5ECE0] pb-2.5">
            <div>
              <span className="text-[10px] font-bold uppercase tracking-wide text-[#445533]">
                Task Details · {selectedTask.id}
              </span>
              <h3 className="text-sm sm:text-base font-bold text-[#1C2618] mt-0.5">{selectedTask.title}</h3>
            </div>
            <button
              onClick={() => setSelectedTask(null)}
              className="px-2.5 py-1 rounded-lg bg-[#EEF3EA] text-[#344525] text-xs font-semibold hover:bg-[#DFE8D9]"
            >
              Close
            </button>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
            <div className="p-2 rounded-xl bg-[#FAFBF9] border border-[#E3EBE0]">
              <span className="text-[10px] text-[#6E8060] block">Project</span>
              <strong className="text-[#1C2618]">
                {projects.find(p => p.id === selectedTask.projectId)?.name || selectedTask.projectId}
              </strong>
            </div>
            <div className="p-2 rounded-xl bg-[#FAFBF9] border border-[#E3EBE0]">
              <span className="text-[10px] text-[#6E8060] block">Status</span>
              <strong className="text-[#1C2618] capitalize">{selectedTask.status.replace('_', ' ')}</strong>
            </div>
            <div className="p-2 rounded-xl bg-[#FAFBF9] border border-[#E3EBE0]">
              <span className="text-[10px] text-[#6E8060] block">Priority</span>
              <strong className="text-[#1C2618] uppercase">{selectedTask.priority}</strong>
            </div>
            <div className="p-2 rounded-xl bg-[#FAFBF9] border border-[#E3EBE0]">
              <span className="text-[10px] text-[#6E8060] block">Source</span>
              <strong className="text-[#1C2618]">{selectedTask.suggestedBy.replace('_', ' ')}</strong>
            </div>
          </div>

          {selectedTask.description && (
            <div className="text-xs text-[#344525] bg-[#FAFBF9] p-3 rounded-xl border border-[#E3EBE0]">
              <span className="text-[10px] font-bold text-[#556947] block mb-1">Criteria & Notes</span>
              {selectedTask.description}
            </div>
          )}

          {(selectedTask.sessionId || selectedTask.issueId || selectedTask.reportId) && (
            <div className="flex flex-wrap gap-2 text-[11px] text-[#506242]">
              {selectedTask.issueId && (
                <span className="px-2 py-1 rounded-lg bg-[#EAF3E4] border border-[#C5DDBB] font-mono font-semibold">
                  Issue: {selectedTask.issueId}
                </span>
              )}
              {selectedTask.sessionId && (
                <span className="px-2 py-1 rounded-lg bg-[#F1F5EE] border border-[#DCE6D5] font-mono">
                  Session: {selectedTask.sessionId}
                </span>
              )}
              {selectedTask.reportId && (
                <span className="px-2 py-1 rounded-lg bg-[#F1F5EE] border border-[#DCE6D5]">
                  Bug: {reports.find(r => r.id === selectedTask.reportId)?.title || selectedTask.reportId}
                </span>
              )}
            </div>
          )}

          {selectedTask.dependsOn.length > 0 && (
            <div className="space-y-1">
              <span className="text-[11px] font-bold text-[#293620]">Dependencies ({selectedTask.dependsOn.length}):</span>
              <div className="space-y-1">
                {selectedTask.dependsOn.map(depId => {
                  const dep = tasks.find(t => t.id === depId);
                  return (
                    <div key={depId} className="text-xs p-2 rounded-lg bg-[#FAFBF9] border border-[#E3EBE0] flex items-center justify-between">
                      <span>{dep?.title || depId}</span>
                      <span className="text-[10px] font-bold uppercase px-1.5 py-0.5 rounded bg-[#EDF3E8] text-[#344525]">
                        {dep?.status || 'unknown'}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {selectedTask.verificationNotes && (
            <div className="p-2.5 rounded-xl bg-[#EAF3E4] border border-[#C5DDBB] text-xs text-[#244C16]">
              <strong>Verification Evidence:</strong> {selectedTask.verificationNotes}
              {selectedTask.verifiedAt && (
                <span className="block text-[10px] opacity-80 mt-0.5">
                  Verified at {new Date(selectedTask.verifiedAt).toLocaleString()}
                </span>
              )}
            </div>
          )}
        </div>
      )}

      {/* Task List */}
      {filteredTasks.length === 0 ? (
        <div className="bg-white/80 rounded-2xl border border-[#D5DFCE] p-8 text-center space-y-2">
          <CheckSquare className="w-8 h-8 text-[#556947] mx-auto" />
          <h3 className="text-sm font-bold text-[#1C2618]">No Follow-Up Tasks</h3>
          <p className="text-xs text-[#5C6F50]">
            Autonomous repair cycles automatically generate follow-up tasks here when bugs are fixed.
          </p>
          <button
            onClick={() => setIsAdding(true)}
            className="px-3.5 py-1.5 rounded-xl bg-[#445533] text-white text-xs font-bold hover:bg-[#344226]"
          >
            Create Task
          </button>
        </div>
      ) : (
        <div className="space-y-2.5">
          {filteredTasks.map(task => {
            const badge = statusBadges[task.status];
            const project = projects.find(p => p.id === task.projectId);

            // Check if blocked by dependencies
            const unresolvedDeps = task.dependsOn
              .map(depId => tasks.find(t => t.id === depId))
              .filter(dep => dep && dep.status !== 'completed' && dep.status !== 'verified');

            const isBlockedByDeps = unresolvedDeps.length > 0;

            return (
              <div
                key={task.id}
                className="bg-white/95 backdrop-blur-md rounded-2xl border border-[#D5DFCE] p-3.5 hover:border-[#ADC2A2] transition-all shadow-2xs space-y-2"
              >
                {/* Header row */}
                <div className="flex items-start justify-between gap-2">
                  <div className="space-y-0.5 min-w-0">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-[#445533] text-white">
                        {project?.name || 'Project'}
                      </span>
                      <span
                        className={`text-[9px] font-bold px-1.5 py-0.5 rounded ${
                          task.priority === 'critical'
                            ? 'bg-[#FDEEEE] text-[#9A2121]'
                            : task.priority === 'high'
                            ? 'bg-[#FFF4E5] text-[#9A5B18]'
                            : 'bg-[#EFF4EA] text-[#425932]'
                        }`}
                      >
                        {task.priority.toUpperCase()}
                      </span>

                      {task.suggestedBy === 'agent_followup' && (
                        <span className="text-[9px] font-semibold px-1.5 py-0.5 rounded bg-[#EDF3E8] text-[#2F4420] flex items-center gap-1">
                          <Sparkles className="w-2.5 h-2.5 text-[#445533]" />
                          <span>Agent Follow-up</span>
                        </span>
                      )}

                      <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-md flex items-center gap-1 ${badge.bg} ${badge.text}`}>
                        {statusIcons[task.status]}
                        <span>{badge.label}</span>
                      </span>
                    </div>

                    <button
                      type="button"
                      onClick={() => setSelectedTask(task)}
                      className="text-left text-xs sm:text-sm font-bold text-[#1C2618] mt-1 hover:text-[#445533] hover:underline block"
                    >
                      {task.title}
                    </button>
                  </div>

                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => setSelectedTask(task)}
                      className="px-2 py-1 text-[10px] font-semibold rounded-lg bg-[#F1F5EE] text-[#3B4C2E] hover:bg-[#E2EAD9]"
                    >
                      Details
                    </button>

                    {confirmDeleteId === task.id ? (
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => {
                            onDeleteTask(task.id);
                            setConfirmDeleteId(null);
                            if (selectedTask?.id === task.id) setSelectedTask(null);
                          }}
                          className="px-2 py-0.5 rounded bg-[#9A2222] text-white text-[10px] font-bold"
                        >
                          Delete
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(null)}
                          className="px-1.5 py-0.5 rounded bg-[#EEF3EA] text-[#344525] text-[10px]"
                        >
                          No
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(task.id)}
                        className="p-1 text-[#839578] hover:text-[#9A2D2D] rounded-lg"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>

                {task.description && (
                  <p className="text-xs text-[#526444] bg-[#FAFBF9] p-2 rounded-lg border border-[#E3EBE0]">
                    {task.description}
                  </p>
                )}

                {/* Dependencies warning */}
                {isBlockedByDeps && (
                  <div className="p-2 rounded-lg bg-[#FFF8EE] border border-[#EADBBD] text-[11px] text-[#8A4F13] flex items-center gap-1.5">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                    <span>
                      Waiting on dependencies: {unresolvedDeps.map(d => d?.title).join(', ')}
                    </span>
                  </div>
                )}

                {/* Verification result if verified */}
                {task.verificationNotes && (
                  <div className="p-2 rounded-lg bg-[#EAF3E4] border border-[#C5DDBB] text-[11px] text-[#244C16] flex items-center gap-1.5">
                    <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                    <span>{task.verificationNotes}</span>
                  </div>
                )}

                {/* Bottom action row */}
                <div className="flex items-center justify-between pt-2 border-t border-[#E8EFE3]">
                  <div className="flex items-center gap-2">
                    <span className="text-[10px] text-[#6E8060] font-medium">Status:</span>
                    <select
                      value={task.status}
                      onChange={e => handleStatusChange(task.id, e.target.value as TaskStatus)}
                      className="text-xs px-2 py-0.5 rounded-lg bg-[#FAFBF9] border border-[#CCD8C4] text-[#2C3822] font-semibold"
                    >
                      <option value="pending">Pending</option>
                      <option value="in_progress">In Progress</option>
                      <option value="blocked">Blocked</option>
                      <option value="completed">Completed</option>
                      <option value="verified">Verified</option>
                    </select>

                    {task.dueDate && (
                      <span className="text-[10px] text-[#6F8261] flex items-center gap-1">
                        <Calendar className="w-3 h-3 text-[#526644]" />
                        <span>{task.dueDate}</span>
                      </span>
                    )}
                  </div>

                  {/* Run Verification Button */}
                  {task.status !== 'verified' && (
                    <button
                      type="button"
                      onClick={() => onVerifyTask(task.id)}
                      className="flex items-center gap-1 px-2.5 py-1 rounded-xl bg-[#445533] hover:bg-[#344226] text-white text-[11px] font-bold shadow-2xs transition-colors"
                    >
                      <ShieldCheck className="w-3 h-3 text-[#E2EBD8]" />
                      <span>Verify Fix</span>
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
