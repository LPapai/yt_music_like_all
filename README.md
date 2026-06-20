# Like All — YouTube Music Playlist Liker

A browser console script that automatically "likes" every song in a YouTube Music
playlist. Useful for moving a whole playlist into your Liked Songs.

It scrolls through the playlist, reveals each row's like button, and clicks it only
if the song isn't already liked. Button selection is **structural**, so it works
regardless of the YT Music interface language (Hungarian, English, Portuguese, etc.).

## Why this exists

This was written to solve a problem when migrating from Spotify to YouTube Music.
Migration tools can move your **Liked Songs**, but YT Music has no concept of importing
them as likes — they can only come over as a regular **playlist**. To actually get them
into your YT Music "Liked Songs", you'd otherwise have to open that migrated playlist and
click "like" on every track by hand.

This script does that last step for you: point it at the migrated playlist and it likes
every song automatically.

## Usage

1. Open [music.youtube.com](https://music.youtube.com) and log in.
2. Navigate to the playlist whose songs you want to like.
3. Open your browser's developer console:
   - **Chrome / Edge:** `F12` or `Ctrl+Shift+J`, then click the **Console** tab.
   - **Firefox:** `F12` or `Ctrl+Shift+K`.
4. If prompted by the console, type `allow pasting` and press Enter (one-time per browser).
5. Open [like_all.js](like_all.js), copy its entire contents, paste into the console, and press Enter.
6. Leave the tab open and in the foreground. The script scrolls and likes songs on its
   own — progress is logged in the console.
7. It finishes automatically and prints a summary, e.g.:
   `------------ COMPLETE ------------ (processed 240, liked 187)`

## What to expect

- Each already-liked song is detected and skipped (it is never un-liked).
- A small random pause is added after each like so the clicking cadence looks human.
- Songs that never expose a like button are retried a few times, then skipped with a
  warning so a single stuck row can't stall the run.

## Tuning

The timing and behaviour constants are at the top of [like_all.js](like_all.js):

| Constant | Meaning |
| --- | --- |
| `LOAD_WAIT_MS` | How long to wait for more rows to stream in when scrolling. |
| `REVEAL_WAIT_MS` | How long to wait for a row's like button to appear. |
| `MAX_IDLE_SCROLLS` | Consecutive no-growth scrolls before deciding the playlist has ended. |
| `JITTER_BASE_MS` | Target pause after each click (randomized within min/max). |

## Notes & caveats

- This automates the UI; it is not an official API. YT Music DOM changes may break the
  selectors and require updating the constants at the top of the script.
- Use it on your own account and at a reasonable pace (the built-in jitter helps).
- Don't switch away from the tab while it runs — background tabs throttle timers and
  scrolling, which can stall the script.
