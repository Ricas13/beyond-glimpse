// Beyond Glimpse: Jellyfin-style interface helpers.
// Adds the docked navigation drawer, the top-bar page title, and two details-page
// touches (poster-derived backdrop, initials avatars for cast). All styling lives
// in jellyfin-ui.css and is scoped to html.jf-ui. Text is always set with
// textContent; nothing from the API is parsed as HTML.

(() => {
    // The entrypoint marks only Jellyfin pages; a custom Plex/Emby title
    // containing "Jellyfin" must never activate this theme.
    if (!document.documentElement.classList.contains('jf-ui') ||
        window.__beyondGlimpseJellyfinUi) return;
    window.__beyondGlimpseJellyfinUi = true;

    const TYPES = [
        { type: 'movie', tab: 'movies', label: 'Movies', icon: 'jf-ico-movie' },
        { type: 'tvshow', tab: 'tvshows', label: 'TV Shows', icon: 'jf-ico-tv' }
    ];

    let drawer = null;
    let drawerToggle = null;
    const wideLayout = matchMedia('(min-width: 1100px)');
    let drawerPreference;
    let pageTitle = null;
    let livePanel = null;
    const live = { open: false, query: '', offset: 0, hasMore: false, loading: false, total: 0, generation: 0, observer: null, controller: null, progressTimer: null, searchTimer: null, retryTimer: null, retries: 0 };

    // Libraries are ordered by how their names are prefixed: libraries with no
    // leading "_" come first, then "_" libraries, then "__" libraries (each extra
    // underscore pushes a library lower). Within a group the order is alphabetical,
    // ignoring the prefix and comparing numbers naturally.
    const nameCollator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
    const sortableName = name => String(name || '').replace(/^[^\p{L}\p{N}]+/u, '');
    const underscoreRank = name => {
        const match = /^_+/.exec(String(name || ''));
        return match ? match[0].length : 0;
    };
    function compareLibraries(a, b) {
        const rankA = underscoreRank(a.name);
        const rankB = underscoreRank(b.name);
        if (rankA !== rankB) return rankA < rankB ? -1 : 1;
        return nameCollator.compare(sortableName(a.name), sortableName(b.name)) ||
            nameCollator.compare(String(a.name || ''), String(b.name || ''));
    }

    function el(tag, className, text) {
        const node = document.createElement(tag);
        if (className) node.className = className;
        if (text != null) node.textContent = text;
        return node;
    }

    function activeTab() {
        const active = document.querySelector('.header .tab.active') || document.querySelector('.tab.active');
        return active && active.dataset.content === 'tvshows' ? 'tvshows' : 'movies';
    }

    function libraryState() {
        return window.__beyondGlimpseLibraryState || { selected: {}, libraryLists: {} };
    }

    function navItem(iconClass, label, count, onClick, key) {
        const button = el('button', 'jf-nav-item');
        button.type = 'button';
        button.dataset.nav = key;
        button.append(el('span', `jf-ico ${iconClass}`), el('span', 'jf-nav-label', label));
        if (count != null) button.append(el('span', 'jf-nav-count', Number(count).toLocaleString()));
        button.addEventListener('click', onClick);
        return button;
    }

    function showTab(tabName) {
        const tab = document.querySelector(`.header .tab[data-content="${tabName}"]`);
        if (tab) tab.click();
    }

    function buildDrawer() {
        drawer = el('nav', 'jf-drawer');
        drawer.id = 'bg-navigation';
        drawer.setAttribute('aria-label', 'Main navigation');
        const scroll = el('div', 'jf-drawer-scroll');
        drawer.append(scroll);
        document.body.appendChild(drawer);
        drawerToggle = el('button', 'jf-drawer-toggle', '☰');
        drawerToggle.type = 'button';
        drawerToggle.setAttribute('aria-label', 'Toggle navigation');
        drawerToggle.setAttribute('aria-controls', drawer.id);
        document.querySelector('.header-content').prepend(drawerToggle);
        try { drawerPreference = localStorage.getItem('bg-drawer'); } catch {}
        setDrawer(wideLayout.matches && drawerPreference !== 'closed');
        drawerToggle.addEventListener('click', () => {
            const open = drawerToggle.getAttribute('aria-expanded') !== 'true';
            setDrawer(open);
            if (wideLayout.matches) {
                drawerPreference = open ? 'open' : 'closed';
                try { localStorage.setItem('bg-drawer', drawerPreference); } catch {}
            }
        });
        wideLayout.addEventListener('change', () => setDrawer(wideLayout.matches && drawerPreference !== 'closed'));
        document.addEventListener('click', event => {
            if (!wideLayout.matches && !drawer.contains(event.target) && !drawerToggle.contains(event.target)) setDrawer(false);
        });
        document.addEventListener('keydown', event => {
            if (event.key === 'Escape' && drawer.contains(document.activeElement)) {
                setDrawer(false);
                drawerToggle.focus();
            }
        });
        renderDrawer();
    }

    function setDrawer(open) {
        document.documentElement.classList.toggle('bg-drawer-open', open);
        drawerToggle.setAttribute('aria-expanded', String(open));
    }

    function renderDrawer() {
        if (!drawer) return;
        const scroll = drawer.querySelector('.jf-drawer-scroll');
        const state = libraryState();
        const current = activeTab();
        scroll.replaceChildren();

        // Navigation is always available in the Jellyfin skin. If Jellyfin
        // has no accessible channels, opening the guide explains that state
        // instead of silently removing the entry from the drawer.
        const channelItem = navItem('jf-ico-live', 'Channels', null, () => {
            openLive();
            if (!wideLayout.matches) setDrawer(false);
        }, 'live');
        channelItem.classList.toggle('active', live.open);
        scroll.appendChild(channelItem);
        for (const entry of TYPES) {
            const item = navItem(entry.icon, entry.label, null, () => {
                window.__beyondGlimpseSelectLibrary(entry.type, '', '');
                if (!wideLayout.matches) setDrawer(false);
            }, entry.tab);
            item.classList.toggle('active', !live.open && current === entry.tab && !state.selected[entry.type]);
            scroll.appendChild(item);
        }

        const libraries = TYPES.flatMap(entry =>
            (state.libraryLists[entry.type] || []).map(library => ({ ...library, entry })))
            .sort(compareLibraries);
        if (libraries.length) {
            scroll.appendChild(el('div', 'jf-nav-heading', 'Libraries'));
            for (const library of libraries) {
                const isSelected = !live.open && current === library.entry.tab &&
                    state.selected[library.entry.type] === library.id;
                const item = navItem(library.entry.icon, library.name, library.count, () => {
                    if (typeof window.__beyondGlimpseSelectLibrary === 'function') {
                        window.__beyondGlimpseSelectLibrary(library.entry.type, library.id, library.name);
                    }
                    if (!wideLayout.matches) setDrawer(false);
                }, `lib-${library.id}`);
                item.classList.toggle('active', isSelected);
                scroll.appendChild(item);
            }
        }
        renderMobileLibraries(libraries, current, state);
        updateTitle();
    }

    // Phones have no drawer: list the libraries in the slide-down menu instead.
    function renderMobileLibraries(libraries, current, state) {
        const menu = document.querySelector('.mobile-menu');
        if (!menu) return;
        let box = menu.querySelector('.jf-mlibs');
        if (!box) {
            box = el('div', 'jf-mlibs');
            const tabs = menu.querySelector('.tabs');
            if (tabs) tabs.after(box); else menu.prepend(box);
        }
        const focused = document.activeElement?.closest('.jf-mlib');
        const focusId = focused?.dataset.libraryId;
        const focusType = focused?.dataset.libraryType;
        const previousList = box.querySelector('.jf-mlibs-list');
        const scrollTop = previousList ? previousList.scrollTop : 0;
        box.replaceChildren();
        if (!libraries.length) return;
        box.appendChild(el('div', 'jf-mlibs-heading', 'Libraries'));
        const list = el('div', 'jf-mlibs-list');
        for (const library of libraries) {
            const item = el('button', 'jf-mlib');
            item.type = 'button';
            item.dataset.libraryId = library.id;
            item.dataset.libraryType = library.entry.type;
            item.classList.toggle('active', !live.open &&
                current === library.entry.tab && state.selected[library.entry.type] === library.id);
            item.append(el('span', `jf-ico ${library.entry.icon}`), el('span', 'jf-mlib-name', library.name),
                el('span', 'jf-mlib-count', Number(library.count || 0).toLocaleString()));
            item.addEventListener('click', () => {
                if (typeof window.__beyondGlimpseSelectLibrary === 'function') {
                    window.__beyondGlimpseSelectLibrary(library.entry.type, library.id, library.name);
                }
                if (live.open) closeLive();
                menu.classList.remove('open');
            });
            list.appendChild(item);
        }
        box.appendChild(list);
        list.scrollTop = scrollTop;
        if (focusId && focusType && menu.classList.contains('open')) {
            const match = Array.from(list.querySelectorAll('.jf-mlib')).find(item =>
                item.dataset.libraryId === focusId && item.dataset.libraryType === focusType);
            if (match) match.focus({ preventScroll: true });
        }
    }

    function updateTitle() {
        if (!pageTitle) return;
        if (live.open) { pageTitle.textContent = 'Live TV'; return; }
        const state = libraryState();
        const current = TYPES.find(entry => entry.tab === activeTab()) || TYPES[0];
        const selectedId = state.selected[current.type];
        const library = (state.libraryLists[current.type] || []).find(item => item.id === selectedId);
        pageTitle.textContent = library ? library.name : current.label;
    }

    function buildTitle() {
        const content = document.querySelector('.container');
        if (!content) return;
        pageTitle = el('div', 'jf-page-title');
        content.prepend(pageTitle);
    }

    // Use the poster as a blurred stand-in backdrop once the details page opens.
    function syncBackdrop() {
        const overlay = document.querySelector('.modal-overlay');
        if (!overlay || !overlay.classList.contains('active')) return;
        const poster = overlay.querySelector('.modal-poster img');
        const backdrop = overlay.querySelector('.modal-backdrop');
        if (!poster || !backdrop || !poster.getAttribute('src')) return;
        const src = poster.getAttribute('src');
        if (!src.startsWith('/poster/') && !src.startsWith('data/') && !src.startsWith('/data/')) return;
        backdrop.style.backgroundImage = `url("${src.replace(/"/g, '%22')}")`;
    }

    function decorateCast() {
        const cast = document.getElementById('modal-cast');
        if (!cast) return;
        for (const item of cast.querySelectorAll('.cast-item')) {
            if (item.querySelector('.jf-avatar')) continue;
            const name = (item.querySelector('.cast-name')?.textContent || '').trim();
            const initials = name.split(/\s+/).filter(Boolean).slice(0, 2)
                .map(part => Array.from(part)[0].toUpperCase()).join('');
            item.insertBefore(el('div', 'jf-avatar', initials || '?'), item.firstChild);
        }
    }

    // Refresh while indexing, even if the grand total has not changed (e.g.
    // items moved between libraries, or a previous list request failed).
    // Schedule only after this invocation completes so requests never overlap.
    async function pollCounts() {
        let settled = false;
        const controller = new AbortController();
        const deadline = setTimeout(() => controller.abort(), 10000);
        try {
            const response = await fetch('/api/status', { cache: 'no-store', signal: controller.signal });
            if (response.ok) {
                const status = await response.json();
                let librariesLoaded = true;
                if (typeof window.__beyondGlimpseReloadLibraries === 'function') {
                    const results = await window.__beyondGlimpseReloadLibraries();
                    librariesLoaded = Array.isArray(results) && results.every(Boolean);
                }
                // Do not permanently stop after a failed final library request.
                settled = Boolean(status.bootstrapComplete) && status.state !== 'bootstrap' && librariesLoaded;
            }
        } catch (_) { /* the API may still be starting; retry later */ }
        finally { clearTimeout(deadline); }
        if (!settled) setTimeout(pollCounts, 8000);
    }



    // ---------------------------------------------------------------- Toolbar
    // Jellyfin-style icon buttons for sorting and filtering. They drive the app's
    // existing controls (setSortMethod / setGenreFilter), which stay in the DOM.
    const SORT_OPTIONS = [
        { method: 'alpha', direction: 'asc', label: 'Name (A–Z)' },
        { method: 'alpha', direction: 'desc', label: 'Name (Z–A)' },
        { method: 'date', direction: 'desc', label: 'Date added (newest first)' },
        { method: 'date', direction: 'asc', label: 'Date added (oldest first)' }
    ];
    let toolbar = null;
    let openMenu = null;

    function currentSort() {
        try { return { method: currentSortMethod, direction: sortDirection[currentSortMethod] }; }
        catch (_) { return { method: 'alpha', direction: 'asc' }; }
    }

    function applySort(option) {
        if (typeof setSortMethod !== 'function') return;
        // setSortMethod toggles the direction when the method is already active, so
        // pre-set the direction such that exactly one call lands on the wanted one.
        const same = currentSort().method === option.method;
        sortDirection[option.method] = same ? (option.direction === 'asc' ? 'desc' : 'asc') : option.direction;
        setSortMethod(option.method);
    }

    function activeGenre() {
        try { return currentGenre || 'all'; } catch (_) { return 'all'; }
    }

    function closeMenu() {
        if (!openMenu) return;
        openMenu.node.remove();
        openMenu.button.setAttribute('aria-expanded', 'false');
        openMenu = null;
    }

    function showMenu(button, build) {
        const wasOpen = openMenu && openMenu.button === button;
        closeMenu();
        if (wasOpen) return;
        const node = el('div', 'jf-menu');
        node.setAttribute('role', 'menu');
        build(node);
        document.body.appendChild(node);
        const rect = button.getBoundingClientRect();
        node.style.top = `${Math.round(rect.bottom + 6)}px`;
        node.style.right = `${Math.max(8, Math.round(window.innerWidth - rect.right))}px`;
        button.setAttribute('aria-expanded', 'true');
        openMenu = { node, button };
    }

    function menuItem(label, checked, onClick, count) {
        const item = el('button', 'jf-menu-item');
        item.type = 'button';
        item.setAttribute('role', 'menuitemradio');
        item.setAttribute('aria-checked', checked ? 'true' : 'false');
        item.append(el('span', 'jf-menu-check', checked ? '✓' : ''), el('span', 'jf-menu-label', label));
        if (count != null) item.append(el('span', 'jf-menu-count', Number(count).toLocaleString()));
        item.addEventListener('click', () => { closeMenu(); onClick(); updateToolbar(); });
        return item;
    }

    function openSortMenu(button) {
        showMenu(button, node => {
            const now = currentSort();
            for (const option of SORT_OPTIONS) {
                node.appendChild(menuItem(option.label,
                    now.method === option.method && now.direction === option.direction,
                    () => applySort(option)));
            }
        });
    }

    function openFilterMenu(button) {
        showMenu(button, node => {
            const genres = (typeof allGenres === 'object' && allGenres && allGenres[activeTab()]) || {};
            const names = Object.keys(genres).sort((a, b) => nameCollator.compare(a, b));
            node.appendChild(menuItem('All genres', activeGenre() === 'all',
                () => typeof setGenreFilter === 'function' && setGenreFilter('all')));
            if (!names.length) node.appendChild(el('div', 'jf-menu-empty', 'Genres are still loading…'));
            for (const name of names) {
                node.appendChild(menuItem(name, activeGenre() === name,
                    () => typeof setGenreFilter === 'function' && setGenreFilter(name), genres[name]));
            }
            node.classList.add('jf-menu-scroll');
        });
    }

    function toolButton(name, title, iconClass, onClick) {
        const button = el('button', 'jf-tool');
        button.type = 'button';
        button.title = title;
        button.setAttribute('aria-label', title);
        button.setAttribute('aria-haspopup', 'menu');
        button.setAttribute('aria-expanded', 'false');
        button.dataset.tool = name;
        button.appendChild(el('span', `jf-ico ${iconClass}`));
        button.addEventListener('click', event => { event.stopPropagation(); onClick(button); });
        return button;
    }

    function updateToolbar() {
        if (!toolbar) return;
        const genre = activeGenre();
        const chip = toolbar.querySelector('.jf-tool-chip');
        const filter = toolbar.querySelector('[data-tool="filter"]');
        chip.hidden = genre === 'all';
        chip.replaceChildren();
        if (genre !== 'all') {
            chip.append(el('span', '', genre));
            const clear = el('button', 'jf-chip-clear', '×');
            clear.type = 'button';
            clear.setAttribute('aria-label', 'Clear genre filter');
            clear.addEventListener('click', event => {
                event.stopPropagation();
                if (typeof setGenreFilter === 'function') setGenreFilter('all');
                updateToolbar();
            });
            chip.appendChild(clear);
        }
        filter.classList.toggle('active', genre !== 'all');
    }

    function buildToolbar() {
        const content = document.querySelector('.header-content');
        if (!content) return;
        toolbar = el('div', 'jf-toolbar');
        const chip = el('span', 'jf-tool-chip');
        chip.hidden = true;
        toolbar.append(
            chip,
            toolButton('filter', 'Filter by genre', 'jf-ico-filter', openFilterMenu),
            toolButton('sort', 'Sort', 'jf-ico-sort', openSortMenu)
        );
        const density = el('input', 'jf-density');
        density.type = 'range';
        density.min = '112';
        density.max = '192';
        density.step = '8';
        density.value = '144';
        density.title = 'Poster size';
        density.setAttribute('aria-label', 'Poster size');
        try { density.value = localStorage.getItem('bg-poster-width') || '144'; } catch {}
        const setDensity = () => {
            document.documentElement.style.setProperty('--bg-poster-size', `${density.value}px`);
        };
        setDensity();
        density.addEventListener('input', setDensity);
        density.addEventListener('change', () => {
            try { localStorage.setItem('bg-poster-width', density.value); } catch {}
        });
        toolbar.appendChild(density);
        content.appendChild(toolbar);
        document.addEventListener('click', closeMenu);
        document.addEventListener('keydown', event => {
            if (event.key === 'Escape' && openMenu) {
                const button = openMenu.button;
                closeMenu();
                button.focus();
            }
        });
        window.addEventListener('resize', closeMenu);
        // Tab switches can clear currentGenre without changing the body class
        // (for example after Date sort removed sort-by-genre). Update after the
        // existing tab click handler has run, even when no class changes.
        document.addEventListener('click', event => {
            if (event.target.closest('.tab')) queueMicrotask(updateToolbar);
        });
        new MutationObserver(updateToolbar).observe(document.body, { attributes: true, attributeFilter: ['class'] });
        updateToolbar();
    }

    // ---------------------------------------------------------------- Live TV
    // Browse-only list of Jellyfin Live TV channels with what is on now. The
    // navigation stays visible even when the configured user has no channels.
    const PAGE = 60;

    function formatClock(value) {
        const date = new Date(value);
        return Number.isNaN(date.getTime()) ? '' :
            date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    }

    function programProgress(now) {
        const start = Date.parse(now.start);
        const end = Date.parse(now.end);
        if (Number.isNaN(start) || Number.isNaN(end) || end <= start) return null;
        return Math.max(0, Math.min(1, (Date.now() - start) / (end - start)));
    }

    function channelCard(channel) {
        const card = el('div', 'jf-channel');
        const logo = el('div', 'jf-channel-logo');
        const fallback = el('span', '', (channel.name || '?').trim().slice(0, 2).toUpperCase());
        logo.appendChild(fallback);
        if (typeof channel.logo === 'string' &&
            /^\/channel-logo\/[0-9A-Za-z-]+\/[0-9A-Za-z._~-]+\.png$/.test(channel.logo)) {
            const image = document.createElement('img');
            image.loading = 'lazy';
            image.alt = '';
            image.addEventListener('load', () => fallback.remove());
            image.addEventListener('error', () => image.remove());
            image.src = channel.logo;
            logo.appendChild(image);
        }
        const info = el('div', 'jf-channel-info');
        const head = el('div', 'jf-channel-head');
        if (channel.number) head.appendChild(el('span', 'jf-channel-number', channel.number));
        head.appendChild(el('span', 'jf-channel-name', channel.name));
        info.appendChild(head);
        if (channel.now) {
            const title = channel.now.episode ? `${channel.now.title} · ${channel.now.episode}` : channel.now.title;
            info.appendChild(el('div', 'jf-channel-now', title));
            const start = formatClock(channel.now.start);
            const end = formatClock(channel.now.end);
            if (start && end) info.appendChild(el('div', 'jf-channel-time', `${start} – ${end}`));
            const progress = programProgress(channel.now);
            if (progress !== null) {
                const bar = el('div', 'jf-channel-bar');
                const fill = el('i');
                fill.style.width = `${Math.round(progress * 100)}%`;
                bar.appendChild(fill);
                bar.dataset.start = channel.now.start;
                bar.dataset.end = channel.now.end;
                info.appendChild(bar);
            }
        } else {
            info.appendChild(el('div', 'jf-channel-now jf-dim', 'No program information'));
        }
        card.append(logo, info);
        return card;
    }

    function buildLivePanel() {
        livePanel = el('section', 'jf-live');
        livePanel.hidden = true;
        livePanel.setAttribute('aria-label', 'Live TV channels');

        const bar = el('div', 'jf-live-bar');
        const heading = el('div', 'jf-live-title', 'Live TV');
        const count = el('div', 'jf-live-count');
        const search = document.createElement('input');
        search.type = 'search';
        search.className = 'jf-live-search';
        search.placeholder = 'Search channels';
        search.setAttribute('aria-label', 'Search channels');
        search.addEventListener('input', () => {
            clearTimeout(live.searchTimer);
            live.searchTimer = setTimeout(() => {
                live.searchTimer = null;
                if (!live.open) return;
                live.query = search.value.trim();
                resetLive();
            }, 180);
        });
        bar.append(heading, count, search);

        const note = el('div', 'jf-live-note', 'Channel guide only: playback is not available in this app.');
        const grid = el('div', 'jf-live-grid');
        const empty = el('div', 'jf-live-empty');
        empty.hidden = true;
        const sentinel = el('div', 'jf-live-sentinel');
        livePanel.append(bar, note, grid, empty, sentinel);
        document.body.appendChild(livePanel);
        livePanel._parts = { count, grid, empty, sentinel, search };
    }

    async function loadLivePage(generation) {
        if (live.loading || live.retryTimer || !live.hasMore || generation !== live.generation) return;
        live.loading = true;
        const controller = new AbortController();
        live.controller = controller;
        const { grid, count, empty } = livePanel._parts;
        try {
            const params = new URLSearchParams({ limit: String(PAGE), offset: String(live.offset) });
            if (live.query) params.set('q', live.query);
            const response = await fetch(`/api/channels?${params}`, { cache: 'no-store', signal: controller.signal });
            if (!response.ok) throw new Error(`HTTP ${response.status}`);
            const payload = await response.json();
            if (generation !== live.generation || !live.open) return;
            if (payload.pending) {
                retryLivePage(generation);
                return;
            }
            live.retries = 0;
            const channels = Array.isArray(payload.channels) ? payload.channels : [];
            const fragment = document.createDocumentFragment();
            channels.forEach(channel => fragment.appendChild(channelCard(channel)));
            grid.appendChild(fragment);
            live.offset += channels.length;
            live.hasMore = Boolean(payload.hasMore) && channels.length > 0;
            live.total = Number(payload.total || 0);
            count.textContent = `${live.total.toLocaleString()} ${live.total === 1 ? 'channel' : 'channels'}`;
            empty.hidden = live.total > 0;
            empty.textContent = live.query ? `No channels match “${live.query}”.` :
                'No Live TV channels are available to the configured Jellyfin user.';
            // IntersectionObserver does not fire again while the sentinel stays
            // intersecting. Fill a large viewport until scrolling is needed.
            if (live.hasMore && livePanel._parts.sentinel.getBoundingClientRect().top <
                window.innerHeight + 600) {
                setTimeout(() => loadLivePage(generation), 0);
            }
        } catch (error) {
            if (generation !== live.generation || !live.open || error.name === 'AbortError') return;
            console.warn('Could not load Live TV channels:', error);
            retryLivePage(generation);
        } finally {
            if (generation === live.generation) {
                live.loading = false;
                live.controller = null;
            }
        }
    }

    function retryLivePage(generation) {
        const { empty } = livePanel._parts;
        empty.hidden = false;
        if (live.retries >= 7) {
            live.hasMore = false;
            const retry = el('button', 'jf-tool', 'Retry');
            retry.type = 'button';
            retry.addEventListener('click', () => {
                live.retries = 0;
                live.hasMore = true;
                loadLivePage(generation);
            });
            empty.replaceChildren('Channels are temporarily unavailable. ', retry);
            return;
        }
        empty.textContent = live.offset ? 'Loading more channels…' : 'Loading channels from Jellyfin…';
        const delay = Math.min(15_000, 2000 * 2 ** live.retries++);
        live.retryTimer = setTimeout(() => {
            live.retryTimer = null;
            loadLivePage(generation);
        }, delay);
    }

    function resetLive() {
        clearTimeout(live.retryTimer);
        live.retryTimer = null;
        live.retries = 0;
        if (live.controller) live.controller.abort();
        live.controller = null;
        live.generation += 1;
        live.offset = 0;
        live.hasMore = true;
        live.loading = false;
        livePanel._parts.grid.replaceChildren();
        livePanel._parts.count.textContent = '';
        livePanel._parts.empty.hidden = false;
        livePanel._parts.empty.textContent = 'Loading channels from Jellyfin…';
        loadLivePage(live.generation);
    }

    function refreshProgress() {
        if (!live.open || !livePanel) return;
        for (const bar of livePanel.querySelectorAll('.jf-channel-bar')) {
            const progress = programProgress({ start: bar.dataset.start, end: bar.dataset.end });
            if (progress !== null && bar.firstChild) bar.firstChild.style.width = `${Math.round(progress * 100)}%`;
        }
    }

    function openLive() {
        if (live.open) return;
        closeMenu();
        if (!livePanel) buildLivePanel();
        live.open = true;
        live.query = '';
        livePanel._parts.search.value = '';
        livePanel.hidden = false;
        document.documentElement.classList.add('jf-live-open');
        document.querySelectorAll('.jf-livetab').forEach(node => node.classList.add('active'));
        if (!live.observer) {
            live.observer = new IntersectionObserver(entries => {
                if (live.open && entries.some(entry => entry.isIntersecting)) loadLivePage(live.generation);
            }, { rootMargin: '600px 0px' });
            live.observer.observe(livePanel._parts.sentinel);
        }
        resetLive();
        live.progressTimer = setInterval(refreshProgress, 30000);
        renderDrawer();
    }

    function closeLive() {
        if (!live.open) return;
        live.open = false;
        clearTimeout(live.retryTimer);
        live.retryTimer = null;
        clearTimeout(live.searchTimer);
        live.searchTimer = null;
        live.generation += 1;
        if (live.controller) live.controller.abort();
        live.controller = null;
        live.loading = false;
        if (live.observer) {
            live.observer.disconnect();
            live.observer = null;
        }
        clearInterval(live.progressTimer);
        live.progressTimer = null;
        livePanel.hidden = true;
        document.documentElement.classList.remove('jf-live-open');
        document.querySelectorAll('.jf-livetab').forEach(node => node.classList.remove('active'));
        renderDrawer();
    }

    function addLiveEntryPoints() {
        // Header tab (mid-width screens) and mobile-menu entry; the drawer has its own.
        const headerTabs = document.querySelector('.header .tabs');
        if (headerTabs) {
            const tab = el('button', 'jf-livetab', 'Live TV');
            tab.type = 'button';
            tab.addEventListener('click', openLive);
            headerTabs.insertBefore(tab, headerTabs.querySelector('.sort-toggle'));
        }
        const mobileTabs = document.querySelector('.mobile-menu .tabs');
        if (mobileTabs) {
            const tab = el('button', 'jf-livetab', 'Live TV');
            tab.type = 'button';
            tab.addEventListener('click', () => {
                openLive();
                document.querySelector('.mobile-menu')?.classList.remove('open');
            });
            mobileTabs.prepend(tab);
        }
    }

    function init() {
        buildTitle();
        buildDrawer();
        buildToolbar();
        addLiveEntryPoints();
        pollCounts();

        // Picking any library/tab leaves Live TV; Escape closes it too.
        document.addEventListener('click', event => {
            // The details view floats over the grid with the drawer still clickable;
            // any navigation must close it, or the change happens out of sight.
            if (event.target.closest('.header .tab, .mobile-menu .tab, .jf-livetab, .jf-nav-item, .jf-mlib') &&
                document.querySelector('.modal-overlay.active') && typeof closeModal === 'function') {
                closeModal();
            }
            if (!live.open) return;
            if (event.target.closest('.header .tab, .mobile-menu .tab, .jf-nav-item:not([data-nav="live"])')) closeLive();
        }, true);
        document.addEventListener('keydown', event => {
            if (event.key === 'Escape' && live.open && !document.querySelector('.modal-overlay.active')) closeLive();
        });
        window.addEventListener('bg:library-state', () => { renderDrawer(); updateToolbar(); });
        const tabs = document.querySelector('.header .tabs');
        if (tabs) {
            new MutationObserver(renderDrawer).observe(tabs, {
                subtree: true, attributes: true, attributeFilter: ['class']
            });
        }

        const overlay = document.querySelector('.modal-overlay');
        if (overlay) {
            new MutationObserver(syncBackdrop).observe(overlay, { attributes: true, attributeFilter: ['class'] });
        }
        const cast = document.getElementById('modal-cast');
        if (cast) new MutationObserver(decorateCast).observe(cast, { childList: true });
    }

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
    else init();
})();
