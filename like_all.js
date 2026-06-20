(async () => {
    // Scope to the PLAYLIST shelf only and exclude recommendation ("Javaslatok") rows.
    // Recommendation rows are also ytmusic-responsive-list-item-renderer[is-playlist-detail-page],
    // but they live under ytmusic-shelf-renderer and carry hide-menu — so :not([hide-menu])
    // inside ytmusic-playlist-shelf-renderer leaves only real playlist songs.
    const SONG_SELECTOR =
        "ytmusic-playlist-shelf-renderer ytmusic-responsive-list-item-renderer[is-playlist-detail-page]:not([hide-menu])";
    const LIKE_BUTTON_SELECTOR = "button[aria-label='Tetszik']";
    const MENU_BUTTON_SELECTOR = "button[aria-label='Művelet menü']";

    const LOAD_WAIT_MS = 8000; // how long to wait for more rows to stream in
    const POLL_INTERVAL_MS = 200;
    const REVEAL_WAIT_MS = 2000; // how long to wait for a row's like button to materialize
    const MAX_IDLE_SCROLLS = 3; // consecutive no-growth scrolls => end of playlist
    const MAX_REVEAL_MISSES = 3; // attempts before giving up on a stuck (dropdown-only) row

    // Jittered pause after each click so the cadence looks human, not metronomic.
    // The base wait is randomized by +/- JITTER_SPREAD, then clamped to [MIN, MAX].
    const JITTER_BASE_MS = 800; // target pause after a click
    const JITTER_SPREAD = 0.35; // +/- randomization fraction (35%)
    const JITTER_MIN_MS = 750; // hard floor on any jittered wait
    const JITTER_MAX_MS = 1100; // hard ceiling on any jittered wait

    const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

    const randomInRange = (min, max) => min + Math.random() * (max - min);
    const clamp = (n, min, max) => Math.min(max, Math.max(min, n));
    const jitter = () =>
        delay(
            clamp(
                Math.round(JITTER_BASE_MS * randomInRange(1 - JITTER_SPREAD, 1 + JITTER_SPREAD)),
                JITTER_MIN_MS,
                JITTER_MAX_MS
            )
        );

    const processedSongs = new Set(); // keys we are done with (liked or confirmed-liked)
    const revealMisses = new Map(); // key -> consecutive reveal failures
    let processedCount = 0;
    let likedCount = 0;
    let idleScrolls = 0;

    const getSongs = () => Array.from(document.querySelectorAll(SONG_SELECTOR));

    const getSongKey = (song) => {
        const links = song.getElementsByTagName("a");
        const title = links[0]?.textContent?.trim() ?? "";
        const artist = links[1]?.textContent?.trim() ?? "";
        const href = links[0]?.getAttribute("href") ?? "";
        return `${artist} | ${title} | ${href}`;
    };

    const getSongLabel = (song) => {
        const links = song.getElementsByTagName("a");
        const title = links[0]?.textContent?.trim() ?? "Unknown title";
        const artist = links[1]?.textContent?.trim() ?? "Unknown artist";
        return `${artist} - ${title}`;
    };

    // YT Music virtualizes the list: a row only renders its top-level like button while it
    // is inside the active render window. Scroll the row into view + nudge hover/focus, then
    // poll until button[aria-label='Tetszik'] appears. Returns null if it never does.
    const revealLikeButton = async (song) => {
        song.scrollIntoView({ behavior: "instant", block: "center" });

        for (const type of ["pointerover", "mouseover", "mouseenter", "focusin"]) {
            try {
                song.dispatchEvent(new MouseEvent(type, { bubbles: true }));
            } catch {
                /* focusin is not a MouseEvent type in all engines; ignore */
            }
        }

        const startedAt = Date.now();
        while (Date.now() - startedAt < REVEAL_WAIT_MS) {
            const button = song.querySelector(LIKE_BUTTON_SELECTOR);
            if (button) {
                return button;
            }
            await delay(POLL_INTERVAL_MS);
        }

        return null;
    };

    // Fallback for the rare row that stays dropdown-only even when visible (e.g. row 73 in
    // the captures): open the 3-dot menu and toggle like from the popup. Best-effort.
    // Returns true if the song ended up liked (or already was), false if we couldn't handle it.
    const likeViaDropdown = async (song) => {
        const menuButton = song.querySelector(MENU_BUTTON_SELECTOR);
        if (!menuButton) {
            return false;
        }

        menuButton.click();
        await jitter();

        // The opened menu lives in a shared popup container outside the row.
        const popupItems = Array.from(
            document.querySelectorAll(
                "ytmusic-menu-popup-renderer tp-yt-paper-listbox *, tp-yt-iron-dropdown *"
            )
        );

        const likeItem = popupItems.find((el) => {
            const label = (el.getAttribute?.("aria-label") ?? "").trim();
            const text = el.textContent?.trim() ?? "";
            return label === "Tetszik" || /^Tetszik$/.test(text);
        });

        let handled = false;
        if (likeItem) {
            const pressed =
                likeItem.getAttribute?.("aria-pressed") === "true" ||
                likeItem.getAttribute?.("aria-checked") === "true";
            if (!pressed) {
                likeItem.click();
                likedCount += 1;
                console.log("liked (via dropdown)");
                await jitter();
            }
            handled = true;
        }

        // Close the popup so it doesn't block the next row.
        document.body.dispatchEvent(
            new KeyboardEvent("keydown", { key: "Escape", bubbles: true })
        );
        await delay(POLL_INTERVAL_MS);

        return handled;
    };

    const waitForMoreSongs = async (previousCount) => {
        const startedAt = Date.now();
        while (Date.now() - startedAt < LOAD_WAIT_MS) {
            if (getSongs().length > previousCount) {
                return true;
            }
            await delay(POLL_INTERVAL_MS);
        }
        return false;
    };

    const scrollForMore = async () => {
        const songs = getSongs();
        const lastSong = songs[songs.length - 1];
        if (!lastSong) {
            return false;
        }

        const previousCount = songs.length;
        lastSong.scrollIntoView({ behavior: "smooth", block: "end" });
        window.scrollBy(0, 600);

        console.log("Reached end of loaded items, waiting for more...");
        return await waitForMoreSongs(previousCount);
    };

    while (true) {
        const songs = getSongs();
        const nextSong = songs.find((song) => !processedSongs.has(getSongKey(song)));

        if (!nextSong) {
            const loadedMore = await scrollForMore();

            if (!loadedMore) {
                idleScrolls += 1;
                console.log(`No new songs loaded. Attempt ${idleScrolls}/${MAX_IDLE_SCROLLS}.`);
                if (idleScrolls >= MAX_IDLE_SCROLLS) {
                    console.log(
                        `------------ COMPLETE ------------ (processed ${processedCount}, liked ${likedCount})`
                    );
                    break;
                }
            } else {
                idleScrolls = 0;
            }
            continue;
        }

        idleScrolls = 0;

        const songKey = getSongKey(nextSong);
        const label = getSongLabel(nextSong);
        const likeButton = await revealLikeButton(nextSong);

        if (!likeButton) {
            // Row didn't expose its top-level like button. Try the dropdown fallback;
            // if that also fails, give it a few more passes, then skip with a warning
            // so a single stuck row can't deadlock the whole run.
            const handled = await likeViaDropdown(nextSong);
            if (handled) {
                processedCount += 1;
                processedSongs.add(songKey);
                revealMisses.delete(songKey);
                console.log(processedCount, label, "- handled via dropdown");
                continue;
            }

            const misses = (revealMisses.get(songKey) ?? 0) + 1;
            revealMisses.set(songKey, misses);

            if (misses >= MAX_REVEAL_MISSES) {
                processedSongs.add(songKey);
                console.warn(`SKIPPED (no like button after ${misses} tries): ${label}`);
            } else {
                // Nudge the render window and retry on a later pass.
                window.scrollBy(0, 400);
                await delay(POLL_INTERVAL_MS * 2);
            }
            continue;
        }

        revealMisses.delete(songKey);
        processedSongs.add(songKey);
        processedCount += 1;

        const isLiked = likeButton.getAttribute("aria-pressed") === "true";
        console.log(processedCount, label, "- isLiked:", likeButton.getAttribute("aria-pressed"));

        if (!isLiked) {
            likeButton.click();
            likedCount += 1;
            console.log("liked");
            await jitter();
        }
    }
})();
