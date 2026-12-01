import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { afterEach, expect, it, vi } from 'vitest';
import type { WatchHistoryEntry } from '../../../utils/watchHistory';
import { RecentWatchBar } from './RecentWatchBar';

const mockedInvoke = vi.mocked(invoke);
const entry: WatchHistoryEntry = {
    id: 'watch_20:42', file_id: 42, folder_id: 20, file_name: 'video.mkv', file_size: 100,
    timestamp: '2026-12-01T12:00:00Z', status: 'started', last_position_secs: 120, total_duration_secs: 300,
};

afterEach(() => {
    cleanup();
    mockedInvoke.mockReset();
    vi.mocked(listen).mockClear();
});

it('refreshes a rewind saved by MPV when returning to TeleStash', async () => {
    mockedInvoke.mockResolvedValue([{ folder_id: 20, message_id: 42, seconds: 120 }]);
    render(<RecentWatchBar entries={[entry]} onPlay={() => {}} onRefresh={() => {}} />);
    await waitFor(() => expect(invoke).toHaveBeenCalledWith('cmd_list_resume_positions'));

    mockedInvoke.mockResolvedValue([{ folder_id: 20, message_id: 42, seconds: 30 }]);
    fireEvent.focus(window);

    expect(await screen.findByText('Resume at 0:30')).toBeTruthy();
    expect(screen.getByText('10% watched')).toBeTruthy();
});

it('refreshes positions when the player exits after TeleStash already has focus', async () => {
    mockedInvoke.mockResolvedValue([{ folder_id: 20, message_id: 42, seconds: 120 }]);
    render(<RecentWatchBar entries={[entry]} onPlay={() => {}} onRefresh={() => {}} />);
    await screen.findByText('Resume at 2:00');
    const listener = vi.mocked(listen).mock.calls.find(([event]) => event === 'mpv-playback-ended');
    expect(listener).toBeDefined();
    mockedInvoke.mockResolvedValue([{ folder_id: 20, message_id: 42, seconds: 45 }]);
    await act(async () => { listener?.[1]({ event: 'mpv-playback-ended', id: 1, payload: null }); });
    expect(screen.getByText('Resume at 0:45')).toBeTruthy();
});

it('keeps identically titled series from different folders visible', async () => {
    mockedInvoke.mockResolvedValue([]);
    render(<RecentWatchBar entries={[
        { ...entry, file_name: 'Example.S01E01.mkv' },
        { ...entry, id: 'watch_30:42', folder_id: 30, file_name: 'Example.S01E02.mkv' },
    ]} onPlay={() => {}} onRefresh={() => {}} />);
    await waitFor(() => expect(invoke).toHaveBeenCalledWith('cmd_list_resume_positions'));
    expect(screen.getByText('Example.S01E01.mkv')).toBeTruthy();
    expect(screen.getByText('Example.S01E02.mkv')).toBeTruthy();
});
