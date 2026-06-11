import YTMusic from "ytmusic-api";

import type { Track } from "@/lib/catalog";

let ytmusicInstance: YTMusic | null = null;

async function getYTMusic(): Promise<YTMusic> {
  if (!ytmusicInstance) {
    ytmusicInstance = new YTMusic();
    await ytmusicInstance.initialize();
  }
  return ytmusicInstance;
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
