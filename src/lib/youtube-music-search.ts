import YTMusic from "ytmusic-api";

import type { Track } from "@/lib/catalog";

let ytmusicPromise: Promise<YTMusic> | null = null;

function getYTMusic(): Promise<YTMusic> {
  if (!ytmusicPromise) {
    ytmusicPromise = (async () => {
      const yt = new YTMusic();
      await yt.initialize();
      return yt;
    })();
  }
  return ytmusicPromise;
}

/** Search YouTube Music (unofficial) for songs, mapped to the app's Track shape. */
export async function searchYouTubeMusic(query: string, limit = 20): Promise<Track[]> {
  const ytmusic = await getYTMusic();
  const songs = await ytmusic.searchSongs(query);

  return songs.slice(0, limit).flatMap((song) => {
    if (!song.videoId) return [];
    const thumbnail =
      song.thumbnails.find((t) => t.width >= 300) ?? song.thumbnails[song.thumbnails.length - 1];
    return [
      {
        id: `yt-${song.videoId}`,
        sourceType: "youtube" as const,
        youtubeVideoId: song.videoId,
        title: song.name,
        artist: song.artist.name,
        album: song.album?.name ?? "",
        cover: thumbnail?.url ?? "",
        duration: song.duration ?? 0,
      },
    ];
  });
}

/** Search YouTube Music for playlists; returns minimal { playlistId, name } records. */
export async function searchYouTubeMusicPlaylists(
  query: string,
  limit = 20,
): Promise<{ playlistId: string; name: string }[]> {
  const ytmusic = await getYTMusic();
  const playlists = await ytmusic.searchPlaylists(query);
  return playlists
    .slice(0, limit)
    .flatMap((p) => (p.playlistId ? [{ playlistId: p.playlistId, name: p.name }] : []));
}
