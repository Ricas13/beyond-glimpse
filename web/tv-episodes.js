// Beyond Glimpse lazy TV season/episode browser.
// Loads season metadata only when a series modal is opened, then loads only the
// selected season's episodes. All text rendering is DOM/textContent based.

(() => {
    if (!window.__beyondGlimpseCatalogueService || window.__beyondGlimpseTvEpisodes) return;

    const originalOpenModal = typeof openModal === 'function' ? openModal : null;
    if (!originalOpenModal) return;

    const seasonPromises = new Map();
    const episodePromises = new Map();
    let modalGeneration = 0;
    let seasonSelectionGeneration = 0;
    const MAX_CACHED_SERIES = 40;
    const MAX_CACHED_SEASONS = 100;
    const REUSE_MS = 60_000;

    function boundPromiseCache(cache, maxSize) {
        while (cache.size > maxSize) cache.delete(cache.keys().next().value);
    }

    function addStyles() {
        if (document.getElementById('bg-tv-episodes-style')) return;
        const style = document.createElement('style');
        style.id = 'bg-tv-episodes-style';
        style.textContent = `
            .bg-episode-browser {
                margin-top: 22px;
                padding-top: 18px;
                border-top: 1px solid rgba(255,255,255,.09);
            }
            .bg-episode-heading {
                display: flex;
                align-items: center;
                justify-content: space-between;
                gap: 12px;
                margin-bottom: 12px;
            }
            .bg-episode-count {
                font-size: .85rem;
                color: var(--muted-text, #aaa);
                white-space: nowrap;
            }
            .bg-episode-title {
                font-size: 1.08rem;
                font-weight: 700;
                color: var(--light-text, #fff);
            }
            .bg-season-tabs {
                display: flex;
                gap: 7px;
                overflow-x: auto;
                scrollbar-width: thin;
                padding: 2px 2px 10px;
                margin-bottom: 4px;
            }
            .bg-season-tab {
                flex: 0 0 auto;
                border: 1px solid rgba(255,255,255,.11);
                border-radius: 999px;
                padding: 7px 12px;
                background: rgba(255,255,255,.055);
                color: var(--light-text, #fff);
                cursor: pointer;
                font: inherit;
                font-size: .84rem;
            }
            .bg-season-tab:hover { background: rgba(255,255,255,.1); }
            .bg-season-tab.active {
                border-color: transparent;
                background: var(--primary-color, #0ea5e9);
                color: #fff;
                font-weight: 700;
            }
            .bg-episode-status {
                padding: 14px 4px;
                color: var(--muted-text, #aaa);
                font-size: .9rem;
            }
            .bg-episode-overview {
                color: var(--muted-text, #aaa);
                display: -webkit-box;
                -webkit-line-clamp: 2;
                -webkit-box-orient: vertical;
                overflow: hidden;
            }
        `;
        document.head.appendChild(style);
    }

    function ensureSection() {
        const modalBody = document.querySelector('.modal-body');
        if (!modalBody) return null;
        let section = modalBody.querySelector('.bg-episode-browser');
        if (section) return section;

        section = document.createElement('section');
        section.className = 'bg-episode-browser';

        const heading = document.createElement('div');
        heading.className = 'bg-episode-heading';
        const title = document.createElement('div');
        title.className = 'bg-episode-title';
        title.textContent = 'Episodes Available';
        const count = document.createElement('div');
        count.className = 'bg-episode-count';
        heading.append(title, count);

        const tabs = document.createElement('div');
        tabs.className = 'bg-season-tabs';
        tabs.setAttribute('role', 'tablist');
        tabs.setAttribute('aria-label', 'Seasons');

        const content = document.createElement('div');
        content.className = 'bg-episode-content';

        section.append(heading, tabs, content);
        modalBody.appendChild(section);
        return section;
    }

    function hideSection() {
        const section = document.querySelector('.modal-body .bg-episode-browser');
        if (section) section.remove();
    }

    function status(container, message) {
        container.replaceChildren();
        const line = document.createElement('div');
        line.className = 'bg-episode-status';
        line.textContent = message;
        container.appendChild(line);
    }

    function formatAirDate(value) {
        if (!value) return '';
        const date = new Date(value);
        if (Number.isNaN(date.getTime())) return '';
        return date.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
    }

    function formatRuntime(milliseconds) {
        const ms = Number(milliseconds || 0);
        if (!ms) return '';
        const minutes = Math.round(ms / 60000);
        return `${minutes} min`;
    }

    function loadSeasons(seriesId) {
        if (!seasonPromises.has(seriesId)) {
            const request = loadEpisodes(seriesId, 'initial').catch(() =>
                fetch(`/api/item/${encodeURIComponent(seriesId)}/seasons`)
                .then(response => {
                    if (!response.ok) throw new Error(`seasons HTTP ${response.status}`);
                    return response.json();
                }));
            seasonPromises.set(seriesId, request);
            expire(seasonPromises, seriesId, request);
        }
        boundPromiseCache(seasonPromises, MAX_CACHED_SERIES);
        return seasonPromises.get(seriesId);
    }

    function initialSeason(seasons) {
        return seasons.find(season => Number(season.indexNumber) === 1) ||
            seasons.find(season => Number(season.indexNumber) > 0) ||
            seasons[0];
    }

    function expire(cache, key, request) {
        const remove = () => {
            if (cache.get(key) === request) cache.delete(key);
        };
        request.then(() => setTimeout(remove, REUSE_MS), remove);
    }

    function setEpisodeCount(count) {
        const node = document.querySelector('.modal-body .bg-episode-count');
        if (!node) return;
        node.textContent = count == null ? '' : `${count} ${count === 1 ? 'episode' : 'episodes'}`;
    }

    function loadEpisodes(seriesId, seasonId) {
        const key = `${seriesId}:${seasonId}`;
        if (!episodePromises.has(key)) {
            const url = `/api/item/${encodeURIComponent(seriesId)}/episodes?seasonId=${encodeURIComponent(seasonId)}`;
            const request = fetch(url)
                .then(response => {
                    if (!response.ok) throw new Error(`episodes HTTP ${response.status}`);
                    return response.json();
                });
            episodePromises.set(key, request);
            expire(episodePromises, key, request);
        }
        boundPromiseCache(episodePromises, MAX_CACHED_SEASONS);
        return episodePromises.get(key);
    }

    function renderEpisodes(container, seriesId, seasonId, episodes) {
        if (!episodes.length) {
            status(container, 'No episodes found for this season.');
            return;
        }
        const list = document.createElement('ul');
        list.className = 'bg-episode-list';
        for (const episode of episodes) {
            const card = document.createElement('li');
            card.className = 'bg-episode-card';
            const thumbnail = document.createElement('div');
            thumbnail.className = 'bg-episode-thumb';
            if (episode.episodeNumber != null) thumbnail.textContent = `E${episode.episodeNumber}`;
            if (/^[A-Za-z0-9._~-]{1,256}$/.test(episode.imageTag || '')) {
                const image = document.createElement('img');
                image.alt = '';
                image.width = 320;
                image.height = 180;
                image.loading = 'lazy';
                image.decoding = 'async';
                image.addEventListener('error', () => image.remove(), { once: true });
                const parts = [seriesId, seasonId, episode.id, episode.imageTag].map(encodeURIComponent);
                image.src = `/art/episode/${parts.join('/')}.jpg`;
                thumbnail.appendChild(image);
            }
            const info = document.createElement('div');
            info.className = 'bg-episode-info';
            const title = document.createElement('div');
            title.className = 'bg-episode-name';
            title.textContent = episode.name || 'Untitled episode';
            const meta = document.createElement('div');
            meta.className = 'bg-episode-meta';
            meta.textContent = [episode.episodeNumber == null ? '' : `Episode ${episode.episodeNumber}`,
                formatRuntime(episode.runtime), formatAirDate(episode.airDate)].filter(Boolean).join(' · ');
            info.append(title, meta);
            if (episode.overview) {
                const overview = document.createElement('div');
                overview.className = 'bg-episode-overview';
                overview.textContent = episode.overview;
                info.appendChild(overview);
            }
            card.append(thumbnail, info);
            list.appendChild(card);
        }
        container.replaceChildren(list);
    }

    async function selectSeason(seriesId, season, tabs, content, generation) {
        const selectionGeneration = ++seasonSelectionGeneration;
        for (const button of tabs.querySelectorAll('.bg-season-tab')) {
            button.classList.toggle('active', button.dataset.seasonId === season.id);
            button.setAttribute('aria-selected', button.dataset.seasonId === season.id ? 'true' : 'false');
        }
        setEpisodeCount(null);
        if (!episodePromises.has(`${seriesId}:${season.id}`)) showSkeleton(content, `Loading ${season.name || 'season'}…`);
        try {
            const payload = await loadEpisodes(seriesId, season.id);
            if (generation !== modalGeneration || selectionGeneration !== seasonSelectionGeneration) return;
            const episodes = Array.isArray(payload.episodes) ? payload.episodes : [];
            renderEpisodes(content, seriesId, season.id, episodes);
            setEpisodeCount(episodes.length);
        } catch (error) {
            if (generation !== modalGeneration || selectionGeneration !== seasonSelectionGeneration) return;
            console.warn('Could not load TV episodes:', error);
            status(content, 'Episodes are temporarily unavailable.');
        }
    }

    function showSkeleton(container, label) {
        status(container, label);
        container.firstChild.classList.add('bg-episode-skeleton');
        container.firstChild.setAttribute('role', 'status');
    }

    async function renderSeriesBrowser(seriesId, generation) {
        addStyles();
        const section = ensureSection();
        if (!section) return;
        const tabs = section.querySelector('.bg-season-tabs');
        const content = section.querySelector('.bg-episode-content');
        tabs.replaceChildren();
        showSkeleton(content, 'Loading episodes…');

        try {
            const payload = await loadSeasons(seriesId);
            if (generation !== modalGeneration) return;
            const seasons = Array.isArray(payload.seasons) ? payload.seasons : [];
            if (!seasons.length) {
                status(content, 'No seasons found for this series.');
                return;
            }

            for (const season of seasons) {
                const button = document.createElement('button');
                button.type = 'button';
                button.className = 'bg-season-tab';
                button.dataset.seasonId = season.id;
                button.textContent = season.name || (season.indexNumber == null ? 'Season' : `Season ${season.indexNumber}`);
                button.setAttribute('role', 'tab');
                button.setAttribute('aria-selected', 'false');
                button.addEventListener('click', () => selectSeason(seriesId, season, tabs, content, generation));
                tabs.appendChild(button);
            }

            const initial = seasons.find(season => season.id === payload.seasonId) || initialSeason(seasons);
            if (Array.isArray(payload.episodes)) {
                const key = `${seriesId}:${initial.id}`;
                const request = Promise.resolve(payload);
                episodePromises.set(key, request);
                boundPromiseCache(episodePromises, MAX_CACHED_SEASONS);
                expire(episodePromises, key, request);
            }
            await selectSeason(seriesId, initial, tabs, content, generation);
        } catch (error) {
            if (generation !== modalGeneration) return;
            console.warn('Could not load TV seasons:', error);
            status(content, 'Season information is temporarily unavailable.');
        }
    }

    openModal = async function beyondGlimpseOpenModalWithEpisodes(item, type) {
        const generation = ++modalGeneration;
        if (type === 'tvshows' && item && item.id) loadSeasons(String(item.id)).catch(() => {});
        await originalOpenModal(item, type);
        if (generation !== modalGeneration) return;
        if (type !== 'tvshows' || !item || !item.id) {
            hideSection();
            return;
        }
        await renderSeriesBrowser(String(item.id), generation);
    };

    window.__beyondGlimpseTvEpisodes = true;
})();
