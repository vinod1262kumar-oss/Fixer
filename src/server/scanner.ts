import dns from 'dns';
import net from 'net';
import crypto from 'crypto';
import { URL } from 'url';
import type { ScanFinding, WebsiteScanSummary } from '../types.ts';
import { runPlaywrightInspection, isPlaywrightAvailable } from './browserInspector.ts';
import { logStructured } from './logger.ts';

export type { ScanFinding, WebsiteScanSummary };

export interface ScanResult {
  success: boolean;
  scanId: string;
  engine: 'playwright-chromium' | 'http-fallback';
  summary: WebsiteScanSummary;
  findings: ScanFinding[];
  rawLogs?: string[];
  scannedAt: string;
  cached?: boolean;
  notice: string;
}

export interface ScanOptions {
  forceRefresh?: boolean;
  captureScreenshots?: boolean;
  signal?: AbortSignal;
  internalTestOrigin?: string; // Strictly internal for automated unit/QA fixtures; never wired from HTTP endpoints
}

interface CacheEntry {
  expiresAt: number;
  result: ScanResult;
}

const scanCache = new Map<string, CacheEntry>();
const CACHE_TTL_MS = 20_000;

function isDomainAllowedByPolicy(hostname: string): boolean {
  const raw = process.env.STUDIOFIX_ALLOWED_DOMAINS?.trim();
  if (!raw) return true;
  const allowlist = raw
    .split(',')
    .map(s => s.trim().toLowerCase())
    .filter(Boolean);
  if (allowlist.length === 0) return true;

  const target = hostname.toLowerCase();
  return allowlist.some(rule => {
    if (rule.startsWith('*.')) {
      const suffix = rule.slice(1);
      return target.endsWith(suffix) || target === rule.slice(2);
    }
    return target === rule || target.endsWith(`.${rule}`);
  });
}

function isPrivateIp(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const parts = ip.split('.').map(Number);
    // 0.0.0.0/8
    if (parts[0] === 0) return true;
    // 10.0.0.0/8 (Private)
    if (parts[0] === 10) return true;
    // 127.0.0.0/8 (Loopback)
    if (parts[0] === 127) return true;
    // 169.254.0.0/16 (Link Local / Cloud Metadata)
    if (parts[0] === 169 && parts[1] === 254) return true;
    // 172.16.0.0/12 (Private)
    if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
    // 192.168.0.0/16 (Private)
    if (parts[0] === 192 && parts[1] === 168) return true;
    // 100.64.0.0/10 (Carrier grade NAT)
    if (parts[0] === 100 && parts[1] >= 64 && parts[1] <= 127) return true;
    // 198.18.0.0/15 (Benchmarking)
    if (parts[0] === 198 && (parts[1] === 18 || parts[1] === 19)) return true;
    // 224.0.0.0/4 (Multicast / Reserved)
    if (parts[0] >= 224) return true;
    return false;
  }

  if (net.isIPv6(ip)) {
    const lower = ip.toLowerCase();
    // Loopback ::1
    if (lower === '::1' || lower === '0:0:0:0:0:0:0:1') return true;
    // Link-local fe80::/10
    if (lower.startsWith('fe8') || lower.startsWith('fe9') || lower.startsWith('fea') || lower.startsWith('feb')) return true;
    // Unique local fc00::/7
    if (lower.startsWith('fc') || lower.startsWith('fd')) return true;
    // IPv4-mapped IPv6
    if (lower.startsWith('::ffff:')) {
      const v4 = lower.substring(7);
      if (net.isIPv4(v4)) return isPrivateIp(v4);
    }
    return false;
  }

  return true;
}

export async function validatePublicUrl(
  rawUrl: string,
  internalTestOrigin?: string
): Promise<{ valid: boolean; url?: URL; error?: string }> {
  let parsed: URL;
  try {
    const withProto = rawUrl.startsWith('http://') || rawUrl.startsWith('https://') ? rawUrl : `https://${rawUrl}`;
    parsed = new URL(withProto);
  } catch {
    return { valid: false, error: 'Invalid URL format. Provide a valid web address, e.g. https://example.com' };
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { valid: false, error: `Protocol "${parsed.protocol}" is not supported. Only http:// and https:// are allowed.` };
  }

  // Strictly scoped local test fixture escape ONLY when explicit internalTestOrigin matches exact origin
  if (internalTestOrigin && parsed.origin === internalTestOrigin) {
    return { valid: true, url: parsed };
  }

  const hostname = parsed.hostname.toLowerCase();

  if (!isDomainAllowedByPolicy(hostname)) {
    return { valid: false, error: `Domain "${hostname}" is not in STUDIOFIX_ALLOWED_DOMAINS.` };
  }

  // Block localhost, internal, metadata endpoints
  if (
    hostname === 'localhost' ||
    hostname.endsWith('.localhost') ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.internal') ||
    hostname.endsWith('.onion') ||
    hostname.endsWith('.test') ||
    hostname === 'metadata.google.internal' ||
    hostname === '169.254.169.254'
  ) {
    return { valid: false, error: 'Access to localhost, local network, or cloud metadata endpoints is prohibited.' };
  }

  // Check direct IP or DNS resolution
  if (net.isIP(hostname)) {
    if (isPrivateIp(hostname)) {
      return { valid: false, error: 'Access to private or loopback IP addresses is prohibited.' };
    }
  } else {
    try {
      const records = await dns.promises.lookup(hostname, { all: true });
      if (!records || records.length === 0) {
        return { valid: false, error: `Could not resolve hostname "${hostname}". Check spelling or domain availability.` };
      }
      for (const rec of records) {
        if (isPrivateIp(rec.address)) {
          return { valid: false, error: `Domain "${hostname}" resolves to private address ${rec.address}, which is blocked for security.` };
        }
      }
    } catch (err: unknown) {
      return { valid: false, error: `DNS resolution failed for "${hostname}": ${err instanceof Error ? err.message : 'Lookup failed'}` };
    }
  }

  return { valid: true, url: parsed };
}

// Fetch helper with timeout
async function safeFetch(url: string, options: { method?: string; timeoutMs?: number } = {}) {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), options.timeoutMs || 8000);
  try {
    const res = await fetch(url, {
      method: options.method || 'GET',
      headers: {
        'User-Agent': 'StudioFix-Scanner/2.0 (Google AI Studio Assistant; +https://aistudio.google.com/)',
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/*,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.5',
      },
      signal: controller.signal,
      redirect: 'follow',
    });
    return res;
  } finally {
    clearTimeout(timeoutId);
  }
}

export async function performWebsiteScan(targetUrl: string, options: ScanOptions = {}): Promise<ScanResult> {
  const val = await validatePublicUrl(targetUrl, options.internalTestOrigin);
  if (!val.valid || !val.url) {
    throw new Error(val.error || 'Invalid URL');
  }

  const initialUrl = val.url.toString();

  // Short cache for identical non-verification scans
  if (!options.forceRefresh && !options.internalTestOrigin) {
    const hit = scanCache.get(initialUrl);
    if (hit && hit.expiresAt > Date.now()) {
      return { ...hit.result, cached: true };
    }
  }

  const scanId = `scan-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;

  // Primary Engine: Real Playwright Chromium browser inspection
  const browserReady = await isPlaywrightAvailable();
  if (browserReady) {
    try {
      const browserOut = await runPlaywrightInspection({
        scanId,
        targetUrl: initialUrl,
        validateSubrequestUrl: raw => validatePublicUrl(raw, options.internalTestOrigin),
        captureScreenshots: options.captureScreenshots !== false,
        signal: options.signal,
      });

      const result: ScanResult = {
        success: true,
        scanId,
        engine: 'playwright-chromium',
        summary: browserOut.summary,
        findings: browserOut.findings,
        rawLogs: browserOut.rawLogs,
        scannedAt: new Date().toISOString(),
        notice: 'Read-only real browser inspection (Chromium desktop 1280x800 + mobile 390x844). Passing automated checks does not guarantee zero defects across untested user flows or authenticated routes.',
      };

      if (!options.internalTestOrigin) {
        scanCache.set(initialUrl, { expiresAt: Date.now() + CACHE_TTL_MS, result });
      }
      return result;
    } catch (browserErr: unknown) {
      if (options.signal?.aborted) {
        throw browserErr;
      }
      logStructured('warn', 'scanner', 'playwright_fallback_to_http', {
        targetUrl: initialUrl,
        error: browserErr instanceof Error ? browserErr.message : 'Browser launch/navigation error',
      });
    }
  }
  const targetHost = val.url.hostname;
  const startTime = Date.now();

  let mainResponse: Response;
  try {
    mainResponse = await safeFetch(initialUrl, { timeoutMs: 9000 });
  } catch (err: unknown) {
    const duration = Date.now() - startTime;
    const isTimeout = err instanceof Error && err.name === 'AbortError';
    throw new Error(
      isTimeout
        ? `Connection to ${initialUrl} timed out after 9 seconds. The server may be unreachable or responding too slowly.`
        : `Failed to connect to ${initialUrl}: ${err instanceof Error ? err.message : 'Network error'}`
    );
  }

  const responseTimeMs = Date.now() - startTime;
  const finalUrl = mainResponse.url || initialUrl;
  const statusCode = mainResponse.status;
  const statusText = mainResponse.statusText || `${statusCode}`;
  const contentType = mainResponse.headers.get('content-type') || '';

  const findings: ScanFinding[] = [];

  // 1. HTTP Status check
  if (statusCode >= 400) {
    findings.push({
      id: `http-${statusCode}`,
      category: 'http',
      severity: statusCode >= 500 ? 'critical' : 'high',
      title: `HTTP ${statusCode} ${statusText} Returned`,
      affectedUrl: finalUrl,
      evidence: `Server responded with HTTP ${statusCode} (${statusText}) on main page request.`,
      likelyCause: statusCode === 404
        ? 'The requested route or path does not exist on the web server.'
        : statusCode === 403
        ? 'Access is forbidden by server authorization or web application firewall rules.'
        : 'An uncaught exception or server-side failure occurred while processing the request.',
      suggestedFix: 'Inspect server routing tables, web server error logs, and permission configurations for this endpoint.',
    });
  }

  // 2. Security Headers Audit
  const secHeaders = {
    'strict-transport-security': {
      name: 'Strict-Transport-Security (HSTS)',
      present: mainResponse.headers.has('strict-transport-security'),
      value: mainResponse.headers.get('strict-transport-security') || undefined,
      severity: 'medium' as const,
      desc: 'Protects visitors by enforcing HTTPS and preventing man-in-the-middle protocol downgrade attacks.',
      fix: 'Add header: Strict-Transport-Security: max-age=31536000; includeSubDomains',
    },
    'content-security-policy': {
      name: 'Content-Security-Policy (CSP)',
      present: mainResponse.headers.has('content-security-policy'),
      value: mainResponse.headers.get('content-security-policy') || undefined,
      severity: 'high' as const,
      desc: 'Restricts script, style, and frame sources to prevent Cross-Site Scripting (XSS) and data injection.',
      fix: "Configure a Content-Security-Policy header, e.g. default-src 'self'; script-src 'self' 'unsafe-inline';",
    },
    'x-content-type-options': {
      name: 'X-Content-Type-Options',
      present: mainResponse.headers.has('x-content-type-options'),
      value: mainResponse.headers.get('x-content-type-options') || undefined,
      severity: 'low' as const,
      desc: 'Prevents MIME-type sniffing which can cause browsers to execute malicious scripts disguised as images/text.',
      fix: 'Add header: X-Content-Type-Options: nosniff',
    },
    'x-frame-options': {
      name: 'X-Frame-Options',
      present: mainResponse.headers.has('x-frame-options') || (mainResponse.headers.get('content-security-policy') || '').includes('frame-ancestors'),
      value: mainResponse.headers.get('x-frame-options') || undefined,
      severity: 'medium' as const,
      desc: 'Defends against Clickjacking attacks by controlling whether the site can be embedded in an <iframe>.',
      fix: 'Add header: X-Frame-Options: SAMEORIGIN or CSP frame-ancestors',
    },
    'referrer-policy': {
      name: 'Referrer-Policy',
      present: mainResponse.headers.has('referrer-policy'),
      value: mainResponse.headers.get('referrer-policy') || undefined,
      severity: 'low' as const,
      desc: 'Controls how much referrer information is sent along with requests to external sites.',
      fix: 'Add header: Referrer-Policy: strict-origin-when-cross-origin',
    },
  };

  let secPassed = 0;
  const secTotal = Object.keys(secHeaders).length;
  const secHeaderMap: Record<string, { present: boolean; value?: string }> = {};

  for (const [key, item] of Object.entries(secHeaders)) {
    secHeaderMap[item.name] = { present: item.present, value: item.value };
    if (item.present) {
      secPassed++;
    } else {
      findings.push({
        id: `sec-${key}`,
        category: 'security',
        severity: item.severity,
        title: `Missing ${item.name} Header`,
        affectedUrl: finalUrl,
        evidence: `Header "${key}" was not returned in HTTP response headers.`,
        likelyCause: 'Web server or reverse proxy configuration does not set modern security response headers.',
        suggestedFix: item.fix,
      });
    }
  }

  // 3. Performance / Response Time
  if (responseTimeMs > 2500) {
    findings.push({
      id: 'perf-slow-response',
      category: 'performance',
      severity: responseTimeMs > 4500 ? 'high' : 'medium',
      title: `Slow Initial Page Response Time (${responseTimeMs}ms)`,
      affectedUrl: finalUrl,
      evidence: `Initial HTML request took ${responseTimeMs}ms to complete (recommended threshold < 1000ms).`,
      likelyCause: 'High server-side latency, cold start, unoptimized database queries, or missing HTTP caching.',
      suggestedFix: 'Implement server response caching, optimize server-side database lookups, or consider a CDN edge cache.',
    });
  }

  // Read HTML body if applicable (up to 1.5MB)
  let html = '';
  if (contentType.toLowerCase().includes('text/html') || contentType.toLowerCase().includes('application/xhtml')) {
    try {
      const rawText = await mainResponse.text();
      html = rawText.slice(0, 1500000); // safety cap
    } catch (e) {
      console.warn('Failed to read response body text:', e);
    }
  }

  // 4. Page Title and Meta Description Checks
  let pageTitle: string | undefined;
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  if (titleMatch && titleMatch[1]) {
    pageTitle = titleMatch[1].trim();
  }

  if (!pageTitle) {
    findings.push({
      id: 'seo-missing-title',
      category: 'seo',
      severity: 'high',
      title: 'Missing or Empty <title> Tag',
      affectedUrl: finalUrl,
      evidence: 'No non-empty <title> tag was found inside the HTML document <head>.',
      likelyCause: 'The HTML template does not specify a page title tag or dynamic client-side title failed to render.',
      suggestedFix: 'Add a descriptive <title>Your Page Title</title> tag in the HTML <head>.',
    });
  } else if (pageTitle.length < 8) {
    findings.push({
      id: 'seo-short-title',
      category: 'seo',
      severity: 'low',
      title: `Page Title Too Short ("${pageTitle}")`,
      affectedUrl: finalUrl,
      evidence: `Title length is only ${pageTitle.length} characters: "${pageTitle}".`,
      likelyCause: 'Placeholder or generic title used in metadata.',
      suggestedFix: 'Expand title to be descriptive and between 30 and 60 characters.',
    });
  }

  let metaDescription: string | undefined;
  const metaDescMatch =
    html.match(/<meta\s+[^>]*name=["']description["'][^>]*content=["']([^"']*)["']/i) ||
    html.match(/<meta\s+[^>]*content=["']([^"']*)["'][^>]*name=["']description["']/i);
  if (metaDescMatch && metaDescMatch[1]) {
    metaDescription = metaDescMatch[1].trim();
  }

  if (!metaDescription) {
    findings.push({
      id: 'seo-missing-description',
      category: 'seo',
      severity: 'medium',
      title: 'Missing Meta Description',
      affectedUrl: finalUrl,
      evidence: 'No <meta name="description"> tag found in HTML head.',
      likelyCause: 'SEO meta tags were omitted from the document head template.',
      suggestedFix: 'Add <meta name="description" content="Concise description of page contents (120-160 chars)"> to <head>.',
    });
  }

  // 5. Accessibility Checks
  let htmlLang: string | undefined;
  const langMatch = html.match(/<html[^>]*\blang=["']([^"']*)["']/i);
  if (langMatch && langMatch[1]) {
    htmlLang = langMatch[1].trim();
  }

  const hasHtmlLang = Boolean(htmlLang && htmlLang.length > 0);
  if (!hasHtmlLang) {
    findings.push({
      id: 'a11y-missing-lang',
      category: 'accessibility',
      severity: 'medium',
      title: 'Missing <html> lang Attribute',
      affectedUrl: finalUrl,
      evidence: 'The root <html> element does not specify a lang attribute (e.g. lang="en").',
      likelyCause: 'Root template lacks document language declaration.',
      suggestedFix: 'Add lang="en" (or appropriate language code) to the opening <html lang="en"> element.',
    });
  }

  const hasViewport = /<meta\s+[^>]*name=["']viewport["']/i.test(html);
  if (!hasViewport) {
    findings.push({
      id: 'a11y-missing-viewport',
      category: 'accessibility',
      severity: 'high',
      title: 'Missing Mobile Viewport Meta Tag',
      affectedUrl: finalUrl,
      evidence: 'No <meta name="viewport" content="..."> tag detected.',
      likelyCause: 'Mobile responsiveness meta tag omitted from head.',
      suggestedFix: 'Add <meta name="viewport" content="width=device-width, initial-scale=1.0"> in <head>.',
    });
  }

  // Inputs missing labels
  let inputsMissingLabelsCount = 0;
  const inputRegex = /<input\b([^>]*)>/gi;
  let inputMatch: RegExpExecArray | null;
  while ((inputMatch = inputRegex.exec(html)) !== null) {
    const attrs = inputMatch[1] || '';
    const typeMatch = attrs.match(/type=["']([^"']+)["']/i);
    const type = typeMatch ? typeMatch[1].toLowerCase() : 'text';
    if (type === 'hidden' || type === 'submit' || type === 'button' || type === 'reset') continue;

    const hasAriaLabel = /aria-label(?:ledby)?=["'][^"']+["']/i.test(attrs);
    const hasId = /\bid=["']([^"']+)["']/i.test(attrs);
    const hasTitleAttr = /\btitle=["'][^"']+["']/i.test(attrs);
    if (!hasAriaLabel && !hasId && !hasTitleAttr) {
      inputsMissingLabelsCount++;
    }
  }

  if (inputsMissingLabelsCount > 0) {
    findings.push({
      id: 'a11y-unlabeled-inputs',
      category: 'accessibility',
      severity: 'medium',
      title: `${inputsMissingLabelsCount} Form Input(s) Missing Accessible Labels`,
      affectedUrl: finalUrl,
      evidence: `Found ${inputsMissingLabelsCount} input element(s) with no id, aria-label, or title attribute for screen readers.`,
      likelyCause: 'Form controls rendered without matching <label for="..."> or aria-label attributes.',
      suggestedFix: 'Associate inputs with <label for="id"> elements or supply an aria-label="...".',
    });
  }

  // Buttons missing text or aria-label
  let buttonsMissingTextCount = 0;
  const buttonRegex = /<button\b([^>]*)>([\s\S]*?)<\/button>/gi;
  let btnMatch: RegExpExecArray | null;
  while ((btnMatch = buttonRegex.exec(html)) !== null) {
    const attrs = btnMatch[1] || '';
    const inner = (btnMatch[2] || '').replace(/<[^>]*>/g, '').trim();
    const hasAria = /aria-label(?:ledby)?=["'][^"']+["']/i.test(attrs);
    const hasTitle = /\btitle=["'][^"']+["']/i.test(attrs);
    if (!inner && !hasAria && !hasTitle) {
      buttonsMissingTextCount++;
    }
  }

  if (buttonsMissingTextCount > 0) {
    findings.push({
      id: 'a11y-empty-buttons',
      category: 'accessibility',
      severity: 'medium',
      title: `${buttonsMissingTextCount} Button(s) Without Accessible Text`,
      affectedUrl: finalUrl,
      evidence: `Detected ${buttonsMissingTextCount} <button> element(s) containing only empty markup and no aria-label.`,
      likelyCause: 'Icon buttons rendered without text labels or aria-label attributes.',
      suggestedFix: 'Add aria-label="Description" or visible text inside every <button>.',
    });
  }

  // 6. Image Auditing (Broken Images & Missing Alt Text)
  const imageSources: string[] = [];
  let missingAltCount = 0;
  const imgRegex = /<img\b([^>]*)>/gi;
  let imgMatch: RegExpExecArray | null;

  while ((imgMatch = imgRegex.exec(html)) !== null) {
    const attrs = imgMatch[1] || '';
    const srcMatch = attrs.match(/\bsrc=["']([^"']+)["']/i);
    const hasAlt = /\balt=["'][^"']*["']/i.test(attrs);

    if (!hasAlt) {
      missingAltCount++;
    }

    if (srcMatch && srcMatch[1]) {
      const rawSrc = srcMatch[1].trim();
      if (!rawSrc.startsWith('data:') && !rawSrc.startsWith('blob:')) {
        try {
          const resolved = new URL(rawSrc, finalUrl).toString();
          if (!imageSources.includes(resolved)) {
            imageSources.push(resolved);
          }
        } catch {
          // invalid url ignored
        }
      }
    }
  }

  if (missingAltCount > 0) {
    findings.push({
      id: 'a11y-missing-alt',
      category: 'accessibility',
      severity: 'medium',
      title: `${missingAltCount} Image(s) Missing alt Attribute`,
      affectedUrl: finalUrl,
      evidence: `Found ${missingAltCount} <img> tag(s) without an alt attribute.`,
      likelyCause: 'Image components or markup do not provide descriptive alt text for assistive technology.',
      suggestedFix: 'Add descriptive alt="Description of image" on informative images, or alt="" on purely decorative images.',
    });
  }

  // Test images for 404 / broken status (test up to 8 images safely)
  const imagesToTest = imageSources.slice(0, 8);
  let brokenImagesCount = 0;

  for (const imgUrl of imagesToTest) {
    try {
      const imgRes = await safeFetch(imgUrl, { method: 'HEAD', timeoutMs: 3500 });
      if (imgRes.status >= 400 && imgRes.status !== 405) {
        brokenImagesCount++;
        findings.push({
          id: `broken-img-${brokenImagesCount}`,
          category: 'broken-links',
          severity: 'high',
          title: `Broken Image Resource (${imgRes.status})`,
          affectedUrl: imgUrl,
          evidence: `Image request to ${imgUrl} returned HTTP status ${imgRes.status} ${imgRes.statusText}.`,
          likelyCause: 'The image asset was deleted, renamed, or points to an invalid path.',
          suggestedFix: `Verify that ${imgUrl} exists and is accessible on the server or CDN.`,
        });
      }
    } catch {
      // If HEAD fails or network error
      brokenImagesCount++;
      findings.push({
        id: `broken-img-${brokenImagesCount}`,
        category: 'broken-links',
        severity: 'high',
        title: 'Unreachable Image Resource',
        affectedUrl: imgUrl,
        evidence: `Failed to fetch image resource at ${imgUrl} (network failure or connection refused).`,
        likelyCause: 'Image asset server is offline or blocking requests.',
        suggestedFix: `Inspect image URL and CDN routing for ${imgUrl}.`,
      });
    }
  }

  // 7. Broken Same-Domain Links Check
  const sameDomainLinks: string[] = [];
  const linkRegex = /<a\b([^>]*)>/gi;
  let aMatch: RegExpExecArray | null;

  while ((aMatch = linkRegex.exec(html)) !== null) {
    const attrs = aMatch[1] || '';
    const hrefMatch = attrs.match(/\bhref=["']([^"']+)["']/i);
    if (hrefMatch && hrefMatch[1]) {
      const rawHref = hrefMatch[1].trim();
      if (
        rawHref &&
        !rawHref.startsWith('#') &&
        !rawHref.startsWith('javascript:') &&
        !rawHref.startsWith('mailto:') &&
        !rawHref.startsWith('tel:')
      ) {
        try {
          const resolved = new URL(rawHref, finalUrl);
          // Same domain restriction!
          if (resolved.hostname === targetHost && resolved.toString() !== finalUrl) {
            const cleanUrl = `${resolved.origin}${resolved.pathname}${resolved.search}`;
            if (!sameDomainLinks.includes(cleanUrl)) {
              sameDomainLinks.push(cleanUrl);
            }
          }
        } catch {
          // ignore invalid
        }
      }
    }
  }

  // Test up to 6 same-domain links safely with HEAD/GET
  const linksToTest = sameDomainLinks.slice(0, 6);
  let brokenLinksCount = 0;

  for (const linkUrl of linksToTest) {
    try {
      const linkRes = await safeFetch(linkUrl, { method: 'HEAD', timeoutMs: 3500 });
      let linkStatus = linkRes.status;

      // Some servers return 405 Method Not Allowed for HEAD, fallback to GET
      if (linkStatus === 405) {
        const getRes = await safeFetch(linkUrl, { method: 'GET', timeoutMs: 3500 });
        linkStatus = getRes.status;
      }

      if (linkStatus >= 400) {
        brokenLinksCount++;
        findings.push({
          id: `broken-link-${brokenLinksCount}`,
          category: 'broken-links',
          severity: linkStatus === 404 ? 'high' : 'medium',
          title: `Broken Same-Domain Link (${linkStatus})`,
          affectedUrl: linkUrl,
          evidence: `Linked internal page ${linkUrl} returned HTTP status ${linkStatus} (${linkRes.statusText || 'Error'}).`,
          likelyCause: linkStatus === 404
            ? 'The linked internal page path does not exist or was moved without a 301 redirect.'
            : 'Internal server error or access restriction on the linked page.',
          suggestedFix: `Update the <a href="${linkUrl}"> link to point to an active route or add a server redirect.`,
        });
      }
    } catch (err: unknown) {
      brokenLinksCount++;
      findings.push({
        id: `broken-link-${brokenLinksCount}`,
        category: 'broken-links',
        severity: 'high',
        title: 'Unreachable Same-Domain Link',
        affectedUrl: linkUrl,
        evidence: `Request to ${linkUrl} failed: ${err instanceof Error ? err.message : 'Connection error'}.`,
        likelyCause: 'Network error or internal route crash.',
        suggestedFix: `Inspect server logs for route ${linkUrl}.`,
      });
    }
  }

  const summary: WebsiteScanSummary = {
    url: initialUrl,
    finalUrl,
    statusCode,
    statusText,
    responseTimeMs,
    contentType,
    inspectionEngine: 'http-fallback',
    pageTitle,
    metaDescription,
    htmlLang,
    linksChecked: linksToTest.length,
    brokenLinksCount,
    imagesChecked: imagesToTest.length,
    brokenImagesCount,
    missingAltCount,
    securityHeadersScore: {
      passed: secPassed,
      total: secTotal,
      headers: secHeaderMap,
    },
    accessibilityChecks: {
      hasHtmlLang,
      hasTitle: Boolean(pageTitle),
      hasViewport,
      inputsMissingLabelsCount,
      buttonsMissingTextCount,
    },
  };

  const fallbackResult: ScanResult = {
    success: true,
    scanId,
    engine: 'http-fallback',
    summary,
    findings: findings.map(f => ({ ...f, confidence: f.confidence || 'confirmed' })),
    scannedAt: new Date().toISOString(),
    notice: 'Read-only automated HTTP audit fallback. Browser rendering engine unavailable for this request.',
  };
  if (!options.internalTestOrigin) {
    scanCache.set(initialUrl, { expiresAt: Date.now() + CACHE_TTL_MS, result: fallbackResult });
  }
  return fallbackResult;
}
