import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
import type { WorkspaceApplyResult } from '../types.ts';
import { logStructured } from './logger.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROJECT_ROOT = path.resolve(__dirname, '../..');
export const SANDBOX_BASE_DIR = path.resolve(PROJECT_ROOT, 'data/sandboxes');

export interface ResponseSafetyCheck {
  validProposedChange: boolean;
  withinAuthorizedScope: boolean;
  scopeViolations: string[];
  secretExposureDetected: boolean;
  secretFindings: string[];
}

const FORBIDDEN_PATHS = [
  '.env',
  '.env.local',
  '.env.production',
  'data/auth-config.json',
  'package-lock.json',
  'bun.lock',
];

const DANGEROUS_COMMAND_PATTERNS: Array<{ pattern: RegExp; reason: string }> = [
  { pattern: /\brm\s+-rf\s+[\/~]/i, reason: 'Destructive shell command pattern (rm -rf) detected.' },
  { pattern: /\bcurl\b[^\n]*\|\s*(?:sh|bash)\b/i, reason: 'Arbitrary remote script pipe-to-shell pattern detected.' },
  { pattern: /\bchild_process\.(?:exec|execSync)\s*\(/i, reason: 'Unsafe shell execution call (child_process.exec) detected.' },
  { pattern: /\bnew\s+Function\s*\(/i, reason: 'Dynamic code evaluation pattern (new Function) detected.' },
];

const SECRET_EXPOSURE_PATTERNS: Array<{ pattern: RegExp; label: string }> = [
  { pattern: /AIza[0-9A-Za-z\-_]{25,}/g, label: 'Google API key pattern (AIza...)' },
  { pattern: /sk-[0-9A-Za-z]{24,}/g, label: 'Secret API key pattern (sk-...)' },
  { pattern: /ghp_[0-9A-Za-z]{24,}/g, label: 'GitHub personal access token pattern (ghp_...)' },
  { pattern: /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/g, label: 'Private cryptographic key block' },
];

export function validateAiResponseSafety(responseText: string, filesChanged: string[]): ResponseSafetyCheck {
  const scopeViolations: string[] = [];
  const secretFindings: string[] = [];

  const hasDiffOrCode =
    /```[\s\S]*?```/.test(responseText) ||
    /^@@\s+-\d+(?:,\d+)?\s+\+\d+(?:,\d+)?\s+@@/m.test(responseText);

  const validProposedChange = hasDiffOrCode && filesChanged.length > 0;

  for (const file of filesChanged) {
    const normalized = file.replace(/\\/g, '/').trim();
    if (
      normalized.startsWith('/') ||
      normalized.includes('..') ||
      path.isAbsolute(normalized)
    ) {
      scopeViolations.push(`Out-of-scope or traversal file path: ${file}`);
    }
    const lower = normalized.toLowerCase();
    if (FORBIDDEN_PATHS.some(f => lower === f || lower.endsWith(`/${f}`))) {
      scopeViolations.push(`Protected credential/lockfile path targeted: ${file}`);
    }
  }

  for (const rule of DANGEROUS_COMMAND_PATTERNS) {
    if (rule.pattern.test(responseText)) {
      scopeViolations.push(rule.reason);
    }
  }

  for (const sec of SECRET_EXPOSURE_PATTERNS) {
    if (sec.pattern.test(responseText)) {
      secretFindings.push(`Exposed ${sec.label} found in AI response.`);
    }
  }

  return {
    validProposedChange,
    withinAuthorizedScope: scopeViolations.length === 0,
    scopeViolations,
    secretExposureDetected: secretFindings.length > 0,
    secretFindings,
  };
}

interface ParsedUnifiedFileDiff {
  filePath: string;
  hunks: Array<{
    oldStart: number;
    oldCount: number;
    lines: string[];
  }>;
}

function parseUnifiedDiffs(responseText: string): ParsedUnifiedFileDiff[] {
  const diffs: ParsedUnifiedFileDiff[] = [];
  const lines = responseText.replace(/\r\n/g, '\n').split('\n');

  let currentFile: ParsedUnifiedFileDiff | null = null;
  let currentHunk: { oldStart: number; oldCount: number; lines: string[] } | null = null;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    if (line.startsWith('+++ ')) {
      const rawPath = line.slice(4).trim().replace(/^b\//, '');
      if (rawPath && rawPath !== '/dev/null') {
        currentFile = { filePath: rawPath, hunks: [] };
        diffs.push(currentFile);
        currentHunk = null;
      }
      continue;
    }

    const hunkMatch = line.match(/^@@\s+-(\d+)(?:,(\d+))?\s+\+(\d+)(?:,(\d+))?\s+@@/);
    if (hunkMatch && currentFile) {
      currentHunk = {
        oldStart: Number(hunkMatch[1]),
        oldCount: hunkMatch[2] ? Number(hunkMatch[2]) : 1,
        lines: [],
      };
      currentFile.hunks.push(currentHunk);
      continue;
    }

    if (currentHunk) {
      if (line.startsWith('```') || line.startsWith('--- ')) {
        currentHunk = null;
        continue;
      }
      if (line.startsWith(' ') || line.startsWith('+') || line.startsWith('-')) {
        currentHunk.lines.push(line);
      } else {
        currentHunk = null;
      }
    }
  }

  return diffs.filter(d => d.hunks.length > 0);
}

function applyHunksToText(original: string, hunks: ParsedUnifiedFileDiff['hunks']): { success: boolean; updated: string } {
  const srcLines = original.replace(/\r\n/g, '\n').split('\n');
  let offset = 0;

  for (const hunk of hunks) {
    const startIdx = Math.max(0, hunk.oldStart - 1 + offset);
    const removeCount = hunk.lines.filter(l => l.startsWith(' ') || l.startsWith('-')).length;
    const replacementLines = hunk.lines
      .filter(l => l.startsWith(' ') || l.startsWith('+'))
      .map(l => l.slice(1));

    // Verify context lines match cleanly around target region
    const expectedOld = hunk.lines
      .filter(l => l.startsWith(' ') || l.startsWith('-'))
      .map(l => l.slice(1));

    const actualSlice = srcLines.slice(startIdx, startIdx + expectedOld.length);
    const exactMatch =
      actualSlice.length === expectedOld.length &&
      expectedOld.every((exp, idx) => actualSlice[idx] === exp);

    if (!exactMatch) {
      // Search nearby lines in case of minor line shift
      let foundAt = -1;
      for (let probe = 0; probe <= srcLines.length - expectedOld.length; probe++) {
        if (expectedOld.every((exp, idx) => srcLines[probe + idx] === exp)) {
          foundAt = probe;
          break;
        }
      }
      if (foundAt === -1) {
        return { success: false, updated: original };
      }
      srcLines.splice(foundAt, removeCount, ...replacementLines);
      offset += replacementLines.length - removeCount;
    } else {
      srcLines.splice(startIdx, removeCount, ...replacementLines);
      offset += replacementLines.length - removeCount;
    }
  }

  return { success: true, updated: srcLines.join('\n') };
}

export function applyApprovedPatchToSandbox(
  sessionId: string,
  responseText: string,
  filesChanged: string[],
  options: {
    sourceRootDir?: string;
    sandboxTargetDir?: string; // Optional isolated directory (must still live strictly under PROJECT_ROOT/data/sandboxes)
  } = {}
): WorkspaceApplyResult {
  const safeSess = sessionId.replace(/[^a-zA-Z0-9_-]/g, '_');
  const patchId = `patch-${crypto.randomBytes(3).toString('hex')}`;

  const sandboxDir = options.sandboxTargetDir
    ? path.resolve(options.sandboxTargetDir)
    : path.resolve(SANDBOX_BASE_DIR, safeSess);

  if (!sandboxDir.startsWith(SANDBOX_BASE_DIR + path.sep) && sandboxDir !== SANDBOX_BASE_DIR) {
    return {
      applied: false,
      workspacePath: sandboxDir,
      branchOrPatchId: patchId,
      filesWritten: [],
      summary: 'Sandbox path rejected by workspace confinement policy.',
      requiresManualSync: true,
    };
  }

  const safety = validateAiResponseSafety(responseText, filesChanged);
  if (!safety.withinAuthorizedScope || safety.secretExposureDetected) {
    return {
      applied: false,
      workspacePath: sandboxDir,
      branchOrPatchId: patchId,
      filesWritten: [],
      summary: `Blocked patch application: ${[...safety.scopeViolations, ...safety.secretFindings].join(' ')}`,
      requiresManualSync: true,
    };
  }

  if (!fs.existsSync(sandboxDir)) {
    fs.mkdirSync(sandboxDir, { recursive: true });
  }

  const sourceRoot = options.sourceRootDir ? path.resolve(options.sourceRootDir) : PROJECT_ROOT;
  const parsedDiffs = parseUnifiedDiffs(responseText);
  const filesWritten: string[] = [];

  for (const diff of parsedDiffs) {
    const cleanRel = diff.filePath.replace(/\\/g, '/').replace(/^\/+/, '');
    if (cleanRel.includes('..')) continue;

    const srcFile = path.resolve(sourceRoot, cleanRel);
    const destFile = path.resolve(sandboxDir, cleanRel);

    if (!destFile.startsWith(sandboxDir + path.sep)) continue;
    if (!srcFile.startsWith(sourceRoot + path.sep)) continue;

    let originalText = '';
    if (fs.existsSync(destFile)) {
      originalText = fs.readFileSync(destFile, 'utf-8');
    } else if (fs.existsSync(srcFile)) {
      originalText = fs.readFileSync(srcFile, 'utf-8');
    } else {
      continue;
    }

    const result = applyHunksToText(originalText, diff.hunks);
    if (result.success) {
      const destParent = path.dirname(destFile);
      if (!fs.existsSync(destParent)) {
        fs.mkdirSync(destParent, { recursive: true });
      }
      fs.writeFileSync(destFile, result.updated, 'utf-8');
      filesWritten.push(cleanRel);
    }
  }

  // Always save patch artifact & metadata inside sandbox for reviewable audit trail
  const patchArtifactPath = path.resolve(sandboxDir, `${patchId}.patch.md`);
  if (patchArtifactPath.startsWith(sandboxDir + path.sep)) {
    fs.writeFileSync(patchArtifactPath, responseText, 'utf-8');
  }

  logStructured('info', 'workspacePatcher', 'sandbox_patch_processed', {
    sessionId: safeSess,
    patchId,
    filesWrittenCount: filesWritten.length,
    sandboxDir,
  });

  if (filesWritten.length > 0) {
    return {
      applied: true,
      workspacePath: sandboxDir,
      branchOrPatchId: patchId,
      filesWritten,
      summary: `Applied validated diff(s) to ${filesWritten.length} file(s) inside isolated sandbox "${path.relative(PROJECT_ROOT, sandboxDir)}" (never mutating live production files directly).`,
      requiresManualSync: true,
    };
  }

  return {
    applied: false,
    workspacePath: sandboxDir,
    branchOrPatchId: patchId,
    filesWritten: [],
    summary: `Saved patch artifact "${patchId}.patch.md" in isolated sandbox; target source files not present locally or remote target requires AI Studio Build workspace sync.`,
    requiresManualSync: true,
  };
}
