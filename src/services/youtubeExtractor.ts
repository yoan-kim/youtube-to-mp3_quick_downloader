import {
  ApiInstanceConfig,
  AudioBitrate,
  ParsedYouTubeLink,
} from '../types';

/**
 * Default list of active MP3 extraction nodes.
 * - TubeAPI Direct & Poll Nodes work from static pages (GitHub Pages) via CORS relay
 *   and return direct binary MP3 download URLs with Content-Disposition: attachment.
 * - Custom or public Cobalt/Piped nodes are also supported.
 */
export const DEFAULT_API_INSTANCES: ApiInstanceConfig[] = [
  {
    id: 'tubeapi-fast-mp3',
    name: 'Direct MP3 Engine #1 (Tokyo Fast Node)',
    endpoint: 'https://hidden-sun-3c87.holy-breeze-fec5.workers.dev',
    protocol: 'tubeapi-direct',
  },
  {
    id: 'tubeapi-transcode-mp3',
    name: 'Direct MP3 Engine #2 (Cloud Transcoder Node)',
    endpoint: 'https://royal-forest-deb8.holy-breeze-fec5.workers.dev',
    protocol: 'tubeapi-poll',
  },
  {
    id: 'cobalt-kwiatekmiki',
    name: 'Cobalt Node (kwiatekmiki)',
    endpoint: 'https://cobalt-api.kwiatekmiki.com',
    protocol: 'cobalt-v10',
  },
  {
    id: 'cobalt-official',
    name: 'Cobalt Main (api.cobalt.tools)',
    endpoint: 'https://api.cobalt.tools',
    protocol: 'cobalt-v10',
  },
];

const CORS_PROXIES = [
  (targetUrl: string) => `https://cors.eu.org/${targetUrl}`,
  (targetUrl: string) => `https://api.allorigins.win/raw?url=${encodeURIComponent(targetUrl)}`,
  (targetUrl: string) => `https://api.cors.lol/?url=${encodeURIComponent(targetUrl)}`,
];

let cachedTubeApiKey: string = '66d0abdc85f3b52ac9df11d95ebce90a';
let tubeApiKeyFetchedAt = 0;

async function fetchViaCorsRelay(
  targetUrl: string,
  timeoutMs = 10000
): Promise<Response> {
  let lastError: Error | null = null;

  for (const buildProxyUrl of CORS_PROXIES) {
    const proxiedUrl = buildProxyUrl(targetUrl);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const response = await fetch(proxiedUrl, {
        signal: controller.signal,
      });
      clearTimeout(timer);

      if (response.ok) {
        return response;
      }
    } catch (err) {
      clearTimeout(timer);
      lastError = err instanceof Error ? err : new Error(String(err));
    }
  }

  throw lastError || new Error('CORS 릴레이 요청 실패');
}

async function resolveTubeApiKey(): Promise<string> {
  // Reuse cached key for 15 minutes
  if (Date.now() - tubeApiKeyFetchedAt < 15 * 60 * 1000 && cachedTubeApiKey) {
    return cachedTubeApiKey;
  }

  try {
    const res = await fetchViaCorsRelay('https://tubeapi.org/', 5000);
    const html = await res.text();
    const match = html.match(/var\s+apiKey\s*=\s*['"]([^'"]+)['"]/);
    if (match && match[1]) {
      cachedTubeApiKey = match[1];
      tubeApiKeyFetchedAt = Date.now();
    }
  } catch {
    // Use fallback default key if dynamic key lookup times out
  }

  return cachedTubeApiKey;
}

/**
 * Extracts all valid YouTube video IDs from arbitrary text (single link or multi-line text).
 * Supports youtube.com/watch?v=, youtu.be/, youtube.com/shorts/, music.youtube.com, embed, etc.
 */
export function parseYouTubeLinksFromText(input: string): ParsedYouTubeLink[] {
  if (!input || !input.trim()) return [];

  const tokens = input
    .split(/[\s,\n\r]+/)
    .map((t) => t.trim())
    .filter(Boolean);

  const results: ParsedYouTubeLink[] = [];
  const seenIds = new Set<string>();

  for (const token of tokens) {
    const videoId = extractYouTubeId(token);
    if (videoId && !seenIds.has(videoId)) {
      seenIds.add(videoId);
      results.push({
        rawUrl: token,
        normalizedUrl: `https://www.youtube.com/watch?v=${videoId}`,
        videoId,
      });
    }
  }

  return results;
}

export function extractYouTubeId(urlOrId: string): string | null {
  const cleaned = urlOrId.trim();
  if (!cleaned) return null;

  if (/^[a-zA-Z0-9_-]{11}$/.test(cleaned)) {
    return cleaned;
  }

  const patterns = [
    /(?:youtube\.com\/(?:watch\?.*v=|embed\/|v\/|shorts\/|live\/)|youtu\.be\/|music\.youtube\.com\/watch\?.*v=)([a-zA-Z0-9_-]{11})/,
  ];

  for (const pattern of patterns) {
    const match = cleaned.match(pattern);
    if (match && match[1]) {
      return match[1];
    }
  }

  try {
    const urlObj = new URL(cleaned);
    const vParam = urlObj.searchParams.get('v');
    if (vParam && /^[a-zA-Z0-9_-]{11}$/.test(vParam)) {
      return vParam;
    }
  } catch {
    // Ignore invalid URL syntax
  }

  return null;
}

/**
 * Fetches YouTube video title and author via CORS-friendly oEmbed service (noembed.com)
 */
export async function fetchYouTubeMetadata(
  videoId: string
): Promise<{ title: string; author: string }> {
  const targetUrl = `https://www.youtube.com/watch?v=${videoId}`;
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5000);
    const res = await fetch(
      `https://noembed.com/embed?url=${encodeURIComponent(targetUrl)}`,
      { signal: controller.signal }
    );
    clearTimeout(timeout);

    if (res.ok) {
      const data = await res.json();
      if (data && data.title) {
        return {
          title: sanitizeFilename(data.title),
          author: data.author_name || 'YouTube Audio',
        };
      }
    }
  } catch {
    // Fallback if offline or blocked
  }

  return {
    title: `youtube_audio_${videoId}`,
    author: 'YouTube',
  };
}

export function sanitizeFilename(name: string): string {
  return name
    .replace(/[<>:"/\\|?*\x00-\x1F]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export interface ExtractionResult {
  downloadUrl: string;
  filename: string;
  providerName: string;
}

/**
 * Extracts a direct MP3 download URL using TubeAPI Direct/Poll nodes and Cobalt fallback nodes.
 */
export async function extractMp3FromYouTube(params: {
  videoId: string;
  title: string;
  bitrate: AudioBitrate;
  customEndpoint?: string;
  customApiKey?: string;
  onStatusUpdate?: (msg: string) => void;
}): Promise<ExtractionResult> {
  const {
    videoId,
    title,
    bitrate,
    customEndpoint,
    customApiKey,
    onStatusUpdate,
  } = params;

  const youtubeUrl = `https://www.youtube.com/watch?v=${videoId}`;
  const cleanTitle = sanitizeFilename(title || `youtube_${videoId}`);
  const expectedFilename = `${cleanTitle} (${bitrate}kbps).mp3`;

  const instances: ApiInstanceConfig[] = [];

  if (customEndpoint && customEndpoint.trim()) {
    const cleanCustom = customEndpoint.trim().replace(/\/+$/, '');
    instances.push({
      id: 'custom-user-node',
      name: '사용자 지정 API 서버',
      endpoint: cleanCustom,
      protocol: 'cobalt-v10',
      isCustom: true,
    });
  }

  instances.push(...DEFAULT_API_INSTANCES);

  for (const instance of instances) {
    try {
      onStatusUpdate?.(`${instance.name}에서 MP3 변환 중...`);

      if (instance.protocol === 'tubeapi-direct') {
        const result = await tryTubeApiDirect({
          endpoint: instance.endpoint,
          videoId,
          onStatusUpdate,
        });
        if (result) {
          return {
            downloadUrl: result.url,
            filename: expectedFilename,
            providerName: instance.name,
          };
        }
      } else if (instance.protocol === 'tubeapi-poll') {
        const result = await tryTubeApiPoll({
          endpoint: instance.endpoint,
          videoId,
          bitrate,
          onStatusUpdate,
        });
        if (result) {
          return {
            downloadUrl: result.url,
            filename: expectedFilename,
            providerName: instance.name,
          };
        }
      } else if (instance.protocol === 'cobalt-v10') {
        const result = await tryCobaltV10({
          endpoint: instance.endpoint,
          youtubeUrl,
          bitrate,
          apiKey: instance.isCustom ? customApiKey : undefined,
        });

        if (result) {
          return {
            downloadUrl: result.url,
            filename: result.filename || expectedFilename,
            providerName: instance.name,
          };
        }
      } else if (instance.protocol === 'cobalt-v7') {
        const result = await tryCobaltV7({
          endpoint: instance.endpoint,
          youtubeUrl,
          bitrate,
        });

        if (result) {
          return {
            downloadUrl: result.url,
            filename: result.filename || expectedFilename,
            providerName: instance.name,
          };
        }
      }
    } catch {
      // Proceed to next fallback node
    }
  }

  throw new Error(
    `모든 추출 노드가 일시적으로 응답하지 않습니다. 잠시 후 [재시도]를 누르거나 우측의 [외부 변환기 열기]를 이용해 주세요.`
  );
}

/**
 * Engine #1: TubeAPI Direct Worker (hidden-sun-3c87)
 * Returns direct MP3 download URL (eta.123tokyo.xyz/get.php/...mp3) with Content-Disposition: attachment
 */
async function tryTubeApiDirect(params: {
  endpoint: string;
  videoId: string;
  onStatusUpdate?: (msg: string) => void;
}): Promise<{ url: string } | null> {
  const { endpoint, videoId, onStatusUpdate } = params;
  const apiKey = await resolveTubeApiKey();

  for (let attempt = 0; attempt < 15; attempt++) {
    const targetUrl = `${endpoint}/?e=i&v=${videoId}&api_key=${apiKey}&_=${Date.now()}`;
    const res = await fetchViaCorsRelay(targetUrl, 10000);
    const data = await res.json();

    if (data && data.status === 'ok' && data.link) {
      return { url: data.link };
    }

    if (data && data.status === 'processing') {
      const pct = data.progress ? `${data.progress}%` : '변환 중';
      onStatusUpdate?.(`MP3 인코딩 진행 중 (${pct})...`);
      await new Promise((r) => setTimeout(r, 2500));
      continue;
    }

    return null;
  }

  return null;
}

/**
 * Engine #2: TubeAPI Cloud Transcoder Worker (royal-forest-deb8)
 * Initializes conversion job and polls until direct output.mp3 file URL is ready.
 */
async function tryTubeApiPoll(params: {
  endpoint: string;
  videoId: string;
  bitrate: AudioBitrate;
  onStatusUpdate?: (msg: string) => void;
}): Promise<{ url: string } | null> {
  const { endpoint, videoId, bitrate, onStatusUpdate } = params;
  const apiKey = await resolveTubeApiKey();

  const initTarget = `${endpoint}/?v=${videoId}&f=mp3&q=${bitrate}&e=i&api_key=${apiKey}&_=${Date.now()}`;
  const initRes = await fetchViaCorsRelay(initTarget, 12000);
  const initData = await initRes.json();

  if (!initData || !initData.statusUrl) {
    return null;
  }

  const encodedStatusUrl = btoa(initData.statusUrl);

  for (let poll = 0; poll < 20; poll++) {
    await new Promise((r) => setTimeout(r, 2200));
    const pollTarget = `${endpoint}/?u=${encodedStatusUrl}&e=p&api_key=${apiKey}&_=${Date.now()}`;
    const pollRes = await fetchViaCorsRelay(pollTarget, 10000);
    const pollData = await pollRes.json();

    if (!pollData) return null;

    if (pollData.status === 'completed' && pollData.downloadUrl) {
      return { url: pollData.downloadUrl };
    }

    if (pollData.status === 'pending') {
      const pct = pollData.progress ? `${pollData.progress}%` : '처리 중';
      onStatusUpdate?.(`클라우드 MP3 변환 중 (${pct})...`);
      continue;
    }

    return null;
  }

  return null;
}

async function tryCobaltV10(params: {
  endpoint: string;
  youtubeUrl: string;
  bitrate: AudioBitrate;
  apiKey?: string;
}): Promise<{ url: string; filename?: string } | null> {
  const { endpoint, youtubeUrl, bitrate, apiKey } = params;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 7000);

  const headers: Record<string, string> = {
    Accept: 'application/json',
    'Content-Type': 'application/json',
  };

  if (apiKey && apiKey.trim()) {
    const trimmed = apiKey.trim();
    headers['Authorization'] =
      trimmed.startsWith('Api-Key ') || trimmed.startsWith('Bearer ')
        ? trimmed
        : `Api-Key ${trimmed}`;
  }

  try {
    const response = await fetch(`${endpoint}/`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        url: youtubeUrl,
        downloadMode: 'audio',
        audioFormat: 'mp3',
        audioBitrate: bitrate,
        filenameStyle: 'pretty',
      }),
      signal: controller.signal,
    });

    clearTimeout(timeout);

    if (!response.ok) {
      return null;
    }

    const data = await response.json();
    if (
      (data.status === 'tunnel' ||
        data.status === 'redirect' ||
        data.status === 'stream') &&
      data.url
    ) {
      return {
        url: data.url,
        filename: data.filename,
      };
    }

    return null;
  } catch {
    clearTimeout(timeout);
    return null;
  }
}

async function tryCobaltV7(params: {
  endpoint: string;
  youtubeUrl: string;
  bitrate: AudioBitrate;
}): Promise<{ url: string; filename?: string } | null> {
  const { endpoint, youtubeUrl } = params;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 6000);

  try {
    const response = await fetch(`${endpoint}/api/json`, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        url: youtubeUrl,
        isAudioOnly: true,
        aFormat: 'mp3',
      }),
      signal: controller.signal,
    });

    clearTimeout(timeout);
    if (!response.ok) return null;

    const data = await response.json();
    if (data && data.url) {
      return {
        url: data.url,
        filename: data.filename,
      };
    }
    return null;
  } catch {
    clearTimeout(timeout);
    return null;
  }
}

/**
 * Triggers an immediate desktop browser file download from a resolved MP3 stream URL
 * without navigating away from the current page.
 */
export function triggerBrowserDownload(
  downloadUrl: string,
  filename: string
): void {
  // Primary: hidden iframe trigger works seamlessly for URLs with Content-Disposition: attachment
  // and never opens annoying blank popup tabs or navigates away from the app.
  const iframe = document.createElement('iframe');
  iframe.style.display = 'none';
  iframe.src = downloadUrl;
  document.body.appendChild(iframe);

  // Also trigger standard <a download> as backup for blob/same-origin URLs
  const anchor = document.createElement('a');
  anchor.href = downloadUrl;
  anchor.download = filename || 'audio.mp3';
  anchor.rel = 'noopener noreferrer';
  document.body.appendChild(anchor);
  anchor.click();

  setTimeout(() => {
    try {
      document.body.removeChild(anchor);
    } catch {
      // ignore
    }
  }, 1000);

  setTimeout(() => {
    try {
      document.body.removeChild(iframe);
    } catch {
      // ignore
    }
  }, 60000);
}
