import express from 'express-worker';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { sanitizeErrorDiagnostics } from './error-diagnostics.ts';
import {
  DEFAULT_PLATFORM_QR_URL,
  DEFAULT_PRICING,
  DEFAULT_SHOP_SETTINGS,
  INITIAL_SHOP_PRINTERS,
  type PlatformSettings,
  type StoredAgentDevice,
  type StoredAgentPairingCode,
  type StoredShopAccount,
} from './database-schema.ts';
import {
  expectedPasswordCredential,
  hashPassword,
  verifyPassword,
} from './password-security.ts';
import type { PrintXpressRepository } from './repository.ts';
import type { PrintXpressFileStorage } from './file-storage.ts';
import type {
  PrintJob,
  PricingConfig,
  ShopSettings,
  ShopPrinter,
  ShopSubscription,
  SubscriptionPlanType,
  SubscriptionTransaction,
  PaperTrayStatus,
  AgentJobState,
  AgentJobEvent,
  AgentDeviceInfo,
  AgentDiscoveredPrinterDetail,
  AgentHeartbeatRecord,
} from './src/types/print';

const moduleDirectory =
  typeof import.meta.url === 'string'
    ? path.dirname(fileURLToPath(import.meta.url))
    : '';

const LEGACY_PRINTER_IDS = new Set([
  'PRN-SYS-01',
  'PRN-SYS-02',
  'PRN-SYS-03',
  'PRN-LAPTOP-DEFAULT',
  'PRN-LAPTOP-PDF',
  'PRN-LAPTOP-USB-PORT',
  'PRN-WIN-MS-PDF',
  'PRN-WIN-ONENOTE',
  'PRN-WIN-ONENOTE-PROTECTED',
]);

const VIRTUAL_PORT_KEYWORDS = [
  'portprompt:',
  'file:',
  'xpsport:',
  'shrfax:',
  'nul:',
  'onenote',
  'foxit',
  'bullzip',
  'cutepdf',
  'primopdf',
  'dopdf',
  'pdfcreator',
  'pdf24',
  'novapdf',
  'anydesk',
  'teamviewer',
];

const VIRTUAL_NAME_AND_DRIVER_KEYWORDS = [
  'microsoft print to pdf',
  'print to pdf',
  'microsoft xps document writer',
  'xps document writer',
  'microsoft shared fax',
  'send to microsoft onenote',
  'send to onenote',
  'onenote',
  'fax',
  'adobe pdf',
  'foxit',
  'cutepdf',
  'pdfcreator',
  'primopdf',
  'bullzip',
  'dopdf',
  'clawpdf',
  'pdf24',
  'novapdf',
  'fineprint',
  'pdf-xchange',
  'snagit',
  'paperless',
  'virtual printer',
  'simulated windows spooler',
  'default windows printer',
];

function isVirtualPrinterByMetadata(
  name?: string,
  driverName?: string,
  portName?: string,
  model?: string
): boolean {
  const n = String(name || '').trim().toLowerCase();
  const d = String(driverName || '').trim().toLowerCase();
  const p = String(portName || '').trim().toLowerCase();
  const m = String(model || '').trim().toLowerCase();

  if (!n) return true;
  if (VIRTUAL_PORT_KEYWORDS.some((kw) => p.startsWith(kw) || p.includes(kw))) {
    return true;
  }
  if (
    VIRTUAL_NAME_AND_DRIVER_KEYWORDS.some(
      (kw) => n.includes(kw) || d.includes(kw) || m.includes(kw)
    )
  ) {
    return true;
  }
  return false;
}

function classifyConnectionTypeFromDetail(
  detail?: Partial<AgentDiscoveredPrinterDetail>,
  fallbackName?: string
): ShopPrinter['connectionType'] {
  const explicit = String(detail?.connectionType || '').trim();
  if (
    explicit === 'USB (System Spooler)' ||
    explicit === 'Wi-Fi / LAN (IPP)' ||
    explicit === 'Ethernet / LAN' ||
    explicit === 'Shared Network'
  ) {
    return explicit;
  }
  const port = String(detail?.portName || '').trim().toLowerCase();
  const driver = String(detail?.driverName || detail?.model || '').trim().toLowerCase();
  const name = String(detail?.name || fallbackName || '').trim().toLowerCase();

  if (port.startsWith('\\\\') || name.startsWith('\\\\') || port.includes('shared')) {
    return 'Shared Network';
  }
  if (
    port.startsWith('wsd') ||
    port.startsWith('ipp') ||
    port.startsWith('http') ||
    port.includes('wifi') ||
    port.includes('wi-fi') ||
    port.includes('wireless') ||
    port.includes('airprint') ||
    name.includes('wi-fi') ||
    name.includes('wifi') ||
    name.includes('wireless') ||
    driver.includes('wi-fi') ||
    driver.includes('wireless')
  ) {
    return 'Wi-Fi / LAN (IPP)';
  }
  if (
    port.startsWith('ip_') ||
    port.startsWith('tcp') ||
    port.startsWith('lpr') ||
    port.startsWith('raw') ||
    /^\d{1,3}(\.\d{1,3}){3}/.test(port) ||
    port.includes('ethernet') ||
    port.includes('lan') ||
    name.includes('ethernet') ||
    name.includes('network') ||
    name.includes('lan')
  ) {
    return 'Ethernet / LAN';
  }
  return 'USB (System Spooler)';
}

export function isVirtualNonHardwarePrinter(printer: ShopPrinter): boolean {
  if (LEGACY_PRINTER_IDS.has(printer.id)) return true;
  return isVirtualPrinterByMetadata(
    printer.name,
    printer.driverName,
    printer.portName,
    printer.model
  );
}

// ---------------------------------------------------------------------------
// Exact Calendar & Duration Date Calculation Utilities (UTC)
// ---------------------------------------------------------------------------
const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000; // Exact 168 hours

function addExactSevenDays(startDate: Date): Date {
  return new Date(startDate.getTime() + SEVEN_DAYS_MS);
}

function addOneCalendarMonth(startDate: Date): Date {
  const year = startDate.getUTCFullYear();
  const month = startDate.getUTCMonth();
  const day = startDate.getUTCDate();
  const hours = startDate.getUTCHours();
  const minutes = startDate.getUTCMinutes();
  const seconds = startDate.getUTCSeconds();
  const ms = startDate.getUTCMilliseconds();

  const targetMonthIndex = month + 1;
  const targetYear = year + Math.floor(targetMonthIndex / 12);
  const normalizedMonth = targetMonthIndex % 12;

  // Days in target month (day 0 of next month gives last day of target month)
  const daysInTargetMonth = new Date(Date.UTC(targetYear, normalizedMonth + 1, 0)).getUTCDate();
  const clampedDay = Math.min(day, daysInTargetMonth);

  return new Date(
    Date.UTC(targetYear, normalizedMonth, clampedDay, hours, minutes, seconds, ms)
  );
}

function addOneCalendarYear(startDate: Date): Date {
  const targetYear = startDate.getUTCFullYear() + 1;
  const month = startDate.getUTCMonth();
  const day = startDate.getUTCDate();
  const hours = startDate.getUTCHours();
  const minutes = startDate.getUTCMinutes();
  const seconds = startDate.getUTCSeconds();
  const ms = startDate.getUTCMilliseconds();

  const daysInTargetMonth = new Date(Date.UTC(targetYear, month + 1, 0)).getUTCDate();
  const clampedDay = Math.min(day, daysInTargetMonth);

  return new Date(Date.UTC(targetYear, month, clampedDay, hours, minutes, seconds, ms));
}

function normalizePlanInfo(planNameRaw?: string): {
  planType: SubscriptionPlanType;
  planDisplayName: '7-Day Free Trial' | 'Monthly Plan' | 'Yearly Plan';
  priceInr: number;
} {
  const lower = (planNameRaw || '').toLowerCase();
  if (lower.includes('year') || lower.includes('1,999') || lower.includes('1999')) {
    return {
      planType: 'yearly',
      planDisplayName: 'Yearly Plan',
      priceInr: 1999,
    };
  }
  if (lower.includes('month') || lower.includes('149')) {
    return {
      planType: 'monthly',
      planDisplayName: 'Monthly Plan',
      priceInr: 149,
    };
  }
  return {
    planType: 'free_trial',
    planDisplayName: '7-Day Free Trial',
    priceInr: 0,
  };
}

export function createInitialSubscriptionForShop(
  userId: string,
  email: string,
  planNameRaw: string | undefined,
  activationDate: Date,
  transactionId?: string
): ShopSubscription {
  const { planType, planDisplayName, priceInr } = normalizePlanInfo(planNameRaw);
  const startIso = activationDate.toISOString();

  if (planType === 'free_trial') {
    const endIso = addExactSevenDays(activationDate).toISOString();
    return {
      userId,
      email,
      currentPlan: 'free_trial',
      planDisplayName: '7-Day Free Trial',
      priceInr: 0,
      status: 'trial_active',
      trialUsed: true,
      trialStartAt: startIso,
      trialEndAt: endIso,
      subscriptionStartAt: startIso,
      subscriptionEndAt: endIso,
      lastPaymentId: transactionId || null,
      lastPaymentAmountInr: 0,
      lastPaymentAt: null,
      updatedAt: startIso,
    };
  }

  return {
    userId,
    email,
    currentPlan: planType,
    planDisplayName,
    priceInr,
    status: 'expired',
    trialUsed: true,
    trialStartAt: null,
    trialEndAt: null,
    subscriptionStartAt: startIso,
    subscriptionEndAt: startIso,
    lastPaymentId: transactionId || null,
    lastPaymentAmountInr: 0,
    lastPaymentAt: null,
    updatedAt: startIso,
  };
}

// Authoritative Backend Clock (supports controlled test-clock offset for lifecycle verification)
function getServerNowFromSettings(settings: Pick<PlatformSettings, 'testClockOffsetMs'>): Date {
  const offset = Number(settings.testClockOffsetMs || 0);
  return new Date(Date.now() + offset);
}

function hashAgentToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken).digest('hex');
}

function constantTimeTokenHashEqual(hashA?: string | null, hashB?: string | null): boolean {
  if (!hashA || !hashB) return false;
  const bufA = Buffer.from(hashA, 'utf8');
  const bufB = Buffer.from(hashB, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function hasEmbeddedAuthenticodeSignature(peBuffer: Buffer): boolean {
  if (peBuffer.length < 0x100 || peBuffer.toString('ascii', 0, 2) !== 'MZ') {
    return false;
  }
  const peOffset = peBuffer.readUInt32LE(0x3c);
  if (
    peOffset + 24 + 128 > peBuffer.length ||
    peBuffer.toString('ascii', peOffset, peOffset + 4) !== 'PE\x00\x00'
  ) {
    return false;
  }
  const optionalHeaderOffset = peOffset + 24;
  const magic = peBuffer.readUInt16LE(optionalHeaderOffset);
  const dataDirOffset =
    magic === 0x10b
      ? optionalHeaderOffset + 96
      : magic === 0x20b
      ? optionalHeaderOffset + 112
      : -1;
  if (dataDirOffset < 0) return false;

  // IMAGE_DIRECTORY_ENTRY_SECURITY is DataDirectory[4] (8 bytes: fileOffset + size)
  const securityEntryOffset = dataDirOffset + 4 * 8;
  if (securityEntryOffset + 8 > peBuffer.length) {
    return false;
  }
  const certOffset = peBuffer.readUInt32LE(securityEntryOffset);
  const certSize = peBuffer.readUInt32LE(securityEntryOffset + 4);
  return certOffset > 0 && certSize > 8 && certOffset + certSize <= peBuffer.length;
}

function generateSignedDownloadUrl(
  secret: string,
  jobId: string,
  deviceId: string,
  expiresEpochSec: number
): string {
  const payload = `${jobId}|${deviceId}|${expiresEpochSec}`;
  const sig = crypto
    .createHmac('sha256', secret)
    .update(payload)
    .digest('hex');
  return `/api/agent/jobs/${encodeURIComponent(jobId)}/download?deviceId=${encodeURIComponent(
    deviceId
  )}&expires=${expiresEpochSec}&sig=${sig}`;
}

function verifySignedDownloadParams(
  secret: string,
  jobId: string,
  deviceId: string,
  expiresEpochSec: number,
  sig: string
): boolean {
  const nowSec = Math.floor(Date.now() / 1000);
  if (!jobId || !deviceId || !sig || !Number.isFinite(expiresEpochSec)) {
    return false;
  }
  if (nowSec > expiresEpochSec) {
    return false;
  }
  const payload = `${jobId}|${deviceId}|${expiresEpochSec}`;
  const expectedSig = crypto
    .createHmac('sha256', secret)
    .update(payload)
    .digest('hex');
  return expectedSig === sig;
}

function escapePdfText(text: string): string {
  return String(text || '')
    .replace(/[^\x20-\x7E]/g, ' ')
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)');
}

/**
 * Generates or decodes a valid, spec-compliant %PDF-1.4 binary Buffer for a PrintJob.
 * If the customer uploaded a base64 PDF in `fileDataUrl`, decodes and serves those exact bytes.
 * Otherwise, constructs a clean multi-page PDF document matching the job's pageCount & options.
 */
function buildPrintablePdfBuffer(job: PrintJob): Buffer {
  if (job.fileDataUrl && job.fileDataUrl.startsWith('data:application/pdf;base64,')) {
    const base64Part = job.fileDataUrl.slice('data:application/pdf;base64,'.length);
    const decoded = Buffer.from(base64Part, 'base64');
    if (decoded.length > 32 && decoded.subarray(0, 4).toString('ascii') === '%PDF') {
      return decoded;
    }
  }

  const totalPages = Math.max(1, Math.min(50, Number(job.pageCount) || 1));
  const isLetter = job.options?.paperSize === 'letter';
  const mediaWidth = isLetter ? 612 : 595;
  const mediaHeight = isLetter ? 792 : 842;

  const objects: string[] = [];
  // Obj 1: Catalog
  objects.push('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');
  // Obj 2: Pages placeholder (filled after creating page objects)
  objects.push('');
  // Obj 3: Font
  objects.push(
    '3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n'
  );

  const pageObjectIds: number[] = [];
  let nextObjId = 4;

  const rawLines = (job.contentPreview || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  for (let p = 1; p <= totalPages; p++) {
    const pageObjId = nextObjId++;
    const contentObjId = nextObjId++;
    pageObjectIds.push(pageObjId);

    const headerLine = `PrintXpress Production Job: ${job.queueToken || job.id} (Page ${p} of ${totalPages})`;
    const fileLine = `Document: ${job.fileName || 'Document.pdf'} | Size: ${(
      job.options?.paperSize || 'a4'
    ).toUpperCase()} | Mode: ${(job.options?.colorMode || 'bw').toUpperCase()} | Sides: ${
      job.options?.sides || 'single'
    } | Copies: ${job.options?.copies || 1}`;
    const customerLine = `Customer: ${job.customer?.name || 'Walk-In Customer'} | Station: ${
      job.stationId || 'MAIN'
    } | Payment: ${(job.payment?.status || 'paid').toUpperCase()}`;

    const bodyLines =
      rawLines.length > 0
        ? rawLines.slice(0, 18)
        : [
            'This PDF document was prepared by PrintXpress for automated Windows printing.',
            `Order ID: ${job.id}`,
            `Paper Size: ${(job.options?.paperSize || 'a4').toUpperCase()}`,
            `Color Mode: ${job.options?.colorMode === 'color' ? 'Full Color' : 'Black & White'}`,
            `Duplex Mode: ${job.options?.sides === 'duplex' ? 'Double-Sided (Duplex)' : 'Single-Sided'}`,
            `Page Range: ${job.options?.pageRange || 'All'}`,
            `Copies: ${job.options?.copies || 1}`,
          ];

    const streamOps: string[] = [
      'BT',
      '/F1 14 Tf',
      `50 ${mediaHeight - 60} Td`,
      `(${escapePdfText(headerLine)}) Tj`,
      '/F1 10 Tf',
      '0 -22 Td',
      `(${escapePdfText(fileLine)}) Tj`,
      '0 -16 Td',
      `(${escapePdfText(customerLine)}) Tj`,
      '0 -26 Td',
      '(--------------------------------------------------------------------------------) Tj',
    ];

    for (const line of bodyLines) {
      streamOps.push('0 -18 Td');
      streamOps.push(`(${escapePdfText(line.slice(0, 95))}) Tj`);
    }

    streamOps.push('ET');
    const streamContent = streamOps.join('\n') + '\n';
    const streamByteLen = Buffer.byteLength(streamContent, 'ascii');

    objects.push(
      `${pageObjId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${mediaWidth} ${mediaHeight}] /Resources << /Font << /F1 3 0 R >> >> /Contents ${contentObjId} 0 R >>\nendobj\n`
    );
    objects.push(
      `${contentObjId} 0 obj\n<< /Length ${streamByteLen} >>\nstream\n${streamContent}endstream\nendobj\n`
    );
  }

  objects[1] = `2 0 obj\n<< /Type /Pages /Kids [${pageObjectIds
    .map((id) => `${id} 0 R`)
    .join(' ')}] /Count ${totalPages} >>\nendobj\n`;

  let pdfString = '%PDF-1.4\n';
  const offsets: number[] = [0];
  for (const objStr of objects) {
    offsets.push(Buffer.byteLength(pdfString, 'ascii'));
    pdfString += objStr;
  }

  const xrefOffset = Buffer.byteLength(pdfString, 'ascii');
  pdfString += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i < offsets.length; i++) {
    pdfString += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdfString += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;

  return Buffer.from(pdfString, 'ascii');
}

function maskTokenDisplay(rawTokenOrMasked?: string): string {
  if (!rawTokenOrMasked) return 'pxa_61...';
  if (rawTokenOrMasked.endsWith('...')) return rawTokenOrMasked;
  const clean = rawTokenOrMasked.trim();
  if (clean.length <= 7) return `${clean}...`;
  return `${clean.slice(0, 6)}...`;
}

function decodeBase64DataUrl(
  value: string
): { contentType: string; body: Buffer } | null {
  const match = /^data:([^;,]+);base64,([\s\S]*)$/i.exec(value);
  if (!match) return null;
  return {
    contentType: match[1] || 'application/octet-stream',
    body: Buffer.from(match[2] || '', 'base64'),
  };
}

async function sha256Hex(value: Uint8Array): Promise<string> {
  const input = new Uint8Array(value.byteLength);
  input.set(value);
  const digest = await globalThis.crypto.subtle.digest('SHA-256', input);
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, '0')
  ).join('');
}

function bytesToDataUrl(body: Uint8Array, contentType: string): string {
  return `data:${contentType};base64,${Buffer.from(body).toString('base64')}`;
}

const AGENT_HEARTBEAT_STALE_MS = 45_000;

function getShopAgentDevicesFromList(
  shop: StoredShopAccount,
  agentDevices: StoredAgentDevice[]
): AgentDeviceInfo[] {
  const nowMs = Date.now();
  return agentDevices
    .filter(
      (d) =>
        !d.revoked &&
        (d.shopId === shop.id || d.shopEmail.toLowerCase() === shop.email.toLowerCase())
    )
    .map((d) => {
      const lastBeatIso = d.lastHeartbeatAt || d.lastSeenAt || d.pairedAt || new Date().toISOString();
      const lastBeatMs = new Date(lastBeatIso).getTime();
      const heartbeatAgeMs = Number.isFinite(lastBeatMs) ? Math.max(0, nowMs - lastBeatMs) : Infinity;
      const isHeartbeatFresh = heartbeatAgeMs <= AGENT_HEARTBEAT_STALE_MS;
      const isOnline = !d.revoked && d.status !== 'offline' && isHeartbeatFresh;
      const computedStatus: AgentDeviceInfo['status'] = isOnline
        ? d.status === 'degraded'
          ? 'degraded'
          : d.status === 'needs_attention'
          ? 'needs_attention'
          : 'online'
        : 'offline';
      const compName = d.computerName || d.deviceName || 'COUNTER-PC';
      const deviceSyncedPrinters = Array.isArray(shop.printers)
        ? shop.printers.filter(
            (p) =>
              !isVirtualNonHardwarePrinter(p) &&
              (p.agentDeviceId === d.deviceId || p.id.startsWith(`PRN-AGENT-${d.deviceId}-`))
          )
        : [];
      const deviceDefaultBw = deviceSyncedPrinters.find((p) => p.isDefaultBw)?.name;
      const deviceDefaultColor = deviceSyncedPrinters.find((p) => p.isDefaultColor)?.name;
      const mainPrn =
        deviceDefaultBw ||
        d.mainPrinter ||
        d.defaultPrinter ||
        deviceSyncedPrinters[0]?.name ||
        'Not selected';
      const colorPrn =
        deviceDefaultColor ||
        d.colorPrinter ||
        d.mainPrinter ||
        d.defaultPrinter ||
        deviceSyncedPrinters[0]?.name ||
        'Not selected';
      const discPrinters = Array.isArray(d.discoveredPrinters) ? d.discoveredPrinters : [];
      const prnDetails = Array.isArray(d.printerDetails) ? d.printerDetails : [];
      const detectedCount = Math.max(discPrinters.length, prnDetails.length);
      return {
        deviceId: d.deviceId,
        shopId: d.shopId,
        shopEmail: d.shopEmail,
        stationCode: d.stationCode,
        agentName: d.agentName || `Desktop app Â· ${compName}`,
        computerName: compName,
        deviceName: d.deviceName || compName,
        osVersion: d.osVersion || 'Windows 10/11 (x64)',
        agentVersion: d.agentVersion || '3.8.2',
        defaultPrinter: mainPrn,
        mainPrinter: mainPrn,
        colorPrinter: colorPrn,
        mainPrinterStatus: isOnline ? d.mainPrinterStatus || 'ONLINE' : 'OFFLINE',
        colorPrinterStatus: isOnline ? d.colorPrinterStatus || 'ONLINE' : 'OFFLINE',
        discoveredPrinters: discPrinters,
        printerDetails: prnDetails,
        status: computedStatus,
        stationRunning: d.stationRunning ?? true,
        currentActivity: isOnline
          ? d.currentActivity || 'Station active â€” polling print queue'
          : 'Offline â€” no recent heartbeat from Windows Agent',
        simulationMode: Boolean(d.simulationMode),
        lastSeenAt: d.lastSeenAt,
        lastHeartbeatAt: lastBeatIso,
        pairedAt: d.pairedAt,
        pollIntervalSeconds: d.pollIntervalSeconds || 3,
        pendingJobsCount: d.pendingJobsCount || 0,
        completedJobsCount: d.completedJobsCount || 0,
        successfulJobsCount: d.successfulJobsCount ?? d.completedJobsCount ?? 0,
        failedJobsCount: d.failedJobsCount || 0,
        lastError: d.lastError ?? null,
        lastSyncError: d.lastSyncError ?? null,
        lastPrintError: d.lastPrintError ?? d.lastError ?? null,
        lastSyncAt: d.lastSyncAt || lastBeatIso,
        windowsPrintersDetectedCount:
          typeof d.windowsPrintersDetectedCount === 'number'
            ? d.windowsPrintersDetectedCount
            : detectedCount,
        backendPrintersSyncedCount: deviceSyncedPrinters.length,
        maskedKey: d.maskedKey || 'pxa_61...',
        heartbeatHistory: Array.isArray(d.heartbeatHistory)
          ? d.heartbeatHistory.slice(0, 25)
          : [],
      };
    });
}

function isJobEligibleForWindowsAgent(job: PrintJob): boolean {
  if (job.status === 'cancelled' || job.status === 'completed') return false;
  if (job.heldForSpecialPaper && !job.releasedByAdmin) return false;
  const paymentVerified =
    job.payment?.status === 'paid' &&
    (job.payment?.verifiedByServer === true ||
      job.payment?.webhookSignatureVerified === true ||
      job.releasedByAdmin === true ||
      Boolean(job.payment?.paidAt));
  if (!paymentVerified && !job.releasedByAdmin) return false;
  const state = job.agentState || 'READY';
  return state === 'READY';
}

function hasAuthorizationHeader(req: express.Request): boolean {
  return String(req.headers.authorization || '').trim().length > 0;
}

// ---------------------------------------------------------------------------
// Real-Time & Background Automatic Subscription Expiration Engine
// ---------------------------------------------------------------------------
function evaluateShopSubscriptionAtClock(
  shop: StoredShopAccount,
  getServerNow: () => Date
): {
  changed: boolean;
  isExpired: boolean;
  enrichedSubscription: ShopSubscription;
} {
  const now = getServerNow();
  const nowMs = now.getTime();
  const sub = shop.subscription;
  const endMs = new Date(sub.subscriptionEndAt).getTime();

  let changed = false;
  if (sub.status !== 'expired' && nowMs >= endMs) {
    sub.status = 'expired';
    sub.updatedAt = now.toISOString();
    sub.trialUsed = true;
    changed = true;
  }

  const remainingMs = sub.status === 'expired' ? 0 : Math.max(0, endMs - nowMs);
  return {
    changed,
    isExpired: sub.status === 'expired',
    enrichedSubscription: {
      ...sub,
      remainingMs,
      serverTime: now.toISOString(),
    },
  };
}

// ---------------------------------------------------------------------------
// Backend Paper Tray Tracking & Automatic <10% Low Paper Alert Evaluation
// ---------------------------------------------------------------------------
function evaluateShopPaperTrayStatusAtClock(
  shop: StoredShopAccount,
  allJobs: PrintJob[],
  getServerNow: () => Date
): PaperTrayStatus {
  const totalPapersLoaded =
    typeof shop.shopSettings.totalPapersLoaded === 'number' &&
    shop.shopSettings.totalPapersLoaded >= 0
      ? shop.shopSettings.totalPapersLoaded
      : 500;

  const shopValidJobs = allJobs.filter(
    (j) =>
      j.status !== 'cancelled' &&
      j.payment?.status === 'paid' &&
      (!j.stationId ||
        j.stationId === shop.shopSettings.stationCode ||
        j.stationId === shop.shopSettings.shopSlug)
  );

  const totalPapersPrinted = shopValidJobs.reduce(
    (sum, j) => sum + (j.options?.effectivePages || j.pageCount || 1) * (j.options?.copies || 1),
    0
  );

  const remainingPapers = Math.max(0, totalPapersLoaded - totalPapersPrinted);
  const remainingPercent =
    totalPapersLoaded > 0
      ? Math.max(
          0,
          Math.min(100, Number(((remainingPapers / totalPapersLoaded) * 100).toFixed(1)))
        )
      : 0;

  const alertThresholdPercent = 10;
  const isLowPaperAlert = remainingPercent < alertThresholdPercent;

  let alertMessage: string | null = null;
  if (remainingPapers === 0) {
    alertMessage = `Out of Paper Alert: Printer paper tray is empty (0 of ${totalPapersLoaded} sheets remaining â€” 0%). Please notify the counter staff to reload paper.`;
  } else if (isLowPaperAlert) {
    alertMessage = `Low Paper Alert: Remaining paper count has fallen below 10% (${remainingPapers} of ${totalPapersLoaded} sheets left â€” ${remainingPercent}%).`;
  }

  const status: PaperTrayStatus = {
    totalPapersLoaded,
    totalPapersPrinted,
    remainingPapers,
    remainingPercent,
    isLowPaperAlert,
    alertThresholdPercent,
    alertMessage,
    updatedAt: getServerNow().toISOString(),
  };

  shop.paperTrayStatus = status;
  return status;
}

export interface PrintXpressAppOptions {
  adminBootstrapPassword?: string;
  agentSignedUrlSecret?: string;
  production?: boolean;
  serveFrontend?: boolean;
  staticDirectory?: string;
  developmentMiddleware?: express.RequestHandler;
  fileStorage?: PrintXpressFileStorage;
  readInstallerAsset?: (relativePath: string) => Promise<Buffer | null>;
  getInstallerSha256?: () => Promise<string | null>;
  logSanitizedErrorDiagnostics?: boolean;
}

export async function createApp(
  repository: PrintXpressRepository,
  options: PrintXpressAppOptions = {}
) {
  const isProductionRuntime =
    options.production ??
    (process.env.NODE_ENV === 'production' ||
      process.env.npm_lifecycle_event === 'start');
  const configuredAgentSignedUrlSecret =
    options.agentSignedUrlSecret ?? process.env.AGENT_SIGNED_URL_SECRET;
  if (
    configuredAgentSignedUrlSecret &&
    Buffer.byteLength(configuredAgentSignedUrlSecret, 'utf8') < 32
  ) {
    throw new Error('AGENT_SIGNED_URL_SECRET must be at least 32 bytes long.');
  }
  if (isProductionRuntime && !configuredAgentSignedUrlSecret) {
    throw new Error(
      'AGENT_SIGNED_URL_SECRET must be set to a strong random value of at least 32 bytes in production.'
    );
  }
  const agentSignedUrlSecret =
    configuredAgentSignedUrlSecret || crypto.randomBytes(32).toString('hex');
  const fileStorage = options.fileStorage;
  const readInstallerAsset =
    options.readInstallerAsset ||
    (async (relativePath: string): Promise<Buffer | null> => {
      const absolutePath = path.join(moduleDirectory, relativePath);
      return fs.existsSync(absolutePath) ? fs.readFileSync(absolutePath) : null;
    });
  const initializedDatabase = await repository.initialize();
  const initialPlatformSettings = initializedDatabase.platformSettings;
  if (
    !initialPlatformSettings.adminPasswordHash &&
    !initialPlatformSettings.adminPassword
  ) {
    const bootstrapPassword = options.adminBootstrapPassword?.trim();
    if (!bootstrapPassword || new TextEncoder().encode(bootstrapPassword).byteLength < 32) {
      throw new Error(
        'PRINTXPRESS_ADMIN_BOOTSTRAP_PASSWORD must contain at least 32 bytes when initializing an admin account.'
      );
    }

    const settings = {
      ...initialPlatformSettings,
      adminPasswordHash: await hashPassword(bootstrapPassword),
    };
    delete settings.adminPassword;
    await repository.updatePlatformSettings(settings);
  }

  const app = express();
  const getRepositoryServerNow = async () =>
    getServerNowFromSettings(await repository.getPlatformSettings());
  const storeJobFile = async (
    job: PrintJob
  ): Promise<{ value: PrintJob; uploadedKey?: string }> => {
    if (!fileStorage || !job.fileDataUrl) return { value: job };
    const dataUrl = decodeBase64DataUrl(job.fileDataUrl);
    if (!dataUrl) return { value: job };
    const key = `jobs/${encodeURIComponent(job.id)}/${crypto.randomUUID()}`;
    const sha256 = await sha256Hex(dataUrl.body);
    await fileStorage.put(key, dataUrl.body, {
      contentType: dataUrl.contentType,
      sha256,
    });
    const value: PrintJob = {
      ...job,
      fileStorageKey: key,
      fileStorageContentType: dataUrl.contentType,
      fileSha256: sha256,
      fileStorageCleanupKeys: [
        ...new Set([
          ...(job.fileStorageCleanupKeys || []),
          ...(job.fileStorageKey && job.fileStorageKey !== key ? [job.fileStorageKey] : []),
        ]),
      ],
    };
    delete value.fileDataUrl;
    return { value, uploadedKey: key };
  };
  const loadJobPdf = async (job: PrintJob): Promise<Buffer> => {
    if (!job.fileStorageKey) return buildPrintablePdfBuffer(job);
    if (!fileStorage) {
      throw new Error('The stored job document requires an object storage service.');
    }
    const object = await fileStorage.get(job.fileStorageKey);
    if (!object) throw new Error(`Stored job document "${job.id}" was not found.`);
    const actualHash = await sha256Hex(object.body);
    if (job.fileSha256 && actualHash !== job.fileSha256) {
      throw new Error(`Stored job document "${job.id}" failed its SHA-256 integrity check.`);
    }
    return Buffer.from(object.body);
  };
  const toApiJob = async (job: PrintJob): Promise<PrintJob> => {
    if (!job.fileStorageKey || !fileStorage) return job;
    if (!job.fileSha256) {
      throw new Error(`Stored job document "${job.id}" is missing its SHA-256 metadata.`);
    }
    const object = await fileStorage.get(job.fileStorageKey);
    if (!object) throw new Error(`Stored job document "${job.id}" was not found.`);
    if ((await sha256Hex(object.body)) !== job.fileSha256) {
      throw new Error(`Stored job document "${job.id}" failed its SHA-256 integrity check.`);
    }
    const apiJob: PrintJob = {
      ...job,
      fileDataUrl: bytesToDataUrl(
        object.body,
        job.fileStorageContentType || object.contentType
      ),
    };
    delete apiJob.fileStorageKey;
    delete apiJob.fileStorageContentType;
    delete apiJob.fileStorageCleanupKeys;
    return apiJob;
  };
  const toApiJobs = async (jobs: PrintJob[]): Promise<PrintJob[]> =>
    Promise.all(jobs.map((job) => toApiJob(job)));
  const toApiPlatformSettings = async (
    settings: PlatformSettings
  ): Promise<PlatformSettings> => {
    if (!settings.planPaymentQrObjectKey) return settings;
    if (!fileStorage) {
      throw new Error('The stored payment QR requires an object storage service.');
    }
    const object = await fileStorage.get(settings.planPaymentQrObjectKey);
    if (!object) throw new Error('The stored payment QR image was not found.');
    const actualHash = await sha256Hex(object.body);
    if (settings.planPaymentQrSha256 && actualHash !== settings.planPaymentQrSha256) {
      throw new Error('The stored payment QR image failed its SHA-256 integrity check.');
    }
    return {
      ...settings,
      planPaymentQrDataUrl: bytesToDataUrl(
        object.body,
        settings.planPaymentQrContentType || object.contentType
      ),
    };
  };
  const runFileCleanupQueue = async (): Promise<void> => {
    const pending = await repository.listPendingR2CleanupKeys();
    if (pending.length > 0 && !fileStorage) {
      throw new Error('Pending file cleanup requires an object storage service.');
    }
    const failures: string[] = [];
    for (const key of pending) {
      try {
        await fileStorage!.delete(key);
        await repository.removePendingR2CleanupKey(key);
      } catch {
        failures.push(key);
      }
    }
    if (failures.length > 0) {
      console.error(`Object storage cleanup remains pending for ${failures.length} object(s).`);
      throw new Error('Object storage cleanup is pending and will be retried.');
    }
  };
  const cleanupRetiredJobFiles = async (job: PrintJob): Promise<void> => {
    if (!fileStorage || !job.fileStorageCleanupKeys?.length) return;
    const pending: string[] = [];
    for (const key of job.fileStorageCleanupKeys) {
      try {
        await fileStorage.delete(key);
      } catch {
        pending.push(key);
      }
    }
    if (pending.length !== job.fileStorageCleanupKeys.length) {
      try {
        await repository.upsertJob({ ...job, fileStorageCleanupKeys: pending });
      } catch {
        console.error('Failed to persist cleanup status for a replaced job document.');
      }
    }
    if (pending.length > 0) {
      console.error(`Object storage cleanup remains pending for ${pending.length} replaced job file(s).`);
    }
  };
  const rollbackFileUpload = async (key: string, context: string): Promise<void> => {
    if (!fileStorage) return;
    try {
      await fileStorage.delete(key);
    } catch {
      console.error(context);
      try {
        await repository.queuePendingR2CleanupKey(key);
      } catch {
        console.error('Failed to record pending cleanup for an uncommitted file upload.');
      }
    }
  };
  const evaluateShopSubscriptionFromRepository = async (shop: StoredShopAccount) => {
    const now = await getRepositoryServerNow();
    const result = evaluateShopSubscriptionAtClock(shop, () => now);
    if (result.changed) {
      await repository.commitEntityChanges([
        { collection: 'shops', key: shop.id, value: shop },
      ]);
    }
    return result;
  };
  const evaluateShopPaperTrayStatusFromRepository = async (
    shop: StoredShopAccount,
    jobs: PrintJob[]
  ) => {
    const now = await getRepositoryServerNow();
    const status = evaluateShopPaperTrayStatusAtClock(shop, jobs, () => now);
    await repository.commitEntityChanges([
      { collection: 'shops', key: shop.id, value: shop },
    ]);
    return status;
  };
  const getShopAgentDevicesFromRepository = async (shop: StoredShopAccount) =>
    getShopAgentDevicesFromList(shop, await repository.listAgentDevices());
  const saveShopOrder = async (shops: StoredShopAccount[]) =>
    repository.commitEntityChanges(
      shops.map((shop, position) => ({
        collection: 'shops',
        key: shop.id,
        value: shop,
        position,
      }))
    );
  const saveJobOrder = async (jobs: PrintJob[]) => {
    const uploadedKeys: string[] = [];
    const storedJobs: PrintJob[] = [];
    try {
      for (const job of jobs) {
        const stored = await storeJobFile(job);
        storedJobs.push(stored.value);
        if (stored.uploadedKey) uploadedKeys.push(stored.uploadedKey);
      }
      await repository.commitEntityChanges(
        storedJobs.map((job, position) => ({
          collection: 'jobs',
          key: job.id,
          value: job,
          position,
        }))
      );
      for (const job of storedJobs) await cleanupRetiredJobFiles(job);
    } catch (error) {
      if (fileStorage) {
        for (const key of uploadedKeys) {
          await rollbackFileUpload(
            key,
            'Failed to remove an uncommitted job upload.'
          );
        }
      }
      throw error;
    }
  };
  const deleteJobAndFile = async (jobId: string): Promise<void> => {
    await repository.deleteJob(jobId);
    await runFileCleanupQueue();
  };
  const resetOperationalData = async (): Promise<void> => {
    await repository.resetOperationalData();
    await runFileCleanupQueue();
  };
  const authenticateAgentRequestFromRepository = async (req: express.Request) => {
    const authHeader = String(req.headers.authorization || '').trim();
    if (!authHeader.toLowerCase().startsWith('bearer ')) return null;
    const rawToken = authHeader.slice(7).trim();
    if (!rawToken) return null;

    const tokenHash = hashAgentToken(rawToken);
    const device = (await repository.listAgentDevices()).find(
      (item) =>
        !item.revoked &&
        constantTimeTokenHashEqual(item.accessTokenHash, tokenHash) &&
        !(Array.isArray(item.previousAccessTokenHashes) &&
          item.previousAccessTokenHashes.includes(tokenHash))
    );
    if (!device) return null;

    const expiresMs = new Date(device.accessTokenExpiresAt).getTime();
    if (!Number.isFinite(expiresMs) || Date.now() > expiresMs) return null;

    const shop =
      (await repository.getShopById(device.shopId)) ||
      (await repository.getShopByEmail(device.shopEmail));
    if (!shop) return null;
    return { device, shop };
  };
  const authenticateAgentRequest = authenticateAgentRequestFromRepository;
  const verifyAndUpgradeShopPassword = async (
    shop: StoredShopAccount,
    password: string
  ): Promise<StoredShopAccount | null> => {
    const verification = await verifyPassword(password, shop.passwordHash, shop.password);
    if (!verification.valid) return null;
    if (!verification.needsUpgrade && shop.password === undefined) return shop;

    const hash = shop.passwordHash || (await hashPassword(password));
    const expected = expectedPasswordCredential(shop.passwordHash, shop.password);
    const upgraded = await repository.setShopPasswordHash(shop.id, expected, hash);
    const current = await repository.getShopById(shop.id);

    if (!current) return null;
    if (upgraded) return current;

    const latestVerification = await verifyPassword(
      password,
      current.passwordHash,
      current.password
    );
    return latestVerification.valid ? current : null;
  };
  const verifyAndUpgradeAdminPassword = async (
    settings: PlatformSettings,
    password: string
  ): Promise<boolean> => {
    const verification = await verifyPassword(
      password,
      settings.adminPasswordHash,
      settings.adminPassword
    );
    if (!verification.valid) return false;
    if (!verification.needsUpgrade && settings.adminPassword === undefined) return true;

    const hash = settings.adminPasswordHash || (await hashPassword(password));
    const expected = expectedPasswordCredential(
      settings.adminPasswordHash,
      settings.adminPassword
    );
    const upgraded = await repository.setAdminPasswordHash(expected, hash);
    const current = await repository.getPlatformSettings();
    if (upgraded) return true;

    const latestVerification = await verifyPassword(
      password,
      current.adminPasswordHash,
      current.adminPassword
    );
    return latestVerification.valid;
  };
  const runSubscriptionExpirySweep = async () => {
    const shops = await repository.listShops();
    for (const shop of shops) {
      const result = await evaluateShopSubscriptionFromRepository(shop);
      if (result.changed) {
        console.log(
          `[SubscriptionScheduler] Automatically expired subscription for ${shop.email} (${shop.subscription.planDisplayName}) at ${(await getRepositoryServerNow()).toISOString()}`
        );
      }
    }
  };
  const asyncRoute = (
    handler: (req: express.Request, res: express.Response) => Promise<void>
  ): express.RequestHandler => (req, res, next) => {
    void handler(req, res).catch(next);
  };

  app.locals.runSubscriptionExpirySweep = runSubscriptionExpirySweep;

  app.use(express.json({ limit: '25mb' }));

  // ---------------------------------------------------------------------------
  // 1. GET /api/state â€” Fetch current shop config, subscription, jobs & platform UPI ID
  // ---------------------------------------------------------------------------
  app.get('/api/state', asyncRoute(async (req, res) => {
    await runSubscriptionExpirySweep();

    const emailParam = String(req.query.email || '').trim().toLowerCase();
    const stationParam = String(req.query.station || '').trim().toLowerCase();
    const [shops, jobs, transactions, pairingCodes, platformSettings] = await Promise.all([
      repository.listShops(),
      repository.listJobs(),
      repository.listTransactions(),
      repository.listPairingCodes(),
      repository.getPlatformSettings(),
    ]);
    const apiPlatformSettings = await toApiPlatformSettings(platformSettings);

    let shop: StoredShopAccount | undefined;
    if (emailParam) {
      shop = shops.find((s) => s.email.toLowerCase() === emailParam);
    }
    if (!shop && stationParam) {
      shop = shops.find(
        (s) =>
          s.shopSettings.shopSlug.toLowerCase() === stationParam ||
          s.shopSettings.stationCode.toLowerCase() === stationParam
      );
    }
    if (!shop && shops.length > 0) {
      shop = shops[0];
    }

    if (!shop) {
      res.json({
        platformSettings: {
          planPaymentUpiId: platformSettings.planPaymentUpiId,
          planPaymentQrDataUrl:
            apiPlatformSettings.planPaymentQrDataUrl !== undefined
              ? apiPlatformSettings.planPaymentQrDataUrl
              : DEFAULT_PLATFORM_QR_URL,
          planPaymentQrFileName:
            apiPlatformSettings.planPaymentQrFileName || 'PrintXpress_Plan_Payment_QR.jpeg',
          serverTime: getServerNowFromSettings(platformSettings).toISOString(),
          testClockOffsetMs: platformSettings.testClockOffsetMs || 0,
        },
        shop: null,
        jobs: [],
      });
      return;
    }

    const { isExpired, enrichedSubscription } =
      await evaluateShopSubscriptionFromRepository(shop);

    // If subscription is expired, protected print queue jobs are withheld from dashboard
    const shopJobs = isExpired
      ? []
      : jobs.filter(
          (j) =>
            !j.stationId ||
            j.stationId === shop!.shopSettings.stationCode ||
            j.stationId === shop!.shopSettings.shopSlug
        );

    const shopTransactions = transactions.filter(
      (t) => t.shopEmail.toLowerCase() === shop!.email.toLowerCase()
    );
    const paperTrayStatus = await evaluateShopPaperTrayStatusFromRepository(shop, jobs);
    const agentDevices = getShopAgentDevicesFromList(
      shop,
      await repository.listAgentDevices()
    );
    const nowMs = Date.now();
    const agentPairingCodes = pairingCodes.filter(
      (c) =>
        !c.consumed &&
        (c.shopId === shop!.id || (c.shopEmail || '').toLowerCase() === shop!.email.toLowerCase()) &&
        new Date(c.expiresAt).getTime() > nowMs
    );
    const apiShopJobs = await toApiJobs(shopJobs);

    res.json({
      platformSettings: {
        planPaymentUpiId: platformSettings.planPaymentUpiId,
        planPaymentQrDataUrl:
          apiPlatformSettings.planPaymentQrDataUrl !== undefined
            ? apiPlatformSettings.planPaymentQrDataUrl
            : DEFAULT_PLATFORM_QR_URL,
        planPaymentQrFileName:
          apiPlatformSettings.planPaymentQrFileName || 'PrintXpress_Plan_Payment_QR.jpeg',
        serverTime: getServerNowFromSettings(platformSettings).toISOString(),
        testClockOffsetMs: platformSettings.testClockOffsetMs || 0,
      },
      shop: {
        id: shop.id,
        email: shop.email,
        shopSettings: shop.shopSettings,
        pricingConfig: shop.pricingConfig,
        printers: shop.printers,
        subscription: enrichedSubscription,
        paperTrayStatus,
        transactions: shopTransactions,
        agentDevices,
        agentPairingCodes,
      },
      jobs: apiShopJobs,
    });
  }));

  // ---------------------------------------------------------------------------
  // 1A. POST /api/platform/login â€” Authenticate Website Admin (/admin)
  // ---------------------------------------------------------------------------
  app.post('/api/platform/login', asyncRoute(async (req, res) => {
    const cleanEmail = String(req.body?.email || '').trim().toLowerCase();
    const cleanPassword = String(req.body?.password || '').trim();

    if (!cleanEmail || !cleanPassword) {
      res.status(400).json({ error: 'Please enter Website Admin email and password.' });
      return;
    }

    const platformSettings = await repository.getPlatformSettings();
    const configuredEmail = platformSettings.adminEmail.toLowerCase();
    const bootstrapPassword = options.adminBootstrapPassword?.trim();
    let passwordValid = false;
    try {
      passwordValid =
        !!bootstrapPassword &&
        cleanPassword === bootstrapPassword &&
        cleanEmail === configuredEmail;
      if (!passwordValid) {
        passwordValid = await verifyAndUpgradeAdminPassword(
          platformSettings,
          cleanPassword
        );
      }
    } catch {
      passwordValid = false;
    }
    if (
      cleanEmail !== configuredEmail ||
      !passwordValid
    ) {
      res.status(401).json({
        error: 'Invalid Website Admin email or password.',
      });
      return;
    }

    res.json({
      ok: true,
      adminEmail: platformSettings.adminEmail,
    });
  }));

  // ---------------------------------------------------------------------------
  // 1B. POST /api/platform/change-password â€” Update Website Admin email & password
  // ---------------------------------------------------------------------------
  app.post('/api/platform/change-password', asyncRoute(async (req, res) => {
    const currentPassword = String(req.body?.currentPassword || '').trim();
    const newEmail = String(req.body?.newEmail || '').trim().toLowerCase();
    const newPassword = String(req.body?.newPassword || '').trim();

    const platformSettings = await repository.getPlatformSettings();
    if (
      !currentPassword ||
      !(await verifyPassword(
        currentPassword,
        platformSettings.adminPasswordHash,
        platformSettings.adminPassword
      )).valid
    ) {
      res.status(401).json({ error: 'Current Website Admin password is incorrect.' });
      return;
    }

    if (!newPassword || newPassword.length < 4) {
      res.status(400).json({ error: 'New password must be at least 4 characters.' });
      return;
    }

    const newPasswordHash = await hashPassword(newPassword);
    const expected = expectedPasswordCredential(
      platformSettings.adminPasswordHash,
      platformSettings.adminPassword
    );
    const updated = await repository.setAdminPasswordHash(expected, newPasswordHash, {
      adminEmail: newEmail || platformSettings.adminEmail,
    });
    if (!updated) {
      res.status(401).json({ error: 'Current Website Admin password is incorrect.' });
      return;
    }
    const updatedSettings = await repository.getPlatformSettings();
    res.json({
      ok: true,
      adminEmail: updatedSettings.adminEmail,
    });
  }));

  // ---------------------------------------------------------------------------
  // 1C. GET /api/platform/overview â€” Website Admin Dashboard data
  // ---------------------------------------------------------------------------
  app.get('/api/platform/overview', asyncRoute(async (_req, res) => {
    await runSubscriptionExpirySweep();

    const [shops, transactions, usedTrialEmails, jobs, platformSettings] = await Promise.all([
      repository.listShops(),
      repository.listTransactions(),
      repository.listUsedTrialEmails(),
      repository.listJobs(),
      repository.getPlatformSettings(),
    ]);
    const apiPlatformSettings = await toApiPlatformSettings(platformSettings);
    const shopsSummary = await Promise.all(shops.map(async (s) => {
      const { enrichedSubscription } = await evaluateShopSubscriptionFromRepository(s);
      return {
        id: s.id,
        email: s.email,
        shopName: s.shopSettings.shopName,
        location: s.shopSettings.address || s.shopSettings.counterName,
        planName: enrichedSubscription.planDisplayName,
        upiId: s.shopSettings.upiId,
        stationCode: s.shopSettings.stationCode,
        bwRate: s.pricingConfig.sheetRates.a4_bw_single,
        colorRate: s.pricingConfig.sheetRates.a4_color_single,
        printersCount: Array.isArray(s.printers) ? s.printers.length : 0,
        createdAt: s.createdAt,
        subscription: enrichedSubscription,
      };
    }));

    res.json({
      platformSettings: {
        planPaymentUpiId: platformSettings.planPaymentUpiId,
        planPaymentQrDataUrl:
          apiPlatformSettings.planPaymentQrDataUrl !== undefined
            ? apiPlatformSettings.planPaymentQrDataUrl
            : DEFAULT_PLATFORM_QR_URL,
        planPaymentQrFileName:
          apiPlatformSettings.planPaymentQrFileName || 'PrintXpress_Plan_Payment_QR.jpeg',
        adminEmail: platformSettings.adminEmail,
        serverTime: getServerNowFromSettings(platformSettings).toISOString(),
        testClockOffsetMs: platformSettings.testClockOffsetMs || 0,
      },
      shops: shopsSummary,
      transactions,
      usedTrialEmails,
      totalJobsCount: jobs.length,
    });
  }));

  // ---------------------------------------------------------------------------
  // 1D. PUT /api/platform/settings â€” Update Website Admin Plan Payment UPI ID, Scanner QR & Credentials
  // ---------------------------------------------------------------------------
  app.put('/api/platform/settings', asyncRoute(async (req, res) => {
    const currentSettings = await repository.getPlatformSettings();
    const requestedAdminPassword =
      typeof req.body?.adminPassword === 'string'
        ? req.body.adminPassword.trim()
        : '';
    const expectedAdminCredential = requestedAdminPassword
      ? expectedPasswordCredential(
          currentSettings.adminPasswordHash,
          currentSettings.adminPassword
        )
      : null;
    let requestedAdminPasswordHash: string | null = null;
    if (requestedAdminPassword) {
      const currentPassword = String(req.body?.currentPassword || '').trim();
      const verification = await verifyPassword(
        currentPassword,
        currentSettings.adminPasswordHash,
        currentSettings.adminPassword
      );
      if (!currentPassword || !verification.valid) {
        res.status(401).json({ error: 'Current Website Admin password is incorrect.' });
        return;
      }
      requestedAdminPasswordHash = await hashPassword(requestedAdminPassword);
    }
    const cleanUpi = String(
      req.body?.planPaymentUpiId ?? currentSettings.planPaymentUpiId
    ).trim();

    const existingQrUrl =
      currentSettings.planPaymentQrDataUrl !== undefined
        ? currentSettings.planPaymentQrDataUrl
        : currentSettings.planPaymentQrObjectKey
          ? ''
          : DEFAULT_PLATFORM_QR_URL;
    const existingQrName =
      currentSettings.planPaymentQrFileName || 'PrintXpress_Plan_Payment_QR.jpeg';
    const explicitlyRemovingQr = Boolean(req.body?.removePlanPaymentQr);

    let nextQrUrl = existingQrUrl;
    let nextQrName = existingQrName;
    let nextQrObjectKey = currentSettings.planPaymentQrObjectKey;
    let nextQrContentType = currentSettings.planPaymentQrContentType;
    let nextQrSha256 = currentSettings.planPaymentQrSha256;
    let nextQrSizeBytes = currentSettings.planPaymentQrSizeBytes;
    const pendingQrCleanupKeys = new Set(currentSettings.pendingR2CleanupKeys || []);
    let uploadedQrKey: string | undefined;
    if (explicitlyRemovingQr) {
      nextQrUrl = '';
      nextQrName = '';
      nextQrObjectKey = undefined;
      nextQrContentType = undefined;
      nextQrSha256 = undefined;
      nextQrSizeBytes = undefined;
    } else if (
      typeof req.body?.planPaymentQrDataUrl === 'string' &&
      req.body.planPaymentQrDataUrl.trim().length > 0
    ) {
      nextQrUrl = req.body.planPaymentQrDataUrl.trim();
      nextQrName =
        String(req.body?.planPaymentQrFileName || '').trim() || 'PrintXpress_Plan_Payment_QR.png';
      nextQrObjectKey = undefined;
      nextQrContentType = undefined;
      nextQrSha256 = undefined;
      nextQrSizeBytes = undefined;
      const qrData = decodeBase64DataUrl(nextQrUrl);
      if (fileStorage && qrData) {
        const key = `payment-qr/${crypto.randomUUID()}`;
        const sha256 = await sha256Hex(qrData.body);
        await fileStorage.put(key, qrData.body, {
          contentType: qrData.contentType,
          sha256,
        });
        uploadedQrKey = key;
        nextQrUrl = '';
        nextQrObjectKey = key;
        nextQrContentType = qrData.contentType;
        nextQrSha256 = sha256;
        nextQrSizeBytes = qrData.body.length;
      }
    }
    if (
      currentSettings.planPaymentQrObjectKey &&
      currentSettings.planPaymentQrObjectKey !== nextQrObjectKey
    ) {
      pendingQrCleanupKeys.add(currentSettings.planPaymentQrObjectKey);
    }

    const updatedSettings = {
      ...currentSettings,
      planPaymentUpiId: cleanUpi || currentSettings.planPaymentUpiId,
      planPaymentQrDataUrl: nextQrUrl,
      planPaymentQrFileName: nextQrName,
      planPaymentQrObjectKey: nextQrObjectKey,
      planPaymentQrContentType: nextQrContentType,
      planPaymentQrSha256: nextQrSha256,
      planPaymentQrSizeBytes: nextQrSizeBytes,
      pendingR2CleanupKeys: [...pendingQrCleanupKeys],
      ...(req.body?.adminEmail
        ? { adminEmail: String(req.body.adminEmail).trim().toLowerCase() }
        : {}),
    };
    if (requestedAdminPasswordHash) {
      updatedSettings.adminPasswordHash = requestedAdminPasswordHash;
      delete updatedSettings.adminPassword;
    }
    let saved = true;
    if (requestedAdminPasswordHash && expectedAdminCredential) {
      const settingsPatch = {
        planPaymentUpiId: updatedSettings.planPaymentUpiId,
        planPaymentQrDataUrl: updatedSettings.planPaymentQrDataUrl,
        planPaymentQrFileName: updatedSettings.planPaymentQrFileName,
        planPaymentQrObjectKey: updatedSettings.planPaymentQrObjectKey,
        planPaymentQrContentType: updatedSettings.planPaymentQrContentType,
        planPaymentQrSha256: updatedSettings.planPaymentQrSha256,
        planPaymentQrSizeBytes: updatedSettings.planPaymentQrSizeBytes,
        pendingR2CleanupKeys: updatedSettings.pendingR2CleanupKeys,
        adminEmail: updatedSettings.adminEmail,
        testClockOffsetMs: updatedSettings.testClockOffsetMs,
      };
      try {
        saved = await repository.setAdminPasswordHash(
          expectedAdminCredential,
          requestedAdminPasswordHash,
          settingsPatch
        );
      } catch (error) {
        if (uploadedQrKey) {
          await rollbackFileUpload(
            uploadedQrKey,
            'Failed to remove an uncommitted payment QR upload.'
          );
        }
        throw error;
      }
    } else {
      try {
        await repository.updatePlatformSettings(updatedSettings);
      } catch (error) {
        if (uploadedQrKey) {
          await rollbackFileUpload(
            uploadedQrKey,
            'Failed to remove an uncommitted payment QR upload.'
          );
        }
        throw error;
      }
    }
    if (!saved) {
      if (uploadedQrKey) {
        await rollbackFileUpload(
          uploadedQrKey,
          'Failed to remove an uncommitted payment QR upload.'
        );
      }
      res.status(401).json({ error: 'Current Website Admin password is incorrect.' });
      return;
    }
    const savedSettings = await repository.getPlatformSettings();
    await runFileCleanupQueue();
    const apiSavedSettings = await toApiPlatformSettings(savedSettings);
    res.json({
      platformSettings: {
        planPaymentUpiId: apiSavedSettings.planPaymentUpiId,
        planPaymentQrDataUrl: apiSavedSettings.planPaymentQrDataUrl,
        planPaymentQrFileName: apiSavedSettings.planPaymentQrFileName,
        adminEmail: apiSavedSettings.adminEmail,
      },
    });
  }));

  // ---------------------------------------------------------------------------
  // 1E. DELETE /api/platform/shops/:id â€” Delete a registered shop from Website Admin
  // ---------------------------------------------------------------------------
  app.delete('/api/platform/shops/:id', asyncRoute(async (req, res) => {
    const { id } = req.params;
    await repository.deleteShopAndRelatedData(id);
    res.json({ ok: true });
  }));

  // ---------------------------------------------------------------------------
  // 1F. POST /api/subscription/check-eligibility â€” Check if email already used 7-Day Free Trial
  // ---------------------------------------------------------------------------
  app.post('/api/subscription/check-eligibility', asyncRoute(async (req, res) => {
    const cleanEmail = String(req.body?.email || '').trim().toLowerCase();
    if (!cleanEmail) {
      res.json({ trialEligible: true, trialUsed: false });
      return;
    }
    const [existingShop, usedTrial] = await Promise.all([
      repository.getShopByEmail(cleanEmail),
      repository.hasUsedTrialEmail(cleanEmail),
    ]);
    const hasUsedTrial =
      usedTrial || Boolean(existingShop?.subscription?.trialUsed);
    res.json({
      trialEligible: !hasUsedTrial,
      trialUsed: hasUsedTrial,
    });
  }));

  // ---------------------------------------------------------------------------
  // 1G. POST /api/subscription/test-clock â€” Controlled Backend Clock & Expiry Simulator
  // ---------------------------------------------------------------------------
  app.post('/api/subscription/test-clock', asyncRoute(async (req, res) => {
    const action = String(req.body?.action || '').trim();
    const targetEmail = String(req.body?.email || '').trim().toLowerCase();
    const platformSettings = await repository.getPlatformSettings();

    if (action === 'reset') {
      platformSettings.testClockOffsetMs = 0;
    } else if (action === 'advance_7_days') {
      platformSettings.testClockOffsetMs =
        Number(platformSettings.testClockOffsetMs || 0) + SEVEN_DAYS_MS + 5000;
    } else if (action === 'advance_31_days') {
      platformSettings.testClockOffsetMs =
        Number(platformSettings.testClockOffsetMs || 0) + 32 * 24 * 60 * 60 * 1000;
    } else if (action === 'advance_366_days') {
      platformSettings.testClockOffsetMs =
        Number(platformSettings.testClockOffsetMs || 0) + 366 * 24 * 60 * 60 * 1000;
    } else if (action === 'expire_now' && targetEmail) {
      const targetShop = await repository.getShopByEmail(targetEmail);
      if (targetShop) {
        const pastIso = new Date(
          getServerNowFromSettings(platformSettings).getTime() - 1000
        ).toISOString();
        targetShop.subscription.subscriptionEndAt = pastIso;
        if (targetShop.subscription.currentPlan === 'free_trial') {
          targetShop.subscription.trialEndAt = pastIso;
        }
        await repository.upsertShop(targetShop);
      }
    }

    await repository.updatePlatformSettings(platformSettings);
    await runSubscriptionExpirySweep();
    const savedSettings = await repository.getPlatformSettings();

    res.json({
      ok: true,
      serverTime: getServerNowFromSettings(savedSettings).toISOString(),
      testClockOffsetMs: savedSettings.testClockOffsetMs || 0,
    });
  }));

  // ---------------------------------------------------------------------------
  // 2. POST /api/auth/register â€” Register a new shop from the 6-step wizard
  // ---------------------------------------------------------------------------
  app.post('/api/auth/register', asyncRoute(async (req, res) => {
    const body = req.body || {};
    const cleanEmail = String(body.email || '').trim().toLowerCase();
    const cleanPassword = String(body.password || '').trim();

    if (!cleanEmail || !cleanPassword) {
      res.status(400).json({ error: 'Shop email and password are required.' });
      return;
    }

    let shopSettings: ShopSettings;
    let pricingConfig: PricingConfig;

    if (body.shopSettings && typeof body.shopSettings === 'object') {
      shopSettings = {
        ...DEFAULT_SHOP_SETTINGS,
        ...body.shopSettings,
      };
    } else {
      const cleanShopName = String(body.shopName || 'PrintXpress Shop').trim();
      const cleanLocation = String(body.location || 'Main Campus').trim();
      const slug =
        cleanShopName
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/^-|-$/g, '') || 'printxpress-shop';

      shopSettings = {
        ...DEFAULT_SHOP_SETTINGS,
        shopName: cleanShopName,
        counterName: cleanLocation,
        address: cleanLocation,
        ownerName: String(body.ownerName || 'Shop Owner').trim(),
        shopSlug: slug,
        upiId: String(body.upiId || '').trim() || 'shop@upi',
        stationCode: `PX-${slug.toUpperCase().slice(0, 8)}`,
        planName: body.planName || 'Monthly Plan',
        autoPrintPaidJobs: true,
      };
    }

    const requestedPlanInfo = normalizePlanInfo(shopSettings.planName);
    const [existingShop, usedTrial] = await Promise.all([
      repository.getShopByEmail(cleanEmail),
      repository.hasUsedTrialEmail(cleanEmail),
    ]);
    const hasUsedTrial = usedTrial || Boolean(existingShop?.subscription?.trialUsed);

    // Enforce One-Time Free Trial Restriction
    if (requestedPlanInfo.planType === 'free_trial' && hasUsedTrial) {
      res.status(403).json({
        error:
          'One-Time Free Trial Restriction: This account has already used its 7-day free trial. Please choose the Monthly (â‚¹149) or Yearly (â‚¹1,999) subscription plan.',
      });
      return;
    }

    if (requestedPlanInfo.planType !== 'free_trial') {
      res.status(503).json({
        error: 'Online payments are temporarily unavailable. Paid subscriptions are not activated.',
      });
      return;
    }

    if (body.pricingConfig && typeof body.pricingConfig === 'object') {
      pricingConfig = {
        ...DEFAULT_PRICING,
        ...body.pricingConfig,
      };
    } else {
      const bwSingle = Number(body.bwRate) > 0 ? Number(body.bwRate) : 2.0;
      const bwDouble = Number(body.bwDoubleRate) > 0 ? Number(body.bwDoubleRate) : 1.5;
      const colorSingle = Number(body.colorRate) > 0 ? Number(body.colorRate) : 10.0;
      const colorDouble = Number(body.colorDoubleRate) > 0 ? Number(body.colorDoubleRate) : 8.0;

      pricingConfig = {
        ...DEFAULT_PRICING,
        baseBwRate: bwSingle,
        baseColorRate: colorSingle,
        sheetRates: {
          ...DEFAULT_PRICING.sheetRates,
          a4_bw_single: bwSingle,
          a4_bw_double: bwDouble,
          a4_color_single: colorSingle,
          a4_color_double: colorDouble,
        },
      };
    }

    const filteredPrinters = Array.isArray(body.printers)
      ? body.printers.filter((p: ShopPrinter) => p && !isVirtualNonHardwarePrinter(p))
      : INITIAL_SHOP_PRINTERS;

    const shopId = existingShop?.id || `SHOP-${Date.now()}`;
    const now = await getRepositoryServerNow();

    // Permanently record free trial usage for this email
    const subscription = createInitialSubscriptionForShop(
      shopId,
      cleanEmail,
      requestedPlanInfo.planDisplayName,
      now
    );

    shopSettings.planName = subscription.planDisplayName;

    // Record Free Trial activation in transaction history
    let trialTransaction: SubscriptionTransaction | undefined;
    if (requestedPlanInfo.planType === 'free_trial') {
      const trialTxId = `TRIAL-${Date.now()}`;
      subscription.lastPaymentId = trialTxId;
      trialTransaction = {
        transactionId: trialTxId,
        orderId: `ORD-TRIAL-${Date.now()}`,
        shopEmail: cleanEmail,
        shopName: shopSettings.shopName,
        planType: 'free_trial',
        planName: '7-Day Free Trial',
        amountInr: 0,
        currency: 'INR',
        paymentMethod: 'free_trial',
        paymentStatus: 'verified',
        signatureVerified: true,
        paidAt: subscription.subscriptionStartAt,
        validFrom: subscription.subscriptionStartAt,
        validUntil: subscription.subscriptionEndAt,
      };
    }

    const newAccount: StoredShopAccount = {
      id: shopId,
      email: cleanEmail,
      passwordHash: await hashPassword(cleanPassword),
      shopSettings,
      pricingConfig,
      printers: filteredPrinters,
      subscription,
      createdAt: now.toISOString(),
    };

    const registered = await repository.registerTrialShop({
      email: cleanEmail,
      shop: newAccount,
      transaction: trialTransaction,
    });
    if (!registered) {
      res.status(403).json({
        error:
          'One-Time Free Trial Restriction: This account has already used its 7-day free trial. Please choose the Monthly (â‚¹149) or Yearly (â‚¹1,999) subscription plan.',
      });
      return;
    }

    const { enrichedSubscription } =
      await evaluateShopSubscriptionFromRepository(newAccount);
    const [jobs, transactions] = await Promise.all([
      repository.listJobs(),
      repository.listTransactions(),
    ]);
    const paperTrayStatus = await evaluateShopPaperTrayStatusFromRepository(newAccount, jobs);

    res.status(201).json({
      shop: {
        id: newAccount.id,
        email: newAccount.email,
        shopSettings: newAccount.shopSettings,
        pricingConfig: newAccount.pricingConfig,
        printers: newAccount.printers,
        subscription: enrichedSubscription,
        paperTrayStatus,
        transactions: transactions.filter(
          (t) => t.shopEmail.toLowerCase() === cleanEmail
        ),
      },
      jobs: [],
    });
  }));

  // ---------------------------------------------------------------------------
  // 3. POST /api/auth/login â€” Authenticate an existing registered shop
  // ---------------------------------------------------------------------------
  app.post('/api/auth/login', asyncRoute(async (req, res) => {
    await runSubscriptionExpirySweep();

    const cleanEmail = String(req.body?.email || '').trim().toLowerCase();
    const cleanPassword = String(req.body?.password || '').trim();

    if (!cleanEmail || !cleanPassword) {
      res.status(400).json({ error: 'Please enter both your shop email and password.' });
      return;
    }

    const shops = await repository.listShops();
    const foundIdx = shops.findIndex((s) => s.email.toLowerCase() === cleanEmail);
    let foundShop = foundIdx >= 0 ? shops[foundIdx] : undefined;
    if (!foundShop) {
      res.status(401).json({
        error: 'No registered shop found with this email. Please register your shop first.',
      });
      return;
    }

    const authenticatedShop = await verifyAndUpgradeShopPassword(foundShop, cleanPassword);
    if (!authenticatedShop) {
      res.status(401).json({
        error: 'Incorrect password for this shop account.',
      });
      return;
    }
    foundShop = authenticatedShop;

    // Keep the most recently authenticated shop at index 0 for default station resolution
    if (foundIdx > 0) {
      await saveShopOrder([foundShop, ...shops.filter((shop) => shop.id !== foundShop!.id)]);
    }

    const { isExpired, enrichedSubscription } =
      await evaluateShopSubscriptionFromRepository(foundShop);
    const [jobs, transactions] = await Promise.all([
      repository.listJobs(),
      repository.listTransactions(),
    ]);
    const paperTrayStatus = await evaluateShopPaperTrayStatusFromRepository(foundShop, jobs);

    const shopJobs = isExpired
      ? []
      : jobs.filter(
          (j) =>
            !j.stationId ||
            j.stationId === foundShop.shopSettings.stationCode ||
            j.stationId === foundShop.shopSettings.shopSlug
        );
    const apiShopJobs = await toApiJobs(shopJobs);

    res.json({
      shop: {
        id: foundShop.id,
        email: foundShop.email,
        shopSettings: foundShop.shopSettings,
        pricingConfig: foundShop.pricingConfig,
        printers: foundShop.printers,
        subscription: enrichedSubscription,
        paperTrayStatus,
        transactions: transactions.filter(
          (t) => t.shopEmail.toLowerCase() === cleanEmail
        ),
      },
      jobs: apiShopJobs,
    });
  }));

  // ---------------------------------------------------------------------------
  // 3B. POST /api/auth/change-password â€” Change a shop's login password
  // ---------------------------------------------------------------------------
  app.post('/api/auth/change-password', asyncRoute(async (req, res) => {
    const cleanEmail = String(req.body?.email || '').trim().toLowerCase();
    const currentPassword = String(req.body?.currentPassword || '').trim();
    const newPassword = String(req.body?.newPassword || '').trim();

    const foundShop = await repository.getShopByEmail(cleanEmail);
    if (!foundShop) {
      res.status(404).json({ error: 'Shop account not found.' });
      return;
    }

    const verification = await verifyPassword(
      currentPassword,
      foundShop.passwordHash,
      foundShop.password
    );
    if (!currentPassword || !verification.valid) {
      res.status(401).json({ error: 'Current password is incorrect.' });
      return;
    }

    if (!newPassword || newPassword.length < 4) {
      res.status(400).json({ error: 'New password must be at least 4 characters.' });
      return;
    }

    const newPasswordHash = await hashPassword(newPassword);
    const expected = expectedPasswordCredential(foundShop.passwordHash, foundShop.password);
    const updated = await repository.setShopPasswordHash(
      foundShop.id,
      expected,
      newPasswordHash
    );
    if (!updated) {
      res.status(401).json({ error: 'Current password is incorrect.' });
      return;
    }
    res.json({ ok: true });
  }));

  // ---------------------------------------------------------------------------
  // 4. PUT /api/shop/update â€” Update shop settings, pricing, or printers (Protected)
  // ---------------------------------------------------------------------------
  app.put('/api/shop/update', asyncRoute(async (req, res) => {
    const cleanEmail = String(req.body?.email || '').trim().toLowerCase();
    const incomingSlug = String(req.body?.shopSettings?.shopSlug || '').trim().toLowerCase();
    const incomingStation = String(req.body?.shopSettings?.stationCode || '').trim().toLowerCase();
    const shops = await repository.listShops();

    let shopIdx = shops.findIndex((s) => cleanEmail && s.email.toLowerCase() === cleanEmail);
    if (shopIdx === -1 && (incomingSlug || incomingStation)) {
      shopIdx = shops.findIndex(
        (s) =>
          (incomingSlug && s.shopSettings.shopSlug.toLowerCase() === incomingSlug) ||
          (incomingStation && s.shopSettings.stationCode.toLowerCase() === incomingStation)
      );
    }
    if (shopIdx === -1 && shops.length > 0) {
      shopIdx = 0;
    }

    const shop = shopIdx >= 0 ? shops[shopIdx] : undefined;

    if (!shop) {
      res.status(404).json({ error: 'Shop account not found.' });
      return;
    }

    // Keep the actively updated shop at index 0 so refreshes without email param resolve to the same shop
    const { isExpired, enrichedSubscription } =
      await evaluateShopSubscriptionFromRepository(shop);
    if (isExpired) {
      res.status(403).json({
        code: 'SUBSCRIPTION_EXPIRED',
        error:
          'Your 7-day free trial or subscription has expired. Please choose a subscription plan to continue using our services.',
        subscription: enrichedSubscription,
      });
      return;
    }

    if (shopIdx > 0) {
      shops.splice(shopIdx, 1);
      shops.unshift(shop);
    }

    if (req.body.shopSettings) {
      const incomingSettings = req.body.shopSettings as ShopSettings;
      const existingQrUrl = shop.shopSettings.paymentQrDataUrl;
      const existingQrName = shop.shopSettings.paymentQrFileName;
      const explicitlyRemovingQr = Boolean(req.body.removePaymentQr);

      shop.shopSettings = { ...shop.shopSettings, ...incomingSettings };

      if (explicitlyRemovingQr) {
        shop.shopSettings.paymentQrDataUrl = '';
        shop.shopSettings.paymentQrFileName = '';
      } else if (existingQrUrl && !incomingSettings.paymentQrDataUrl) {
        // Preserve uploaded UPI QR permanently unless explicitly removed via Remove button
        shop.shopSettings.paymentQrDataUrl = existingQrUrl;
        shop.shopSettings.paymentQrFileName = existingQrName || 'Shop UPI QR';
      }
    }
    if (req.body.pricingConfig) {
      shop.pricingConfig = { ...shop.pricingConfig, ...req.body.pricingConfig };
    }
    if (Array.isArray(req.body.printers)) {
      const seenLower = new Set<string>();
      shop.printers = (req.body.printers as ShopPrinter[]).filter((p) => {
        if (!p || !p.name || isVirtualNonHardwarePrinter(p)) return false;
        const key = p.name.trim().toLowerCase();
        if (seenLower.has(key)) return false;
        seenLower.add(key);
        return true;
      });
      const defaultBw =
        shop.printers.find((p) => p.isDefaultBw)?.name || shop.printers[0]?.name || '';
      const defaultColor =
        shop.printers.find((p) => p.isDefaultColor)?.name || defaultBw || '';

      const agentDevices = await repository.listAgentDevices();
      const updatedAgentDevices = agentDevices.filter((dev) => {
        if (
          !dev.revoked &&
          (dev.shopId === shop.id || dev.shopEmail.toLowerCase() === shop.email.toLowerCase())
        ) {
          if (defaultBw) {
            dev.mainPrinter = defaultBw;
            dev.defaultPrinter = defaultBw;
          }
          if (defaultColor) {
            dev.colorPrinter = defaultColor;
          }
          const mainObj = shop.printers.find(
            (p) => p.name.toLowerCase() === (dev.mainPrinter || '').toLowerCase()
          );
          const colorObj = shop.printers.find(
            (p) => p.name.toLowerCase() === (dev.colorPrinter || '').toLowerCase()
          );
          if (mainObj) {
            dev.mainPrinterStatus = mainObj.status === 'offline' ? 'OFFLINE' : 'ONLINE';
          }
          if (colorObj) {
            dev.colorPrinterStatus = colorObj.status === 'offline' ? 'OFFLINE' : 'ONLINE';
          }
          return true;
        }
        return false;
      });
      if (updatedAgentDevices.length > 0) {
        await repository.commitEntityChanges(
          updatedAgentDevices.map((device) => ({
            collection: 'agentDevices',
            key: device.deviceId,
            value: device,
          }))
        );
      }
    }

    const paperTrayStatus = await evaluateShopPaperTrayStatusFromRepository(
      shop,
      await repository.listJobs()
    );
    if (shopIdx > 0) await saveShopOrder(shops);

    res.json({
      shop: {
        id: shop.id,
        email: shop.email,
        shopSettings: shop.shopSettings,
        pricingConfig: shop.pricingConfig,
        printers: shop.printers,
        subscription: enrichedSubscription,
        paperTrayStatus,
      },
    });
  }));

  // ---------------------------------------------------------------------------
  // 5. POST /api/jobs â€” Create a new print job from customer QR scan
  // ---------------------------------------------------------------------------
  app.post('/api/jobs', asyncRoute(async (req, res) => {
    const jobPayload = (req.body?.job || req.body) as PrintJob | undefined;
    if (!jobPayload || !jobPayload.id) {
      res.status(400).json({ error: 'Valid print job payload is required.' });
      return;
    }

    const shops = await repository.listShops();
    const targetShop =
      shops.find(
        (s) =>
          s.shopSettings.stationCode === jobPayload.stationId ||
          s.shopSettings.shopSlug === jobPayload.stationId
      ) || shops[0];

    if (targetShop) {
      const { isExpired } = await evaluateShopSubscriptionFromRepository(targetShop);
      if (isExpired) {
        res.status(403).json({
          code: 'SUBSCRIPTION_EXPIRED',
          error:
            'This shop subscription has expired. Please ask the shop owner to renew their subscription plan.',
        });
        return;
      }
    }

    const nowIso = (await getRepositoryServerNow()).toISOString();
    const isPaid = jobPayload.payment?.status === 'paid';
    const totalPagesToPrint =
      (jobPayload.options?.effectivePages || jobPayload.pageCount || 1) *
      (jobPayload.options?.copies || 1);
    const orderCoverSlipsOn = targetShop?.shopSettings?.orderCoverSlips !== false;
    const skipSinglePageOn = targetShop?.shopSettings?.skipSlipForSinglePage !== false;
    const computedIncludeCoverSlip =
      typeof jobPayload.includeCoverSlip === 'boolean'
        ? jobPayload.includeCoverSlip
        : orderCoverSlipsOn && !(skipSinglePageOn && totalPagesToPrint <= 1);

    const holdSpecialPaperOn = targetShop?.shopSettings?.holdSpecialPaperPrints !== false;
    const isSpecialPaper =
      jobPayload.options?.paperWeight === '180gsm_glossy' ||
      jobPayload.options?.paperWeight === '100gsm';
    const computedHeldForSpecialPaper =
      typeof jobPayload.heldForSpecialPaper === 'boolean'
        ? jobPayload.heldForSpecialPaper
        : Boolean(
            holdSpecialPaperOn &&
              isSpecialPaper &&
              !jobPayload.releasedByAdmin &&
              jobPayload.status !== 'printing'
          );

    const agentEvents: AgentJobEvent[] = Array.isArray(jobPayload.agentEvents)
      ? [...jobPayload.agentEvents]
      : [];

    if (isPaid && agentEvents.length === 0) {
      agentEvents.push({
        state: 'READY',
        timestamp: nowIso,
        message: computedHeldForSpecialPaper
          ? 'Payment verified; held in queue until special paper is loaded.'
          : 'Payment verified by server; job queued for Windows Print Agent.',
      });
    }

    const enrichedJob: PrintJob = {
      ...jobPayload,
      status: computedHeldForSpecialPaper ? 'queued' : jobPayload.status,
      includeCoverSlip: computedIncludeCoverSlip,
      heldForSpecialPaper: computedHeldForSpecialPaper,
      payment: jobPayload.payment
        ? {
            ...jobPayload.payment,
            verifiedByServer: isPaid ? true : Boolean(jobPayload.payment.verifiedByServer),
          }
        : jobPayload.payment,
      agentState: isPaid ? jobPayload.agentState || 'READY' : jobPayload.agentState,
      agentUpdatedAt: isPaid ? nowIso : jobPayload.agentUpdatedAt,
      agentEvents,
    };

    if (targetShop && enrichedJob.assignedPrinterId && enrichedJob.payment?.status === 'paid') {
      targetShop.printers = targetShop.printers.map((p) =>
        p.id === enrichedJob.assignedPrinterId
          ? { ...p, jobsPrintedToday: (p.jobsPrintedToday || 0) + 1 }
          : p
      );
    }

    const existingJobs = await repository.listJobs();
    const orderedJobs = [
      enrichedJob,
      ...existingJobs.filter((job) => job.id !== enrichedJob.id),
    ];
    await saveJobOrder(orderedJobs);

    const paperTrayStatus = targetShop
      ? await evaluateShopPaperTrayStatusFromRepository(targetShop, orderedJobs)
      : undefined;

    res.status(201).json({ job: enrichedJob, paperTrayStatus });
  }));

  // ---------------------------------------------------------------------------
  // 6. PATCH /api/jobs/:id â€” Update job status, payment, or printer assignment (Protected)
  // ---------------------------------------------------------------------------
  app.patch('/api/jobs/:id', asyncRoute(async (req, res) => {
    const { id } = req.params;
    const existing = await repository.getJobById(id);
    if (!existing) {
      res.status(404).json({ error: 'Print job not found.' });
      return;
    }

    const shops = await repository.listShops();
    const targetShop =
      shops.find(
        (s) =>
          s.shopSettings.stationCode === existing.stationId ||
          s.shopSettings.shopSlug === existing.stationId
      ) || shops[0];

    if (targetShop) {
      const { isExpired } = await evaluateShopSubscriptionFromRepository(targetShop);
      if (isExpired) {
        res.status(403).json({
          code: 'SUBSCRIPTION_EXPIRED',
          error: 'Subscription expired. Renew your plan to manage print jobs.',
        });
        return;
      }
    }

    const nowIso = (await getRepositoryServerNow()).toISOString();
    const mergedPayment = req.body.payment
      ? { ...existing.payment, ...req.body.payment }
      : existing.payment;
    const newlyPaid =
      mergedPayment?.status === 'paid' && existing.payment?.status !== 'paid';

    if (newlyPaid && mergedPayment) {
      mergedPayment.verifiedByServer = true;
    }

    const updatedEvents = Array.isArray(existing.agentEvents)
      ? [...existing.agentEvents]
      : [];
    if (newlyPaid || (req.body.status === 'printing' && !existing.agentState)) {
      updatedEvents.push({
        state: 'READY',
        timestamp: nowIso,
        message:
          mergedPayment?.method === 'cash'
            ? 'Released by shop administrator (Cash marked as paid).'
            : 'Payment verified by server; ready for Windows Print Agent.',
      });
    }

    const updated: PrintJob = {
      ...existing,
      ...(req.body.status ? { status: req.body.status } : {}),
      ...(req.body.assignedPrinterId ? { assignedPrinterId: req.body.assignedPrinterId } : {}),
      ...(req.body.assignedPrinterName
        ? { assignedPrinterName: req.body.assignedPrinterName }
        : {}),
      ...(req.body.options ? { options: { ...existing.options, ...req.body.options } } : {}),
      ...(req.body.pricing ? { pricing: { ...existing.pricing, ...req.body.pricing } } : {}),
      ...(req.body.customer ? { customer: { ...existing.customer, ...req.body.customer } } : {}),
      ...(mergedPayment ? { payment: mergedPayment } : {}),
      ...(typeof req.body.heldForSpecialPaper === 'boolean'
        ? { heldForSpecialPaper: req.body.heldForSpecialPaper }
        : {}),
      ...(typeof req.body.includeCoverSlip === 'boolean'
        ? { includeCoverSlip: req.body.includeCoverSlip }
        : {}),
      ...(newlyPaid && mergedPayment?.method === 'counter'
        ? { releasedByAdmin: true, releasedByAdminAt: nowIso, heldForSpecialPaper: false }
        : {}),
      ...(newlyPaid || (req.body.status === 'printing' && !existing.agentState)
        ? { agentState: 'READY', agentUpdatedAt: nowIso, agentEvents: updatedEvents }
        : {}),
    };

    await repository.upsertJob(updated);

    res.json({ job: await toApiJob(updated) });
  }));

  // ---------------------------------------------------------------------------
  // 6B. POST /api/jobs/:id/release â€” Authorized Shop Admin explicit release for printing
  // ---------------------------------------------------------------------------
  app.post('/api/jobs/:id/release', asyncRoute(async (req, res) => {
    const { id } = req.params;
    const job = await repository.getJobById(id);
    if (!job) {
      res.status(404).json({ error: 'Print job not found.' });
      return;
    }

    const nowIso = (await getRepositoryServerNow()).toISOString();
    const events: AgentJobEvent[] = Array.isArray(job.agentEvents) ? [...job.agentEvents] : [];
    events.push({
      state: 'READY',
      timestamp: nowIso,
      message: 'Explicitly released by authorized shop administrator.',
    });

    const updatedJob: PrintJob = {
      ...job,
      status: 'printing',
      heldForSpecialPaper: false,
      releasedByAdmin: true,
      releasedByAdminAt: nowIso,
      payment: {
        ...job.payment,
        status: 'paid',
        paidAt: job.payment?.paidAt || nowIso,
        verifiedByServer: true,
      },
      agentState: 'READY',
      claimedByDeviceId: undefined,
      claimedAt: undefined,
      agentErrorMessage: undefined,
      agentUpdatedAt: nowIso,
      agentEvents: events,
    };

    await repository.upsertJob(updatedJob);

    res.json({ ok: true, job: await toApiJob(updatedJob) });
  }));

  // ---------------------------------------------------------------------------
  // 7. DELETE /api/jobs/:id â€” Remove or cancel a job
  // ---------------------------------------------------------------------------
  app.delete('/api/jobs/:id', asyncRoute(async (req, res) => {
    const { id } = req.params;
    await deleteJobAndFile(id);
    res.json({ ok: true });
  }));

  // ---------------------------------------------------------------------------
  // 7A. POST /api/agent/pairing-code â€” Generate a 5-minute 6-digit single-use pairing code
  // ---------------------------------------------------------------------------
  const pairingRateLimitMap = new Map<string, { count: number; windowStartMs: number }>();

  const syncRealAgentPrintersToShop = (
    shop: StoredShopAccount,
    agentDevices: StoredAgentDevice[],
    deviceId: string,
    computerName: string,
    mainPrinter: string,
    colorPrinter: string,
    discoveredPrinters: string[],
    printerDetails: AgentDiscoveredPrinterDetail[]
  ) => {
    // Filter incoming agent printers to physical printers only (inspecting driver, port, model, name)
    const physicalDetailsMap = new Map<string, AgentDiscoveredPrinterDetail>();
    for (const d of printerDetails || []) {
      const pName = String(d?.name || '').trim();
      if (!pName) continue;
      if (isVirtualPrinterByMetadata(pName, d.driverName, d.portName, d.model)) continue;
      const key = pName.toLowerCase();
      if (!physicalDetailsMap.has(key)) {
        physicalDetailsMap.set(key, {
          ...d,
          name: pName,
          driverName: d.driverName || d.model || pName,
          model: d.driverName || d.model || pName,
          portName: d.portName || 'USB001',
          connectionType: classifyConnectionTypeFromDetail(d, pName),
        });
      }
    }

    const physicalNames: string[] = [];
    const seenLower = new Set<string>();
    for (const rawName of discoveredPrinters || []) {
      const pName = String(rawName || '').trim();
      if (!pName) continue;
      const key = pName.toLowerCase();
      if (seenLower.has(key)) continue;
      const detail = physicalDetailsMap.get(key);
      if (
        isVirtualPrinterByMetadata(
          pName,
          detail?.driverName,
          detail?.portName,
          detail?.model
        )
      ) {
        continue;
      }
      seenLower.add(key);
      physicalNames.push(pName);
    }
    for (const [key, detail] of physicalDetailsMap.entries()) {
      if (!seenLower.has(key)) {
        seenLower.add(key);
        physicalNames.push(detail.name);
      }
    }

    // Remove virtual printers and deduplicate strictly by (agentDeviceId || 'manual', lowerName)
    // so multiple computers with identical printer model names stay isolated per computer.
    const activeDeviceIds = new Set(
      agentDevices
        .filter(
          (d) =>
            !d.revoked &&
            (d.shopId === shop.id || d.shopEmail.toLowerCase() === shop.email.toLowerCase())
        )
        .map((d) => d.deviceId)
    );
    activeDeviceIds.add(deviceId);

    const dedupedExisting: ShopPrinter[] = [];
    const seenDevicePrinterKey = new Set<string>();
    for (const p of shop.printers) {
      if (!p || !p.name || isVirtualNonHardwarePrinter(p)) continue;
      if (p.isFromAgent && p.agentDeviceId && !activeDeviceIds.has(p.agentDeviceId)) {
        // Drop orphaned printers belonging to revoked computers
        continue;
      }
      const lower = p.name.trim().toLowerCase();
      const scopeKey = `${p.agentDeviceId || 'manual'}::${lower}`;
      if (seenDevicePrinterKey.has(scopeKey)) continue;
      seenDevicePrinterKey.add(scopeKey);
      dedupedExisting.push(p);
    }
    shop.printers = dedupedExisting;

    // Mark printers previously reported ONLY by this agent that are no longer connected as offline
    shop.printers = shop.printers.map((p) => {
      const lower = p.name.trim().toLowerCase();
      const belongsToThisAgent =
        p.agentDeviceId === deviceId || p.id.startsWith(`PRN-AGENT-${deviceId}-`);
      if (belongsToThisAgent && !seenLower.has(lower)) {
        return { ...p, status: 'offline' as const, computerName: p.computerName || computerName };
      }
      return p;
    });

    // Upsert physical printers reported by this Windows Agent scoped to this deviceId
    const usedIds = new Set(shop.printers.map((p) => p.id));
    physicalNames.forEach((pName, idx) => {
      const lower = pName.toLowerCase();
      const detail = physicalDetailsMap.get(lower);
      const connType = classifyConnectionTypeFromDetail(detail, pName);
      const driverStr = detail?.driverName || detail?.model || pName;
      const portStr = detail?.portName || 'USB001';
      const statusVal: ShopPrinter['status'] =
        detail?.status === 'OFFLINE' ? 'offline' : 'connected';
      const paperSizesArr = Array.isArray(detail?.paperSizes)
        ? (detail!.paperSizes
            .map((s) => String(s).toLowerCase())
            .filter((s) => ['a4', 'letter', 'a3', 'legal'].includes(s)) as ShopPrinter['paperSizes'])
        : (['a4', 'letter'] as ShopPrinter['paperSizes']);

      let existingIdx = shop.printers.findIndex(
        (p) =>
          (p.agentDeviceId === deviceId || p.id.startsWith(`PRN-AGENT-${deviceId}-`)) &&
          p.name.trim().toLowerCase() === lower
      );
      if (existingIdx < 0) {
        existingIdx = shop.printers.findIndex(
          (p) => !p.isFromAgent && !p.agentDeviceId && p.name.trim().toLowerCase() === lower
        );
      }

      if (existingIdx >= 0) {
        const cur = shop.printers[existingIdx];
        shop.printers[existingIdx] = {
          ...cur,
          name: pName,
          model: driverStr,
          driverName: driverStr,
          portName: portStr,
          connectionType: connType,
          status: statusVal,
          supportsColor: detail?.supportsColor ?? cur.supportsColor,
          supportsDuplex: detail?.supportsDuplex ?? cur.supportsDuplex,
          paperSizes: paperSizesArr.length > 0 ? paperSizesArr : cur.paperSizes,
          isFromAgent: true,
          agentDeviceId: deviceId,
          computerName,
        };
      } else {
        let candidateId = `PRN-AGENT-${deviceId}-${idx + 1}`;
        let suffix = idx + 1;
        while (usedIds.has(candidateId)) {
          suffix += 1;
          candidateId = `PRN-AGENT-${deviceId}-${suffix}`;
        }
        usedIds.add(candidateId);
        shop.printers.push({
          id: candidateId,
          name: pName,
          model: driverStr,
          driverName: driverStr,
          portName: portStr,
          connectionType: connType,
          status: statusVal,
          supportsColor: detail?.supportsColor ?? true,
          supportsDuplex: detail?.supportsDuplex ?? false,
          paperSizes: paperSizesArr.length > 0 ? paperSizesArr : ['a4', 'letter'],
          isDefaultBw: false,
          isDefaultColor: false,
          jobsPrintedToday: 0,
          tonerLevelPercent: 95,
          isFromAgent: true,
          agentDeviceId: deviceId,
          computerName,
        });
      }
    });

    // Preserve shop-wide default B&W and Colour printers when already assigned to an existing printer
    const thisDevicePrinters = shop.printers.filter((p) => p.agentDeviceId === deviceId);
    const cleanMain =
      mainPrinter && !isVirtualPrinterByMetadata(mainPrinter) ? mainPrinter : '';
    const cleanColor =
      colorPrinter && !isVirtualPrinterByMetadata(colorPrinter) ? colorPrinter : '';

    const hasShopDefaultBw = shop.printers.some(
      (p) => p.isDefaultBw && !isVirtualNonHardwarePrinter(p)
    );
    const hasShopDefaultColor = shop.printers.some(
      (p) => p.isDefaultColor && !isVirtualNonHardwarePrinter(p)
    );

    if (!hasShopDefaultBw && thisDevicePrinters.length > 0) {
      const targetBw =
        (cleanMain &&
          thisDevicePrinters.find((p) => p.name.toLowerCase() === cleanMain.toLowerCase())) ||
        thisDevicePrinters.find((p) => p.status === 'connected') ||
        thisDevicePrinters[0];
      if (targetBw) {
        shop.printers = shop.printers.map((p) => ({
          ...p,
          isDefaultBw: p.id === targetBw.id,
        }));
      }
    }

    if (!hasShopDefaultColor && thisDevicePrinters.length > 0) {
      const currentBwId = shop.printers.find((p) => p.isDefaultBw)?.id;
      const targetColor =
        (cleanColor &&
          thisDevicePrinters.find((p) => p.name.toLowerCase() === cleanColor.toLowerCase())) ||
        thisDevicePrinters.find((p) => p.supportsColor && p.status === 'connected') ||
        thisDevicePrinters.find((p) => p.supportsColor) ||
        thisDevicePrinters.find((p) => p.id === currentBwId) ||
        thisDevicePrinters[0];
      if (targetColor) {
        shop.printers = shop.printers.map((p) => ({
          ...p,
          isDefaultColor: p.id === targetColor.id,
        }));
      }
    }
  };

  app.post('/api/agent/pairing-code', asyncRoute(async (req, res) => {
    const clientKey = `gen_${String(req.ip || req.headers['x-forwarded-for'] || 'local')}`;
    const nowMs = Date.now();
    const rateEntry = pairingRateLimitMap.get(clientKey);
    if (rateEntry && nowMs - rateEntry.windowStartMs < 60000) {
      if (rateEntry.count >= 30) {
        res.status(429).json({
          error: 'Too many pairing code requests. Please wait a minute before requesting a new code.',
        });
        return;
      }
      rateEntry.count += 1;
    } else {
      pairingRateLimitMap.set(clientKey, { count: 1, windowStartMs: nowMs });
    }

    // Prune expired unconsumed codes so stale pairing sessions never accumulate
    const storedPairingCodes = await repository.listPairingCodes();
    const pairingCodes = storedPairingCodes.filter(
      (c) => c.consumed || new Date(c.expiresAt).getTime() > nowMs - 60_000
    );

    const cleanEmail = String(req.body?.email || '').trim().toLowerCase();
    const shop = cleanEmail
      ? await repository.getShopByEmail(cleanEmail)
      : undefined;

    if (cleanEmail && !shop) {
      res.status(404).json({ error: 'Shop account not found for pairing code generation.' });
      return;
    }

    const computerName = String(
      req.body?.computerName || req.body?.deviceName || 'COUNTER-PC'
    )
      .trim()
      .slice(0, 120);
    const osVersion = String(req.body?.osVersion || 'Windows 11 Pro (x64)').trim().slice(0, 120);
    const agentVersion = String(req.body?.agentVersion || '3.8.2').trim().slice(0, 40);

    const rawDetails: AgentDiscoveredPrinterDetail[] = Array.isArray(req.body?.printerDetails)
      ? req.body.printerDetails
      : [];
    const printerDetails: AgentDiscoveredPrinterDetail[] = rawDetails
      .filter((d) => d && d.name && !isVirtualPrinterByMetadata(d.name, d.driverName, d.portName, d.model))
      .map((d) => ({
        ...d,
        name: String(d.name).trim(),
        model: d.driverName || d.model || String(d.name).trim(),
        driverName: d.driverName || d.model || String(d.name).trim(),
        portName: d.portName || 'USB001',
        connectionType: classifyConnectionTypeFromDetail(d, d.name),
      }));

    const rawDiscovered: string[] = Array.isArray(req.body?.discoveredPrinters)
      ? req.body.discoveredPrinters.map((p: unknown) => String(p).trim()).filter(Boolean)
      : [];
    const discoveredPrinters: string[] = Array.from(
      new Set(
        [
          ...rawDiscovered.filter((name) => {
            const det = printerDetails.find((pd) => pd.name.toLowerCase() === name.toLowerCase());
            return !isVirtualPrinterByMetadata(name, det?.driverName, det?.portName, det?.model);
          }),
          ...printerDetails.map((pd) => pd.name),
        ].filter(Boolean)
      )
    );

    const rawMain = String(
      req.body?.mainPrinter || req.body?.defaultPrinter || discoveredPrinters[0] || ''
    )
      .trim()
      .slice(0, 160);
    const mainPrinter = isVirtualPrinterByMetadata(rawMain) ? discoveredPrinters[0] || '' : rawMain;

    const rawColor = String(
      req.body?.colorPrinter || discoveredPrinters[1] || mainPrinter || ''
    )
      .trim()
      .slice(0, 160);
    const colorPrinter = isVirtualPrinterByMetadata(rawColor) ? mainPrinter : rawColor;

    const preferredRaw = String(req.body?.preferredCode || '').replace(/[\s-]+/g, '');
    const now = Date.now();
    const createdAt = new Date(now).toISOString();
    const expiresAt = new Date(now + 5 * 60 * 1000).toISOString();

    if (/^\d{6}$/.test(preferredRaw)) {
      const existingSamePc = pairingCodes.find(
        (c) =>
          !c.consumed &&
          c.code === preferredRaw &&
          new Date(c.expiresAt).getTime() > now &&
          (c.computerName || c.deviceName || '').toLowerCase() === computerName.toLowerCase() &&
          (c.shopEmail || '').toLowerCase() === (shop?.email || cleanEmail)
      );
      if (existingSamePc) {
        existingSamePc.osVersion = osVersion;
        existingSamePc.agentVersion = agentVersion;
        if (mainPrinter) existingSamePc.mainPrinter = mainPrinter;
        if (colorPrinter) existingSamePc.colorPrinter = colorPrinter;
        if (discoveredPrinters.length > 0) {
          existingSamePc.discoveredPrinters = discoveredPrinters;
        }
        if (printerDetails.length > 0) {
          existingSamePc.printerDetails = printerDetails;
        }
        existingSamePc.expiresAt = expiresAt;
        const refreshed = await repository.refreshPairingCodeIfPending(
          existingSamePc,
          new Date(now).toISOString()
        );
        if (refreshed) {
          const obsolete = storedPairingCodes.filter(
            (code) => !pairingCodes.some((candidate) => candidate.code === code.code)
          );
          if (obsolete.length > 0) {
            await repository.commitEntityChanges(
              obsolete.map((code) => ({
                collection: 'agentPairingCodes',
                key: code.code,
              }))
            );
          }
          res.status(200).json({
            ok: true,
            code: existingSamePc.code,
            expiresAt: existingSamePc.expiresAt,
            expiresInSeconds: 300,
            pairingCode: existingSamePc,
          });
          return;
        }
      }
    }

    const codeTaken = (codeVal: string) =>
      pairingCodes.some(
        (c) => !c.consumed && c.code === codeVal && new Date(c.expiresAt).getTime() > now
      );

    // Generate cryptographically secure 6-digit numeric pairing code (100000 - 999999)
    let sixDigitCode =
      /^\d{6}$/.test(preferredRaw) && !codeTaken(preferredRaw)
        ? preferredRaw
        : String(crypto.randomInt(100000, 1000000));
    while (codeTaken(sixDigitCode)) {
      sixDigitCode = String(crypto.randomInt(100000, 1000000));
    }

    const createPairingInfo = (code: string): StoredAgentPairingCode => ({
      code,
      shopId: shop?.id,
      shopEmail: shop?.email || cleanEmail,
      stationCode: shop?.shopSettings.stationCode,
      deviceName: computerName,
      computerName,
      osVersion,
      agentVersion,
      mainPrinter,
      colorPrinter,
      discoveredPrinters,
      printerDetails,
      createdAt,
      expiresAt,
      consumed: false,
    });
    let pairingInfo = createPairingInfo(sixDigitCode);
    while (
      !(await repository.createPairingCodeIfAvailable(pairingInfo, new Date(now).toISOString()))
    ) {
      sixDigitCode = String(crypto.randomInt(100000, 1000000));
      while (codeTaken(sixDigitCode)) {
        sixDigitCode = String(crypto.randomInt(100000, 1000000));
      }
      pairingInfo = createPairingInfo(sixDigitCode);
    }

    const allCodes = await repository.listPairingCodes();
    const retainedCodes = allCodes
      .filter(
        (code) => code.consumed || new Date(code.expiresAt).getTime() > nowMs - 60_000
      )
      .slice(0, 100);
    const retainedCodeSet = new Set(retainedCodes.map((code) => code.code));
    const removedCodes = allCodes.filter((code) => !retainedCodeSet.has(code.code));
    if (removedCodes.length > 0) {
      await repository.commitEntityChanges(
        removedCodes.map((code) => ({
          collection: 'agentPairingCodes',
          key: code.code,
        }))
      );
    }

    res.status(201).json({
      ok: true,
      code: sixDigitCode,
      expiresAt,
      expiresInSeconds: 300,
      pairingCode: pairingInfo,
    });
  }));

  // ---------------------------------------------------------------------------
  // 7B. POST /api/agent/pair â€” Pair Windows Print Agent via 6-digit code
  // ---------------------------------------------------------------------------
  app.post('/api/agent/pair', asyncRoute(async (req, res) => {
    const clientKey = String(req.ip || req.headers['x-forwarded-for'] || 'local');
    const nowMs = Date.now();
    const rateEntry = pairingRateLimitMap.get(clientKey);
    if (rateEntry && nowMs - rateEntry.windowStartMs < 60000) {
      if (rateEntry.count >= 25) {
        res.status(429).json({
          error: 'Too many pairing attempts. Please wait a minute and try again.',
        });
        return;
      }
    } else {
      pairingRateLimitMap.set(clientKey, { count: 0, windowStartMs: nowMs });
    }

    const rawInput = String(req.body?.pairingCode || req.body?.code || '').trim().toUpperCase();
    // Normalize 6-digit codes entered with spaces like "1 2 3 4 5 6" -> "123456"
    const digitsOnly = rawInput.replace(/[\s-]+/g, '');
    const normalizedCode = /^\d{6}$/.test(digitsOnly) ? digitsOnly : rawInput;

    if (!normalizedCode || !/^\d{6}$/.test(normalizedCode)) {
      res.status(400).json({ error: 'Please enter a valid 6-digit pairing code from the Windows Agent.' });
      return;
    }

    const foundCode = structuredClone(
      (await repository.listPairingCodes()).find(
        (c) =>
          c.code.toUpperCase() === normalizedCode ||
          c.code.replace(/[\s-]+/g, '') === normalizedCode
      )
    );

    if (!foundCode) {
      const entry = pairingRateLimitMap.get(clientKey) || { count: 0, windowStartMs: nowMs };
      entry.count += 1;
      pairingRateLimitMap.set(clientKey, entry);
      res.status(404).json({
        error: 'Invalid 6-digit pairing code. Please check the code displayed in the PrintXpress Windows Agent.',
      });
      return;
    }

    if (foundCode.consumed) {
      res.status(409).json({
        error: 'This single-use pairing code has already been used. Generate a new code in the Windows Agent.',
      });
      return;
    }

    // Allow test simulation of expired code via simulateExpired or normal expiry check
    if (req.body?.simulateExpired === true || Date.now() > new Date(foundCode.expiresAt).getTime()) {
      res.status(410).json({
        error: 'This 6-digit pairing code has expired (codes are valid for 5 minutes). Please generate a new code.',
      });
      return;
    }

    const reqEmail = String(req.body?.email || '').trim().toLowerCase();
    const boundEmail = String(foundCode.shopEmail || '').trim().toLowerCase();
    let shop: StoredShopAccount | undefined;

    if (reqEmail) {
      shop = (await repository.getShopByEmail(reqEmail)) || undefined;
      if (!shop) {
        res.status(404).json({
          error: 'Logged-in shop account not found. Please log in or register your shop first.',
        });
        return;
      }
      if (
        (foundCode.shopId && foundCode.shopId !== shop.id) ||
        (boundEmail && boundEmail !== shop.email.toLowerCase())
      ) {
        res.status(403).json({
          error: 'This pairing code belongs to a different shop account.',
        });
        return;
      }
    } else if (boundEmail || foundCode.shopId) {
      shop =
        (foundCode.shopId
          ? await repository.getShopById(foundCode.shopId)
          : null) ||
        (boundEmail ? await repository.getShopByEmail(boundEmail) : null) ||
        undefined;
    }

    if (!shop) {
      res.status(400).json({
        error: 'Shop authentication required to pair a Windows Print Agent. Please sign in to your shop first.',
      });
      return;
    }

    shop = structuredClone(shop);

    // Prioritize the computerName and printers reported by the Windows Agent when it generated the 6-digit code
    const computerName = String(
      foundCode.computerName ||
        foundCode.deviceName ||
        req.body?.computerName ||
        req.body?.deviceName ||
        'COUNTER-PC'
    )
      .trim()
      .slice(0, 120);
    const agentName = String(
      req.body?.agentName || `Desktop app Â· ${computerName}`
    )
      .trim()
      .slice(0, 140);
    const osVersion = String(
      foundCode.osVersion || req.body?.osVersion || 'Windows 11 Pro (x64)'
    )
      .trim()
      .slice(0, 120);
    const agentVersion = String(
      foundCode.agentVersion || req.body?.agentVersion || '3.8.2'
    )
      .trim()
      .slice(0, 40);

    const rawDiscoveredFromAgent: string[] =
      Array.isArray(foundCode.discoveredPrinters) && foundCode.discoveredPrinters.length > 0
        ? foundCode.discoveredPrinters
        : Array.isArray(req.body?.discoveredPrinters) && req.body.discoveredPrinters.length > 0
        ? req.body.discoveredPrinters.map((p: unknown) => String(p).trim()).filter(Boolean)
        : [];

    const rawDetailsFromAgent: AgentDiscoveredPrinterDetail[] =
      Array.isArray(foundCode.printerDetails) && foundCode.printerDetails.length > 0
        ? foundCode.printerDetails
        : Array.isArray(req.body?.printerDetails) && req.body.printerDetails.length > 0
        ? req.body.printerDetails
        : [];

    const printerDetails: AgentDiscoveredPrinterDetail[] = rawDetailsFromAgent
      .filter((d) => d && d.name && !isVirtualPrinterByMetadata(d.name, d.driverName, d.portName, d.model))
      .map((d) => ({
        ...d,
        name: String(d.name).trim(),
        model: d.driverName || d.model || String(d.name).trim(),
        driverName: d.driverName || d.model || String(d.name).trim(),
        portName: d.portName || 'USB001',
        connectionType: classifyConnectionTypeFromDetail(d, d.name),
      }));

    const discoveredPrinters: string[] = Array.from(
      new Set(
        [
          ...rawDiscoveredFromAgent.filter((name) => {
            const det = printerDetails.find((pd) => pd.name.toLowerCase() === name.toLowerCase());
            return !isVirtualPrinterByMetadata(name, det?.driverName, det?.portName, det?.model);
          }),
          ...printerDetails.map((pd) => pd.name),
        ].filter(Boolean)
      )
    );

    const candidateMain = String(
      foundCode.mainPrinter ||
        req.body?.mainPrinter ||
        req.body?.defaultPrinter ||
        discoveredPrinters[0] ||
        ''
    )
      .trim()
      .slice(0, 160);
    const mainPrinter = isVirtualPrinterByMetadata(candidateMain)
      ? discoveredPrinters[0] || ''
      : candidateMain;

    const candidateColor = String(
      foundCode.colorPrinter ||
        req.body?.colorPrinter ||
        discoveredPrinters.find(
          (p) => p.toLowerCase().includes('color') || p.toLowerCase().includes('pixma')
        ) ||
        discoveredPrinters[1] ||
        mainPrinter
    )
      .trim()
      .slice(0, 160);
    const colorPrinter = isVirtualPrinterByMetadata(candidateColor)
      ? mainPrinter
      : candidateColor;

    // By default, pairing a new computer preserves all other registered computers for multi-computer support.
    // Re-pairing the exact same computerName supersedes its previous entry to prevent duplicate entries.
    const replaceExisting = Boolean(req.body?.replaceExisting);
    const revokedDeviceIds: string[] = [];
    const agentDevices = await repository.listAgentDevices();
    agentDevices.forEach((d) => {
      const sameShop =
        d.shopId === shop!.id || d.shopEmail.toLowerCase() === shop!.email.toLowerCase();
      if (!sameShop) return;
      if (
        replaceExisting ||
        ((d.computerName || d.deviceName).toLowerCase() === computerName.toLowerCase() &&
          req.body?.allowDuplicateComputer !== true)
      ) {
        revokedDeviceIds.push(d.deviceId);
      }
    });

    const deviceId = `WIN-AGENT-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
    const randomHex = crypto.randomBytes(24).toString('hex');
    const accessToken = `pxa_${randomHex}`;
    const refreshToken = `pxr_${crypto.randomBytes(24).toString('hex')}`;
    const maskedKey = maskTokenDisplay(accessToken);
    const nowIso = new Date().toISOString();
    const accessTokenExpiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();

    foundCode.consumed = true;
    foundCode.consumedByDeviceId = deviceId;
    foundCode.shopId = shop.id;
    foundCode.shopEmail = shop.email;
    foundCode.stationCode = shop.shopSettings.stationCode;
    // Store credentials exclusively in single-use pendingDelivery for GET /api/agent/pairing-status/:code
    foundCode.pendingDelivery = {
      deviceId,
      shopId: shop.id,
      shopName: shop.shopSettings.shopName,
      shopEmail: shop.email,
      stationCode: shop.shopSettings.stationCode,
      accessToken,
      refreshToken,
      accessTokenExpiresAt,
      maskedKey,
      pollIntervalSeconds: 3,
    };

    const initialBeat: AgentHeartbeatRecord = {
      timestamp: nowIso,
      status: 'online',
      mainPrinterStatus: 'ONLINE',
      colorPrinterStatus: 'ONLINE',
      currentActivity: 'Paired & station ready',
      pendingJobsCount: 0,
    };

    const storedDevice: StoredAgentDevice = {
      deviceId,
      shopId: shop.id,
      shopEmail: shop.email,
      stationCode: shop.shopSettings.stationCode,
      agentName,
      computerName,
      deviceName: computerName,
      osVersion,
      agentVersion,
      defaultPrinter: mainPrinter,
      mainPrinter,
      colorPrinter,
      mainPrinterStatus: 'ONLINE',
      colorPrinterStatus: 'ONLINE',
      discoveredPrinters,
      printerDetails,
      status: 'online',
      stationRunning: true,
      currentActivity: 'Station active â€” polling print queue',
      simulationMode: Boolean(req.body?.simulationMode),
      lastSeenAt: nowIso,
      lastHeartbeatAt: nowIso,
      pairedAt: nowIso,
      pollIntervalSeconds: 3,
      pendingJobsCount: 0,
      completedJobsCount: 0,
      successfulJobsCount: 0,
      failedJobsCount: 0,
      maskedKey,
      heartbeatHistory: [initialBeat],
      accessTokenHash: hashAgentToken(accessToken),
      refreshTokenHash: hashAgentToken(refreshToken),
      accessTokenExpiresAt,
    };

    syncRealAgentPrintersToShop(
      shop,
      agentDevices,
      deviceId,
      computerName,
      mainPrinter,
      colorPrinter,
      discoveredPrinters,
      printerDetails
    );

    const devicePrinters = shop.printers.filter((p) => p.agentDeviceId === deviceId);
    const updatedMain =
      devicePrinters.find((p) => p.isDefaultBw)?.name ||
      devicePrinters[0]?.name ||
      mainPrinter;
    const updatedColor =
      devicePrinters.find((p) => p.isDefaultColor)?.name ||
      devicePrinters[0]?.name ||
      colorPrinter;
    storedDevice.mainPrinter = updatedMain;
    storedDevice.defaultPrinter = updatedMain;
    storedDevice.colorPrinter = updatedColor;

    const pairingCompleted = await repository.completeAgentPairing({
      code: foundCode.code,
      now: new Date(nowMs).toISOString(),
      pairingCode: foundCode,
      device: storedDevice,
      updatedShop: shop,
      revokedDeviceIds,
    });
    if (!pairingCompleted) {
      res.status(409).json({
        error: 'This single-use pairing code has already been used. Generate a new code in the Windows Agent.',
      });
      return;
    }

    const safeDevices = await getShopAgentDevicesFromRepository(shop);

    res.status(201).json({
      ok: true,
      deviceId,
      shopId: shop.id,
      shopName: shop.shopSettings.shopName,
      stationCode: shop.shopSettings.stationCode,
      agentName,
      computerName,
      agentVersion,
      mainPrinter: updatedMain,
      colorPrinter: updatedColor,
      maskedKey,
      accessTokenExpiresAt,
      pollIntervalSeconds: 3,
      device: safeDevices.find((d) => d.deviceId === deviceId) || safeDevices[0],
      agentDevices: safeDevices,
    });
  }));

  // ---------------------------------------------------------------------------
  // 7B-2. GET /api/agent/pairing-status/:code â€” Desktop App polls for completion of 6-digit pairing
  // ---------------------------------------------------------------------------
  app.get('/api/agent/pairing-status/:code', asyncRoute(async (req, res) => {
    const rawCode = String(req.params.code || '').trim().toUpperCase().replace(/[\s-]+/g, '');
    const foundCode = (await repository.listPairingCodes()).find(
      (c) => c.code.toUpperCase() === rawCode || c.code.replace(/[\s-]+/g, '') === rawCode
    );

    if (!foundCode) {
      res.status(404).json({ ok: false, status: 'not_found', error: 'Pairing code not found.' });
      return;
    }

    const isExpired = Date.now() > new Date(foundCode.expiresAt).getTime();
    if (!foundCode.consumed && isExpired) {
      res.status(410).json({ ok: false, status: 'expired', error: 'Pairing code has expired.' });
      return;
    }

    if (!foundCode.consumed) {
      res.json({
        ok: true,
        status: 'pending',
        code: foundCode.code,
        expiresAt: foundCode.expiresAt,
      });
      return;
    }

    if (foundCode.pendingDelivery) {
      const delivery = await repository.consumePairingCredentialDelivery(foundCode.code);
      if (!delivery) {
        res.json({
          ok: true,
          status: 'already_delivered',
          deviceId: foundCode.consumedByDeviceId,
        });
        return;
      }
      // Clear pendingDelivery after one-time delivery so credentials cannot be fetched again
      delete foundCode.pendingDelivery;
      res.json({
        ok: true,
        status: 'paired',
        ...delivery,
      });
      return;
    }

    res.json({
      ok: true,
      status: 'already_delivered',
      deviceId: foundCode.consumedByDeviceId,
    });
  }));

  // ---------------------------------------------------------------------------
  // 7C. POST /api/agent/rotate-key & POST /api/agent/token/rotate â€” Rotate Agent Credentials
  // ---------------------------------------------------------------------------
  const handleRotateAgentKey = async (req: express.Request, res: express.Response) => {
    const hasAuthHeader = hasAuthorizationHeader(req);
    const auth = hasAuthHeader ? await authenticateAgentRequest(req) : null;
    if (hasAuthHeader && !auth) {
      res.status(401).json({ ok: false, error: 'Unauthorized or revoked Windows Print Agent token.' });
      return;
    }

    const deviceIdParam = String(req.body?.deviceId || '').trim();
    const rawRefreshToken = String(req.body?.refreshToken || '').trim();
    const cleanEmail = String(req.body?.email || '').trim().toLowerCase();

    let device: StoredAgentDevice | undefined;

    if (auth) {
      // Method A: Authenticated by a valid, non-revoked, non-expired Bearer access token.
      // If deviceId or email is also supplied in the body, it must match the authenticated device.
      if (deviceIdParam && auth.device.deviceId !== deviceIdParam) {
        res.status(401).json({
          ok: false,
          error: 'Unauthorized: Bearer token does not match the requested deviceId.',
        });
        return;
      }
      if (cleanEmail && auth.device.shopEmail.toLowerCase() !== cleanEmail) {
        res.status(401).json({
          ok: false,
          error: 'Unauthorized: Bearer token does not match the requested shop email.',
        });
        return;
      }
      device = auth.device;
    } else {
      // Method B: Proof of possession via deviceId AND matching refreshToken verified in constant time.
      if (!deviceIdParam || !rawRefreshToken) {
        res.status(401).json({
          ok: false,
          error: 'Unauthorized: valid Bearer access token or deviceId with refreshToken is required.',
        });
        return;
      }
      const refreshHash = hashAgentToken(rawRefreshToken);
      const candidate = await repository.getAgentDevice(deviceIdParam);
      const matched =
        candidate &&
        !candidate.revoked &&
        (!cleanEmail || candidate.shopEmail.toLowerCase() === cleanEmail) &&
        constantTimeTokenHashEqual(candidate.refreshTokenHash, refreshHash)
          ? candidate
          : null;
      if (!matched) {
        res.status(401).json({
          ok: false,
          error: 'Unauthorized: invalid deviceId or refresh token.',
        });
        return;
      }
      const owningShop =
        (await repository.getShopById(matched.shopId)) ||
        (await repository.getShopByEmail(matched.shopEmail));
      if (!owningShop) {
        res.status(401).json({
          ok: false,
          error: 'Unauthorized: device shop account not found.',
        });
        return;
      }
      device = matched;
    }

    const newAccessToken = `pxa_${crypto.randomBytes(24).toString('hex')}`;
    const newRefreshToken = `pxr_${crypto.randomBytes(24).toString('hex')}`;
    const newMaskedKey = maskTokenDisplay(newAccessToken);
    const nowIso = new Date().toISOString();
    const accessTokenExpiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();
    const expectedAccessTokenHash = device.accessTokenHash;
    const expectedRefreshTokenHash = device.refreshTokenHash;

    // Record previous token hash before rotation so rotated credentials can never be reused or recovered
    const prevHashes = Array.isArray(device.previousAccessTokenHashes)
      ? [...device.previousAccessTokenHashes]
      : [];
    if (device.accessTokenHash && !prevHashes.includes(device.accessTokenHash)) {
      prevHashes.push(device.accessTokenHash);
    }
    const nextAccessTokenHash = hashAgentToken(newAccessToken);
    const nextRefreshTokenHash = hashAgentToken(newRefreshToken);
    const rotated = await repository.rotateAgentCredentials({
      deviceId: device.deviceId,
      expectedAccessTokenHash,
      expectedRefreshTokenHash,
      accessTokenHash: nextAccessTokenHash,
      refreshTokenHash: nextRefreshTokenHash,
      accessTokenExpiresAt,
      maskedKey: newMaskedKey,
      previousAccessTokenHashes: prevHashes.slice(-20),
      rotatedAt: nowIso,
    });
    if (!rotated) {
      res.status(401).json({
        ok: false,
        error: 'Unauthorized: invalid deviceId or refresh token.',
      });
      return;
    }

    const rotatedDevice = await repository.getAgentDevice(device.deviceId);
    if (!rotatedDevice) {
      throw new Error('Agent device disappeared after successful credential rotation.');
    }

    const shop =
      (await repository.getShopById(rotatedDevice.shopId)) ||
      (await repository.getShopByEmail(rotatedDevice.shopEmail));
    const safeDevices = shop ? await getShopAgentDevicesFromRepository(shop) : [];

    res.json({
      ok: true,
      deviceId: rotatedDevice.deviceId,
      maskedKey: newMaskedKey,
      accessToken: newAccessToken,
      refreshToken: newRefreshToken,
      accessTokenExpiresAt,
      device: safeDevices.find((d) => d.deviceId === rotatedDevice.deviceId),
      agentDevices: safeDevices,
    });
  };

  app.post('/api/agent/rotate-key', asyncRoute(handleRotateAgentKey));
  app.post('/api/agent/token/rotate', asyncRoute(handleRotateAgentKey));

  // ---------------------------------------------------------------------------
  // 7D. POST /api/agent/heartbeat â€” Live Agent Health, Main/Colour Printers & Activity
  // ---------------------------------------------------------------------------
  app.post('/api/agent/heartbeat', asyncRoute(async (req, res) => {
    const auth = await authenticateAgentRequest(req);
    if (!auth) {
      const authHeader = String(req.headers.authorization || '').trim();
      const rawToken = authHeader.toLowerCase().startsWith('bearer ')
        ? authHeader.slice(7).trim()
        : '';
      const tokenHash = rawToken ? hashAgentToken(rawToken) : '';
      const currentDevices = await repository.listAgentDevices();
      const matchedRevoked = tokenHash
        ? currentDevices.some(
            (d) =>
              d.revoked &&
              (d.accessTokenHash === tokenHash ||
                (Array.isArray(d.previousAccessTokenHashes) &&
                  d.previousAccessTokenHashes.includes(tokenHash)))
          )
        : false;
      res.status(401).json({
        ok: false,
        revoked: matchedRevoked,
        error: 'Unauthorized or revoked Windows Print Agent token.',
      });
      return;
    }

    const { device, shop } = auth;
    const nowIso = new Date().toISOString();
    device.lastSeenAt = nowIso;
    device.lastHeartbeatAt = nowIso;

    if (req.body?.computerName || req.body?.deviceName) {
      const comp = String(req.body.computerName || req.body.deviceName).trim().slice(0, 120);
      device.computerName = comp;
      device.deviceName = comp;
      device.agentName = String(req.body.agentName || `Desktop app Â· ${comp}`).trim().slice(0, 140);
    }
    if (req.body?.agentVersion) {
      device.agentVersion = String(req.body.agentVersion).trim().slice(0, 40);
    }
    if (req.body?.osVersion) {
      device.osVersion = String(req.body.osVersion).trim().slice(0, 120);
    }
    if (req.body?.mainPrinter || req.body?.defaultPrinter) {
      const mp = String(req.body.mainPrinter || req.body.defaultPrinter).trim().slice(0, 160);
      device.mainPrinter = mp;
      device.defaultPrinter = mp;
    }
    if (req.body?.colorPrinter) {
      device.colorPrinter = String(req.body.colorPrinter).trim().slice(0, 160);
    }
    if (req.body?.mainPrinterStatus === 'ONLINE' || req.body?.mainPrinterStatus === 'OFFLINE') {
      device.mainPrinterStatus = req.body.mainPrinterStatus;
    }
    if (req.body?.colorPrinterStatus === 'ONLINE' || req.body?.colorPrinterStatus === 'OFFLINE') {
      device.colorPrinterStatus = req.body.colorPrinterStatus;
    }
    if (typeof req.body?.stationRunning === 'boolean') {
      device.stationRunning = req.body.stationRunning;
    }
    if (req.body?.currentActivity !== undefined) {
      device.currentActivity = String(req.body.currentActivity || '').trim().slice(0, 200);
    }
    if (typeof req.body?.simulationMode === 'boolean') {
      device.simulationMode = req.body.simulationMode;
    }
    if (Array.isArray(req.body?.discoveredPrinters)) {
      device.discoveredPrinters = req.body.discoveredPrinters
        .map((p: unknown) => String(p).trim())
        .filter(Boolean);
    }
    if (Array.isArray(req.body?.printerDetails)) {
      device.printerDetails = req.body.printerDetails;
    }
    if (typeof req.body?.pendingJobsCount === 'number') {
      device.pendingJobsCount = Math.max(0, req.body.pendingJobsCount);
    }
    if (typeof req.body?.completedJobsCount === 'number') {
      device.completedJobsCount = Math.max(0, req.body.completedJobsCount);
      device.successfulJobsCount = device.completedJobsCount;
    }
    if (typeof req.body?.failedJobsCount === 'number') {
      device.failedJobsCount = Math.max(0, req.body.failedJobsCount);
    }
    if (
      req.body?.status === 'degraded' ||
      req.body?.status === 'needs_attention' ||
      req.body?.status === 'online'
    ) {
      device.status = req.body.status;
    } else if (device.mainPrinterStatus === 'OFFLINE') {
      device.status = 'degraded';
    } else {
      device.status = 'online';
    }
    if (req.body?.lastError !== undefined) {
      device.lastError = req.body.lastError ? String(req.body.lastError).slice(0, 300) : null;
    }

    const beatRecord: AgentHeartbeatRecord = {
      timestamp: nowIso,
      status: device.status,
      mainPrinterStatus: device.mainPrinterStatus || 'ONLINE',
      colorPrinterStatus: device.colorPrinterStatus || 'ONLINE',
      currentActivity: device.currentActivity,
      pendingJobsCount: device.pendingJobsCount,
    };
    const prevHistory = Array.isArray(device.heartbeatHistory) ? device.heartbeatHistory : [];
    device.heartbeatHistory = [beatRecord, ...prevHistory].slice(0, 50);

    // Filter virtual printers from device.printerDetails and device.discoveredPrinters
    if (Array.isArray(device.printerDetails)) {
      device.printerDetails = device.printerDetails
        .filter((d) => d && d.name && !isVirtualPrinterByMetadata(d.name, d.driverName, d.portName, d.model))
        .map((d) => ({
          ...d,
          name: String(d.name).trim(),
          model: d.driverName || d.model || String(d.name).trim(),
          driverName: d.driverName || d.model || String(d.name).trim(),
          portName: d.portName || 'USB001',
          connectionType: classifyConnectionTypeFromDetail(d, d.name),
        }));
    }
    if (Array.isArray(device.discoveredPrinters)) {
      device.discoveredPrinters = Array.from(
        new Set(
          device.discoveredPrinters.filter((name) => {
            const det = (device.printerDetails || []).find(
              (pd) => pd.name.toLowerCase() === name.toLowerCase()
            );
            return !isVirtualPrinterByMetadata(name, det?.driverName, det?.portName, det?.model);
          })
        )
      );
    }

    // Keep shop printers list synchronized with agent physical printers and their online/offline status
    const agentDevices = await repository.listAgentDevices();
    syncRealAgentPrintersToShop(
      shop,
      agentDevices,
      device.deviceId,
      device.computerName || device.deviceName || 'COUNTER-PC',
      device.mainPrinter || device.defaultPrinter || '',
      device.colorPrinter || device.mainPrinter || '',
      device.discoveredPrinters || [],
      device.printerDetails || []
    );

    const deviceScopedPrinters = shop.printers.filter((p) => p.agentDeviceId === device.deviceId);
    const resolvedMain =
      deviceScopedPrinters.find((p) => p.isDefaultBw)?.name ||
      (device.mainPrinter &&
      deviceScopedPrinters.some((p) => p.name.toLowerCase() === device.mainPrinter!.toLowerCase())
        ? device.mainPrinter
        : deviceScopedPrinters.find((p) => p.status === 'connected')?.name ||
          deviceScopedPrinters[0]?.name ||
          device.mainPrinter);
    const resolvedColor =
      deviceScopedPrinters.find((p) => p.isDefaultColor)?.name ||
      (device.colorPrinter &&
      deviceScopedPrinters.some((p) => p.name.toLowerCase() === device.colorPrinter!.toLowerCase())
        ? device.colorPrinter
        : deviceScopedPrinters.find((p) => p.supportsColor && p.status === 'connected')?.name ||
          resolvedMain ||
          device.colorPrinter);
    if (resolvedMain) {
      device.mainPrinter = resolvedMain;
      device.defaultPrinter = resolvedMain;
    }
    if (resolvedColor) {
      device.colorPrinter = resolvedColor;
    }

    await repository.commitEntityChanges([
      { collection: 'agentDevices', key: device.deviceId, value: device },
      { collection: 'shops', key: shop.id, value: shop },
    ]);
    res.json({
      ok: true,
      serverTime: (await getRepositoryServerNow()).toISOString(),
      shopName: shop.shopSettings.shopName,
      pollIntervalSeconds: device.pollIntervalSeconds || 3,
      stationRunning: device.stationRunning !== false,
      defaultPrinter: device.defaultPrinter || device.mainPrinter,
      mainPrinter: device.mainPrinter,
      colorPrinter: device.colorPrinter,
      mainPrinterStatus: device.mainPrinterStatus || 'ONLINE',
      colorPrinterStatus: device.colorPrinterStatus || 'ONLINE',
    });
  }));

  // ---------------------------------------------------------------------------
  // 7D-2. GET /api/agent/printers & POST /api/agent/printers â€” Agent Printer Discovery & Selection
  // ---------------------------------------------------------------------------
  app.get('/api/agent/printers', asyncRoute(async (req, res) => {
    const auth = await authenticateAgentRequest(req);
    if (hasAuthorizationHeader(req) && !auth) {
      res.status(401).json({ error: 'Unauthorized or revoked Windows Print Agent token.' });
      return;
    }
    const cleanEmail = String(req.query.email || '').trim().toLowerCase();
    const deviceIdParam = String(req.query.deviceId || '').trim();
    if (!auth && !cleanEmail) {
      res.status(400).json({ error: 'Shop email or valid agent authorization is required.' });
      return;
    }
    const shop =
      auth?.shop ||
      (await repository.getShopByEmail(cleanEmail)) ||
      undefined;

    if (!shop) {
      res.status(404).json({ error: 'Shop account not found.' });
      return;
    }

    const devices = await getShopAgentDevicesFromRepository(shop);
    const activeDevice = auth?.device
      ? devices.find((d) => d.deviceId === auth.device.deviceId) || devices[0]
      : deviceIdParam
      ? devices.find((d) => d.deviceId === deviceIdParam)
      : devices[0];

    res.json({
      ok: true,
      deviceId: activeDevice?.deviceId || null,
      defaultPrinter: activeDevice?.defaultPrinter || activeDevice?.mainPrinter || null,
      mainPrinter: activeDevice?.mainPrinter || activeDevice?.defaultPrinter || null,
      colorPrinter: activeDevice?.colorPrinter || activeDevice?.defaultPrinter || null,
      mainPrinterStatus: activeDevice?.mainPrinterStatus || 'ONLINE',
      colorPrinterStatus: activeDevice?.colorPrinterStatus || 'ONLINE',
      stationRunning: activeDevice?.stationRunning !== false,
      discoveredPrinters: activeDevice?.discoveredPrinters || [],
      printerDetails: activeDevice?.printerDetails || [],
      shopPrinters: shop.printers,
      agentDevices: devices,
    });
  }));

  const handleUpdateAgentPrintersOrStation = async (
    req: express.Request,
    res: express.Response
  ) => {
    const auth = await authenticateAgentRequest(req);
    if (hasAuthorizationHeader(req) && !auth) {
      res.status(401).json({ error: 'Unauthorized or revoked Windows Print Agent token.' });
      return;
    }
    const deviceIdParam = String(req.body?.deviceId || '').trim();
    const cleanEmail = String(req.body?.email || '').trim().toLowerCase();

    if (!auth && !deviceIdParam && !cleanEmail) {
      res.status(400).json({ error: 'Agent authorization or shop email and deviceId are required.' });
      return;
    }

    const agentDevices = await repository.listAgentDevices();
    let device: StoredAgentDevice | undefined = auth?.device;
    if (auth && deviceIdParam && auth.device.deviceId !== deviceIdParam) {
      res.status(403).json({ error: 'Bearer token does not match the specified deviceId.' });
      return;
    }
    if (!device && deviceIdParam) {
      device = agentDevices.find(
        (d) =>
          !d.revoked &&
          d.deviceId === deviceIdParam &&
          (!cleanEmail || d.shopEmail.toLowerCase() === cleanEmail)
      );
    }
    if (!device && !deviceIdParam && cleanEmail) {
      device = agentDevices.find(
        (d) => !d.revoked && d.shopEmail.toLowerCase() === cleanEmail
      );
    }

    if (!device) {
      res.status(404).json({ error: 'No paired Windows Print Agent found.' });
      return;
    }

    if (req.body?.mainPrinter) {
      const mp = String(req.body.mainPrinter).trim().slice(0, 160);
      device.mainPrinter = mp;
      if (!req.body?.defaultPrinter) {
        device.defaultPrinter = mp;
      }
    }
    if (req.body?.defaultPrinter) {
      device.defaultPrinter = String(req.body.defaultPrinter).trim().slice(0, 160);
    }
    if (req.body?.colorPrinter) {
      device.colorPrinter = String(req.body.colorPrinter).trim().slice(0, 160);
    }
    if (req.body?.mainPrinterStatus === 'ONLINE' || req.body?.mainPrinterStatus === 'OFFLINE') {
      device.mainPrinterStatus = req.body.mainPrinterStatus;
    }
    if (req.body?.colorPrinterStatus === 'ONLINE' || req.body?.colorPrinterStatus === 'OFFLINE') {
      device.colorPrinterStatus = req.body.colorPrinterStatus;
    }
    if (typeof req.body?.stationRunning === 'boolean') {
      device.stationRunning = req.body.stationRunning;
      device.currentActivity = req.body.stationRunning
        ? 'Station active â€” polling print queue'
        : 'Station paused from website';
    }
    if (Array.isArray(req.body?.printerDetails)) {
      device.printerDetails = (req.body.printerDetails as AgentDiscoveredPrinterDetail[])
        .filter((d) => d && d.name && !isVirtualPrinterByMetadata(d.name, d.driverName, d.portName, d.model))
        .map((d) => ({
          ...d,
          name: String(d.name).trim(),
          model: d.driverName || d.model || String(d.name).trim(),
          driverName: d.driverName || d.model || String(d.name).trim(),
          portName: d.portName || 'USB001',
          connectionType: classifyConnectionTypeFromDetail(d, d.name),
        }));
    }
    if (Array.isArray(req.body?.discoveredPrinters)) {
      device.discoveredPrinters = Array.from(
        new Set(
          req.body.discoveredPrinters
            .map((p: unknown) => String(p).trim())
            .filter((name: string) => {
              if (!name) return false;
              const det = (device!.printerDetails || []).find(
                (pd) => pd.name.toLowerCase() === name.toLowerCase()
              );
              return !isVirtualPrinterByMetadata(name, det?.driverName, det?.portName, det?.model);
            })
        )
      );
    }
    device.lastSeenAt = new Date().toISOString();
    if (auth) {
      device.lastHeartbeatAt = device.lastSeenAt;
    }

    const shop =
      (await repository.getShopById(device.shopId)) ||
      (await repository.getShopByEmail(device.shopEmail));

    if (shop) {
      if (Array.isArray(req.body?.discoveredPrinters) || Array.isArray(req.body?.printerDetails)) {
        syncRealAgentPrintersToShop(
          shop,
          agentDevices,
          device.deviceId,
          device.computerName || device.deviceName || 'COUNTER-PC',
          device.mainPrinter || device.defaultPrinter || '',
          device.colorPrinter || device.mainPrinter || '',
          device.discoveredPrinters || [],
          device.printerDetails || []
        );
      }
      if (req.body?.mainPrinter || req.body?.colorPrinter) {
        const updateBw = Boolean(req.body?.mainPrinter);
        const updateColor = Boolean(req.body?.colorPrinter);
        const deviceHasBw =
          updateBw &&
          shop.printers.some(
            (p) =>
              p.agentDeviceId === device!.deviceId &&
              p.name.toLowerCase() === device!.mainPrinter!.toLowerCase()
          );
        const deviceHasColor =
          updateColor &&
          shop.printers.some(
            (p) =>
              p.agentDeviceId === device!.deviceId &&
              p.name.toLowerCase() === device!.colorPrinter!.toLowerCase()
          );
        shop.printers = shop.printers.map((p) => {
          const isThisDevice =
            p.agentDeviceId === device!.deviceId ||
            (!p.agentDeviceId && !deviceHasBw && !deviceHasColor);
          if (!isThisDevice) {
            return p;
          }
          return {
            ...p,
            isDefaultBw: updateBw
              ? Boolean(device!.mainPrinter) &&
                p.name.toLowerCase() === device!.mainPrinter!.toLowerCase()
              : p.isDefaultBw,
            isDefaultColor: updateColor
              ? Boolean(device!.colorPrinter) &&
                p.name.toLowerCase() === device!.colorPrinter!.toLowerCase()
              : p.isDefaultColor,
          };
        });
      }
    }

    const changes = [
      { collection: 'agentDevices' as const, key: device.deviceId, value: device },
      ...(shop
        ? [{ collection: 'shops' as const, key: shop.id, value: shop }]
        : []),
    ];
    await repository.commitEntityChanges(changes);

    res.json({
      ok: true,
      deviceId: device.deviceId,
      defaultPrinter: device.defaultPrinter,
      mainPrinter: device.mainPrinter,
      colorPrinter: device.colorPrinter,
      mainPrinterStatus: device.mainPrinterStatus || 'ONLINE',
      colorPrinterStatus: device.colorPrinterStatus || 'ONLINE',
      stationRunning: device.stationRunning !== false,
      discoveredPrinters: device.discoveredPrinters,
      printerDetails: device.printerDetails || [],
      shopPrinters: shop ? shop.printers : [],
      agentDevices: shop ? await getShopAgentDevicesFromRepository(shop) : [],
    });
  };

  app.post('/api/agent/printers', asyncRoute(handleUpdateAgentPrintersOrStation));
  app.post('/api/agent/station-state', asyncRoute(handleUpdateAgentPrintersOrStation));

  // ---------------------------------------------------------------------------
  // 7D-3. POST /api/agent/refresh-printers â€” Force re-sync of physical printers for shop
  // ---------------------------------------------------------------------------
  app.post('/api/agent/refresh-printers', asyncRoute(async (req, res) => {
    const auth = await authenticateAgentRequest(req);
    if (hasAuthorizationHeader(req) && !auth) {
      res.status(401).json({ error: 'Unauthorized or revoked Windows Print Agent token.' });
      return;
    }
    const cleanEmail = String(req.body?.email || '').trim().toLowerCase();
    const deviceIdParam = String(req.body?.deviceId || '').trim();
    if (!auth && !cleanEmail) {
      res.status(400).json({ error: 'Shop email or valid agent authorization is required.' });
      return;
    }
    const shop =
      auth?.shop ||
      (await repository.getShopByEmail(cleanEmail)) ||
      undefined;

    if (!shop) {
      res.status(404).json({ error: 'Shop account not found.' });
      return;
    }

    const agentDevices = await repository.listAgentDevices();
    const activeDevices = agentDevices.filter(
      (d) =>
        !d.revoked &&
        (d.shopId === shop.id || d.shopEmail.toLowerCase() === shop.email.toLowerCase())
    );

    const targetDevices = auth?.device
      ? [auth.device]
      : deviceIdParam
      ? activeDevices.filter((d) => d.deviceId === deviceIdParam)
      : activeDevices;

    if (targetDevices.length > 0) {
      const primaryDevice = targetDevices[0];
      if (Array.isArray(req.body?.printerDetails) && req.body.printerDetails.length > 0) {
        primaryDevice.printerDetails = (req.body.printerDetails as AgentDiscoveredPrinterDetail[])
          .filter(
            (d) =>
              d &&
              d.name &&
              !isVirtualPrinterByMetadata(d.name, d.driverName, d.portName, d.model)
          )
          .map((d) => ({
            ...d,
            name: String(d.name).trim(),
            model: d.driverName || d.model || String(d.name).trim(),
            driverName: d.driverName || d.model || String(d.name).trim(),
            portName: d.portName || 'USB001',
            connectionType: classifyConnectionTypeFromDetail(d, d.name),
          }));
      }
      if (Array.isArray(req.body?.discoveredPrinters) && req.body.discoveredPrinters.length > 0) {
        primaryDevice.discoveredPrinters = Array.from(
          new Set(
            req.body.discoveredPrinters
              .map((p: unknown) => String(p).trim())
              .filter((name: string) => {
                if (!name) return false;
                const det = (primaryDevice.printerDetails || []).find(
                  (pd) => pd.name.toLowerCase() === name.toLowerCase()
                );
                return !isVirtualPrinterByMetadata(name, det?.driverName, det?.portName, det?.model);
              })
          )
        );
      }

      for (const dev of targetDevices) {
        syncRealAgentPrintersToShop(
          shop,
          agentDevices,
          dev.deviceId,
          dev.computerName || dev.deviceName || 'COUNTER-PC',
          dev.mainPrinter || dev.defaultPrinter || '',
          dev.colorPrinter || dev.mainPrinter || '',
          dev.discoveredPrinters || [],
          dev.printerDetails || []
        );
      }
    } else {
      // Even without an agent device, strip any virtual or duplicate printers
      const seen = new Set<string>();
      shop.printers = shop.printers.filter((p) => {
        if (!p || !p.name || isVirtualNonHardwarePrinter(p)) return false;
        const lower = p.name.trim().toLowerCase();
        if (seen.has(lower)) return false;
        seen.add(lower);
        return true;
      });
    }

    await repository.commitEntityChanges([
      { collection: 'shops', key: shop.id, value: shop },
      ...targetDevices.map((device) => ({
        collection: 'agentDevices' as const,
        key: device.deviceId,
        value: device,
      })),
    ]);

    res.json({
      ok: true,
      shopPrinters: shop.printers,
      agentDevices: await getShopAgentDevicesFromRepository(shop),
      mainPrinter:
        shop.printers.find((p) => p.isDefaultBw)?.name ||
        targetDevices[0]?.mainPrinter ||
        '',
      colorPrinter:
        shop.printers.find((p) => p.isDefaultColor)?.name ||
        targetDevices[0]?.colorPrinter ||
        '',
    });
  }));

  // ---------------------------------------------------------------------------
  // 7E. GET /api/agent/jobs/next & GET /api/agent/jobs/poll â€” Poll eligible paid/released jobs
  // ---------------------------------------------------------------------------
  const getEligibleAgentJobsForShop = async (
    device: StoredAgentDevice,
    shop: StoredShopAccount
  ) => {
    if (device.stationRunning === false) {
      return [];
    }
    const thisDevicePrinters = new Set(
      (device.discoveredPrinters || []).map((p) => p.trim().toLowerCase())
    );
    const [agentDevices, jobs] = await Promise.all([
      repository.listAgentDevices(),
      repository.listJobs(),
    ]);
    const otherActiveDevices = agentDevices.filter(
      (d) =>
        !d.revoked &&
        d.deviceId !== device.deviceId &&
        d.status !== 'offline' &&
        (d.shopId === shop.id || d.shopEmail.toLowerCase() === shop.email.toLowerCase())
    );
    return jobs
      .filter((j) => {
        const belongsToShop =
          !j.stationId ||
          j.stationId === shop.shopSettings.stationCode ||
          j.stationId === shop.shopSettings.shopSlug;
        if (!belongsToShop) return false;
        if (
          j.claimedByDeviceId &&
          j.claimedByDeviceId !== device.deviceId &&
          j.agentState !== 'READY'
        ) {
          return false;
        }
        // Multi-computer routing: if job targets a specific printer owned by another online computer, let that computer claim it
        const reqPrinter = String(j.assignedPrinterName || '').trim().toLowerCase();
        if (
          reqPrinter &&
          reqPrinter !== 'connected shop printer' &&
          thisDevicePrinters.size > 0 &&
          !thisDevicePrinters.has(reqPrinter) &&
          otherActiveDevices.some((other) =>
            (other.discoveredPrinters || []).some((op) => op.trim().toLowerCase() === reqPrinter)
          )
        ) {
          return false;
        }
        return isJobEligibleForWindowsAgent(j);
      })
      .map((j) => {
        const isColor = j.options?.colorMode === 'color';
        const targetPrinter =
          j.assignedPrinterName && j.assignedPrinterName !== 'Connected Shop Printer'
            ? j.assignedPrinterName
            : isColor
            ? device.colorPrinter || device.mainPrinter || device.defaultPrinter
            : device.mainPrinter || device.defaultPrinter;
        return {
          jobId: j.id,
          queueToken: j.queueToken || j.pickupCode || j.id,
          stationId: j.stationId || shop.shopSettings.stationCode,
          fileName: j.fileName,
          fileType: 'pdf',
          pageCount: j.pageCount,
          isTestPrint: Boolean(j.isTestPrint),
          options: {
            paperSize: j.options?.paperSize || 'a4',
            colorMode: j.options?.colorMode || 'bw',
            sides: j.options?.sides || 'simplex',
            pageRange: j.options?.pageRange || 'All',
            copies: Math.max(1, Number(j.options?.copies) || 1),
            orientation: j.options?.orientation || 'portrait',
          },
          payment: {
            status: j.payment?.status,
            method: j.payment?.method,
            verifiedByServer: Boolean(j.payment?.verifiedByServer || j.releasedByAdmin),
            releasedByAdmin: Boolean(j.releasedByAdmin),
          },
          assignedPrinterName: targetPrinter,
          includeCoverSlip: Boolean(j.includeCoverSlip),
          coverSlip: j.includeCoverSlip
            ? {
                orderId: j.pickupCode || j.id,
                date: new Date(j.createdAt).toLocaleDateString(),
                time: new Date(j.createdAt).toLocaleTimeString(),
                fileName: j.fileName,
                price: j.pricing?.total || 0,
              }
            : null,
          createdAt: j.createdAt,
          agentState: j.agentState || 'READY',
        };
      });
  };

  app.get('/api/agent/jobs/next', asyncRoute(async (req, res) => {
    const auth = await authenticateAgentRequest(req);
    if (!auth) {
      res.status(401).json({ error: 'Unauthorized Windows Print Agent token.' });
      return;
    }

    const { device, shop } = auth;
    const nowIso = new Date().toISOString();
    device.lastSeenAt = nowIso;
    device.lastHeartbeatAt = nowIso;
    if (device.status === 'offline') device.status = 'online';

    const eligibleJobs = await getEligibleAgentJobsForShop(device, shop);
    device.pendingJobsCount = eligibleJobs.length;
    await repository.upsertAgentDevice(device);

    res.json({
      ok: true,
      deviceId: device.deviceId,
      stationRunning: device.stationRunning !== false,
      defaultPrinter: device.defaultPrinter || device.mainPrinter,
      mainPrinter: device.mainPrinter || device.defaultPrinter,
      colorPrinter: device.colorPrinter || device.defaultPrinter,
      pollIntervalSeconds: device.pollIntervalSeconds || 3,
      job: eligibleJobs[0] || null,
      jobsCount: eligibleJobs.length,
    });
  }));

  app.get('/api/agent/jobs/poll', asyncRoute(async (req, res) => {
    const auth = await authenticateAgentRequest(req);
    if (!auth) {
      res.status(401).json({ error: 'Unauthorized Windows Print Agent token.' });
      return;
    }

    const { device, shop } = auth;
    const nowIso = new Date().toISOString();
    device.lastSeenAt = nowIso;
    device.lastHeartbeatAt = nowIso;
    if (device.status === 'offline') device.status = 'online';

    const eligibleJobs = await getEligibleAgentJobsForShop(device, shop);
    device.pendingJobsCount = eligibleJobs.length;
    await repository.upsertAgentDevice(device);

    res.json({
      ok: true,
      deviceId: device.deviceId,
      stationRunning: device.stationRunning !== false,
      defaultPrinter: device.defaultPrinter || device.mainPrinter,
      mainPrinter: device.mainPrinter || device.defaultPrinter,
      colorPrinter: device.colorPrinter || device.defaultPrinter,
      pollIntervalSeconds: device.pollIntervalSeconds || 3,
      jobs: eligibleJobs,
    });
  }));

  // ---------------------------------------------------------------------------
  // 7F. POST /api/agent/jobs/:id/claim â€” Atomically claim a print job & issue short-lived signed URL
  // ---------------------------------------------------------------------------
  app.post('/api/agent/jobs/:id/claim', asyncRoute(async (req, res) => {
    const auth = await authenticateAgentRequest(req);
    if (!auth) {
      res.status(401).json({ error: 'Unauthorized Windows Print Agent token.' });
      return;
    }

    const { device, shop } = auth;
    const { id } = req.params;
    const job = await repository.getJobById(id);
    if (!job) {
      res.status(404).json({ error: 'Print job not found.' });
      return;
    }

    const belongsToShop =
      !job.stationId ||
      job.stationId === shop.shopSettings.stationCode ||
      job.stationId === shop.shopSettings.shopSlug;
    if (!belongsToShop) {
      res.status(403).json({ error: 'Forbidden: print job belongs to another shop.' });
      return;
    }
    const nowIso = (await getRepositoryServerNow()).toISOString();
    const expiresEpochSec = Math.floor(Date.now() / 1000) + 120; // Short-lived 120-second signed URL
    const signedDownloadPath = generateSignedDownloadUrl(
      agentSignedUrlSecret,
      job.id,
      device.deviceId,
      expiresEpochSec
    );
    const pdfBuffer = await loadJobPdf(job);
    const sha256 = await sha256Hex(pdfBuffer);

    const isColor = job.options?.colorMode === 'color';
    const routedPrinter = isColor
      ? device.colorPrinter || device.mainPrinter || device.defaultPrinter
      : device.mainPrinter || device.defaultPrinter;

    const claimResult = await repository.claimAgentJob({
      jobId: job.id,
      deviceId: device.deviceId,
      claimedAt: nowIso,
      fileSha256: sha256,
    });
    if (!claimResult.claimed) {
      if (claimResult.reason === 'not_found') {
        res.status(404).json({ error: 'Print job not found.' });
        return;
      }
      if (claimResult.reason === 'conflict') {
        const claimedBy = claimResult.claimedByDeviceId || 'another agent';
        res.status(409).json({
          error:
            claimResult.conflictType === 'locked'
              ? `Job ${id} is locked by another agent (${claimedBy}).`
              : `Job ${id} has already been claimed by another agent (${claimedBy}).`,
        });
        return;
      }
      res.status(409).json({
        error: `Job ${id} is not eligible or already processed (current state: ${
          claimResult.agentState || claimResult.status || job.agentState || job.status
        }).`,
      });
      return;
    }

    const claimedJob = claimResult.job;

    res.json({
      ok: true,
      jobId: claimedJob.id,
      claimedByDeviceId: device.deviceId,
      claimedAt: nowIso,
      downloadUrl: signedDownloadPath,
      expiresAtEpochSec: expiresEpochSec,
      sha256,
      fileSizeBytes: pdfBuffer.length,
      job: {
        jobId: claimedJob.id,
        queueToken: claimedJob.queueToken || claimedJob.pickupCode || claimedJob.id,
        fileName: claimedJob.fileName.toLowerCase().endsWith('.pdf')
          ? claimedJob.fileName
          : `${claimedJob.fileName}.pdf`,
        pageCount: claimedJob.pageCount,
        options: {
          paperSize: claimedJob.options?.paperSize || 'a4',
          colorMode: claimedJob.options?.colorMode || 'bw',
          sides: claimedJob.options?.sides || 'simplex',
          pageRange: claimedJob.options?.pageRange || 'All',
          copies: Math.max(1, Number(claimedJob.options?.copies) || 1),
          orientation: claimedJob.options?.orientation || 'portrait',
        },
        assignedPrinterName: routedPrinter,
      },
    });
  }));

  // ---------------------------------------------------------------------------
  // 7G. GET /api/agent/jobs/:id/download â€” Short-lived HMAC-signed PDF download endpoint
  // ---------------------------------------------------------------------------
  app.get('/api/agent/jobs/:id/download', asyncRoute(async (req, res) => {
    const { id } = req.params;
    const deviceId = String(req.query.deviceId || '').trim();
    const expiresEpochSec = Number(req.query.expires || 0);
    const sig = String(req.query.sig || '').trim();

    if (!verifySignedDownloadParams(agentSignedUrlSecret, id, deviceId, expiresEpochSec, sig)) {
      res.status(403).json({
        error: 'Signed download URL is invalid or has expired.',
      });
      return;
    }

    const job = await repository.getJobById(id);
    if (!job) {
      res.status(404).json({ error: 'Print job not found.' });
      return;
    }

    const pdfBuffer = await loadJobPdf(job);
    const MAX_ALLOWED_PDF_BYTES = 50 * 1024 * 1024; // 50 MB limit
    if (pdfBuffer.length > MAX_ALLOWED_PDF_BYTES || pdfBuffer.subarray(0, 4).toString('ascii') !== '%PDF') {
      res.status(422).json({ error: 'Document failed PDF header or size validation.' });
      return;
    }

    const sha256 = await sha256Hex(pdfBuffer);
    const safeFileName = (job.fileName || `job-${job.id}.pdf`).replace(/[^a-zA-Z0-9._-]/g, '_');

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Length', String(pdfBuffer.length));
    res.setHeader('Content-Disposition', `attachment; filename="${safeFileName}"`);
    res.setHeader('X-Document-SHA256', sha256);
    res.send(pdfBuffer);
  }));

  // ---------------------------------------------------------------------------
  // 7H. POST /api/agent/jobs/:id/status â€” Report granular Windows Print Agent state
  // ---------------------------------------------------------------------------
  app.post('/api/agent/jobs/:id/status', asyncRoute(async (req, res) => {
    const auth = await authenticateAgentRequest(req);
    if (!auth) {
      res.status(401).json({ error: 'Unauthorized Windows Print Agent token.' });
      return;
    }

    const { device, shop } = auth;
    const { id } = req.params;
    const job = await repository.getJobById(id);
    if (!job) {
      res.status(404).json({ error: 'Print job not found.' });
      return;
    }

    const rawState = String(req.body?.state || req.body?.status || '')
      .trim()
      .toUpperCase() as AgentJobState;
    const allowedStates: AgentJobState[] = [
      'READY',
      'DOWNLOADING',
      'PRINT_SUBMITTED',
      'PRINTING',
      'COMPLETED',
      'UNCERTAIN',
      'FAILED',
      'NEEDS_ATTENTION',
    ];
    if (!allowedStates.includes(rawState)) {
      res.status(400).json({ error: `Invalid agent job state: ${rawState}` });
      return;
    }

    const message = String(req.body?.message || '').trim().slice(0, 400);
    const printerName = String(
      req.body?.printerName || device.mainPrinter || device.defaultPrinter || ''
    )
      .trim()
      .slice(0, 160);
    const spoolerJobId =
      req.body?.spoolerJobId !== undefined ? Number(req.body.spoolerJobId) : undefined;

    const nowIso = (await getRepositoryServerNow()).toISOString();
    const events: AgentJobEvent[] = Array.isArray(job.agentEvents) ? [...job.agentEvents] : [];
    events.push({
      state: rawState,
      timestamp: nowIso,
      deviceId: device.deviceId,
      message: message || `Agent transitioned job to ${rawState}`,
      printerName,
      spoolerJobId,
    });

    let mappedStatus = job.status;
    if (
      rawState === 'DOWNLOADING' ||
      rawState === 'PRINT_SUBMITTED' ||
      rawState === 'PRINTING'
    ) {
      mappedStatus = 'printing';
      device.currentActivity = `Printing ${job.fileName} on ${printerName}`;
    } else if (rawState === 'COMPLETED') {
      mappedStatus = 'completed';
      device.completedJobsCount = (device.completedJobsCount || 0) + 1;
      device.successfulJobsCount = device.completedJobsCount;
      device.currentActivity = `Completed ${job.fileName} on ${printerName}`;
      device.lastError = null;
      if (shop && Array.isArray(shop.printers)) {
        shop.printers = shop.printers.map((p) =>
          p.name.toLowerCase() === printerName.toLowerCase()
            ? { ...p, jobsPrintedToday: (p.jobsPrintedToday || 0) + 1, status: 'connected' }
            : p
        );
      }
    } else if (
      rawState === 'FAILED' ||
      rawState === 'NEEDS_ATTENTION' ||
      rawState === 'UNCERTAIN'
    ) {
      mappedStatus = 'ready';
      device.failedJobsCount = (device.failedJobsCount || 0) + 1;
      device.lastError = message || `Job ${job.queueToken || job.id} reported ${rawState}`;
      device.currentActivity = `Alert on ${printerName}: ${device.lastError}`;
      if (rawState === 'NEEDS_ATTENTION' || rawState === 'UNCERTAIN') {
        device.status = 'degraded';
      }
    }

    const updatedJob: PrintJob = {
      ...job,
      status: mappedStatus,
      assignedPrinterName: printerName || job.assignedPrinterName,
      agentState: rawState,
      claimedByDeviceId: device.deviceId,
      spoolerJobId: spoolerJobId ?? job.spoolerJobId,
      agentErrorMessage:
        rawState === 'FAILED' || rawState === 'NEEDS_ATTENTION' || rawState === 'UNCERTAIN'
          ? message
          : undefined,
      agentUpdatedAt: nowIso,
      agentEvents: events,
    };

    device.lastSeenAt = nowIso;
    device.lastHeartbeatAt = nowIso;
    const jobs = (await repository.listJobs()).map((item) =>
      item.id === updatedJob.id ? updatedJob : item
    );
    evaluateShopPaperTrayStatusAtClock(shop, jobs, () => new Date(nowIso));
    await repository.commitEntityChanges([
      { collection: 'jobs', key: updatedJob.id, value: updatedJob },
      { collection: 'agentDevices', key: device.deviceId, value: device },
      { collection: 'shops', key: shop.id, value: shop },
    ]);

    res.json({
      ok: true,
      jobId: updatedJob.id,
      status: updatedJob.status,
      agentState: updatedJob.agentState,
    });
  }));

  // ---------------------------------------------------------------------------
  // 7I. POST /api/agent/test-print â€” Enqueue a server-verified Test Print job
  // ---------------------------------------------------------------------------
  app.post('/api/agent/test-print', asyncRoute(async (req, res) => {
    const auth = await authenticateAgentRequest(req);
    if (hasAuthorizationHeader(req) && !auth) {
      res.status(401).json({ error: 'Unauthorized or revoked Windows Print Agent token.' });
      return;
    }
    const cleanEmail = String(req.body?.email || '').trim().toLowerCase();
    const deviceIdParam = String(req.body?.deviceId || '').trim();
    if (!auth && !cleanEmail) {
      res.status(400).json({ error: 'Shop email or valid agent authorization is required.' });
      return;
    }
    const shop =
      auth?.shop ||
      (await repository.getShopByEmail(cleanEmail)) ||
      undefined;

    if (!shop) {
      res.status(404).json({ error: 'Shop account not found.' });
      return;
    }

    const shopDevices = (await repository.listAgentDevices()).filter(
      (d) =>
        !d.revoked &&
        (d.shopId === shop.id || d.shopEmail.toLowerCase() === shop.email.toLowerCase())
    );
    const requestedPrinter = String(req.body?.printerName || '').trim();
    const activeDevice =
      auth?.device ||
      (deviceIdParam ? shopDevices.find((d) => d.deviceId === deviceIdParam) : undefined) ||
      (requestedPrinter
        ? shopDevices.find((d) =>
            (d.discoveredPrinters || []).some(
              (p) => p.toLowerCase() === requestedPrinter.toLowerCase()
            )
          )
        : undefined) ||
      shopDevices[0];

    const colorMode = req.body?.colorMode === 'color' ? 'color' : 'bw';
    const targetPrinter =
      requestedPrinter ||
      (colorMode === 'color'
        ? activeDevice?.colorPrinter || activeDevice?.mainPrinter
        : activeDevice?.mainPrinter || activeDevice?.defaultPrinter) ||
      shop.printers.find((p) => (colorMode === 'color' ? p.isDefaultColor : p.isDefaultBw))?.name ||
      shop.printers[0]?.name ||
      '';

    if (!targetPrinter || isVirtualPrinterByMetadata(targetPrinter)) {
      res.status(400).json({
        error:
          'No physical printer is selected. Please connect a USB, Wi-Fi, or LAN printer to Windows, click Refresh Printers, and select a physical printer.',
      });
      return;
    }

    const matchedShopPrinter = shop.printers.find(
      (p) =>
        p.name.toLowerCase() === targetPrinter.toLowerCase() &&
        (!activeDevice || !p.agentDeviceId || p.agentDeviceId === activeDevice.deviceId)
    );
    const matchedAgentDetail = (activeDevice?.printerDetails || []).find(
      (pd) => pd.name.toLowerCase() === targetPrinter.toLowerCase()
    );
    if (
      matchedShopPrinter?.status === 'offline' ||
      matchedAgentDetail?.status === 'OFFLINE'
    ) {
      res.status(409).json({
        error: `Printer "${targetPrinter}" is currently OFFLINE in Windows. Check power and USB/network cable, then click Refresh Printers.`,
      });
      return;
    }

    const nowIso = (await getRepositoryServerNow()).toISOString();
    const jobId = `JOB-TEST-${Date.now()}`;
    const queueToken = `TEST-${Math.floor(100 + Math.random() * 900)}`;

    const testJob: PrintJob = {
      id: jobId,
      pickupCode: queueToken,
      queueToken,
      stationId: shop.shopSettings.stationCode,
      fileName: 'PrintXpress_Agent_Test_Page.pdf',
      fileSize: 18432,
      fileType: 'pdf',
      pageCount: 1,
      isTestPrint: true,
      samplePages: [],
      contentPreview: [
        'PRINTXPRESS WINDOWS DESKTOP AGENT â€” HARDWARE & SPOOLER TEST PAGE',
        `Shop Name: ${shop.shopSettings.shopName}`,
        `Station Code: ${shop.shopSettings.stationCode}`,
        `Computer: ${activeDevice?.computerName || 'Shop Counter PC'}`,
        `Target Printer: ${targetPrinter} (${colorMode.toUpperCase()})`,
        `Generated At: ${nowIso}`,
        'Verification: Outbound HTTPS Polling + Short-Lived Signed URL + Silent Windows Spooling.',
      ].join('\n'),
      options: {
        copies: 1,
        colorMode,
        sides: 'simplex',
        orientation: 'portrait',
        paperSize: 'a4',
        pageRange: 'All',
        effectivePages: 1,
        paperWeight: '75gsm',
      },
      pricing: {
        perPageRate: 0,
        pagesCost: 0,
        paperSurcharge: 0,
        subtotal: 0,
        total: 0,
      },
      customer: {
        name: 'Shop Owner (Desktop Agent Test Print)',
        phone: shop.shopSettings.contactPhone || '',
        notes: 'Automated Windows Print Agent Diagnostic Test Page',
      },
      payment: {
        method: 'counter',
        status: 'paid',
        transactionRef: `TEST-PRINT-${Date.now()}`,
        paidAt: nowIso,
        verifiedByServer: true,
      },
      status: 'printing',
      createdAt: nowIso,
      assignedPrinterName: targetPrinter,
      releasedByAdmin: true,
      releasedByAdminAt: nowIso,
      agentState: 'READY',
      agentUpdatedAt: nowIso,
      agentEvents: [
        {
          state: 'READY',
          timestamp: nowIso,
          message: `Test Print queued for Windows Print Agent on printer "${targetPrinter}".`,
          printerName: targetPrinter,
        },
      ],
    };

    await saveJobOrder([
      testJob,
      ...(await repository.listJobs()).filter((job) => job.id !== jobId),
    ]);

    res.status(201).json({
      ok: true,
      job: testJob,
    });
  }));

  // ---------------------------------------------------------------------------
  // 7J. POST /api/agent/revoke & DELETE /api/agent/devices/:deviceId â€” Revoke Agent Access
  // ---------------------------------------------------------------------------
  const handleRevokeAgentDevice = async (req: express.Request, res: express.Response) => {
    const auth = await authenticateAgentRequest(req);
    if (hasAuthorizationHeader(req) && !auth) {
      res.status(401).json({ error: 'Unauthorized or revoked Windows Print Agent token.' });
      return;
    }
    const deviceId = String(req.params.deviceId || req.body?.deviceId || '').trim();
    const cleanEmail = String(req.body?.email || '').trim().toLowerCase();

    if (!auth && !deviceId && !cleanEmail) {
      res.status(400).json({ error: 'Device ID, shop email, or agent authorization is required.' });
      return;
    }

    const agentDevices = await repository.listAgentDevices();
    let device: StoredAgentDevice | undefined = auth?.device;
    if (auth && deviceId && auth.device.deviceId !== deviceId) {
      res.status(403).json({ error: 'Bearer token does not match the specified deviceId.' });
      return;
    }
    if (!device && deviceId) {
      device = agentDevices.find(
        (d) =>
          !d.revoked &&
          d.deviceId === deviceId &&
          (!cleanEmail || d.shopEmail.toLowerCase() === cleanEmail)
      );
    }
    if (!device && !deviceId && cleanEmail) {
      device = agentDevices.find(
        (d) => !d.revoked && d.shopEmail.toLowerCase() === cleanEmail
      );
    }

    if (!device) {
      res.status(404).json({ error: 'Paired Windows Print Agent device not found.' });
      return;
    }

    device.revoked = true;
    device.revokedAt = new Date().toISOString();
    device.status = 'offline';
    device.stationRunning = false;

    const shop =
      (await repository.getShopById(device.shopId)) ||
      (await repository.getShopByEmail(device.shopEmail));
    if (shop) {
      shop.printers = shop.printers.filter((p) => p.agentDeviceId !== device!.deviceId);
    }
    await repository.commitEntityChanges([
      { collection: 'agentDevices', key: device.deviceId, value: device },
      ...(shop ? [{ collection: 'shops' as const, key: shop.id, value: shop }] : []),
    ]);

    res.json({
      ok: true,
      revokedDeviceId: device.deviceId,
      agentDevices: shop ? await getShopAgentDevicesFromRepository(shop) : [],
    });
  };

  app.post('/api/agent/revoke', asyncRoute(handleRevokeAgentDevice));
  app.delete('/api/agent/devices/:deviceId', asyncRoute(handleRevokeAgentDevice));

  // ---------------------------------------------------------------------------
  // 7K. GET /api/agent/download-installer â€” Download signed Inno Setup PrintXpress-Setup.exe
  // ---------------------------------------------------------------------------
  app.get('/api/agent/download-installer', asyncRoute(async (_req, res) => {
    const fileBuffer = await readInstallerAsset(
      'public/downloads/PrintXpress-Setup.exe'
    );
    if (!fileBuffer) {
      res.status(503).json({
        ok: false,
        error:
          'Signed Windows Inno Setup installer (PrintXpress-Setup.exe) has not been published yet. Build and Authenticode-sign it on Windows via build_windows_agent.bat --release.',
      });
      return;
    }

    const sha256 = await sha256Hex(fileBuffer);

    // Never serve an unsigned installer or a raw native launcher binary under PrintXpress-Setup.exe
    const protectedAssets = await Promise.all([
      readInstallerAsset('printxpress-agent/dist/PrintXpressNative.exe'),
      readInstallerAsset('printxpress-agent/installer/PrintXpressTemplate.bin'),
    ]);
    if (protectedAssets.some((asset) => asset === null)) {
      res.status(503).json({
        ok: false,
        error: 'Installer verification assets are not available.',
      });
      return;
    }
    const nonInstallerHashes = await Promise.all(
      protectedAssets
        .filter((asset): asset is Buffer => asset !== null)
        .map((asset) => sha256Hex(asset))
    );

    if (!hasEmbeddedAuthenticodeSignature(fileBuffer) || nonInstallerHashes.includes(sha256)) {
      res.status(503).json({
        ok: false,
        error:
          'Refusing to serve unverified, unsigned, or non-installer binary as PrintXpress-Setup.exe.',
      });
      return;
    }

    const expectedInstallerSha256 = options.getInstallerSha256
      ? await options.getInstallerSha256()
      : null;
    if (options.getInstallerSha256 && !expectedInstallerSha256) {
      res.status(503).json({
        ok: false,
        error: 'The signed installer SHA-256 manifest is unavailable or invalid.',
      });
      return;
    }
    const distInstaller = options.getInstallerSha256
      ? null
      : await readInstallerAsset('printxpress-agent/dist/PrintXpress-Setup.exe');
    const distSha256 = expectedInstallerSha256 ||
      (distInstaller ? await sha256Hex(distInstaller) : null);
    if (distSha256 && distSha256 !== sha256) {
      res.status(503).json({
        ok: false,
        error:
          'Public PrintXpress-Setup.exe SHA-256 does not match final signed Inno Setup installer.',
      });
      return;
    }

    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Content-Length', String(fileBuffer.length));
    res.setHeader('Content-Disposition', 'attachment; filename="PrintXpress-Setup.exe"');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    res.setHeader('X-Installer-Version', '3.8.2');
    res.setHeader('X-Installer-SHA256', sha256);
    res.send(fileBuffer);
  }));

  // ---------------------------------------------------------------------------
  // 8. DELETE /api/admin/reset â€” Clear all shop logins and data
  // ---------------------------------------------------------------------------
  app.delete('/api/admin/reset', asyncRoute(async (_req, res) => {
    pairingRateLimitMap.clear();
    await resetOperationalData();
    res.json({ ok: true });
  }));

  // ---------------------------------------------------------------------------
  // Vite Middleware (Development) or Static Dist Serving (Production)
  // ---------------------------------------------------------------------------
  if (options.serveFrontend !== false) {
    const distPath = options.staticDirectory || path.join(moduleDirectory, 'dist');
    if (!isProductionRuntime) {
      if (options.developmentMiddleware) {
        app.use(options.developmentMiddleware);
      }
    } else {
      app.use(express.static(distPath));
      app.get('/{*path}', (_req, res) => {
        res.sendFile(path.join(distPath, 'index.html'));
      });
    }
  }

  app.use(
    (
      error: unknown,
      _req: express.Request,
      res: express.Response,
      next: express.NextFunction
    ) => {
      if (res.headersSent) {
        next(new Error('Request failed after response headers were sent.'));
        return;
      }
      if (options.logSanitizedErrorDiagnostics) {
        console.error(
          'Request failed:',
          JSON.stringify(sanitizeErrorDiagnostics(error))
        );
      } else {
        console.error(
          'Request failed:',
          error instanceof Error ? error.name : 'Unknown error'
        );
      }
      res.status(500).json({ error: 'Internal server error.' });
    }
  );

  return app;
}
