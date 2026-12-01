import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { invoke } from '@tauri-apps/api/core';
import { afterEach, expect, it, vi } from 'vitest';
import type { TelegramFile } from '../../../types';
import { MediaPlayer } from './MediaPlayer';

const media = (id: number, folderId: number): TelegramFile => ({
    id, folder_id: folderId, name: `video-${id}.mkv`, size: 100, sizeStr: '100 B',
});

const mockedInvoke = vi.mocked(invoke);
const streamInfo = { base_url: 'http://localhost:14201', token: 'test' };
const onClose = () => {};

afterEach(() => {
    cleanup();
    mockedInvoke.mockReset();
});

it('opens the selected video by itself when the filtered list omits it', async () => {
    mockedInvoke.mockImplementation(async command => command === 'cmd_get_stream_info' ? streamInfo : undefined);
    render(<MediaPlayer file={media(42, 20)} activeFolderId={20} onClose={onClose}
        playlistFiles={[media(43, 20), media(42, 30)]} />);

    await waitFor(() => expect(invoke).toHaveBeenCalledWith('cmd_play_in_mpv', expect.objectContaining({
        url: 'http://localhost:14201/stream/20/42/video-42.mkv?token=test',
        messageId: 42,
        folderId: 20,
        playlist: undefined,
        startIndex: undefined,
    })));
});

it('keeps a mixed-folder playlist and starts the exact file even when another folder shares the ID', async () => {
    let resolveLaunch!: () => void;
    const launching = new Promise<void>(resolve => { resolveLaunch = resolve; });
    mockedInvoke.mockImplementation(command => command === 'cmd_get_stream_info' ? Promise.resolve(streamInfo) : launching);
    const file = media(42, 20);
    const { rerender } = render(<MediaPlayer file={file} activeFolderId={20} onClose={onClose}
        playlistFiles={[media(42, 30), media(41, 20), file]} />);

    await waitFor(() => expect(invoke).toHaveBeenCalledWith('cmd_play_in_mpv', expect.objectContaining({
        startIndex: 2,
        playlist: [
            expect.objectContaining({ message_id: 41, folder_id: 20 }),
            expect.objectContaining({ message_id: 42, folder_id: 30 }),
            expect.objectContaining({ message_id: 42, folder_id: 20 }),
        ],
    })));
    rerender(<MediaPlayer file={{ ...file }} activeFolderId={20} onClose={onClose}
        playlistFiles={[media(41, 20), file]} />);
    await act(async () => { resolveLaunch(); await launching; });
    expect(mockedInvoke.mock.calls.filter(([command]) => command === 'cmd_play_in_mpv')).toHaveLength(1);
    expect(await screen.findByText('Opened in player')).toBeTruthy();
});
