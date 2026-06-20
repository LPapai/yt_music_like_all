(async () => {
    // Scope to the PLAYLIST shelf only and exclude recommendation ("Javaslatok") rows.
    // Recommendation rows are also ytmusic-responsive-list-item-renderer[is-playlist-detail-page],
    // but they live under ytmusic-shelf-renderer and carry hide-menu — so :not([hide-menu])
    // inside ytmusic-playlist-shelf-renderer leaves only real playlist songs.
    const SONG_SELECTOR =
        "ytmusic-playlist-shelf-renderer ytmusic-responsive-list-item-renderer[is-playlist-detail-page]:not([hide-menu])";

    // Structural, language-independent selectors. YT Music localizes aria-label text
    // (e.g. Like is "Tetszik" / "Like" / 'Marcar como "Gostei"'), but the element IDs,
    // like-status, and icon paths are identical in every UI language — confirmed across the
    // Hungarian, English, and Brazilian-Portuguese DOM captures. Matching structure instead
    // of text makes the script work regardless of the YT Music interface language.
    const LIKE_RENDERER_SELECTOR = "ytmusic-like-button-renderer"; // carries like-status
    const LIKE_BUTTON_SELECTOR = "ytmusic-like-button-renderer #button-shape-like button";
    const MENU_BUTTON_SELECTOR = "ytmusic-menu-renderer #button-shape button"; // exact id => the 3-dot only
    const LIKE_ICON_PATH_PREFIX = "M10.72 2.18"; // thumbs-up <path d>, used to find the like item in the popup

    // Detect the YT Music UI language for the log line only — button logic never depends on it.
    const LANG_NAMES = { hu: "Hungarian", en: "English", pt: "Portuguese" };
    const detectLanguage = () => {
        const raw =
            window.yt?.config_?.HL ||
            document.documentElement.getAttribute("lang") ||
            navigator.language ||
            "";
        const base = raw.toLowerCase().split("-")[0];
        return { code: raw || "unknown", name: LANG_NAMES[base] || "other (works regardless)" };
    };
    const ui = detectLanguage();
    console.log(
        `YT Music UI language: ${ui.name} (${ui.code}). Selecting buttons structurally — language-independent.`
    );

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
    // poll until the structural like button (#button-shape-like) appears. Returns null if it
    // never does.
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

    // Best-effort fallback for the rare row that stays dropdown-only even when visible: open
    // the 3-dot menu and toggle like from the popup. UNVERIFIED — the opened popup DOM is in
    // none of the captures, so we find the like item by its thumbs-up icon path (language-
    // independent) rather than text, and degrade gracefully: if no like item is found we warn
    // and skip rather than click anything ambiguous. The structural top-level path handles
    // essentially all rows; this is only a safety net.
    // Returns true if the song ended up liked (or already was), false if we couldn't handle it.
    const likeViaDropdown = async (song) => {
        const menuButton = song.querySelector(MENU_BUTTON_SELECTOR);
        if (!menuButton) {
            return false;
        }

        menuButton.click();
        await jitter();

        // The opened menu lives in a shared popup container outside the row. Find the like
        // entry by its icon path, then climb to the clickable menu item.
        const popupItems = Array.from(
            document.querySelectorAll(
                "ytmusic-menu-popup-renderer tp-yt-paper-listbox *, tp-yt-iron-dropdown *"
            )
        );

        const likeIcon = popupItems.find(
            (el) =>
                el.tagName === "path" &&
                (el.getAttribute("d") ?? "").startsWith(LIKE_ICON_PATH_PREFIX)
        );
        const likeItem = likeIcon?.closest('[role="menuitem"], tp-yt-paper-item, button');

        let handled = false;
        if (likeItem) {
            // Note: overflow-menu items may expose neither attribute, making this guard a
            // no-op — the structural top-level read in the main loop is the real guard.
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
        } else {
            console.warn("No like item found in dropdown popup (unsupported layout) - skipping.");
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

        // Prefer the renderer's like-status (LIKE | INDIFFERENT | DISLIKE) as the source of
        // truth; fall back to aria-pressed on the button. Both are language-independent.
        const likeStatus = nextSong.querySelector(LIKE_RENDERER_SELECTOR)?.getAttribute("like-status");
        const isLiked = likeStatus === "LIKE" || likeButton.getAttribute("aria-pressed") === "true";
        console.log(processedCount, label, "- like-status:", likeStatus ?? "(unknown)");

        if (!isLiked) {
            likeButton.click();
            likedCount += 1;
            console.log("liked");
            await jitter();
        }
    }
})();
