import {
  ApiInstanceConfig,
  AudioBitrate,
  ParsedYouTubeLink,
} from '../types';

/**
 * Default list of public open-source Cobalt & Piped compatible extraction endpoints.
 * Users can also add their own self-hosted or custom Cobalt instance URL in Settings.
 */
export const DEFAULT_API_INSTANCES: ApiInstanceConfig[] = [
  {
    id: 'cobalt-kwiatekmiki',
    name: 'Cobalt Node #1 (kwiatekmiki)',
    endpoint: 'https://cobalt-api.kwiatekmiki.com',
    protocol: 'cobalt-v10',
  },
  {
    id: 'cobalt-meowing',
    name: 'Cobalt Node #2 (meowing.de)',
    endpoint: 'https://cobalt-backend.canine.tools',
    protocol: 'cobalt-v10',
  },
  {
    id: 'cobalt-ayo',
    name: 'Cobalt Node #3 (ayo.tf)',
    endpoint: 'https://cobalt-api.ayo.tf',
    protocol: 'cobalt-v10',
  },
  {
    id: 'cobalt-official',
    name: 'Cobalt Main (api.cobalt.tools)',
    endpoint: 'https://api.cobalt.tools',
    protocol: 'cobalt-v10',
  },
  {
    id: 'piped-kavin',
    name: 'Piped Audio Stream (kavin.rocks)',
    endpoint: 'https://pipedapi.kavin.rocks',
    protocol: 'piped',
  },
  {
    id: 'piped-adminforge',
    name: 'Piped Audio Stream (adminforge.de)',
    endpoint: 'https://pipedapi.adminforge.de',
    protocol: 'piped',
  },
];

/**
 * Extracts all valid YouTube video IDs from arbitrary text (single link or multi-line text).
 * Supports youtube.com/watch?v=, youtu.be/, youtube.com/shorts/, music.youtube.com, embed, etc.
 */
export function parseYouTubeLinksFromText(input: string): ParsedYouTubeLink[] {
  if (!input || !input.trim()) return [];

  // Split by whitespace, newlines, or commas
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

  // Direct 11-char video ID match if user pasted only ID
  if (/^[a-zA-Z0-9_-]{11}$/.test(cleaned)) {
    return cleaned;
  }

  // Standard YouTube URL patterns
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
  isDirectBlob?: boolean;
}

/**
 * Attempts to extract a direct MP3 download URL using configured Cobalt / Piped instances.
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

  const errors: string[] = [];

  for (const instance of instances) {
    try {
      onStatusUpdate?.(`${instance.name}에 MP3(${bitrate}kbps) 추출 요청 중...`);

      if (instance.protocol === 'cobalt-v10') {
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
      } else if (instance.protocol === 'piped') {
        const result = await tryPipedInstance({
          endpoint: instance.endpoint,
          videoId,
        });

        if (result) {
          return {
            downloadUrl: result.url,
            filename: expectedFilename,
            providerName: instance.name,
          };
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      errors.push(`${instance.name}: ${msg}`);
    }
  }

  throw new Error(
    `모든 공개 추출 노드가 응답하지 않거나 CORS/인증 제한 상태입니다. 상단 [API 설정]에서 개인 Cobalt 인스턴스 URL을 입력하거나 [외부 변환기 즉시 실행] 폴백 버튼을 이용해 주세요.`
  );
}

async function tryCobaltV10(params: {
  endpoint: string;
  youtubeUrl: string;
  bitrate: AudioBitrate;
  apiKey?: string;
}): Promise<{ url: string; filename?: string } | null> {
  const { endpoint, youtubeUrl, bitrate, apiKey } = params;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 9000);

  const headers: Record<string, string> = {
    Accept: 'application/json',
    'Content-Type': 'application/json',
  };

  if (apiKey && apiKey.trim()) {
    headers['Authorization'] = apiKey.trim().startsWith('Api-Key ') || apiKey.trim().startsWith('Bearer ')
      ? apiKey.trim()
      : `Api-Key ${apiKey.trim()}`;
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
      // Fallback attempt to legacy /api/json on the same host
      return await tryCobaltV7({ endpoint, youtubeUrl, bitrate });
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
  const timeout = setTimeout(() => controller.abort(), 7000);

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

async function tryPipedInstance(params: {
  endpoint: string;
  videoId: string;
}): Promise<{ url: string } | null> {
  const { endpoint, videoId } = params;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 7000);

  try {
    const response = await fetch(`${endpoint}/streams/${videoId}`, {
      signal: controller.signal,
    });
    clearTimeout(timeout);

    if (!response.ok) return null;
    const data = await response.json();

    if (Array.isArray(data.audioStreams) && data.audioStreams.length > 0) {
      // Sort audio streams by highest bitrate
      const sorted = [...data.audioStreams].sort(
        (a, b) => (b.bitrate || 0) - (a.bitrate || 0)
      );
      if (sorted[0] && sorted[0].url) {
        return { url: sorted[0].url };
      }
    }
    return null;
  } catch {
    clearTimeout(timeout);
    return null;
  }
}

/**
 * Triggers an immediate desktop browser file download from a resolved stream/tunnel URL.
 */
export function triggerBrowserDownload(downloadUrl: string, filename: string): void {
  const anchor = document.createElement('a');
  anchor.href = downloadUrl;
  anchor.download = filename || 'audio.mp3';
  anchor.target = '_blank';
  anchor.rel = 'noopener noreferrer';
  document.body.appendChild(anchor);
  anchor.click();
  setTimeout(() => {
    document.body.removeChild(anchor);
  }, 300);
}
