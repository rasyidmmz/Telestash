import { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { Play, Clock, Trash2, History, Sparkles, ChartPie } from '../../shared/icons.tsx';
import { WatchHistoryEntry, historyKey, removeWatchEntry, clearWatchHistory } from '../../../utils/watchHistory';
import { useTranslation } from 'react-i18next';
import { formatBytes } from '../../../utils';
import { TelegramFile } from '../../../types';
import { getNextEpisode, groupRecentWatchEntries, parseEpisodeInfo } from '../../../utils/seriesParser';
import { MediaBadgesList } from '../../shared/MediaBadgesList';

interface RecentWatchBarProps {
    entries: WatchHistoryEntry[];
    currentFiles?: TelegramFile[];
    onPlay: (entry: WatchHistoryEntry) => void;
    onPlayFile?: (file: TelegramFile) => void;
    onRefresh: () => void;
    onAnalyticsClick?: () => void;
}

export function RecentWatchBar({ entries, currentFiles, onPlay, onPlayFile, onRefresh, onAnalyticsClick }: RecentWatchBarProps) {
    const { t } = useTranslation();
    const [resumePositions, setResumePositions] = useState<Record<string, number>>({});
    useEffect(() => {
        let active = true;
        let request = 0;
        const refreshPositions = () => {
            if (!active) return;
            const current = ++request;
            invoke<{ folder_id: number | null; message_id: number; seconds: number }[]>('cmd_list_resume_positions')
                .then(positions => {
                    if (!active || request !== current) return;
                    setResumePositions(Object.fromEntries(positions.map(position =>
                        [historyKey(position.folder_id, position.message_id), position.seconds])));
                })
                .catch(error => console.warn('Failed to read MPV resume positions:', error));
        };
        refreshPositions();
        window.addEventListener('focus', refreshPositions);
        const unlisten = listen('mpv-playback-ended', refreshPositions)
            .catch(error => console.warn('Failed to subscribe to MPV playback end:', error));
        return () => {
            active = false;
            window.removeEventListener('focus', refreshPositions);
            void unlisten.then(stop => stop?.());
        };
    }, [entries]);

    const resolveSeconds = (entry: WatchHistoryEntry): number | null => {
        const candidate = resumePositions[historyKey(entry.folder_id, entry.file_id)] ?? entry.last_position_secs ?? 0;
        return Number.isFinite(candidate) && candidate > 5 ? candidate : null;
    };

    if (!entries || entries.length === 0) return null;

    const handleRemove = (e: React.MouseEvent, entry: WatchHistoryEntry) => {
        e.stopPropagation();
        removeWatchEntry(entry.file_id, entry.folder_id);
        onRefresh();
    };

    const handleClearAll = () => {
        clearWatchHistory();
        onRefresh();
    };

    // Group and deduplicate watch history so each TV series, folder, or movie shows only its latest watch entry
    const consolidatedEntries = groupRecentWatchEntries(entries);

    // Find the relevant recent watched entry matching current open folder/files,
    // or default to the most recent watched entry.
    const matchingWatched = consolidatedEntries.find(entry => currentFiles?.some(file =>
        (file.folder_id ?? null) === (entry.folder_id ?? null)));
    const latestWatched = matchingWatched ?? consolidatedEntries[0];
    const latestFileObj: TelegramFile | null = latestWatched ? {
        id: latestWatched.file_id,
        name: latestWatched.file_name,
        size: latestWatched.file_size,
        sizeStr: formatBytes(latestWatched.file_size),
        folder_id: latestWatched.folder_id ?? undefined,
        type: 'file'
    } : null;

    const nextEpisodeFile = (latestFileObj && currentFiles && currentFiles.length > 0)
        ? getNextEpisode(latestFileObj, currentFiles)
        : null;

    return (
        <div className="mb-6 px-1 animate-in fade-in slide-in-from-top-2">
            <div className="flex items-center justify-between mb-3">
                <div className="flex items-center gap-2">
                    <History className="w-4 h-4 text-cyan-400" />
                    <span className="text-[11px] font-mono font-bold text-stash-text uppercase tracking-wider">
                        Continue Watching / Recent Watch
                    </span>
                    <span className="text-[10px] font-mono px-1.5 py-0.2 rounded bg-slate-900 border border-gray-800 text-cyan-400">
                        {consolidatedEntries.length}
                    </span>
                </div>
                <div className="flex items-center gap-3">
                    {onAnalyticsClick && (
                        <button
                            onClick={onAnalyticsClick}
                            className="text-[11px] font-mono text-gray-500 hover:text-stash-primary transition-colors flex items-center gap-1"
                            title={t('analytics.title')}
                        >
                            <ChartPie className="w-3 h-3" />
                            <span>{t('analytics.title')}</span>
                        </button>
                    )}
                    <button
                        onClick={handleClearAll}
                        className="text-[11px] font-mono text-gray-500 hover:text-red-400 transition-colors flex items-center gap-1"
                        title="Clear Recent Watch History"
                    >
                        <Trash2 className="w-3 h-3" />
                        <span>Clear</span>
                    </button>
                </div>
            </div>

            <div className="flex items-center gap-3 overflow-x-auto pb-2 scrollbar-thin scrollbar-thumb-gray-800">
                {/* 1. Distinct Vibrant "Next Up" Episode Card */}
                {nextEpisodeFile && (
                    <div
                        key={`next-up-${nextEpisodeFile.id}`}
                        onClick={() => {
                            if (onPlayFile) {
                                onPlayFile(nextEpisodeFile);
                            } else {
                                onPlay({
                                    id: `next-${nextEpisodeFile.id}`,
                                    file_id: nextEpisodeFile.id,
                                    file_name: nextEpisodeFile.name,
                                    file_size: nextEpisodeFile.size,
                                    folder_id: nextEpisodeFile.folder_id ?? null,
                                    timestamp: new Date().toISOString(),
                                    status: 'started'
                                });
                            }
                        }}
                        role="button"
                        tabIndex={0}
                        aria-label={`Play Next: ${nextEpisodeFile.name}`}
                        onKeyDown={(event) => {
                            if (event.target !== event.currentTarget || (event.key !== 'Enter' && event.key !== ' ')) return;
                            event.preventDefault();
                            event.currentTarget.click();
                        }}
                        className="group relative flex-shrink-0 w-64 p-3 rounded-lg bg-gradient-to-br from-cyan-950/80 via-slate-900/95 to-slate-900/95 hover:from-cyan-900/90 hover:via-slate-800/95 hover:to-slate-800/95 border-2 border-cyan-500/60 hover:border-cyan-400 cursor-pointer transition-all duration-200 select-none shadow-[0_0_15px_rgba(6,182,212,0.15)] hover:-translate-y-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400"
                    >
                        <div className="flex items-center justify-between gap-2 mb-2">
                            <span className="flex items-center gap-1 text-[10px] font-mono font-bold px-2 py-0.5 rounded bg-cyan-500 text-slate-950 uppercase tracking-wide">
                                <Sparkles className="w-2.5 h-2.5 fill-current" />
                                NEXT UP
                            </span>
                            <span className="text-[10px] font-mono text-cyan-400/80">
                                {formatBytes(nextEpisodeFile.size)}
                            </span>
                        </div>

                        <div className="text-xs font-semibold text-white truncate group-hover:text-cyan-300 transition-colors mb-1.5" title={nextEpisodeFile.name}>
                            {nextEpisodeFile.name}
                        </div>

                        <div className="flex items-center justify-between pt-2 border-t border-cyan-500/20">
                            <MediaBadgesList filename={nextEpisodeFile.name} maxBadges={2} />
                            <span className="inline-flex items-center gap-1 text-[11px] font-mono font-bold text-cyan-300 group-hover:translate-x-0.5 transition-transform">
                                <Play className="w-3 h-3 fill-cyan-400" />
                                Play Next
                            </span>
                        </div>
                    </div>
                )}

                {/* 2. Calm, Minimalist Consolidated Recent Watch Cards (Per Series / Movie) */}
                {consolidatedEntries.slice(0, 10).map((entry) => {
                    const formattedDate = new Date(entry.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
                    const epInfo = parseEpisodeInfo(entry.file_name);
                    const position = resolveSeconds(entry);
                    const pct = position !== null && entry.total_duration_secs && entry.total_duration_secs > 0
                        ? Math.min(100, position / entry.total_duration_secs * 100) : null;
                    const actionLabel = position === null ? 'Play' : `Resume at ${formatPosition(position)}`;

                    return (
                        <div
                            key={entry.id}
                            onClick={() => onPlay(entry)}
                            role="button"
                            tabIndex={0}
                            aria-label={`${actionLabel} · ${entry.file_name}`}
                            onKeyDown={(event) => {
                                if (event.target !== event.currentTarget || (event.key !== 'Enter' && event.key !== ' ')) return;
                                event.preventDefault();
                                event.currentTarget.click();
                            }}
                            className="group relative flex-shrink-0 w-64 p-3 rounded-lg bg-slate-900/80 hover:bg-slate-800/90 border border-slate-700/70 hover:border-slate-500/90 cursor-pointer transition-all duration-200 select-none shadow-[0_2px_8px_rgba(0,0,0,0.3)] hover:-translate-y-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-400"
                        >
                            <div className="flex items-start justify-between gap-2 mb-2">
                                <div className="flex items-center gap-1.5">
                                    <span className="text-[10px] font-mono font-medium px-2 py-0.5 rounded bg-slate-800/90 border border-slate-700/80 text-slate-300 tracking-wide">
                                        {epInfo.isEpisode ? (epInfo.displayBadge || 'EPISODE') : 'MOVIE'}
                                    </span>
                                    {epInfo.seriesTitle && (
                                        <span className="text-[10px] font-medium text-slate-400 truncate max-w-[110px]" title={epInfo.seriesTitle}>
                                            {epInfo.seriesTitle}
                                        </span>
                                    )}
                                </div>

                                <div className="flex items-center gap-1.5">
                                    <span className="text-[10px] font-mono text-slate-400">
                                        {formatBytes(entry.file_size)}
                                    </span>
                                    <button
                                        onClick={(e) => handleRemove(e, entry)}
                                        className="opacity-0 group-hover:opacity-100 p-0.5 rounded hover:bg-slate-800 text-slate-500 hover:text-red-400 transition-all ml-1"
                                        title="Remove from history"
                                        aria-label={`Remove ${entry.file_name} from history`}
                                    >
                                        <Trash2 className="w-3 h-3" />
                                    </button>
                                </div>
                            </div>

                            <div className="text-xs font-medium text-slate-200 truncate group-hover:text-white transition-colors mb-1.5" title={entry.file_name}>
                                {entry.file_name}
                            </div>

                            <div className="flex items-center gap-2 mb-2 text-[10px] font-mono text-slate-400">
                                <span className="flex items-center gap-1">
                                    <Clock className="w-2.5 h-2.5 text-slate-400" />
                                    {formattedDate}
                                </span>
                                {entry.status === 'completed' && (
                                    <span className="text-[10px] text-emerald-400">Finished</span>
                                )}
                            </div>

                            {pct !== null && (
                                <div className="mb-2">
                                    <div className="w-full h-1 rounded-full bg-slate-800 overflow-hidden">
                                        <div
                                            className="h-full rounded-full bg-cyan-400/90 transition-all duration-500"
                                            style={{ width: `${pct}%` }}
                                        />
                                    </div>
                                    <div className="mt-1 text-[10px] font-mono text-slate-500">
                                        {Math.round(pct)}% watched
                                    </div>
                                </div>
                            )}

                            <div className="flex items-center justify-between pt-2 border-t border-slate-800/80">
                                <MediaBadgesList filename={entry.file_name} maxBadges={2} />

                                <span className="inline-flex items-center gap-1 text-[11px] font-mono font-semibold text-slate-300 group-hover:text-emerald-400 group-hover:translate-x-0.5 transition-all">
                                    <Play className="w-2.5 h-2.5 fill-slate-300 group-hover:fill-emerald-400 transition-colors" />
                                    {actionLabel}
                                </span>
                            </div>
                        </div>
                    );
                })}
            </div>
        </div>
    );
}

function formatPosition(seconds: number): string {
    const wholeSeconds = Math.floor(seconds);
    return `${Math.floor(wholeSeconds / 60)}:${String(wholeSeconds % 60).padStart(2, '0')}`;
}
