export type AudioBitrate = '320' | '256' | '192' | '128';

export type ExtractionStatus = 'pending' | 'processing' | 'completed' | 'error';

export interface ParsedYouTubeLink {
  rawUrl: string;
  normalizedUrl: string;
  videoId: string;
}

export interface QueueItem {
  id: string;
  url: string;
  videoId: string;
  title: string;
  author?: string;
  bitrate: AudioBitrate;
  status: ExtractionStatus;
  progressText: string;
  downloadUrl?: string;
  filename?: string;
  providerUsed?: string;
  errorMessage?: string;
  createdAt: number;
}

export interface HistoryItem {
  id: string;
  url: string;
  videoId: string;
  title: string;
  author?: string;
  bitrate: AudioBitrate;
  downloadUrl?: string;
  filename: string;
  providerUsed: string;
  timestamp: number;
}

export interface ApiInstanceConfig {
  id: string;
  name: string;
  endpoint: string;
  protocol: 'tubeapi-direct' | 'tubeapi-poll' | 'cobalt-v10' | 'cobalt-v7' | 'piped';
  isCustom?: boolean;
}

export interface ExtractorSettings {
  bitrate: AudioBitrate;
  autoTriggerBrowserDownload: boolean;
  customCobaltEndpoint: string;
  customApiKey: string;
  sequentialDelayMs: number;
}
