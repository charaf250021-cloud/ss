import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import compression from 'compression';
import express, { type Request, type Response } from 'express';
import { verifyFirebaseBearerToken } from './src/server/firebaseTokenVerifier.ts';
import {
  dispatchWebPushToRecipients,
  getOrInitVapidPublicKey,
  removeUserPushSubscription,
  saveUserPushSubscription,
} from './src/server/pushStore.ts';
import { SlidingWindowRateLimiter, TtlLruCache } from './src/utils/scaleUtils.ts';
import {
  isValidPushSubscriptionInput,
  normalizeIceServers,
  sanitizeWebPushPayload,
} from './src/utils/webPushHelpers.ts';

const PORT = Number(process.env.PORT || 3000);
const MAX_MEDIA_BYTES = 200 * 1024 * 1024; // 200 MB exact binary limit
const MAX_CHAT_FILE_BYTES = 100 * 1024 * 1024; // 100 MB exact binary limit for chat files
const MAX_CONCURRENT_UPLOADS = 40;
const UPLOAD_DIR = path.resolve(process.cwd(), '.data', 'uploads');
const FILES_UPLOAD_DIR = path.resolve(UPLOAD_DIR, 'files');

const uploadLimiter = new SlidingWindowRateLimiter({
  maxRequests: 40,
  windowMs: 60_000,
  maxBuckets: 20_000,
});

const mediaReadLimiter = new SlidingWindowRateLimiter({
  maxRequests: 600,
  windowMs: 60_000,
  maxBuckets: 30_000,
});

const pushSubscribeLimiter = new SlidingWindowRateLimiter({
  maxRequests: 30,
  windowMs: 60_000,
  maxBuckets: 20_000,
});

const pushNotifyLimiter = new SlidingWindowRateLimiter({
  maxRequests: 90,
  windowMs: 60_000,
  maxBuckets: 20_000,
});

const mediaStatCache = new TtlLruCache<string, { size: number; mtimeMs: number }>({
  maxEntries: 1000,
  ttlMs: 30_000,
});

let activeUploads = 0;

const MIME_TO_EXT: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'image/gif': '.gif',
  'image/avif': '.avif',
  'video/mp4': '.mp4',
  'video/webm': '.webm',
  'video/quicktime': '.mov',
  'video/ogg': '.ogg',
  'audio/webm': '.weba',
  'audio/ogg': '.oga',
  'audio/mp4': '.m4a',
  'audio/x-m4a': '.m4a',
  'audio/aac': '.m4a',
  'audio/mpeg': '.mp3',
  'audio/mp3': '.mp3',
  'audio/wav': '.wav',
  'audio/wave': '.wav',
  'audio/x-wav': '.wav',
};

const EXT_TO_MIME: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.avif': 'image/avif',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
  '.ogg': 'video/ogg',
  '.weba': 'audio/webm',
  '.oga': 'audio/ogg',
  '.m4a': 'audio/mp4',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
};

const SAFE_MEDIA_FILENAME_RE =
  /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}\.(jpg|png|webp|gif|avif|mp4|webm|mov|ogg|weba|oga|m4a|mp3|wav)$/i;

const SAFE_FILE_FILENAME_RE =
  /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}\.[a-z0-9]{1,12}$/i;

const BLOCKED_CHAT_FILE_EXTENSIONS = new Set([
  '.html',
  '.htm',
  '.xhtml',
  '.svg',
  '.svgz',
  '.js',
  '.mjs',
  '.cjs',
  '.jsx',
  '.ts',
  '.tsx',
  '.php',
  '.phtml',
  '.asp',
  '.aspx',
  '.jsp',
  '.exe',
  '.dll',
  '.bat',
  '.cmd',
  '.sh',
  '.bash',
  '.ps1',
  '.msi',
  '.vbs',
  '.scr',
  '.jar',
  '.cpl',
  '.reg',
]);

const BLOCKED_CHAT_MIME_TYPES = new Set([
  'text/html',
  'application/xhtml+xml',
  'image/svg+xml',
  'application/javascript',
  'text/javascript',
  'application/x-javascript',
  'application/x-msdownload',
  'application/x-sh',
]);

function sanitizeDownloadFilename(rawName: string | undefined, fallback: string): string {
  if (!rawName) return fallback;
  let decoded = rawName;
  try {
    decoded = decodeURIComponent(rawName);
  } catch {
    decoded = rawName;
  }
  const base = path.basename(decoded).replace(/[\x00-\x1f\x7f"\\/:*?<>|]/g, '_').trim();
  return (base || fallback).slice(0, 140);
}

function getClientIp(req: Request): string {
  return req.ip || req.socket.remoteAddress || 'unknown';
}

function normalizeContentType(rawHeader: string | undefined): string {
  if (!rawHeader) return '';
  return rawHeader.split(';')[0].trim().toLowerCase();
}

function verifyMediaMagicBytes(head: Buffer, mimeType: string): boolean {
  if (head.length < 4) return false;

  switch (mimeType) {
    case 'image/jpeg':
    case 'image/jpg':
      return head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff;
    case 'image/png':
      return (
        head.length >= 8 &&
        head[0] === 0x89 &&
        head[1] === 0x50 &&
        head[2] === 0x4e &&
        head[3] === 0x47 &&
        head[4] === 0x0d &&
        head[5] === 0x0a &&
        head[6] === 0x1a &&
        head[7] === 0x0a
      );
    case 'image/gif': {
      const ascii = head.subarray(0, 6).toString('ascii');
      return ascii === 'GIF87a' || ascii === 'GIF89a';
    }
    case 'image/webp':
      return (
        head.length >= 12 &&
        head.subarray(0, 4).toString('ascii') === 'RIFF' &&
        head.subarray(8, 12).toString('ascii') === 'WEBP'
      );
    case 'image/avif':
    case 'video/mp4':
    case 'video/quicktime':
      return head.length >= 8 && head.subarray(4, 8).toString('ascii') === 'ftyp';
    case 'video/webm':
    case 'audio/webm':
      return (
        head[0] === 0x1a &&
        head[1] === 0x45 &&
        head[2] === 0xdf &&
        head[3] === 0xa3
      );
    case 'video/ogg':
    case 'audio/ogg':
      return head.subarray(0, 4).toString('ascii') === 'OggS';
    case 'audio/mp4':
    case 'audio/x-m4a':
      return head.length >= 8 && head.subarray(4, 8).toString('ascii') === 'ftyp';
    case 'audio/aac':
      return (
        (head[0] === 0xff && (head[1] & 0xf0) === 0xf0) ||
        (head.length >= 8 && head.subarray(4, 8).toString('ascii') === 'ftyp')
      );
    case 'audio/mpeg':
    case 'audio/mp3':
      return (
        head.subarray(0, 3).toString('ascii') === 'ID3' ||
        (head[0] === 0xff && (head[1] & 0xe0) === 0xe0)
      );
    case 'audio/wav':
    case 'audio/wave':
    case 'audio/x-wav':
      return (
        head.length >= 12 &&
        head.subarray(0, 4).toString('ascii') === 'RIFF' &&
        head.subarray(8, 12).toString('ascii') === 'WAVE'
      );
    default:
      return false;
  }
}

function safeUnlink(targetPath: string): void {
  fs.promises.unlink(targetPath).catch(() => {
    // Ignore cleanup errors on already-removed temp files
  });
}

async function startServer(): Promise<void> {
  fs.mkdirSync(UPLOAD_DIR, { recursive: true });
  fs.mkdirSync(FILES_UPLOAD_DIR, { recursive: true });

  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', true);

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ ok: true, activeUploads });
  });

  app.get('/api/rtc/ice-config', (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      iceServers: normalizeIceServers(
        process.env.TURN_URLS,
        process.env.TURN_USERNAME,
        process.env.TURN_CREDENTIAL
      ),
    });
  });

  app.get('/api/push/vapid-public-key', (_req: Request, res: Response) => {
    try {
      const publicKey = getOrInitVapidPublicKey();
      res.setHeader('Cache-Control', 'no-store');
      res.json({ publicKey, enabled: true });
    } catch {
      res.status(500).json({ error: 'Failed to initialize Web Push keys.' });
    }
  });

  const pushJsonParser = express.json({ limit: '64kb' });

  app.post('/api/push/subscribe', pushJsonParser, async (req: Request, res: Response) => {
    const rate = pushSubscribeLimiter.consume(getClientIp(req));
    if (!rate.allowed) {
      res.setHeader('Retry-After', String(rate.retryAfterSec));
      res.status(429).json({ error: 'Too many subscription requests.' });
      return;
    }

    const verified = await verifyFirebaseBearerToken(req.headers.authorization).catch(() => null);
    if (!verified) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }

    const subscription = (req.body as { subscription?: unknown } | undefined)?.subscription;
    if (!isValidPushSubscriptionInput(subscription)) {
      res.status(400).json({ error: 'Invalid push subscription payload.' });
      return;
    }

    const count = saveUserPushSubscription(verified.uid, subscription);
    res.json({ ok: true, count });
  });

  app.post('/api/push/unsubscribe', pushJsonParser, async (req: Request, res: Response) => {
    const rate = pushSubscribeLimiter.consume(getClientIp(req));
    if (!rate.allowed) {
      res.setHeader('Retry-After', String(rate.retryAfterSec));
      res.status(429).json({ error: 'Too many subscription requests.' });
      return;
    }

    const verified = await verifyFirebaseBearerToken(req.headers.authorization).catch(() => null);
    if (!verified) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }

    const endpoint =
      typeof (req.body as { endpoint?: unknown } | undefined)?.endpoint === 'string'
        ? (req.body as { endpoint: string }).endpoint
        : undefined;
    const count = removeUserPushSubscription(verified.uid, endpoint);
    res.json({ ok: true, count });
  });

  app.post('/api/push/notify', pushJsonParser, async (req: Request, res: Response) => {
    const verified = await verifyFirebaseBearerToken(req.headers.authorization).catch(() => null);
    if (!verified) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }

    const rate = pushNotifyLimiter.consume(`${getClientIp(req)}:${verified.uid}`);
    if (!rate.allowed) {
      res.setHeader('Retry-After', String(rate.retryAfterSec));
      res.status(429).json({ error: 'Too many push notification requests.' });
      return;
    }

    const body = (req.body ?? {}) as { recipientIds?: unknown; payload?: unknown };
    if (!Array.isArray(body.recipientIds) || body.recipientIds.length === 0) {
      res.status(400).json({ error: 'Recipient list is required.' });
      return;
    }

    const recipientIds = Array.from(
      new Set(
        body.recipientIds
          .filter((id): id is string => typeof id === 'string')
          .map((id) => id.trim())
          .filter((id) => /^[a-zA-Z0-9_-]{6,128}$/.test(id) && id !== verified.uid)
      )
    ).slice(0, 200);

    if (recipientIds.length === 0) {
      res.json({ sent: 0, failed: 0, pruned: 0 });
      return;
    }

    const payload = sanitizeWebPushPayload(body.payload, verified.uid);
    if (!payload) {
      res.status(400).json({ error: 'Invalid notification payload.' });
      return;
    }

    const result = await dispatchWebPushToRecipients({ recipientIds, payload });
    res.json(result);
  });

  app.post('/api/media/upload', (req: Request, res: Response) => {
    const rate = uploadLimiter.consume(getClientIp(req));
    if (!rate.allowed) {
      res.setHeader('Retry-After', String(rate.retryAfterSec));
      res.status(429).json({ error: 'Too many uploads. Please wait before trying again.' });
      return;
    }

    if (activeUploads >= MAX_CONCURRENT_UPLOADS) {
      res.setHeader('Retry-After', '5');
      res.status(503).json({ error: 'Upload server is busy. Please retry shortly.' });
      return;
    }

    const mimeType = normalizeContentType(req.headers['content-type']);
    const ext = MIME_TO_EXT[mimeType];
    if (!ext) {
      res.status(415).json({ error: 'Unsupported media format.' });
      return;
    }

    const rawLengthHeader = req.headers['content-length'];
    if (rawLengthHeader) {
      const declaredLength = Number(rawLengthHeader);
      if (Number.isFinite(declaredLength) && declaredLength > MAX_MEDIA_BYTES) {
        res.status(413).json({ error: 'Media file exceeds 200 MB limit.' });
        return;
      }
    }

    const fileId = crypto.randomUUID();
    const filename = `${fileId}${ext}`;
    const tempPath = path.resolve(UPLOAD_DIR, `${filename}.tmp`);
    const finalPath = path.resolve(UPLOAD_DIR, filename);

    if (
      !tempPath.startsWith(UPLOAD_DIR + path.sep) ||
      !finalPath.startsWith(UPLOAD_DIR + path.sep)
    ) {
      res.status(400).json({ error: 'Invalid media target path.' });
      return;
    }

    activeUploads += 1;
    let slotReleased = false;
    const releaseSlot = () => {
      if (!slotReleased) {
        slotReleased = true;
        activeUploads = Math.max(0, activeUploads - 1);
      }
    };

    let totalBytes = 0;
    let headVerified = false;
    let headChunks: Buffer[] = [];
    let headLength = 0;
    let writeStream: fs.WriteStream | null = null;
    let settled = false;

    const failRequest = (status: number, message: string) => {
      if (settled) return;
      settled = true;
      releaseSlot();
      req.pause();
      if (writeStream) {
        writeStream.destroy();
      }
      safeUnlink(tempPath);
      if (!res.headersSent) {
        res.status(status).json({ error: message });
      }
    };

    const ensureStream = (): fs.WriteStream => {
      if (!writeStream) {
        writeStream = fs.createWriteStream(tempPath);
        writeStream.on('error', () => {
          failRequest(500, 'Failed to store uploaded media.');
        });
      }
      return writeStream;
    };

    req.on('data', (chunk: Buffer) => {
      if (settled) return;
      totalBytes += chunk.length;
      if (totalBytes > MAX_MEDIA_BYTES) {
        failRequest(413, 'Media file exceeds 200 MB limit.');
        return;
      }

      if (!headVerified) {
        headChunks.push(chunk);
        headLength += chunk.length;
        if (headLength < 12) {
          return;
        }
        const combined = Buffer.concat(headChunks);
        headChunks = [];
        if (!verifyMediaMagicBytes(combined, mimeType)) {
          failRequest(400, 'File signature does not match declared media type.');
          return;
        }
        headVerified = true;
        const stream = ensureStream();
        if (!stream.write(combined)) {
          req.pause();
          stream.once('drain', () => {
            if (!settled) req.resume();
          });
        }
        return;
      }

      const stream = ensureStream();
      if (!stream.write(chunk)) {
        req.pause();
        stream.once('drain', () => {
          if (!settled) req.resume();
        });
      }
    });

    req.on('aborted', () => {
      failRequest(499, 'Upload aborted.');
    });

    req.on('error', () => {
      failRequest(500, 'Upload stream failed.');
    });

    res.on('close', () => {
      if (!settled && !res.writableEnded) {
        failRequest(499, 'Client disconnected during upload.');
      } else {
        releaseSlot();
      }
    });

    req.on('end', () => {
      if (settled) return;

      if (!headVerified) {
        const combined = Buffer.concat(headChunks);
        headChunks = [];
        if (combined.length === 0) {
          failRequest(400, 'Empty upload payload.');
          return;
        }
        if (!verifyMediaMagicBytes(combined, mimeType)) {
          failRequest(400, 'File signature does not match declared media type.');
          return;
        }
        headVerified = true;
        const stream = ensureStream();
        stream.write(combined);
      }

      const stream = ensureStream();
      stream.end(async () => {
        if (settled) return;
        try {
          await fs.promises.rename(tempPath, finalPath);
          mediaStatCache.set(filename, { size: totalBytes, mtimeMs: Date.now() });
          settled = true;
          releaseSlot();
          res.status(201).json({
            url: `/api/media/${filename}`,
            filename,
            mimeType,
            mediaType: mimeType.startsWith('video/')
              ? 'video'
              : mimeType.startsWith('audio/')
              ? 'audio'
              : 'image',
            size: totalBytes,
          });
        } catch {
          failRequest(500, 'Failed to finalize uploaded media.');
        }
      });
    });
  });

  app.get('/api/media/:filename', async (req: Request, res: Response) => {
    const rate = mediaReadLimiter.consume(getClientIp(req));
    if (!rate.allowed) {
      res.setHeader('Retry-After', String(rate.retryAfterSec));
      res.status(429).json({ error: 'Too many media requests. Please slow down.' });
      return;
    }

    const filename = String(req.params.filename || '');
    if (!SAFE_MEDIA_FILENAME_RE.test(filename)) {
      res.status(400).json({ error: 'Invalid media identifier.' });
      return;
    }

    const filePath = path.resolve(UPLOAD_DIR, filename);
    if (!filePath.startsWith(UPLOAD_DIR + path.sep)) {
      res.status(400).json({ error: 'Invalid media path.' });
      return;
    }

    let meta = mediaStatCache.get(filename);
    if (!meta) {
      try {
        const stats = await fs.promises.stat(filePath);
        if (!stats.isFile()) {
          res.status(404).json({ error: 'Media not found.' });
          return;
        }
        meta = { size: stats.size, mtimeMs: Math.round(stats.mtimeMs) };
        mediaStatCache.set(filename, meta);
      } catch {
        res.status(404).json({ error: 'Media not found.' });
        return;
      }
    }

    const ext = path.extname(filename).toLowerCase();
    const contentType = EXT_TO_MIME[ext] ?? 'application/octet-stream';
    const fileSize = meta.size;
    const etag = `W/"${fileSize.toString(16)}-${meta.mtimeMs.toString(16)}"`;

    res.setHeader('Content-Type', contentType);
    res.setHeader('Content-Disposition', 'inline');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    res.setHeader('ETag', etag);

    if (req.headers['if-none-match'] === etag && !req.headers.range) {
      res.status(304).end();
      return;
    }

    const rangeHeader = req.headers.range;
    if (rangeHeader) {
      const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim());
      if (!match) {
        res.status(416).setHeader('Content-Range', `bytes */${fileSize}`).end();
        return;
      }

      const start = match[1] ? Number.parseInt(match[1], 10) : 0;
      const end = match[2] ? Math.min(Number.parseInt(match[2], 10), fileSize - 1) : fileSize - 1;

      if (
        !Number.isFinite(start) ||
        !Number.isFinite(end) ||
        start < 0 ||
        start >= fileSize ||
        end < start
      ) {
        res.status(416).setHeader('Content-Range', `bytes */${fileSize}`).end();
        return;
      }

      res.status(206);
      res.setHeader('Content-Range', `bytes ${start}-${end}/${fileSize}`);
      res.setHeader('Content-Length', String(end - start + 1));
      const stream = fs.createReadStream(filePath, { start, end });
      stream.on('error', () => {
        mediaStatCache.delete(filename);
        if (!res.headersSent) res.status(404).end();
        else res.destroy();
      });
      stream.pipe(res);
      return;
    }

    res.status(200);
    res.setHeader('Content-Length', String(fileSize));
    const stream = fs.createReadStream(filePath);
    stream.on('error', () => {
      mediaStatCache.delete(filename);
      if (!res.headersSent) res.status(404).end();
      else res.destroy();
    });
    stream.pipe(res);
  });

  app.post('/api/files/upload', (req: Request, res: Response) => {
    const rate = uploadLimiter.consume(getClientIp(req));
    if (!rate.allowed) {
      res.setHeader('Retry-After', String(rate.retryAfterSec));
      res.status(429).json({ error: 'Too many uploads. Please wait before trying again.' });
      return;
    }

    if (activeUploads >= MAX_CONCURRENT_UPLOADS) {
      res.setHeader('Retry-After', '5');
      res.status(503).json({ error: 'Upload server is busy. Please retry shortly.' });
      return;
    }

    const mimeType =
      normalizeContentType(req.headers['content-type']) || 'application/octet-stream';
    const rawHeaderName =
      typeof req.headers['x-file-name'] === 'string' ? req.headers['x-file-name'] : undefined;
    const originalName = sanitizeDownloadFilename(rawHeaderName, 'attachment.bin');
    const rawExt = path.extname(originalName).toLowerCase();

    if (BLOCKED_CHAT_FILE_EXTENSIONS.has(rawExt) || BLOCKED_CHAT_MIME_TYPES.has(mimeType)) {
      res.status(415).json({ error: 'File type is blocked for security reasons.' });
      return;
    }

    const safeExt = /^\.[a-z0-9]{1,12}$/.test(rawExt) ? rawExt : '.bin';

    const rawLengthHeader = req.headers['content-length'];
    if (rawLengthHeader) {
      const declaredLength = Number(rawLengthHeader);
      if (Number.isFinite(declaredLength) && declaredLength > MAX_CHAT_FILE_BYTES) {
        res.status(413).json({ error: 'File exceeds 100 MB limit.' });
        return;
      }
    }

    const fileId = crypto.randomUUID();
    const filename = `${fileId}${safeExt}`;
    const tempPath = path.resolve(FILES_UPLOAD_DIR, `${filename}.tmp`);
    const finalPath = path.resolve(FILES_UPLOAD_DIR, filename);

    if (
      !tempPath.startsWith(FILES_UPLOAD_DIR + path.sep) ||
      !finalPath.startsWith(FILES_UPLOAD_DIR + path.sep)
    ) {
      res.status(400).json({ error: 'Invalid file target path.' });
      return;
    }

    activeUploads += 1;
    let slotReleased = false;
    const releaseSlot = () => {
      if (!slotReleased) {
        slotReleased = true;
        activeUploads = Math.max(0, activeUploads - 1);
      }
    };

    let totalBytes = 0;
    let settled = false;
    const writeStream = fs.createWriteStream(tempPath);

    const failRequest = (status: number, message: string) => {
      if (settled) return;
      settled = true;
      releaseSlot();
      req.pause();
      writeStream.destroy();
      safeUnlink(tempPath);
      if (!res.headersSent) {
        res.status(status).json({ error: message });
      }
    };

    writeStream.on('error', () => {
      failRequest(500, 'Failed to store uploaded file.');
    });

    req.on('data', (chunk: Buffer) => {
      if (settled) return;
      totalBytes += chunk.length;
      if (totalBytes > MAX_CHAT_FILE_BYTES) {
        failRequest(413, 'File exceeds 100 MB limit.');
        return;
      }
      if (!writeStream.write(chunk)) {
        req.pause();
        writeStream.once('drain', () => {
          if (!settled) req.resume();
        });
      }
    });

    req.on('aborted', () => {
      failRequest(499, 'Upload aborted.');
    });

    req.on('error', () => {
      failRequest(500, 'Upload stream failed.');
    });

    res.on('close', () => {
      if (!settled && !res.writableEnded) {
        failRequest(499, 'Client disconnected during upload.');
      } else {
        releaseSlot();
      }
    });

    req.on('end', () => {
      if (settled) return;
      if (totalBytes <= 0) {
        failRequest(400, 'Empty file upload.');
        return;
      }
      writeStream.end(async () => {
        if (settled) return;
        try {
          await fs.promises.rename(tempPath, finalPath);
          mediaStatCache.set(`files/${filename}`, { size: totalBytes, mtimeMs: Date.now() });
          settled = true;
          releaseSlot();
          res.status(201).json({
            url: `/api/files/${filename}`,
            filename,
            originalName,
            mimeType,
            size: totalBytes,
          });
        } catch {
          failRequest(500, 'Failed to finalize uploaded file.');
        }
      });
    });
  });

  app.get('/api/files/:filename', async (req: Request, res: Response) => {
    const rate = mediaReadLimiter.consume(getClientIp(req));
    if (!rate.allowed) {
      res.setHeader('Retry-After', String(rate.retryAfterSec));
      res.status(429).json({ error: 'Too many file requests. Please slow down.' });
      return;
    }

    const filename = String(req.params.filename || '');
    const ext = path.extname(filename).toLowerCase();
    if (!SAFE_FILE_FILENAME_RE.test(filename) || BLOCKED_CHAT_FILE_EXTENSIONS.has(ext)) {
      res.status(400).json({ error: 'Invalid file identifier.' });
      return;
    }

    const filePath = path.resolve(FILES_UPLOAD_DIR, filename);
    if (!filePath.startsWith(FILES_UPLOAD_DIR + path.sep)) {
      res.status(400).json({ error: 'Invalid file path.' });
      return;
    }

    let meta = mediaStatCache.get(`files/${filename}`);
    if (!meta) {
      try {
        const stats = await fs.promises.stat(filePath);
        if (!stats.isFile()) {
          res.status(404).json({ error: 'File not found.' });
          return;
        }
        meta = { size: stats.size, mtimeMs: Math.round(stats.mtimeMs) };
        mediaStatCache.set(`files/${filename}`, meta);
      } catch {
        res.status(404).json({ error: 'File not found.' });
        return;
      }
    }

    const requestedName = typeof req.query.name === 'string' ? req.query.name : undefined;
    const downloadName = sanitizeDownloadFilename(requestedName, filename);
    const asciiFallback = downloadName.replace(/[^\x20-\x7e]/g, '_') || 'attachment.bin';
    const utf8Encoded = encodeURIComponent(downloadName);

    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${asciiFallback}"; filename*=UTF-8''${utf8Encoded}`
    );
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    res.setHeader('Content-Length', String(meta.size));

    const stream = fs.createReadStream(filePath);
    stream.on('error', () => {
      mediaStatCache.delete(`files/${filename}`);
      if (!res.headersSent) res.status(404).end();
      else res.destroy();
    });
    stream.pipe(res);
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        allowedHosts: true,
        hmr: process.env.DISABLE_HMR !== 'true',
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(
      compression({
        filter: (req, res) => {
          if (req.path.startsWith('/api/media/')) return false;
          return compression.filter(req, res);
        },
      })
    );
    app.use(
      '/assets',
      express.static(path.join(distDir, 'assets'), {
        maxAge: '365d',
        immutable: true,
      })
    );
    app.use(
      express.static(distDir, {
        maxAge: '5m',
        setHeaders: (res, filePath) => {
          if (filePath.endsWith(`${path.sep}sw.js`) || filePath.endsWith(`${path.sep}registerSW.js`)) {
            res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
          } else if (filePath.endsWith(`${path.sep}manifest.json`)) {
            res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
            res.setHeader('Cache-Control', 'no-cache');
          }
        },
      })
    );
    app.get('*', (req: Request, res: Response) => {
      if (req.path.startsWith('/api/')) {
        res.status(404).json({ error: 'Not found.' });
        return;
      }
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`Midar server listening on http://0.0.0.0:${PORT}`);
  });
  server.keepAliveTimeout = 65_000;
  server.headersTimeout = 66_000;
  server.requestTimeout = 300_000;
}

void startServer();
