import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ClipboardPaste,
  Download,
  ExternalLink,
  Loader2,
  Moon,
  RefreshCw,
  Search,
  Settings2,
  Sun,
  Trash2,
  X,
} from 'lucide-react';
import {
  AudioBitrate,
  ExtractorSettings,
  HistoryItem,
  QueueItem,
} from './types';
import {
  DEFAULT_API_INSTANCES,
  extractMp3FromYouTube,
  fetchYouTubeMetadata,
  parseYouTubeLinksFromText,
  triggerBrowserDownload,
} from './services/youtubeExtractor';
import { GithubDeployGuide } from './components/GithubDeployGuide';

const STORAGE_KEYS = {
  SETTINGS: 'yt2mp3_personal_settings_v1',
  HISTORY: 'yt2mp3_personal_history_v1',
  THEME: 'yt2mp3_personal_theme_v1',
};

const DEFAULT_SETTINGS: ExtractorSettings = {
  bitrate: '320',
  autoTriggerBrowserDownload: true,
  customCobaltEndpoint: '',
  customApiKey: '',
  sequentialDelayMs: 900,
};

const BITRATE_OPTIONS: { value: AudioBitrate; label: string }[] = [
  { value: '320', label: '320kbps (최고음질)' },
  { value: '256', label: '256kbps' },
  { value: '192', label: '192kbps' },
  { value: '128', label: '128kbps' },
];

export default function App() {
  // Theme state (default to dark mode for crisp utility posture, persisted in localStorage)
  const [darkMode, setDarkMode] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEYS.THEME);
      return saved ? saved === 'dark' : true;
    } catch {
      return true;
    }
  });

  useEffect(() => {
    const root = document.documentElement;
    if (darkMode) {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    try {
      localStorage.setItem(STORAGE_KEYS.THEME, darkMode ? 'dark' : 'light');
    } catch {
      // Ignore storage error
    }
  }, [darkMode]);

  // Settings state
  const [settings, setSettings] = useState<ExtractorSettings>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEYS.SETTINGS);
      if (saved) {
        return { ...DEFAULT_SETTINGS, ...JSON.parse(saved) };
      }
    } catch {
      // Fallback
    }
    return DEFAULT_SETTINGS;
  });

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.SETTINGS, JSON.stringify(settings));
    } catch {
      // Ignore storage error
    }
  }, [settings]);

  // Download History state
  const [history, setHistory] = useState<HistoryItem[]>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEYS.HISTORY);
      if (saved) {
        return JSON.parse(saved);
      }
    } catch {
      // Fallback
    }
    return [];
  });

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.HISTORY, JSON.stringify(history));
    } catch {
      // Ignore storage error
    }
  }, [history]);

  // Active UI states
  const [urlInput, setUrlInput] = useState<string>('');
  const [queue, setQueue] = useState<QueueItem[]>([]);
  const [isProcessing, setIsProcessing] = useState<boolean>(false);
  const [activeTab, setActiveTab] = useState<'extractor' | 'deploy'>('extractor');
  const [showApiSettings, setShowApiSettings] = useState<boolean>(false);
  const [historySearch, setHistorySearch] = useState<string>('');
  const [feedbackNotice, setFeedbackNotice] = useState<{
    type: 'info' | 'error' | 'success';
    text: string;
  } | null>(null);

  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  // Live parsed links count from textarea
  const parsedLinks = useMemo(
    () => parseYouTubeLinksFromText(urlInput),
    [urlInput]
  );

  // Filtered history list
  const filteredHistory = useMemo(() => {
    if (!historySearch.trim()) return history;
    const query = historySearch.toLowerCase();
    return history.filter(
      (item) =>
        item.title.toLowerCase().includes(query) ||
        item.videoId.toLowerCase().includes(query) ||
        (item.author && item.author.toLowerCase().includes(query))
    );
  }, [history, historySearch]);

  const updateBitrate = (bitrate: AudioBitrate) => {
    setSettings((prev) => ({ ...prev, bitrate }));
  };

  /**
   * Core One-Click Batch Extraction & Immediate Desktop Download Handler
   */
  const runExtractionPipeline = async (rawTextToProcess?: string) => {
    const sourceText =
      typeof rawTextToProcess === 'string' ? rawTextToProcess : urlInput;
    const links = parseYouTubeLinksFromText(sourceText);

    if (links.length === 0) {
      setFeedbackNotice({
        type: 'error',
        text: '유효한 유튜브 링크(youtube.com, youtu.be, shorts 등)를 입력해 주세요.',
      });
      textareaRef.current?.focus();
      return;
    }

    setFeedbackNotice(null);
    setIsProcessing(true);

    // Build initial queue entries
    const now = Date.now();
    const initialQueue: QueueItem[] = links.map((link, idx) => ({
      id: `${link.videoId}-${now}-${idx}`,
      url: link.normalizedUrl,
      videoId: link.videoId,
      title: `유튜브 오디오 (${link.videoId})`,
      bitrate: settings.bitrate,
      status: 'pending',
      progressText: '대기 중...',
      createdAt: now + idx,
    }));

    setQueue(initialQueue);

    // Process each link sequentially so browser multi-download doesn't get throttled
    for (let i = 0; i < initialQueue.length; i++) {
      const currentItem = initialQueue[i];

      setQueue((prev) =>
        prev.map((q) =>
          q.id === currentItem.id
            ? {
                ...q,
                status: 'processing',
                progressText: '영상 제목 및 메타데이터 확인 중...',
              }
            : q
        )
      );

      // Step 1: Fetch clean video title via oEmbed
      const meta = await fetchYouTubeMetadata(currentItem.videoId);

      setQueue((prev) =>
        prev.map((q) =>
          q.id === currentItem.id
            ? {
                ...q,
                title: meta.title,
                author: meta.author,
                progressText: `MP3 (${settings.bitrate}kbps) 스트림 추출 중...`,
              }
            : q
        )
      );

      // Step 2: Request MP3 stream from Cobalt / Piped instances
      try {
        const result = await extractMp3FromYouTube({
          videoId: currentItem.videoId,
          title: meta.title,
          bitrate: settings.bitrate,
          customEndpoint: settings.customCobaltEndpoint,
          customApiKey: settings.customApiKey,
          onStatusUpdate: (statusMsg) => {
            setQueue((prev) =>
              prev.map((q) =>
                q.id === currentItem.id
                  ? { ...q, progressText: statusMsg }
                  : q
              )
            );
          },
        });

        // Step 3: Trigger immediate desktop download
        if (settings.autoTriggerBrowserDownload) {
          triggerBrowserDownload(result.downloadUrl, result.filename);
        }

        // Update queue item to completed
        setQueue((prev) =>
          prev.map((q) =>
            q.id === currentItem.id
              ? {
                  ...q,
                  status: 'completed',
                  progressText: '다운로드 시작됨',
                  downloadUrl: result.downloadUrl,
                  filename: result.filename,
                  providerUsed: result.providerName,
                }
              : q
          )
        );

        // Save to persistent browser history (avoiding duplicate top entries)
        const newHistoryEntry: HistoryItem = {
          id: `${currentItem.videoId}-${Date.now()}`,
          url: currentItem.url,
          videoId: currentItem.videoId,
          title: meta.title,
          author: meta.author,
          bitrate: settings.bitrate,
          downloadUrl: result.downloadUrl,
          filename: result.filename,
          providerUsed: result.providerName,
          timestamp: Date.now(),
        };

        setHistory((prev) => {
          const withoutSameVideo = prev.filter(
            (h) => !(h.videoId === newHistoryEntry.videoId && h.bitrate === newHistoryEntry.bitrate)
          );
          return [newHistoryEntry, ...withoutSameVideo].slice(0, 100);
        });
      } catch (err) {
        const errMsg =
          err instanceof Error
            ? err.message
            : 'MP3 추출 중 오류가 발생했습니다.';

        setQueue((prev) =>
          prev.map((q) =>
            q.id === currentItem.id
              ? {
                  ...q,
                  status: 'error',
                  progressText: '자동 추출 실패 (백업 다운로더 사용 가능)',
                  errorMessage: errMsg,
                }
              : q
          )
        );
      }

      // Brief delay between multiple batch downloads
      if (i < initialQueue.length - 1) {
        await new Promise((resolve) =>
          setTimeout(resolve, settings.sequentialDelayMs || 900)
        );
      }
    }

    setIsProcessing(false);
  };

  /**
   * Paste from system clipboard and immediately start extraction in one click
   */
  const handlePasteAndDownload = async () => {
    if (isProcessing) return;
    try {
      const clipText = await navigator.clipboard.readText();
      if (!clipText || !clipText.trim()) {
        setFeedbackNotice({
          type: 'error',
          text: '클립보드가 비어 있습니다. 유튜브 링크를 복사한 뒤 다시 눌러주세요.',
        });
        return;
      }
      setUrlInput(clipText);
      await runExtractionPipeline(clipText);
    } catch {
      setFeedbackNotice({
        type: 'info',
        text: '브라우저 클립보드 권한이 필요합니다. 입력창에 직접 붙여넣기(Ctrl+V) 해주세요.',
      });
      textareaRef.current?.focus();
    }
  };

  /**
   * Re-download an item directly from History in one click
   */
  const handleRedownloadFromHistory = async (item: HistoryItem) => {
    setActiveTab('extractor');
    setUrlInput(item.url);
    await runExtractionPipeline(item.url);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    // If single line or Ctrl/Cmd + Enter, start download immediately
    if (
      (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) ||
      (e.key === 'Enter' && !e.shiftKey && !urlInput.includes('\n'))
    ) {
      e.preventDefault();
      if (!isProcessing) {
        runExtractionPipeline();
      }
    }
  };

  const handleRemoveHistoryItem = (id: string) => {
    setHistory((prev) => prev.filter((item) => item.id !== id));
  };

  const handleClearAllHistory = () => {
    setHistory([]);
  };

  const formatTimestamp = (ts: number) => {
    const d = new Date(ts);
    const yyyy = d.getFullYear();
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    const hh = String(d.getHours()).padStart(2, '0');
    const min = String(d.getMinutes()).padStart(2, '0');
    return `${yyyy}-${mm}-${dd} ${hh}:${min}`;
  };

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 transition-colors">
      {/* Top Bar Contract: Zone 1 (Brand) — Zone 2 (Nav Links) — Zone 3 (1 Primary Action) */}
      <header className="flex items-center justify-between gap-8 px-6 py-4 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
        <a
          href="./"
          className="text-base font-bold tracking-tight text-slate-900 dark:text-slate-100 whitespace-nowrap shrink-0"
        >
          YT2MP3 Direct
        </a>

        <nav className="flex items-center gap-6 text-sm font-medium text-slate-600 dark:text-slate-400">
          <button
            type="button"
            onClick={() => setActiveTab('extractor')}
            className={`hover:text-slate-900 dark:hover:text-slate-100 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              activeTab === 'extractor'
                ? 'text-slate-900 dark:text-slate-100 underline underline-offset-8 decoration-2 decoration-blue-600'
                : ''
            }`}
          >
            MP3 추출기
          </button>
          <button
            type="button"
            onClick={() => {
              setActiveTab('extractor');
              setShowApiSettings((prev) => !prev);
            }}
            className={`hover:text-slate-900 dark:hover:text-slate-100 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              showApiSettings
                ? 'text-slate-900 dark:text-slate-100 underline underline-offset-8 decoration-2 decoration-blue-600'
                : ''
            }`}
          >
            API 설정
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('deploy')}
            className={`hover:text-slate-900 dark:hover:text-slate-100 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              activeTab === 'deploy'
                ? 'text-slate-900 dark:text-slate-100 underline underline-offset-8 decoration-2 decoration-blue-600'
                : ''
            }`}
          >
            GitHub Pages 배포 가이드
          </button>
          <button
            type="button"
            onClick={() => setDarkMode((prev) => !prev)}
            className="hover:text-slate-900 dark:hover:text-slate-100 transition-colors whitespace-nowrap shrink-0 cursor-pointer inline-flex items-center gap-1.5"
            aria-label="테마 전환"
          >
            {darkMode ? (
              <>
                <Sun className="w-3.5 h-3.5" />
                <span>라이트</span>
              </>
            ) : (
              <>
                <Moon className="w-3.5 h-3.5" />
                <span>다크</span>
              </>
            )}
          </button>
        </nav>

        <div className="flex items-center shrink-0">
          <button
            type="button"
            onClick={handlePasteAndDownload}
            disabled={isProcessing}
            className="px-4 py-2 text-xs font-semibold text-white bg-blue-600 rounded-lg hover:bg-blue-500 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer inline-flex items-center gap-1.5"
          >
            <ClipboardPaste className="w-3.5 h-3.5" />
            <span>붙여넣고 바로 다운로드</span>
          </button>
        </div>
      </header>

      {/* Main Content Container */}
      <main className="flex-1 w-full max-w-4xl mx-auto px-4 sm:px-6 py-8 space-y-8">
        {activeTab === 'deploy' ? (
          <GithubDeployGuide />
        ) : (
          <>
            {/* Ultra-Simple Core Input & One-Click Action Box */}
            <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5">
              {/* Top Control Row: Bitrate Selector & Link Counter */}
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div className="flex items-center gap-3">
                  <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                    고정 음질
                  </span>
                  <div
                    role="group"
                    aria-label="MP3 음질 선택"
                    className="inline-flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
                  >
                    {BITRATE_OPTIONS.map((option) => {
                      const active = settings.bitrate === option.value;
                      return (
                        <button
                          key={option.value}
                          type="button"
                          onClick={() => updateBitrate(option.value)}
                          className={`px-3 py-1.5 text-xs font-mono font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                            active
                              ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                              : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                          }`}
                        >
                          {option.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="flex items-center gap-3 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                  <span>감지된 링크: {parsedLinks.length}개</span>
                  <span aria-hidden="true">·</span>
                  <button
                    type="button"
                    onClick={() => setShowApiSettings((prev) => !prev)}
                    className="inline-flex items-center gap-1 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200 transition-colors cursor-pointer"
                  >
                    <Settings2 className="w-3.5 h-3.5" />
                    <span>{showApiSettings ? 'API 설정 닫기' : '추출 API 설정'}</span>
                  </button>
                </div>
              </div>

              {/* Optional Collapsible Custom API Endpoint Panel */}
              {showApiSettings && (
                <div className="p-4 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                      오픈소스 추출 API 엔드포인트 설정 (Cobalt / Piped)
                    </span>
                    <span className="text-xs text-slate-500 dark:text-slate-400 font-mono">
                      기본 내장 노드: {DEFAULT_API_INSTANCES.length}개 자동 폴백
                    </span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">
                        개인 Cobalt API URL (선택 사항)
                      </label>
                      <input
                        type="url"
                        value={settings.customCobaltEndpoint}
                        onChange={(e) =>
                          setSettings((prev) => ({
                            ...prev,
                            customCobaltEndpoint: e.target.value,
                          }))
                        }
                        placeholder="예: https://my-cobalt.example.com"
                        className="w-full px-3 py-2 text-xs font-mono rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
                      />
                    </div>
                    <div>
                      <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">
                        API Authorization Key (필요한 경우만)
                      </label>
                      <input
                        type="password"
                        value={settings.customApiKey}
                        onChange={(e) =>
                          setSettings((prev) => ({
                            ...prev,
                            customApiKey: e.target.value,
                          }))
                        }
                        placeholder="선택 사항 (Api-Key 또는 Bearer 토큰)"
                        className="w-full px-3 py-2 text-xs font-mono rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
                      />
                    </div>
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                    비워두면 내장된 공개 오픈소스 추출 서버 목록을 순서대로 시도합니다. 직접 구축한 Cobalt 인스턴스가 있다면 위 칸에 입력해 최우선으로 사용할 수 있습니다.
                  </p>
                </div>
              )}

              {/* Primary URL Input (Supports Single or Multi-line Batch URLs) */}
              <div className="relative">
                <label htmlFor="youtube-url-input" className="sr-only">
                  유튜브 링크 입력 (여러 개는 줄바꿈으로 구분)
                </label>
                <textarea
                  id="youtube-url-input"
                  ref={textareaRef}
                  rows={urlInput.includes('\n') ? 4 : 2}
                  value={urlInput}
                  onChange={(e) => {
                    setUrlInput(e.target.value);
                    if (feedbackNotice) setFeedbackNotice(null);
                  }}
                  onKeyDown={handleKeyDown}
                  disabled={isProcessing}
                  placeholder="유튜브 링크를 여기에 붙여넣으세요 (여러 개를 한 번에 받으려면 줄바꿈으로 입력)&#10;예: https://www.youtube.com/watch?v=dQw4w9WgXcQ"
                  className="w-full px-4 py-3.5 pr-10 text-sm font-mono rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-800 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-600 transition-all resize-y"
                />
                {urlInput && !isProcessing && (
                  <button
                    type="button"
                    onClick={() => {
                      setUrlInput('');
                      setFeedbackNotice(null);
                      textareaRef.current?.focus();
                    }}
                    className="absolute right-3 top-3.5 p-1 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 rounded-md cursor-pointer"
                    aria-label="입력 지우기"
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
              </div>

              {/* Feedback Banner */}
              {feedbackNotice && (
                <div
                  className={`flex items-center gap-2 text-xs px-3.5 py-2.5 rounded-lg border ${
                    feedbackNotice.type === 'error'
                      ? 'bg-red-50 dark:bg-red-950/40 border-red-200 dark:border-red-900/60 text-red-700 dark:text-red-300'
                      : 'bg-blue-50 dark:bg-blue-950/40 border-blue-200 dark:border-blue-900/60 text-blue-700 dark:text-blue-300'
                  }`}
                >
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{feedbackNotice.text}</span>
                </div>
              )}

              {/* Primary One-Click Action Button Row */}
              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
                <button
                  type="button"
                  onClick={() => runExtractionPipeline()}
                  disabled={isProcessing}
                  className="flex-1 inline-flex items-center justify-center gap-2.5 px-6 py-3.5 text-sm font-semibold text-white bg-blue-600 hover:bg-blue-500 active:bg-blue-700 disabled:opacity-60 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
                >
                  {isProcessing ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>
                        MP3 추출 및 자동 다운로드 진행 중...
                      </span>
                    </>
                  ) : (
                    <>
                      <Download className="w-4 h-4" />
                      <span>
                        {parsedLinks.length > 1
                          ? `${parsedLinks.length}개 링크 연속 MP3 다운로드 (${settings.bitrate}kbps)`
                          : `MP3 즉시 다운로드 (${settings.bitrate}kbps)`}
                      </span>
                    </>
                  )}
                </button>

                <button
                  type="button"
                  onClick={handlePasteAndDownload}
                  disabled={isProcessing}
                  className="px-4 py-3.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-50 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0 inline-flex items-center justify-center gap-1.5"
                  title="클립보드에 복사된 유튜브 링크를 붙여넣음과 동시에 다운로드합니다"
                >
                  <ClipboardPaste className="w-4 h-4" />
                  <span>클립보드 원클릭 실행</span>
                </button>
              </div>
            </section>

            {/* Active Extraction Queue Status (Visible when tasks exist) */}
            {queue.length > 0 && (
              <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
                <div className="flex items-center justify-between">
                  <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    진행 상태 ({queue.filter((q) => q.status === 'completed').length}/
                    {queue.length} 완료)
                  </h2>
                  {!isProcessing && (
                    <button
                      type="button"
                      onClick={() => setQueue([])}
                      className="text-xs text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 cursor-pointer"
                    >
                      목록 닫기
                    </button>
                  )}
                </div>

                <div className="divide-y divide-slate-200 dark:divide-slate-800">
                  {queue.map((item) => (
                    <div
                      key={item.id}
                      className="py-3 first:pt-0 last:pb-0 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                    >
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex items-center gap-2">
                          {item.status === 'processing' && (
                            <Loader2 className="w-4 h-4 text-blue-600 dark:text-blue-400 animate-spin shrink-0" />
                          )}
                          {item.status === 'completed' && (
                            <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                          )}
                          {item.status === 'error' && (
                            <AlertCircle className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0" />
                          )}
                          <span className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                            {item.title}
                          </span>
                        </div>

                        <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                          <span>ID: {item.videoId}</span>
                          <span aria-hidden="true">·</span>
                          <span>{item.bitrate}kbps</span>
                          <span aria-hidden="true">·</span>
                          <span
                            className={
                              item.status === 'error'
                                ? 'text-red-600 dark:text-red-400'
                                : item.status === 'completed'
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : 'text-blue-600 dark:text-blue-400'
                            }
                          >
                            {item.progressText}
                          </span>
                        </div>

                        {item.errorMessage && (
                          <p className="text-xs text-red-600 dark:text-red-400 mt-1">
                            {item.errorMessage}
                          </p>
                        )}
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        {item.downloadUrl && (
                          <button
                            type="button"
                            onClick={() =>
                              triggerBrowserDownload(
                                item.downloadUrl!,
                                item.filename || `${item.title}.mp3`
                              )
                            }
                            className="px-3 py-1.5 text-xs font-medium bg-emerald-600 hover:bg-emerald-500 text-white rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer inline-flex items-center gap-1.5"
                          >
                            <Download className="w-3.5 h-3.5" />
                            <span>파일 다시 저장</span>
                          </button>
                        )}

                        {item.status === 'error' && (
                          <>
                            <button
                              type="button"
                              onClick={() => runExtractionPipeline(item.url)}
                              disabled={isProcessing}
                              className="px-3 py-1.5 text-xs font-medium bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer inline-flex items-center gap-1.5"
                            >
                              <RefreshCw className="w-3.5 h-3.5" />
                              <span>재시도</span>
                            </button>
                            <a
                              href={`https://cobalt.tools/#${encodeURIComponent(item.url)}`}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="px-3 py-1.5 text-xs font-medium bg-blue-600 hover:bg-blue-500 text-white rounded-lg transition-colors whitespace-nowrap shrink-0 inline-flex items-center gap-1.5"
                            >
                              <ExternalLink className="w-3.5 h-3.5" />
                              <span>Cobalt 웹에서 열기</span>
                            </a>
                          </>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            )}

            {/* Recent Download History Table (Browser LocalStorage) */}
            <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    최근 다운로드 기록
                  </h2>
                  <span className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                    ({history.length}건)
                  </span>
                </div>

                {history.length > 0 && (
                  <div className="flex items-center gap-2">
                    <div className="relative">
                      <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                      <input
                        type="search"
                        value={historySearch}
                        onChange={(e) => setHistorySearch(e.target.value)}
                        placeholder="제목 또는 ID 검색..."
                        className="pl-8 pr-3 py-1.5 text-xs rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
                      />
                    </div>
                    <button
                      type="button"
                      onClick={handleClearAllHistory}
                      className="px-2.5 py-1.5 text-xs text-slate-500 hover:text-red-600 dark:hover:text-red-400 transition-colors whitespace-nowrap shrink-0 cursor-pointer inline-flex items-center gap-1"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>전체 비우기</span>
                    </button>
                  </div>
                )}
              </div>

              {history.length === 0 ? (
                <div className="py-10 text-center space-y-2 border border-dashed border-slate-200 dark:border-slate-800 rounded-lg">
                  <p className="text-sm text-slate-500 dark:text-slate-400">
                    아직 다운로드한 MP3 기록이 없습니다.
                  </p>
                  <p className="text-xs text-slate-400 dark:text-slate-500">
                    위 입력창에 유튜브 링크를 넣고 다운로드하면 이 브라우저에 최근 목록이 자동 저장됩니다.
                  </p>
                </div>
              ) : filteredHistory.length === 0 ? (
                <div className="py-8 text-center text-xs text-slate-500 dark:text-slate-400">
                  검색어와 일치하는 다운로드 기록이 없습니다.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-500 dark:text-slate-400">
                        <th className="py-2.5 pr-4">곡 제목 / 영상 정보</th>
                        <th className="py-2.5 px-3 whitespace-nowrap">음질</th>
                        <th className="py-2.5 px-3 whitespace-nowrap">추출 일시</th>
                        <th className="py-2.5 pl-3 text-right whitespace-nowrap">작업</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-sm">
                      {filteredHistory.map((item) => (
                        <tr
                          key={item.id}
                          className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors"
                        >
                          <td className="py-2.5 pr-4 max-w-md">
                            <div className="font-medium text-slate-900 dark:text-slate-100 truncate">
                              {item.title}
                            </div>
                            <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums mt-0.5">
                              <span>{item.videoId}</span>
                              {item.author && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span className="font-sans truncate max-w-[180px]">
                                    {item.author}
                                  </span>
                                </>
                              )}
                            </div>
                          </td>
                          <td className="py-2.5 px-3 text-xs font-mono tabular-nums text-slate-600 dark:text-slate-300 whitespace-nowrap">
                            {item.bitrate}kbps
                          </td>
                          <td className="py-2.5 px-3 text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400 whitespace-nowrap">
                            {formatTimestamp(item.timestamp)}
                          </td>
                          <td className="py-2.5 pl-3 text-right whitespace-nowrap">
                            <div className="inline-flex items-center justify-end gap-1.5">
                              <button
                                type="button"
                                onClick={() => handleRedownloadFromHistory(item)}
                                disabled={isProcessing}
                                className="px-2.5 py-1 text-xs font-medium text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/50 rounded-md transition-colors cursor-pointer whitespace-nowrap inline-flex items-center gap-1"
                              >
                                <Download className="w-3.5 h-3.5" />
                                <span>다시 받기</span>
                              </button>
                              <a
                                href={item.url}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="p-1.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 rounded-md transition-colors"
                                title="유튜브 원본 영상 열기"
                              >
                                <ExternalLink className="w-3.5 h-3.5" />
                              </a>
                              <button
                                type="button"
                                onClick={() => handleRemoveHistoryItem(item.id)}
                                className="p-1.5 text-slate-400 hover:text-red-600 dark:hover:text-red-400 rounded-md transition-colors cursor-pointer"
                                title="기록 삭제"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </>
        )}
      </main>

      {/* Quiet Minimal Footer */}
      <footer className="py-4 px-6 border-t border-slate-200 dark:border-slate-800 text-center text-xs text-slate-500 dark:text-slate-400">
        <span>개인용 GitHub Pages 정적 웹앱 · 단일/다중 링크 원클릭 MP3 추출기</span>
      </footer>
    </div>
  );
}
