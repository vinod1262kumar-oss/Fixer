import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
import { chromium, type Browser, type BrowserContext } from 'playwright';
import type { ScanFinding, WebsiteScanSummary } from '../types.ts';
import { logStructured } from './logger.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROJECT_ROOT = path.resolve(__dirname, '../..');
export const EVIDENCE_DIR = path.resolve(PROJECT_ROOT, 'data/evidence');

export interface BrowserInspectionOptions {
  scanId: string;
  targetUrl: string;
  validateSubrequestUrl: (rawUrl: string) => Promise<{ valid: boolean; error?: string }>;
  timeoutMs?: number;
  captureScreenshots?: boolean;
  signal?: AbortSignal;
}

export interface BrowserInspectionOutput {
  engine: 'playwright-chromium';
  summary: WebsiteScanSummary;
  findings: ScanFinding[];
  rawLogs: string[];
  desktopScreenshotUrl?: string;
  mobileScreenshotUrl?: string;
}

let sharedBrowser: Browser | null = null;
let browserLaunching: Promise<Browser> | null = null;
let idleTimer: NodeJS.Timeout | null = null;

// Bounded concurrency queue (max 1 active Playwright inspection context at a time)
let activeSlot: Promise<void> = Promise.resolve();

async function withInspectionSlot<T>(fn: () => Promise<T>): Promise<T> {
  const prev = activeSlot;
  let release!: () => void;
  activeSlot = new Promise<void>(resolve => {
    release = resolve;
  });
  await prev;
  try {
    return await fn();
  } finally {
    release();
  }
}

function scheduleBrowserIdleShutdown(): void {
  if (idleTimer) clearTimeout(idleTimer);
  idleTimer = setTimeout(async () => {
    if (sharedBrowser) {
      try {
        await sharedBrowser.close();
      } catch {
        // ignore close errors
      }
      sharedBrowser = null;
      logStructured('info', 'browserInspector', 'browser_idle_closed');
    }
  }, 120_000);
  if (typeof idleTimer.unref === 'function') {
    idleTimer.unref();
  }
}

async function getSharedBrowser(): Promise<Browser> {
  if (sharedBrowser && sharedBrowser.isConnected()) {
    scheduleBrowserIdleShutdown();
    return sharedBrowser;
  }
  if (browserLaunching) {
    return browserLaunching;
  }

  browserLaunching = chromium
    .launch({
      headless: true,
      args: [
        '--no-sandbox',
        '--disable-setuid-sandbox',
        '--disable-dev-shm-usage',
        '--disable-gpu',
      ],
    })
    .then(browser => {
      sharedBrowser = browser;
      browserLaunching = null;
      scheduleBrowserIdleShutdown();
      logStructured('info', 'browserInspector', 'browser_launched');
      return browser;
    })
    .catch(err => {
      browserLaunching = null;
      throw err;
    });

  return browserLaunching;
}

export async function closeSharedBrowser(): Promise<void> {
  if (idleTimer) clearTimeout(idleTimer);
  if (sharedBrowser) {
    try {
      await sharedBrowser.close();
    } catch {
      // ignore
    }
    sharedBrowser = null;
  }
}

export async function isPlaywrightAvailable(): Promise<boolean> {
  try {
    const exePath = chromium.executablePath();
    return Boolean(exePath && fs.existsSync(exePath));
  } catch {
    return false;
  }
}

export function resolveSafeEvidenceFile(scanId: string, filename: string): string | null {
  if (!/^[a-zA-Z0-9_-]{4,64}$/.test(scanId)) return null;
  if (!/^[a-zA-Z0-9_.-]{1,64}\.png$/.test(filename)) return null;
  const resolved = path.resolve(EVIDENCE_DIR, scanId, filename);
  if (!resolved.startsWith(EVIDENCE_DIR + path.sep)) {
    return null;
  }
  return resolved;
}

function makeIssueId(prefix: string, seed: string): string {
  const hash = crypto.createHash('sha1').update(`${prefix}:${seed}`).digest('hex').slice(0, 8);
  return `${prefix}-${hash}`;
}

export async function runPlaywrightInspection(opts: BrowserInspectionOptions): Promise<BrowserInspectionOutput> {
  return withInspectionSlot(async () => {
    const {
      scanId,
      targetUrl,
      validateSubrequestUrl,
      timeoutMs = 15000,
      captureScreenshots = true,
      signal,
    } = opts;

    if (signal?.aborted) {
      throw new Error('Inspection aborted before browser launch.');
    }

    const browser = await getSharedBrowser();
    const findings: ScanFinding[] = [];
    const rawLogs: string[] = [];

    let desktopScreenshotUrl: string | undefined;
    let mobileScreenshotUrl: string | undefined;

    if (captureScreenshots) {
      const scanDir = path.resolve(EVIDENCE_DIR, scanId);
      if (scanDir.startsWith(EVIDENCE_DIR + path.sep) && !fs.existsSync(scanDir)) {
        fs.mkdirSync(scanDir, { recursive: true });
      }
    }

    let desktopContext: BrowserContext | null = null;
    let mobileContext: BrowserContext | null = null;

    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    const failedNetworkRequests: Array<{ url: string; reason: string }> = [];
    const httpErrorResources: Array<{ url: string; status: number; type: string }> = [];

    try {
      desktopContext = await browser.newContext({
        viewport: { width: 1280, height: 800 },
        userAgent: 'StudioFix-BrowserInspector/2.0 (Playwright Chromium; Read-Only QA)',
        ignoreHTTPSErrors: false,
      });

      // SSRF guard on ALL browser-initiated requests (scripts, images, XHR, redirects)
      await desktopContext.route('**/*', async route => {
        const reqUrl = route.request().url();
        if (reqUrl.startsWith('data:') || reqUrl.startsWith('blob:') || reqUrl === 'about:blank') {
          await route.continue();
          return;
        }
        const check = await validateSubrequestUrl(reqUrl);
        if (!check.valid) {
          rawLogs.push(`[SSRF-BLOCKED] Prevented subrequest to ${reqUrl}: ${check.error || 'Restricted destination'}`);
          await route.abort('blockedbyclient');
          return;
        }
        await route.continue();
      });

      const page = await desktopContext.newPage();
      page.setDefaultTimeout(timeoutMs);

      page.on('console', msg => {
        if (msg.type() === 'error') {
          const text = msg.text().slice(0, 400);
          consoleErrors.push(text);
          rawLogs.push(`[CONSOLE_ERROR] ${text}`);
        }
      });

      page.on('pageerror', err => {
        const text = `${err.name}: ${err.message}`.slice(0, 400);
        pageErrors.push(text);
        rawLogs.push(`[PAGE_ERROR] ${text}`);
      });

      page.on('requestfailed', req => {
        const failureText = req.failure()?.errorText || 'Request failed';
        if (failureText === 'net::ERR_BLOCKED_BY_CLIENT' && rawLogs.some(l => l.includes(req.url()))) {
          return;
        }
        failedNetworkRequests.push({ url: req.url(), reason: failureText });
        rawLogs.push(`[NETWORK_FAILED] ${req.resourceType().toUpperCase()} ${req.url()} (${failureText})`);
      });

      page.on('response', res => {
        const status = res.status();
        const type = res.request().resourceType();
        if (status >= 400 && type !== 'document') {
          httpErrorResources.push({ url: res.url(), status, type });
          rawLogs.push(`[HTTP_${status}] ${type.toUpperCase()} ${res.url()}`);
        }
      });

      const startTime = Date.now();
      const mainResponse = await page.goto(targetUrl, {
        waitUntil: 'domcontentloaded',
        timeout: timeoutMs,
      });

      if (!mainResponse) {
        throw new Error(`Browser failed to receive an HTTP response from ${targetUrl}`);
      }

      // Allow short client-side JS / image / async network hydration window
      await page.waitForLoadState('networkidle', { timeout: 3000 }).catch(() => {});
      await page.waitForTimeout(350);

      if (signal?.aborted) {
        throw new Error('Inspection aborted by user or timeout.');
      }

      const responseTimeMs = Date.now() - startTime;
      const finalUrl = page.url() || targetUrl;
      const statusCode = mainResponse.status();
      const statusText = mainResponse.statusText() || String(statusCode);
      const headers = await mainResponse.allHeaders();
      const contentType = headers['content-type'] || '';

      // Capture desktop screenshot first
      if (captureScreenshots) {
        const desktopPath = resolveSafeEvidenceFile(scanId, 'desktop.png');
        if (desktopPath) {
          await page.screenshot({ path: desktopPath, fullPage: false, timeout: 5000 }).catch(() => {});
          if (fs.existsSync(desktopPath)) {
            desktopScreenshotUrl = `/api/evidence/${scanId}/desktop.png`;
          }
        }
      }

      // 1. Main document HTTP error check
      if (statusCode >= 400) {
        findings.push({
          id: makeIssueId('http', `${finalUrl}:${statusCode}`),
          category: 'http',
          severity: statusCode >= 500 ? 'critical' : 'high',
          title: `HTTP ${statusCode} ${statusText} Returned`,
          description: `Main document navigation returned HTTP ${statusCode}.`,
          affectedUrl: finalUrl,
          evidence: `Browser navigated to ${finalUrl} and received HTTP ${statusCode} (${statusText}).`,
          reproductionSteps: [`Open ${targetUrl} in Chromium desktop viewport (1280x800).`, 'Observe document response status code.'],
          screenshotRef: desktopScreenshotUrl,
          likelyCause: statusCode === 404 ? 'Route does not exist on server.' : 'Server or access control failure.',
          confidence: 'confirmed',
          suggestedFix: 'Verify web server routing, backend error handlers, and access configuration.',
        });
      }

      // 2. Security headers audit
      const csp = headers['content-security-policy'];
      const hsts = headers['strict-transport-security'];
      const xcto = headers['x-content-type-options'];
      const xfo = headers['x-frame-options'];
      const referrer = headers['referrer-policy'];

      const secSpecs = [
        {
          key: 'strict-transport-security',
          name: 'Strict-Transport-Security (HSTS)',
          present: Boolean(hsts),
          value: hsts,
          severity: 'medium' as const,
          fix: 'Add header: Strict-Transport-Security: max-age=31536000; includeSubDomains',
        },
        {
          key: 'content-security-policy',
          name: 'Content-Security-Policy (CSP)',
          present: Boolean(csp),
          value: csp,
          severity: 'high' as const,
          fix: "Configure Content-Security-Policy: default-src 'self';",
        },
        {
          key: 'x-content-type-options',
          name: 'X-Content-Type-Options',
          present: Boolean(xcto),
          value: xcto,
          severity: 'low' as const,
          fix: 'Add header: X-Content-Type-Options: nosniff',
        },
        {
          key: 'x-frame-options',
          name: 'X-Frame-Options',
          present: Boolean(xfo || (csp && csp.includes('frame-ancestors'))),
          value: xfo,
          severity: 'medium' as const,
          fix: 'Add header: X-Frame-Options: SAMEORIGIN or CSP frame-ancestors',
        },
        {
          key: 'referrer-policy',
          name: 'Referrer-Policy',
          present: Boolean(referrer),
          value: referrer,
          severity: 'low' as const,
          fix: 'Add header: Referrer-Policy: strict-origin-when-cross-origin',
        },
      ];

      let secPassed = 0;
      const secHeaderMap: Record<string, { present: boolean; value?: string }> = {};
      for (const spec of secSpecs) {
        secHeaderMap[spec.name] = { present: spec.present, value: spec.value };
        if (spec.present) {
          secPassed++;
        } else {
          findings.push({
            id: makeIssueId('sec', `${finalUrl}:${spec.key}`),
            category: 'security',
            severity: spec.severity,
            title: `Missing ${spec.name} Header`,
            description: `HTTP response lacked the ${spec.key} security header.`,
            affectedUrl: finalUrl,
            evidence: `Response header "${spec.key}" was absent on ${finalUrl}.`,
            reproductionSteps: [`Navigate to ${targetUrl} and inspect response headers.`],
            likelyCause: 'Server/reverse-proxy response middleware does not inject modern browser security headers.',
            confidence: 'confirmed',
            suggestedFix: spec.fix,
          });
        }
      }

      // 3. JavaScript console & runtime page errors (exclude generic network load messages already tracked via network/image checks)
      const trackedNetworkFail = httpErrorResources.length > 0 || failedNetworkRequests.length > 0;
      const filteredConsoleErrors = consoleErrors.filter(
        msg => !(trackedNetworkFail && msg.startsWith('Failed to load resource:'))
      );
      const uniqueJsErrors = Array.from(new Set([...pageErrors, ...filteredConsoleErrors]));
      for (const jsErr of uniqueJsErrors.slice(0, 6)) {
        findings.push({
          id: makeIssueId('js', `${finalUrl}:${jsErr}`),
          category: 'javascript',
          severity: 'high',
          title: `Runtime JavaScript Error Detected`,
          description: `Uncaught browser exception or console.error logged during page execution.`,
          affectedUrl: finalUrl,
          evidence: jsErr,
          reproductionSteps: [`Open ${targetUrl} in Chromium with DevTools Console open.`, 'Wait for initial script execution.'],
          screenshotRef: desktopScreenshotUrl,
          logRef: `console:${jsErr.slice(0, 120)}`,
          likelyCause: 'Unhandled runtime exception, undefined reference, or failed script initialization in frontend code.',
          confidence: 'confirmed',
          suggestedFix: 'Locate the failing symbol in client bundle/source, add defensive null checks and an error boundary.',
        });
      }

      // 4. Failed network requests & broken subresources
      for (const netFail of failedNetworkRequests.slice(0, 6)) {
        findings.push({
          id: makeIssueId('net', `${finalUrl}:${netFail.url}`),
          category: 'network',
          severity: 'high',
          title: `Failed Network Request (${netFail.reason})`,
          description: `Browser subresource or API request failed to complete.`,
          affectedUrl: netFail.url,
          evidence: `Request to ${netFail.url} failed with "${netFail.reason}" while loading ${finalUrl}.`,
          reproductionSteps: [`Load ${targetUrl} and monitor Network panel.`, `Observe failure for ${netFail.url}.`],
          screenshotRef: desktopScreenshotUrl,
          logRef: `network:${netFail.url}`,
          likelyCause: 'Remote endpoint unavailable, DNS error, CORS block, or broken relative asset path.',
          confidence: 'confirmed',
          suggestedFix: `Fix the asset/API URL "${netFail.url}" or verify backend endpoint availability and CORS headers.`,
        });
      }

      for (const httpRes of httpErrorResources.slice(0, 6)) {
        if (httpRes.type === 'image') continue; // tracked explicitly under broken images
        findings.push({
          id: makeIssueId('net-http', `${finalUrl}:${httpRes.url}:${httpRes.status}`),
          category: 'network',
          severity: httpRes.status >= 500 ? 'critical' : 'high',
          title: `Subresource Returned HTTP ${httpRes.status} (${httpRes.type})`,
          description: `A ${httpRes.type} resource requested by the page failed with HTTP ${httpRes.status}.`,
          affectedUrl: httpRes.url,
          evidence: `${httpRes.type.toUpperCase()} request to ${httpRes.url} responded with HTTP ${httpRes.status}.`,
          reproductionSteps: [`Load ${targetUrl} and observe HTTP ${httpRes.status} on ${httpRes.url}.`],
          screenshotRef: desktopScreenshotUrl,
          likelyCause: 'Missing asset in build output, stale route path, or API endpoint exception.',
          confidence: 'confirmed',
          suggestedFix: `Restore or correct the ${httpRes.type} path for ${httpRes.url}.`,
        });
      }

      // 5. Inspect live rendered DOM (SEO, Accessibility, Images, Forms, Buttons, Overflow, Links)
      const domAudit = await page.evaluate(() => {
        const docTitle = document.title?.trim() || '';
        const metaDescEl = document.querySelector('meta[name="description"]');
        const metaDescription = metaDescEl?.getAttribute('content')?.trim() || '';
        const htmlLang = document.documentElement.getAttribute('lang')?.trim() || '';
        const viewportEl = document.querySelector('meta[name="viewport"]');
        const hasViewport = Boolean(viewportEl?.getAttribute('content'));

        // Images audit
        const imgs = Array.from(document.querySelectorAll('img'));
        let missingAltCount = 0;
        const brokenImages: Array<{ src: string; alt: string }> = [];
        for (const img of imgs) {
          const hasAltAttr = img.hasAttribute('alt');
          if (!hasAltAttr) missingAltCount++;
          const src = img.currentSrc || img.getAttribute('src') || '';
          if (!src || (img.complete && img.naturalWidth === 0)) {
            brokenImages.push({ src: src || '(empty src)', alt: img.getAttribute('alt') || '' });
          }
        }

        // Form controls audit (read-only)
        const formsCount = document.querySelectorAll('form').length;
        const inputs = Array.from(document.querySelectorAll('input, select, textarea'));
        let inputsMissingLabelsCount = 0;
        for (const el of inputs) {
          const tag = el.tagName.toLowerCase();
          const type = (el.getAttribute('type') || 'text').toLowerCase();
          if (tag === 'input' && ['hidden', 'submit', 'button', 'reset'].includes(type)) continue;
          const id = el.getAttribute('id');
          const hasLabelFor = id ? Boolean(document.querySelector(`label[for="${CSS.escape(id)}"]`)) : false;
          const wrappedInLabel = Boolean(el.closest('label'));
          const hasAria = Boolean(el.getAttribute('aria-label') || el.getAttribute('aria-labelledby') || el.getAttribute('title'));
          if (!hasLabelFor && !wrappedInLabel && !hasAria) {
            inputsMissingLabelsCount++;
          }
        }

        // Buttons audit
        const buttons = Array.from(document.querySelectorAll('button, [role="button"]'));
        let buttonsMissingTextCount = 0;
        const safeInteractiveCandidates: Array<{ index: number; text: string }> = [];

        buttons.forEach((btn, idx) => {
          const text = (btn.textContent || '').trim();
          const aria = (btn.getAttribute('aria-label') || btn.getAttribute('aria-labelledby') || btn.getAttribute('title') || '').trim();
          if (!text && !aria) {
            buttonsMissingTextCount++;
          }
          const rect = btn.getBoundingClientRect();
          const isVisible = rect.width > 0 && rect.height > 0;
          const isDisabled = btn.hasAttribute('disabled') || btn.getAttribute('aria-disabled') === 'true';
          const btnType = (btn.getAttribute('type') || '').toLowerCase();
          const labelCombined = `${text} ${aria}`.toLowerCase();
          const looksDestructive = /(delete|remove|drop|submit|pay|checkout|purchase|send|publish|logout|sign out|reset|confirm|transfer|buy)/i.test(labelCombined);
          const insideForm = Boolean(btn.closest('form'));

          if (isVisible && !isDisabled && btnType !== 'submit' && !insideForm && !looksDestructive && safeInteractiveCandidates.length < 2) {
            safeInteractiveCandidates.push({ index: idx, text: text || aria || `button#${idx}` });
          }
        });

        // Desktop overflow check
        const desktopScrollWidth = document.documentElement.scrollWidth;
        const desktopClientWidth = document.documentElement.clientWidth;

        // Same-origin links
        const origin = window.location.origin;
        const links = Array.from(document.querySelectorAll('a[href]'))
          .map(a => a.getAttribute('href') || '')
          .filter(h => h && !h.startsWith('#') && !h.startsWith('javascript:') && !h.startsWith('mailto:') && !h.startsWith('tel:'))
          .map(h => {
            try {
              return new URL(h, window.location.href);
            } catch {
              return null;
            }
          })
          .filter((u): u is URL => Boolean(u && u.origin === origin && u.href !== window.location.href))
          .map(u => u.href);

        return {
          docTitle,
          metaDescription,
          htmlLang,
          hasViewport,
          imagesChecked: imgs.length,
          missingAltCount,
          brokenImages,
          formsCount,
          inputsMissingLabelsCount,
          buttonsMissingTextCount,
          safeInteractiveCandidates,
          desktopScrollWidth,
          desktopClientWidth,
          sameOriginLinks: Array.from(new Set(links)).slice(0, 6),
        };
      });

      // Safe non-destructive interactive button checks (up to 2 UI buttons)
      let interactiveChecksCount = 0;
      for (const candidate of domAudit.safeInteractiveCandidates) {
        interactiveChecksCount++;
        const beforeErrors = pageErrors.length + consoleErrors.length;
        try {
          const locator = page.locator('button, [role="button"]').nth(candidate.index);
          await locator.click({ timeout: 2000, trial: false });
          await page.waitForTimeout(150);
          const afterErrors = pageErrors.length + consoleErrors.length;
          if (afterErrors > beforeErrors) {
            findings.push({
              id: makeIssueId('interactive', `${finalUrl}:${candidate.text}`),
              category: 'interactive',
              severity: 'high',
              title: `Interactive Control "${candidate.text}" Triggered Runtime Error`,
              description: `Clicking non-destructive control "${candidate.text}" produced a runtime console or page error.`,
              affectedUrl: finalUrl,
              evidence: pageErrors[pageErrors.length - 1] || consoleErrors[consoleErrors.length - 1] || 'Console error on click',
              reproductionSteps: [`Load ${targetUrl}`, `Click control "${candidate.text}".`],
              screenshotRef: desktopScreenshotUrl,
              likelyCause: 'Broken click handler or missing null guard inside UI event callback.',
              confidence: 'confirmed',
              suggestedFix: `Inspect onClick handler for "${candidate.text}" and handle edge states cleanly.`,
            });
          }
        } catch {
          // Click intercepted or control detached safely — ignore without claiming a defect unless error occurred
        }
      }

      // Desktop layout overflow check
      let responsiveIssuesCount = 0;
      if (domAudit.desktopScrollWidth > domAudit.desktopClientWidth + 2) {
        responsiveIssuesCount++;
        findings.push({
          id: makeIssueId('resp-desktop', `${finalUrl}:${domAudit.desktopScrollWidth}`),
          category: 'responsive',
          severity: 'medium',
          title: `Desktop Horizontal Overflow Detected (${domAudit.desktopScrollWidth}px > ${domAudit.desktopClientWidth}px)`,
          description: 'Page content overflows the 1280px desktop viewport horizontally.',
          affectedUrl: finalUrl,
          evidence: `documentElement.scrollWidth=${domAudit.desktopScrollWidth}px exceeds clientWidth=${domAudit.desktopClientWidth}px at 1280x800.`,
          reproductionSteps: [`Open ${targetUrl} at 1280x800.`, 'Measure documentElement.scrollWidth vs clientWidth.'],
          screenshotRef: desktopScreenshotUrl,
          likelyCause: 'Fixed-width element, oversized grid/table, or missing overflow-x/max-width styling.',
          confidence: 'confirmed',
          suggestedFix: 'Constrain wide containers with max-w-full / box-border or responsive wrapping.',
        });
      }

      // SEO & Metadata checks
      if (!domAudit.docTitle) {
        findings.push({
          id: makeIssueId('seo-title', finalUrl),
          category: 'seo',
          severity: 'high',
          title: 'Missing or Empty <title> Tag',
          affectedUrl: finalUrl,
          evidence: 'Rendered document.title was empty after browser load.',
          reproductionSteps: [`Inspect document.title on ${targetUrl}.`],
          likelyCause: 'Missing <title> in HTML head or failed client title update.',
          confidence: 'confirmed',
          suggestedFix: 'Add a descriptive <title> tag in <head>.',
        });
      }

      if (!domAudit.metaDescription) {
        findings.push({
          id: makeIssueId('seo-desc', finalUrl),
          category: 'seo',
          severity: 'medium',
          title: 'Missing Meta Description',
          affectedUrl: finalUrl,
          evidence: 'No <meta name="description"> with non-empty content was found.',
          reproductionSteps: [`Inspect document <head> on ${targetUrl}.`],
          likelyCause: 'SEO meta description omitted from head template.',
          confidence: 'confirmed',
          suggestedFix: 'Add <meta name="description" content="..."> inside <head>.',
        });
      }

      if (!domAudit.htmlLang) {
        findings.push({
          id: makeIssueId('a11y-lang', finalUrl),
          category: 'accessibility',
          severity: 'medium',
          title: 'Missing <html> lang Attribute',
          affectedUrl: finalUrl,
          evidence: 'Root <html> element lacks a lang attribute.',
          reproductionSteps: [`Inspect document.documentElement.lang on ${targetUrl}.`],
          likelyCause: 'Root HTML template omits lang="en".',
          confidence: 'confirmed',
          suggestedFix: 'Add lang="en" (or target locale) to <html>.',
        });
      }

      if (!domAudit.hasViewport) {
        findings.push({
          id: makeIssueId('a11y-viewport', finalUrl),
          category: 'accessibility',
          severity: 'high',
          title: 'Missing Mobile Viewport Meta Tag',
          affectedUrl: finalUrl,
          evidence: 'No <meta name="viewport"> tag found in rendered DOM.',
          reproductionSteps: [`Inspect <meta name="viewport"> on ${targetUrl}.`],
          likelyCause: 'Mobile viewport tag omitted from document head.',
          confidence: 'confirmed',
          suggestedFix: 'Add <meta name="viewport" content="width=device-width, initial-scale=1.0">.',
        });
      }

      if (domAudit.inputsMissingLabelsCount > 0) {
        findings.push({
          id: makeIssueId('a11y-inputs', finalUrl),
          category: 'accessibility',
          severity: 'medium',
          title: `${domAudit.inputsMissingLabelsCount} Form Input(s) Missing Accessible Labels`,
          affectedUrl: finalUrl,
          evidence: `${domAudit.inputsMissingLabelsCount} form field(s) lack <label>, aria-label, or title.`,
          reproductionSteps: [`Inspect form inputs on ${targetUrl} for label associations.`],
          likelyCause: 'Input fields rendered without accessible labels.',
          confidence: 'confirmed',
          suggestedFix: 'Associate every form input with a <label for="..."> or aria-label.',
        });
      }

      if (domAudit.buttonsMissingTextCount > 0) {
        findings.push({
          id: makeIssueId('a11y-buttons', finalUrl),
          category: 'accessibility',
          severity: 'medium',
          title: `${domAudit.buttonsMissingTextCount} Button(s) Without Accessible Text`,
          affectedUrl: finalUrl,
          evidence: `${domAudit.buttonsMissingTextCount} button(s) lack inner text or aria-label.`,
          reproductionSteps: [`Inspect buttons on ${targetUrl}.`],
          likelyCause: 'Icon-only buttons rendered without aria-label.',
          confidence: 'confirmed',
          suggestedFix: 'Add descriptive aria-label="..." or visible text to buttons.',
        });
      }

      if (domAudit.missingAltCount > 0) {
        findings.push({
          id: makeIssueId('a11y-alt', finalUrl),
          category: 'accessibility',
          severity: 'medium',
          title: `${domAudit.missingAltCount} Image(s) Missing alt Attribute`,
          affectedUrl: finalUrl,
          evidence: `${domAudit.missingAltCount} <img> element(s) lack an alt attribute in the rendered DOM.`,
          reproductionSteps: [`Inspect <img> elements on ${targetUrl}.`],
          likelyCause: 'Image markup omitted alt attribute.',
          confidence: 'confirmed',
          suggestedFix: 'Provide descriptive alt="..." text (or alt="" for decorative images).',
        });
      }

      // Broken images detected in live browser DOM (naturalWidth === 0 OR HTTP 4xx/5xx)
      const seenBrokenImgs = new Set<string>();
      for (const broken of domAudit.brokenImages.slice(0, 8)) {
        seenBrokenImgs.add(broken.src);
        findings.push({
          id: makeIssueId('broken-img', `${finalUrl}:${broken.src}`),
          category: 'broken-links',
          severity: 'high',
          title: 'Broken Image Resource Detected in Browser',
          description: 'An <img> element failed to decode or load in Chromium (naturalWidth === 0).',
          affectedUrl: broken.src,
          evidence: `Image "${broken.src}" completed loading with naturalWidth === 0 on ${finalUrl}.`,
          reproductionSteps: [`Open ${targetUrl} in Chromium.`, `Check naturalWidth of <img src="${broken.src}">.`],
          screenshotRef: desktopScreenshotUrl,
          likelyCause: 'Image returned 404/403, invalid URL path, or corrupted asset payload.',
          confidence: 'confirmed',
          suggestedFix: `Fix or restore image asset path "${broken.src}".`,
        });
      }

      for (const httpImg of httpErrorResources.filter(r => r.type === 'image').slice(0, 6)) {
        if (!seenBrokenImgs.has(httpImg.url)) {
          findings.push({
            id: makeIssueId('broken-img-http', `${finalUrl}:${httpImg.url}`),
            category: 'broken-links',
            severity: 'high',
            title: `Broken Image Resource (${httpImg.status})`,
            affectedUrl: httpImg.url,
            evidence: `Image request to ${httpImg.url} returned HTTP ${httpImg.status}.`,
            reproductionSteps: [`Load ${targetUrl} and monitor image requests.`],
            screenshotRef: desktopScreenshotUrl,
            likelyCause: 'Image file missing or inaccessible on server/CDN.',
            confidence: 'confirmed',
            suggestedFix: `Verify asset existence and permissions for ${httpImg.url}.`,
          });
        }
      }

      // 6. Check same-domain internal links inside browser context safely
      let brokenLinksCount = 0;
      for (const linkUrl of domAudit.sameOriginLinks) {
        try {
          const check = await desktopContext.request.head(linkUrl, { timeout: 4000 }).catch(async () =>
            desktopContext!.request.get(linkUrl, { timeout: 4000 })
          );
          let st = check.status();
          if (st === 405) {
            const getRes = await desktopContext.request.get(linkUrl, { timeout: 4000 });
            st = getRes.status();
          }
          if (st >= 400) {
            brokenLinksCount++;
            findings.push({
              id: makeIssueId('broken-link', `${linkUrl}:${st}`),
              category: 'broken-links',
              severity: st === 404 ? 'high' : 'medium',
              title: `Broken Same-Domain Link (${st})`,
              affectedUrl: linkUrl,
              evidence: `Internal link ${linkUrl} returned HTTP ${st}.`,
              reproductionSteps: [`Follow internal link ${linkUrl} from ${targetUrl}.`],
              likelyCause: 'Target route removed, renamed, or failing.',
              confidence: 'confirmed',
              suggestedFix: `Update link href or restore route for ${linkUrl}.`,
            });
          }
        } catch (err: unknown) {
          brokenLinksCount++;
          findings.push({
            id: makeIssueId('broken-link-err', linkUrl),
            category: 'broken-links',
            severity: 'high',
            title: 'Unreachable Same-Domain Link',
            affectedUrl: linkUrl,
            evidence: `Request to ${linkUrl} failed: ${err instanceof Error ? err.message : 'Network error'}.`,
            reproductionSteps: [`Open ${linkUrl} from ${targetUrl}.`],
            likelyCause: 'Internal route timed out or refused connection.',
            confidence: 'confirmed',
            suggestedFix: `Check server routing for ${linkUrl}.`,
          });
        }
      }

      // 7. Mobile Viewport Inspection (390x844)
      mobileContext = await browser.newContext({
        viewport: { width: 390, height: 844 },
        isMobile: true,
        hasTouch: true,
        userAgent: 'StudioFix-MobileInspector/2.0 (Playwright Mobile Chromium)',
      });

      await mobileContext.route('**/*', async route => {
        const reqUrl = route.request().url();
        if (reqUrl.startsWith('data:') || reqUrl.startsWith('blob:') || reqUrl === 'about:blank') {
          await route.continue();
          return;
        }
        const check = await validateSubrequestUrl(reqUrl);
        if (!check.valid) {
          await route.abort('blockedbyclient');
          return;
        }
        await route.continue();
      });

      const mobilePage = await mobileContext.newPage();
      mobilePage.setDefaultTimeout(timeoutMs);
      await mobilePage.goto(finalUrl, { waitUntil: 'domcontentloaded', timeout: timeoutMs });
      await mobilePage.waitForLoadState('networkidle', { timeout: 2500 }).catch(() => {});
      await mobilePage.waitForTimeout(250);

      if (captureScreenshots) {
        const mobilePath = resolveSafeEvidenceFile(scanId, 'mobile.png');
        if (mobilePath) {
          await mobilePage.screenshot({ path: mobilePath, fullPage: false, timeout: 5000 }).catch(() => {});
          if (fs.existsSync(mobilePath)) {
            mobileScreenshotUrl = `/api/evidence/${scanId}/mobile.png`;
          }
        }
      }

      const mobileMetrics = await mobilePage.evaluate(() => {
        const scrollWidth = document.documentElement.scrollWidth;
        const clientWidth = document.documentElement.clientWidth;
        const clippedElements = Array.from(document.querySelectorAll('body *'))
          .filter(el => {
            const rect = el.getBoundingClientRect();
            return rect.width > 0 && rect.height > 0 && rect.right > window.innerWidth + 4;
          })
          .slice(0, 3)
          .map(el => `${el.tagName.toLowerCase()}${el.className ? '.' + String(el.className).split(' ')[0] : ''}`);
        return { scrollWidth, clientWidth, clippedElements };
      });

      if (mobileMetrics.scrollWidth > mobileMetrics.clientWidth + 2) {
        responsiveIssuesCount++;
        findings.push({
          id: makeIssueId('resp-mobile', `${finalUrl}:${mobileMetrics.scrollWidth}`),
          category: 'responsive',
          severity: 'high',
          title: `Mobile Responsive Overflow Detected (${mobileMetrics.scrollWidth}px > ${mobileMetrics.clientWidth}px)`,
          description: `Mobile viewport (390px) exhibits horizontal scrolling caused by overflowing element(s).`,
          affectedUrl: finalUrl,
          evidence: `Mobile scrollWidth=${mobileMetrics.scrollWidth}px exceeds viewport=${mobileMetrics.clientWidth}px.${mobileMetrics.clippedElements.length > 0 ? ` Overflowing elements: ${mobileMetrics.clippedElements.join(', ')}` : ''}`,
          reproductionSteps: [`Open ${targetUrl} at 390x844 mobile viewport.`, 'Observe horizontal scroll and overflowing bounding boxes.'],
          screenshotRef: mobileScreenshotUrl || desktopScreenshotUrl,
          likelyCause: 'Non-responsive fixed width, unbreakable text, or missing mobile flex/grid wrapping.',
          confidence: 'confirmed',
          suggestedFix: 'Replace fixed pixel widths with responsive max-w-full / w-full and overflow-x-hidden where appropriate.',
        });
      }

      const summary: WebsiteScanSummary = {
        url: targetUrl,
        finalUrl,
        statusCode,
        statusText,
        responseTimeMs,
        contentType,
        inspectionEngine: 'playwright-chromium',
        pageTitle: domAudit.docTitle || undefined,
        metaDescription: domAudit.metaDescription || undefined,
        htmlLang: domAudit.htmlLang || undefined,
        linksChecked: domAudit.sameOriginLinks.length,
        brokenLinksCount,
        imagesChecked: domAudit.imagesChecked,
        brokenImagesCount: domAudit.brokenImages.length + httpErrorResources.filter(r => r.type === 'image' && !seenBrokenImgs.has(r.url)).length,
        missingAltCount: domAudit.missingAltCount,
        consoleErrorsCount: uniqueJsErrors.length,
        failedRequestsCount: failedNetworkRequests.length + httpErrorResources.length,
        responsiveIssuesCount,
        interactiveChecksCount,
        formsAuditedCount: domAudit.formsCount,
        desktopScreenshotUrl,
        mobileScreenshotUrl,
        securityHeadersScore: {
          passed: secPassed,
          total: secSpecs.length,
          headers: secHeaderMap,
        },
        accessibilityChecks: {
          hasHtmlLang: Boolean(domAudit.htmlLang),
          hasTitle: Boolean(domAudit.docTitle),
          hasViewport: domAudit.hasViewport,
          inputsMissingLabelsCount: domAudit.inputsMissingLabelsCount,
          buttonsMissingTextCount: domAudit.buttonsMissingTextCount,
        },
      };

      logStructured('info', 'browserInspector', 'playwright_inspection_completed', {
        targetUrl: finalUrl,
        statusCode,
        responseTimeMs,
        findingsCount: findings.length,
        consoleErrors: uniqueJsErrors.length,
        failedRequests: failedNetworkRequests.length,
        responsiveIssues: responsiveIssuesCount,
      });

      return {
        engine: 'playwright-chromium',
        summary,
        findings,
        rawLogs,
        desktopScreenshotUrl,
        mobileScreenshotUrl,
      };
    } finally {
      if (desktopContext) await desktopContext.close().catch(() => {});
      if (mobileContext) await mobileContext.close().catch(() => {});
    }
  });
}
