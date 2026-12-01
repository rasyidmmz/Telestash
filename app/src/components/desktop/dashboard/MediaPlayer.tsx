import { useEffect, useRef, useState } from 'react';
import { X, ChevronLeft, ChevronRight } from '../../shared/icons.tsx';
import { invoke } from '@tauri-apps/api/core';
import { TelegramFile } from '../../../types';
import { isVideoFile, isAudioFile } from '../../../utils';
import { toast } from 'sonner';
import { humanizeError } from '../../../utils/errorHumanizer';
import i18n from '../../../i18n';

interface StreamInfo {
    token: string;
    base_url: string;
}

interface MediaPlayerProps {
    file: TelegramFile;
    onClose: () => void;
    onNext?: () => void;
    onPrev?: () => void;
    currentIndex?: number;
    totalItems?: number;
    activeFolderId: number | null;
    playlistFiles?: TelegramFile[];
}

export function MediaPlayer({ file, onClose, onNext, onPrev, currentIndex, totalItems, activeFolderId: _activeFolderId, playlistFiles }: MediaPlayerProps) {
    const [streamInfo, setStreamInfo] = useState<StreamInfo | null>(null);
    const [streamError, setStreamError] = useState<string | null>(null);
    const [retry, setRetry] = useState(0);
    const [launchStatus, setLaunchStatus] = useState<{ key: string; error: string | null } | null>(null);
    const launchRequest = useRef<{ key: string; result: Promise<void> } | null>(null);

    useEffect(() => {
        let active = true;
        invoke<StreamInfo>('cmd_get_stream_info').then(info => {
            if (active) setStreamInfo(info);
        }).catch(error => {
            if (active) setStreamError(humanizeError(error, i18n.t('errors.action_play')));
        });
        return () => { active = false; };
    }, []);

    const isVideo = isVideoFile(file.name);
    const isMedia = isVideo || isAudioFile(file.name);
    const launchKey = `${file.folder_id ?? 'home'}:${file.id}:${retry}`;
    const currentStatus = launchStatus?.key === launchKey ? launchStatus : null;
    const mpvError = streamError ?? currentStatus?.error;

    useEffect(() => {
        if (!isMedia || !streamInfo) return;

        if (launchRequest.current?.key !== launchKey) {
            const streamUrlFor = (media: TelegramFile) =>
                `${streamInfo.base_url}/stream/${media.folder_id ?? 'home'}/${media.id}/${encodeURIComponent(media.name)}?token=${streamInfo.token}`;
            const folderId = file.folder_id ?? null;
            const sortedFiles = (playlistFiles ?? []).filter(media => isVideoFile(media.name) || isAudioFile(media.name))
                .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));
            const index = sortedFiles.findIndex(media => media.id === file.id && (media.folder_id ?? null) === folderId);
            // The visible playlist can omit a history entry because of search or filters.
            // In that case, launch the selected file on its own.
            const playlist = index >= 0 ? sortedFiles.map(media => ({
                url: streamUrlFor(media),
                message_id: media.id,
                folder_id: media.folder_id ?? undefined,
                title: media.name,
            })) : undefined;
            setLaunchStatus(null);
            const args = {
                url: streamUrlFor(file),
                messageId: file.id,
                folderId,
                title: file.name,
                playlist,
                startIndex: playlist ? index : undefined,
            };
            const previous = launchRequest.current?.result.catch(() => {});
            const result = (previous ?? Promise.resolve()).then(() => {
                if (launchRequest.current?.key === launchKey) return invoke<void>('cmd_play_in_mpv', args);
            });
            launchRequest.current = { key: launchKey, result };
        }

        let active = true;
        launchRequest.current.result.then(() => {
            if (active) setLaunchStatus({ key: launchKey, error: null });
        }).catch(error => {
            if (!active) return;
            const message = humanizeError(error, i18n.t('errors.action_play'));
            setLaunchStatus({ key: launchKey, error: message });
            toast.error(message);
        });
        return () => { active = false; };
    }, [file, isMedia, launchKey, playlistFiles, streamInfo]);

    // Handle keyboard shortcuts (Left/Right arrow keys for navigation, Esc for close)
    useEffect(() => {
        const handleKeyDown = (e: KeyboardEvent) => {
            const target = e.target as HTMLElement;
            if (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable) {
                return;
            }

            const key = e.key.toLowerCase();
            if (e.key === 'ArrowRight' || key === 'l') {
                e.preventDefault();
                onNext?.();
            } else if (e.key === 'ArrowLeft' || key === 'j') {
                e.preventDefault();
                onPrev?.();
            } else if (e.key === 'Escape') {
                e.preventDefault();
                onClose();
            }
        };

        window.addEventListener('keydown', handleKeyDown);
        return () => window.removeEventListener('keydown', handleKeyDown);
    }, [onClose, onNext, onPrev]);

    return (
        <div className="fixed inset-0 z-[200] bg-black/90 flex items-center justify-center p-4 backdrop-blur-md" onClick={onClose}>
            <div className="relative w-full max-w-lg text-center p-8 bg-stash-surface border border-stash-border/60 rounded-2xl shadow-2xl flex flex-col items-center gap-6" onClick={e => e.stopPropagation()}>
                {/* Close Button */}
                <div className="absolute top-4 right-4">
                    <button
                        onClick={onClose}
                        className="w-10 h-10 flex items-center justify-center text-white/50 hover:text-white bg-white/10 hover:bg-white/20 rounded-full transition-all"
                        title="Close (Esc)"
                    >
                        <X className="w-5 h-5" />
                    </button>
                </div>

                {/* Playlist Navigation Buttons */}
                {onPrev && (
                    <button
                        onClick={onPrev}
                        className="absolute left-4 top-1/2 -translate-y-1/2 p-2 text-white/50 hover:text-white bg-white/10 hover:bg-white/20 rounded-full transition-all z-10"
                        title="Previous (ArrowLeft / J)"
                    >
                        <ChevronLeft className="w-6 h-6" />
                    </button>
                )}

                {onNext && (
                    <button
                        onClick={onNext}
                        className="absolute right-4 top-1/2 -translate-y-1/2 p-2 text-white/50 hover:text-white bg-white/10 hover:bg-white/20 rounded-full transition-all z-10"
                        title="Next (ArrowRight / L)"
                    >
                        <ChevronRight className="w-6 h-6" />
                    </button>
                )}

                {/* Media Icon & Status */}
                {mpvError ? (
                    <div className="flex flex-col items-center gap-4 py-4 text-center">
                        <div className="w-16 h-16 rounded-full bg-red-500/10 flex items-center justify-center text-red-500 border border-red-500/20">
                            <X className="w-8 h-8" />
                        </div>
                        <h3 className="text-lg font-bold text-white">Failed to Play Media</h3>
                        <p className="text-sm text-white/60 max-w-sm">{mpvError}</p>
                    </div>
                ) : !streamInfo ? (
                    <div className="flex flex-col items-center gap-4 py-6">
                        <div className="w-10 h-10 border-4 border-stash-primary border-t-transparent rounded-full animate-spin"></div>
                        <p className="text-white/80">Connecting stream...</p>
                    </div>
                ) : (
                    <>
                        <div className="w-20 h-20 rounded-full bg-stash-primary/10 flex items-center justify-center text-stash-primary border border-stash-primary/25 animate-pulse">
                            {isVideo ? (
                                <svg xmlns="http://www.w3.org/2000/svg" className="w-10 h-10 fill-current" viewBox="0 0 24 24"><polygon points="6 3 20 12 6 21 6 3"/></svg>
                            ) : (
                                <svg xmlns="http://www.w3.org/2000/svg" className="w-10 h-10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M9 18V5l12-2v13" /><circle cx="6" cy="18" r="3" /><circle cx="18" cy="16" r="3" /></svg>
                            )}
                        </div>

                        <div>
                            <h3 className="text-xl font-bold text-white mb-2 line-clamp-2 px-6">{file.name}</h3>
                            <p className="text-sm text-white/60">
                                {currentStatus ? 'Opened in player' : 'Opening player...'}
                            </p>
                        </div>

                        <div className="flex flex-col gap-2 w-full mt-2">
                            <button
                                onClick={() => setRetry(value => value + 1)}
                                disabled={!currentStatus}
                                className="w-full py-3 bg-stash-primary text-black rounded-xl hover:shadow-lg hover:shadow-stash-primary/20 transition-all text-sm font-semibold"
                            >
                                Reopen in MPV
                            </button>
                            <button
                                onClick={onClose}
                                className="w-full py-3 bg-white/5 hover:bg-white/10 text-white border border-white/10 rounded-xl transition-all text-sm font-semibold"
                            >
                                Close Player
                            </button>
                        </div>
                    </>
                )}

                {/* Playlist Counter */}
                {typeof currentIndex === 'number' && typeof totalItems === 'number' && totalItems > 0 && (
                    <div className="text-[11px] text-white/40 select-none">
                        File {currentIndex + 1} of {totalItems}
                    </div>
                )}
            </div>
        </div>
    );
}
