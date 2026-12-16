import React, { useState } from 'react';
import { Project, InvestigationReport } from '../types';
import { 
  FolderGit2, 
  Plus, 
  ExternalLink, 
  CheckCircle2, 
  Edit3, 
  Trash2, 
  Code, 
  ShieldCheck, 
  FileTerminal,
  AlertCircle 
} from 'lucide-react';

interface ProjectManagerProps {
  projects: Project[];
  activeProjectId: string;
  reports: InvestigationReport[];
  onSelectProject: (id: string) => void;
  onAddProject: (project: Omit<Project, 'id' | 'createdAt' | 'updatedAt'>) => void;
  onUpdateProject: (id: string, updates: Partial<Omit<Project, 'id' | 'createdAt'>>) => void;
  onDeleteProject: (id: string) => void;
}

export const ProjectManager: React.FC<ProjectManagerProps> = ({
  projects,
  activeProjectId,
  reports,
  onSelectProject,
  onAddProject,
  onUpdateProject,
  onDeleteProject,
}) => {
  const [isAdding, setIsAdding] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);

  // Form states
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [repoUrl, setRepoUrl] = useState('');
  const [targetStack, setTargetStack] = useState('Vite + React + Express');
  const [environmentNotes, setEnvironmentNotes] = useState('');
  const [formError, setFormError] = useState('');

  const resetForm = () => {
    setName('');
    setDescription('');
    setRepoUrl('');
    setTargetStack('Vite + React + Express');
    setEnvironmentNotes('');
    setFormError('');
    setIsAdding(false);
    setEditingId(null);
  };

  const handleStartEdit = (project: Project) => {
    setEditingId(project.id);
    setName(project.name);
    setDescription(project.description);
    setRepoUrl(project.repoUrl);
    setTargetStack(project.targetStack || 'Vite + React + Express');
    setEnvironmentNotes(project.environmentNotes || '');
    setIsAdding(true);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setFormError('Project name is required.');
      return;
    }

    if (editingId) {
      onUpdateProject(editingId, {
        name: name.trim(),
        description: description.trim(),
        repoUrl: repoUrl.trim(),
        targetStack: targetStack.trim(),
        environmentNotes: environmentNotes.trim(),
      });
    } else {
      onAddProject({
        name: name.trim(),
        description: description.trim(),
        repoUrl: repoUrl.trim(),
        targetStack: targetStack.trim(),
        environmentNotes: environmentNotes.trim(),
      });
    }

    resetForm();
  };

  return (
    <div className="space-y-4">
      {/* Header & New Project Button */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white/80 backdrop-blur-md p-4 rounded-2xl border border-[#DDE5D6] shadow-2xs">
        <div>
          <h2 className="text-base font-bold text-[#1C2618] flex items-center gap-2">
            <FolderGit2 className="w-5 h-5 text-[#445533]" />
            <span>Project Management</span>
          </h2>
          <p className="text-xs text-[#5D6F50] mt-0.5">
            Maintain strict separation between your Google AI Studio codebases.
          </p>
        </div>

        {!isAdding && (
          <button
            onClick={() => {
              resetForm();
              setIsAdding(true);
            }}
            className="flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-[#445533] hover:bg-[#364429] text-white text-xs font-semibold shadow-sm transition-all"
          >
            <Plus className="w-4 h-4" />
            <span>Add New Project</span>
          </button>
        )}
      </div>

      {/* Add / Edit Form Modal or Card */}
      {isAdding && (
        <form
          onSubmit={handleSubmit}
          className="bg-white/95 backdrop-blur-md p-5 rounded-2xl border border-[#D2DEC9] shadow-sm space-y-3.5 animate-fadeIn"
        >
          <div className="flex items-center justify-between border-b border-[#E3EBDC] pb-2.5">
            <h3 className="text-sm font-bold text-[#202A1A]">
              {editingId ? 'Edit Project Profile' : 'Register New AI Studio Project'}
            </h3>
            <button
              type="button"
              onClick={resetForm}
              className="text-xs text-[#6B7E5E] hover:text-[#25321E]"
            >
              Cancel
            </button>
          </div>

          {formError && (
            <div className="flex items-center gap-2 p-2.5 rounded-lg bg-[#FBEBEB] text-[#932525] text-xs">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{formError}</span>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-[#2C3824] mb-1">
                Project Name *
              </label>
              <input
                type="text"
                required
                value={name}
                onChange={e => setName(e.target.value)}
                placeholder="e.g. WinterShield"
                className="w-full px-3 py-2 text-xs rounded-xl bg-white border border-[#CCD7C4] focus:outline-hidden focus:ring-2 focus:ring-[#526B3D] text-[#1D2619]"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#2C3824] mb-1">
                Repository URL
              </label>
              <input
                type="url"
                value={repoUrl}
                onChange={e => setRepoUrl(e.target.value)}
                placeholder="https://github.com/org/repo"
                className="w-full px-3 py-2 text-xs rounded-xl bg-white border border-[#CCD7C4] focus:outline-hidden focus:ring-2 focus:ring-[#526B3D] text-[#1D2619]"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-[#2C3824] mb-1">
              Project Purpose & Architecture
            </label>
            <input
              type="text"
              value={description}
              onChange={e => setDescription(e.target.value)}
              placeholder="e.g. Real-time endpoint security monitor with Firestore telemetry"
              className="w-full px-3 py-2 text-xs rounded-xl bg-white border border-[#CCD7C4] focus:outline-hidden focus:ring-2 focus:ring-[#526B3D] text-[#1D2619]"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-[#2C3824] mb-1">
                Target Framework / Stack
              </label>
              <select
                value={targetStack}
                onChange={e => setTargetStack(e.target.value)}
                className="w-full px-3 py-2 text-xs rounded-xl bg-white border border-[#CCD7C4] focus:outline-hidden focus:ring-2 focus:ring-[#526B3D] text-[#1D2619]"
              >
                <option value="Vite + React + Express">Vite + React + Express (Node)</option>
                <option value="React SPA + Firestore">React SPA + Firestore / Firebase</option>
                <option value="Next.js Fullstack">Next.js App Router</option>
                <option value="Node API + Cloud Run">Node.js API + Cloud Run</option>
                <option value="Custom Architecture">Custom Architecture</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#2C3824] mb-1">
                Deployment / Boundary Notes
              </label>
              <input
                type="text"
                value={environmentNotes}
                onChange={e => setEnvironmentNotes(e.target.value)}
                placeholder="e.g. Requires PORT 3000, no external DB access"
                className="w-full px-3 py-2 text-xs rounded-xl bg-white border border-[#CCD7C4] focus:outline-hidden focus:ring-2 focus:ring-[#526B3D] text-[#1D2619]"
              />
            </div>
          </div>

          <div className="flex items-center justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={resetForm}
              className="px-3.5 py-1.5 rounded-xl border border-[#CCD7C4] text-xs font-medium text-[#46573C] hover:bg-[#F2F6EF]"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="px-4 py-1.5 rounded-xl bg-[#445533] hover:bg-[#344226] text-white text-xs font-semibold shadow-xs"
            >
              {editingId ? 'Update Project' : 'Create Project'}
            </button>
          </div>
        </form>
      )}

      {/* Projects Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
        {projects.map(project => {
          const isActive = project.id === activeProjectId;
          const projectReports = reports.filter(r => r.projectId === project.id);
          const openCount = projectReports.filter(r => r.status !== 'fixed' && r.status !== 'rejected').length;
          const fixedCount = projectReports.filter(r => r.status === 'fixed').length;

          return (
            <div
              key={project.id}
              className={`p-4 rounded-2xl border transition-all ${
                isActive
                  ? 'bg-[#F2F6EF]/90 border-[#8FA87B] shadow-sm ring-1 ring-[#8FA87B]/40'
                  : 'bg-white/80 border-[#DDE5D6] hover:border-[#CAD7C2]'
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="flex items-center gap-2">
                    <h3 className="font-bold text-sm text-[#1B2417]">{project.name}</h3>
                    {isActive && (
                      <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full bg-[#445533] text-white">
                        <CheckCircle2 className="w-3 h-3" />
                        Active
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-[#526346] mt-1 line-clamp-2">
                    {project.description || 'No description provided.'}
                  </p>
                </div>

                <div className="flex items-center gap-1 shrink-0">
                  <button
                    onClick={() => handleStartEdit(project)}
                    title="Edit project"
                    className="p-1.5 text-[#5C6E50] hover:text-[#212C1B] hover:bg-white rounded-lg transition-colors"
                  >
                    <Edit3 className="w-3.5 h-3.5" />
                  </button>
                  {projects.length > 1 && (
                    <button
                      onClick={() => {
                        if (confirm(`Delete project "${project.name}" and all its reports?`)) {
                          onDeleteProject(project.id);
                        }
                      }}
                      title="Delete project"
                      className="p-1.5 text-[#88977E] hover:text-[#9A2D2D] hover:bg-white rounded-lg transition-colors"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>

              {/* Repo & Stack Chips */}
              <div className="flex flex-wrap items-center gap-1.5 mt-3 pt-2.5 border-t border-[#DFE7D9]">
                {project.targetStack && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-white border border-[#D3DDCF] text-[11px] font-medium text-[#3E4F30]">
                    <Code className="w-3 h-3 text-[#5A6D4B]" />
                    {project.targetStack}
                  </span>
                )}

                {project.repoUrl && (
                  <a
                    href={project.repoUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-white border border-[#D3DDCF] text-[11px] font-medium text-[#3E4F30] hover:text-[#1F2718]"
                  >
                    <span>Repo</span>
                    <ExternalLink className="w-3 h-3 text-[#5A6D4B]" />
                  </a>
                )}

                <span className="text-[11px] text-[#6E8062] ml-auto">
                  <strong className="text-[#2B3722]">{openCount}</strong> open · <strong className="text-[#2B3722]">{fixedCount}</strong> fixed
                </span>
              </div>

              {/* Select Project Button */}
              {!isActive && (
                <button
                  onClick={() => onSelectProject(project.id)}
                  className="w-full mt-3 py-1.5 rounded-xl border border-[#CAD7C2] bg-white hover:bg-[#EEF3EA] text-xs font-semibold text-[#3C4E2E] transition-colors"
                >
                  Switch to this Project
                </button>
              )}
            </div>
          );
        })}
      </div>

      {/* Security & Boundary Notice */}
      <div className="bg-[#FAFBF9] p-3.5 rounded-xl border border-[#E2E9DC] text-xs text-[#526346] flex items-start gap-2.5">
        <ShieldCheck className="w-4 h-4 text-[#445533] shrink-0 mt-0.5" />
        <div>
          <strong className="text-[#27331F]">Project Separation & Zero Production Access:</strong> StudioFix AI stores data locally and never connects to production databases, exposes Gemini keys, or executes code without human review.
        </div>
      </div>
    </div>
  );
};
