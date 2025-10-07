(function spotifyRemoteExtension() {
    if (!Spicetify || !Spicetify.Player || !Spicetify.Platform) {
        setTimeout(spotifyRemoteExtension, 300);
        return;
    }

    console.log('Spicetify Player e Platform disponíveis. Tentando conectar ao servidor WebSocket Node.js...');

    // cache simples para capas de playlist (id -> url)
    const playlistCoverCache = new Map();
    let currentUserId = null;

    function getIsPlaying() {
        try {
            const p = typeof Spicetify !== 'undefined' ? Spicetify.Player : null;
            if (!p) return null;

            // 1) isPlaying como função
            if (typeof p.isPlaying === 'function') {
                try {
                    return !!p.isPlaying();
                } catch (e) {
                    // segue para próximas opções
                }
            }

            // 2) isPlaying como propriedade booleana
            if (typeof p.isPlaying === 'boolean') return !!p.isPlaying;

            // 3) verificar campos dentro de data (variações)
            if (p.data) {
                if (typeof p.data.isPlaying === 'boolean') return !!p.data.isPlaying;
                if (typeof p.data.is_playing === 'boolean') return !!p.data.is_playing;
                // possível outras variações: data.playing, playing...
                if (typeof p.data.playing === 'boolean') return !!p.data.playing;
            }

            // 4) fallback pela DOM (mais robusto)
            const isVisible = el => {
                if (!el) return false;
                // elemento pode existir mas estar escondido
                if (el.offsetParent === null) {
                    const r = el.getBoundingClientRect();
                    if (r.width === 0 && r.height === 0) return false;
                }
                return true;
            };

            // procura botões candidatos (tenta ser tolerante com labels/idiomas)
            const pauseSelectors = [
                '[data-testid="control-button-pause"]',
                'button[aria-label*="pause" i]',
                'button[aria-label*="pausar" i]',
                '.control-button.pause',
                'button[title*="Pause" i]',
                'button[title*="Pausar" i]'
            ].join(',');

            const playSelectors = [
                '[data-testid="control-button-play"]',
                'button[aria-label*="play" i]',
                'button[aria-label*="tocar" i]',
                '.control-button.play',
                'button[title*="Play" i]',
                'button[title*="Tocar" i]'
            ].join(',');

            const pauseButton = document.querySelector(pauseSelectors);
            if (pauseButton && isVisible(pauseButton)) return true;

            const playButton = document.querySelector(playSelectors);
            if (playButton && isVisible(playButton)) return false;
        } catch (e) {
            console.error('Erro ao obter estado de reprodução:', e);
        }
        return null; // não conseguiu determinar
    }

    // Substitua esta função no seu código
    function makeProxyUrl(rawUrl) {
        try {
            if (!rawUrl) return null;
            const s = String(rawUrl).trim();
            if (!s) return null;

            // Se já for uma URL do weserv.nl, retorna como está.
            if (/^https?:\/\/images\.weserv\.nl\//i.test(s)) return s;

            // Se for uma URL absoluta (http, https, data), aplica o proxy com dimensões 128x128.
            if (/^https?:\/\//i.test(s) || /^data:/i.test(s)) {
                // adiciona q=100 por padrão para qualidade máxima
                return 'https://images.weserv.nl/?url=' + encodeURIComponent(s) + '&w=128&h=128&q=100';
            }

            // Se for um ID de imagem do Spotify (ex: spotify:image:ID), monta a URL i.scdn.co e aplica o proxy.
            const parts = s.split(':');
            const id = parts.length ? parts[parts.length - 1] : s;
            if (!id) return 'https://images.weserv.nl/?url=' + encodeURIComponent(s) + '&w=128&h=128&q=100';

            const possibleIscdn = 'https://i.scdn.co/image/' + id;
            return 'https://images.weserv.nl/?url=' + encodeURIComponent(possibleIscdn) + '&w=128&h=128&q=100';
        } catch (e) {
            return null;
        }
    }

    // --- NOVO: helper que extrai URL de imagem de um nó DOM (img, picture, srcset, data-src, style background-image, svg image etc.) ---
    function extractImageUrlFromNode(node) {
        try {
            if (!node) return null;

            // 1) procurar picture > img ou img dentro do node (mais comum)
            const img = node.querySelector && (node.querySelector('img') || node.querySelector('picture img'));
            if (img) {
                // priorizar src, depois data-src, depois srcset
                if (img.src && img.src.indexOf('data:') !== 0) {
                    return img.src;
                }
                if (img.getAttribute && img.getAttribute('data-src')) {
                    return img.getAttribute('data-src');
                }
                if (img.getAttribute && img.getAttribute('data-srcset')) {
                    const ds = img.getAttribute('data-srcset');
                    const first = (ds.split(',')[0] || '').trim().split(' ')[0];
                    if (first) return first;
                }
                if (img.srcset) {
                    // escolher a maior resolução no srcset (last entry)
                    const parts = img.srcset
                        .split(',')
                        .map(s => s.trim())
                        .filter(Boolean);
                    if (parts.length) {
                        const last = parts[parts.length - 1].split(' ')[0];
                        if (last) return last;
                    }
                }
                // dataset fallback
                if (img.dataset) {
                    if (img.dataset.src) return img.dataset.src;
                    if (img.dataset.srcset) {
                        const parts = img.dataset.srcset.split(',').map(s => s.trim());
                        if (parts.length) return parts[parts.length - 1].split(' ')[0];
                    }
                }
            }

            // 2) se o próprio node for <img>
            if (node.tagName && node.tagName.toLowerCase() === 'img') {
                if (node.src && node.src.indexOf('data:') !== 0) return node.src;
                if (node.getAttribute && node.getAttribute('data-src')) return node.getAttribute('data-src');
                if (node.srcset) {
                    const parts = node.srcset.split(',').map(s => s.trim());
                    if (parts.length) return parts[parts.length - 1].split(' ')[0];
                }
            }

            // 3) buscar atributo data-uri / data-image / data-src
            if (node.getAttribute) {
                const candAttrs = ['data-image', 'data-src', 'data-uri', 'data-url', 'data-thumb'];
                for (const a of candAttrs) {
                    const v = node.getAttribute(a);
                    if (v) return v;
                }
            }

            // 4) verificar style.backgroundImage do node e de ancestros (caso o site use background-image)
            let el = node;
            for (let depth = 0; el && depth < 4; depth++, el = el.parentElement) {
                try {
                    const style = window.getComputedStyle(el);
                    if (style && style.backgroundImage && style.backgroundImage !== 'none') {
                        const m = style.backgroundImage.match(/url\((['"]?)(.*?)\1\)/);
                        if (m && m[2]) return m[2];
                    }
                } catch (e) {
                    /* ignore */
                }
            }

            // 5) svg <image xlink:href> ou <image href>
            const svgImg = node.querySelector && node.querySelector('image');
            if (svgImg) {
                const href =
                    svgImg.getAttribute('href') ||
                    svgImg.getAttributeNS('http://www.w3.org/1999/xlink', 'href') ||
                    svgImg.getAttribute('xlink:href');
                if (href) return href;
            }

            // 6) procurar <source> dentro de picture (srcset)
            const source = node.querySelector && node.querySelector('source');
            if (source) {
                const ss = source.getAttribute('srcset') || source.getAttribute('data-srcset');
                if (ss) {
                    const parts = ss.split(',').map(s => s.trim());
                    if (parts.length) return parts[parts.length - 1].split(' ')[0];
                }
                const ssrc = source.getAttribute('src') || source.getAttribute('data-src');
                if (ssrc) return ssrc;
            }

            // 7) se ainda nada, procurar img em descendants genéricos
            const imgs = node.querySelectorAll && node.querySelectorAll('img');
            if (imgs && imgs.length) {
                for (let i = 0; i < imgs.length; i++) {
                    const u = extractImageUrlFromNode(imgs[i]);
                    if (u) return u;
                }
            }

            return null;
        } catch (e) {
            return null;
        }
    }

    // --- NOVO: obtém a melhor URL de capa para um item (faixa/playlist) usando vários campos e fallback à API tracks/{id} ---
    async function getCoverForItem(item) {
        try {
            if (!item) return null;

            // check common fields (ordered by likeliness)
            const candidates = [];

            // metadata.image_url (muitos Spicetify builds)
            if (item.metadata && item.metadata.image_url) candidates.push(item.metadata.image_url);

            // album.images array
            if (item.album && item.album.images && item.album.images.length) {
                candidates.push(item.album.images[0].url);
                // also push other images as fallback
                for (let i = 1; i < item.album.images.length; i++) candidates.push(item.album.images[i].url);
            }

            // common alternative fields
            if (item.image) candidates.push(item.image);
            if (item.cover && typeof item.cover === 'string') candidates.push(item.cover);
            if (item.cover && item.cover.url) candidates.push(item.cover.url);
            if (item.images && item.images.length) candidates.push(item.images[0].url);
            if (item.coverArt && item.coverArt.sources && item.coverArt.sources.length) {
                candidates.push(item.coverArt.sources[0].url);
            }
            // uri-like or other
            if (item.coverUrl) candidates.push(item.coverUrl);
            if (item.cover_art_url) candidates.push(item.cover_art_url);
            if (item.icon) candidates.push(item.icon);

            // return first valid candidate
            for (const c of candidates) {
                if (c && typeof c === 'string' && c.trim()) return c;
            }

            // fallback: try to extract from DOM representation if item has a DOM node reference
            // some Spicetify items include element references (rare). Try safe guards:
            try {
                if (item.element && item.element instanceof HTMLElement) {
                    const domUrl = extractImageUrlFromNode(item.element);
                    if (domUrl) return domUrl;
                }
            } catch (e) {}

            // last-resort: try to get track via Web API (CosmosAsync) to retrieve album.image
            try {
                let trackId = null;
                if (item.id) trackId = item.id;
                else if (item.uri) {
                    const m = String(item.uri).match(/track:([A-Za-z0-9]+)/);
                    if (m) trackId = m[1];
                    else if (item.uri.includes('spotify:track:')) {
                        const parts = item.uri.split(':');
                        trackId = parts[parts.length - 1];
                    } else {
                        // if uri is spotify:track:xxxxx or https URL, try last path segment
                        const m2 = String(item.uri).match(/\/track\/([A-Za-z0-9]+)/);
                        if (m2) trackId = m2[1];
                    }
                }
                if (trackId) {
                    try {
                        const trackResp = await Spicetify.CosmosAsync.get(
                            `https://api.spotify.com/v1/tracks/${trackId}`
                        );
                        if (
                            trackResp &&
                            trackResp.album &&
                            trackResp.album.images &&
                            trackResp.album.images[0] &&
                            trackResp.album.images[0].url
                        ) {
                            return trackResp.album.images[0].url;
                        }
                    } catch (e) {
                        // ignore API failure
                    }
                }
            } catch (e) {
                /* ignore */
            }

            return null;
        } catch (e) {
            return null;
        }
    }

    // tenta coletar progress_ms e duration_ms por várias vias (robusto) -> async para tentar API se necessário
    async function getTimingInfoAsync() {
        try {
            let progress_ms = null;
            let duration_ms = null;

            // tentar Player API / properties
            if (Spicetify.Player) {
                // métodos/props comuns
                if (typeof Spicetify.Player.getProgress === 'function') {
                    try {
                        progress_ms = Number(Spicetify.Player.getProgress());
                    } catch (e) {
                        /* ignore */
                    }
                } else if (typeof Spicetify.Player.position === 'number') {
                    progress_ms = Number(Spicetify.Player.position);
                } else if (Spicetify.Player.data && typeof Spicetify.Player.data.position === 'number') {
                    progress_ms = Number(Spicetify.Player.data.position);
                } else if (Spicetify.Player.data && typeof Spicetify.Player.data.progress === 'number') {
                    progress_ms = Number(Spicetify.Player.data.progress);
                }
            }

            // duration from current item
            if (Spicetify.Player && Spicetify.Player.data && Spicetify.Player.data.item) {
                const item = Spicetify.Player.data.item;
                if (typeof item.duration_ms === 'number') duration_ms = item.duration_ms;
                else if (typeof item.duration === 'number') duration_ms = item.duration;
                else if (item.metadata && typeof item.metadata.duration_ms === 'number')
                    duration_ms = item.metadata.duration_ms;
            }

            // fallback: Spicetify.Platform.PlayerAPI state (if available)
            try {
                if (
                    (progress_ms === null || duration_ms === null) &&
                    Spicetify.Platform &&
                    Spicetify.Platform.PlayerAPI
                ) {
                    const maybeState = Spicetify.Platform.PlayerAPI._state || null;
                    if (maybeState && typeof maybeState.position === 'number' && progress_ms === null)
                        progress_ms = Number(maybeState.position);
                    if (
                        maybeState &&
                        maybeState.item &&
                        typeof maybeState.item.duration_ms === 'number' &&
                        duration_ms === null
                    )
                        duration_ms = maybeState.item.duration_ms;
                }
            } catch (e) {
                // ignore
            }

            // Se ainda falta duration_ms, tentar pegar via Web API /tracks/{id}
            if (
                (duration_ms === null || duration_ms === undefined) &&
                Spicetify.Player &&
                Spicetify.Player.data &&
                Spicetify.Player.data.item
            ) {
                try {
                    const item = Spicetify.Player.data.item;
                    let trackId = null;
                    if (item.id) trackId = item.id;
                    else if (item.uri) {
                        const m = String(item.uri).match(/track:([A-Za-z0-9]+)/);
                        if (m) trackId = m[1];
                    } else if (item.uri && item.uri.includes('spotify:track:')) {
                        const parts = item.uri.split(':');
                        trackId = parts[parts.length - 1];
                    }

                    if (trackId) {
                        try {
                            const trackResp = await Spicetify.CosmosAsync.get(
                                `https://api.spotify.com/v1/tracks/${trackId}`
                            );
                            if (trackResp && typeof trackResp.duration_ms === 'number') {
                                duration_ms = trackResp.duration_ms;
                            }
                        } catch (e) {
                            // não consegui via API, ignora
                        }
                    }
                } catch (e) {
                    // ignore
                }
            }

            // garantir números ou null
            if (isNaN(progress_ms)) progress_ms = null;
            if (isNaN(duration_ms)) duration_ms = null;

            return { progress_ms, duration_ms };
        } catch (e) {
            return { progress_ms: null, duration_ms: null };
        }
    }

    // helper para formatar m:ss
    function formatMs(ms) {
        if (ms === null || ms === undefined || isNaN(ms)) return null;
        const totalSec = Math.floor(ms / 1000);
        const min = Math.floor(totalSec / 60);
        const sec = totalSec % 60;
        return `${min}:${String(sec).padStart(2, '0')}`;
    }

    let tickIntervalId = null;

    function startTicking() {
        if (tickIntervalId) return;
        tickIntervalId = setInterval(async () => {
            try {
                if (!ws || ws.readyState !== WebSocket.OPEN) return;
                // gather info
                const timing = await getTimingInfoAsync();
                const progressMs = timing.progress_ms !== null ? timing.progress_ms : null;
                const durationMs = timing.duration_ms !== null ? timing.duration_ms : null;
                const remainingMs =
                    progressMs !== null && durationMs !== null ? Math.max(0, durationMs - progressMs) : null;

                const trackItem =
                    Spicetify.Player.data && Spicetify.Player.data.item ? Spicetify.Player.data.item : null;
                const trackId = trackItem && (trackItem.id || trackItem.uri) ? trackItem.id || trackItem.uri : null;
                const trackName = trackItem ? trackItem.name : null;
                const artistName =
                    trackItem && trackItem.artists && trackItem.artists[0] ? trackItem.artists[0].name : null;

                let coverRaw = null;
                try {
                    coverRaw = await getCoverForItem(trackItem);
                } catch (e) {
                    coverRaw = null;
                }
                const proxiedCover = makeProxyUrl(coverRaw);

                const isPlaying = getIsPlaying();

                // always send tick (per-second live update)
                ws.send(
                    JSON.stringify({
                        event: 'tick',
                        track_id: trackId,
                        track: trackName,
                        artist: artistName,
                        isPlaying: isPlaying,
                        progress_ms: progressMs !== null ? progressMs : undefined,
                        duration_ms: durationMs !== null ? durationMs : undefined,
                        time_remaining_ms: remainingMs !== null ? remainingMs : undefined,
                        cover_art_url: proxiedCover
                    })
                );

                // update lastSent
                lastSent.progress_ms = progressMs;
                lastSent.timestamp = now;
                lastSent.track_id = trackId;
            } catch (e) {
                // non-fatal
                console.error('Erro no tick interval (extension):', e);
            }
        }, 1000);
    }

    function stopTicking() {
        if (tickIntervalId) {
            clearInterval(tickIntervalId);
            tickIntervalId = null;
        }
    }

    // ---------- NOVO: obtém imagens via API Spotify quando falta capa ----------
    async function fetchPlaylistImages(playlistId) {
        try {
            if (!playlistId) return null;
            if (playlistCoverCache.has(playlistId)) {
                return playlistCoverCache.get(playlistId);
            }
            const url = `https://api.spotify.com/v1/playlists/${playlistId}/images`;
            const resp = await Spicetify.CosmosAsync.get(url);
            if (Array.isArray(resp) && resp.length > 0 && resp[0].url) {
                playlistCoverCache.set(playlistId, resp[0].url);
                return resp[0].url;
            }
        } catch (e) {
            console.warn('fetchPlaylistImages falhou para', playlistId, e);
        }
        return null;
    }

    // ---------- INICIO: trecho de playlists substituído para ser igual ao Exemplo 1 ----------
    async function fetchCurrentUserId() {
        try {
            const me = await Spicetify.CosmosAsync.get('https://api.spotify.com/v1/me');
            if (me && me.id) return me.id;
        } catch (e) {
            console.warn('fetchCurrentUserId falhou:', e);
        }
        return null;
    }

    async function fetchUserPlaylistsFromApi(limit = 50) {
        const result = [];
        try {
            const meId = await fetchCurrentUserId();
            if (!meId) return result; // sem id -> vazio

            let url = `https://api.spotify.com/v1/me/playlists?limit=${limit}&offset=0`;
            while (url) {
                try {
                    const page = await Spicetify.CosmosAsync.get(url);
                    if (!page || !page.items) break;
                    // filtra apenas playlists cujo owner.id === meId (apenas playlists do usuário)
                    page.items.forEach(pl => {
                        if (pl && pl.owner && pl.owner.id === meId) {
                            // cada `pl` tem: id, name, uri, images (array)
                            const cover = pl.images && pl.images[0] && pl.images[0].url ? pl.images[0].url : null;
                            result.push({
                                name: pl.name || `Playlist ${pl.id}`,
                                uri: pl.uri || `spotify:playlist:${pl.id}`,
                                id: pl.id,
                                cover: cover
                            });
                        }
                    });
                    // paginação: usa page.next (é uma URL ou null)
                    url = page.next || null;
                } catch (e) {
                    console.warn('Erro ao buscar página de playlists:', e);
                    break;
                }
            }
        } catch (e) {
            console.error('fetchUserPlaylistsFromApi erro geral:', e);
        }
        return result;
    }

    // fetch imagens de playlist (quando necessário)
    async function fetchPlaylistImages_fromApiIfNeeded(playlistId) {
        // Note: já existe fetchPlaylistImages definido acima; usar essa função para evitar duplicação.
        try {
            return await fetchPlaylistImages(playlistId);
        } catch (e) {
            return null;
        }
    }

    // coleta via DOM (fallback)
    function collectPlaylistsFromDOM() {
        const results = [];
        const seen = new Set();

        function extractFromHref(href) {
            if (!href) return null;
            const m1 = href.match(/playlist\/([A-Za-z0-9]+)/);
            if (m1) return m1[1];
            const m2 = href.match(/spotify:playlist:([A-Za-z0-9]+)/);
            if (m2) return m2[1];
            const m3 = href.match(/\/playlist\/([A-Za-z0-9]+)/);
            if (m3) return m3[1];
            return null;
        }

        // seletores mais amplos: anchors, elementos com role=link, elementos com data-testid contendo playlist, e elementos com imagens
        const nodes = Array.from(
            document.querySelectorAll(
                'a[href*="/playlist/"], a[href*="spotify:playlist:"], [data-testid*="playlist"], [aria-label*="Playlist"], [role="link"]'
            )
        );

        nodes.forEach(node => {
            try {
                const anchor = node.closest('a') || node;
                let href = null;
                try {
                    href =
                        (anchor.getAttribute &&
                            (anchor.getAttribute('href') ||
                                anchor.getAttribute('data-uri') ||
                                anchor.getAttribute('data-testid'))) ||
                        null;
                } catch (e) {
                    href = null;
                }
                if (!href && anchor.dataset && anchor.dataset.uri) href = anchor.dataset.uri;

                const id =
                    extractFromHref(href) ||
                    (anchor.dataset && anchor.dataset.uri ? extractFromHref(anchor.dataset.uri) : null);
                const name =
                    (
                        anchor.textContent ||
                        (anchor.getAttribute && (anchor.getAttribute('aria-label') || anchor.title)) ||
                        ''
                    ).trim() || null;

                let cover = null;
                // tentar extrair image do próprio anchor ou de elementos filhos relevantes
                cover = extractImageUrlFromNode(anchor) || null;

                // como último recurso, procurar img em ancestors próximos
                if (!cover) {
                    const nearby =
                        anchor.querySelector && anchor.querySelector('img, picture, [style*="background-image"]');
                    if (nearby) cover = extractImageUrlFromNode(nearby);
                }

                if (id && !seen.has(id)) {
                    seen.add(id);
                    const uri = `spotify:playlist:${id}`;
                    results.push({ name: name || `Playlist ${id}`, uri, id, cover: cover || null });
                }
            } catch (e) {
                /* ignore individual failures */
            }
        });

        // deduplicate by id if duplicates appeared
        return results;
    }

    // principal: retorna APENAS playlists do usuário (prioriza API, fallback DOM)
    async function collectPlaylistsWithCovers() {
        try {
            // 1) tenta via API (melhor precisão para filtrar apenas playlists do usuário)
            const apiPls = await fetchUserPlaylistsFromApi();
            if (apiPls && apiPls.length > 0) {
                // preencher capas proxied ou via fetchPlaylistImages se faltar
                const promises = apiPls.map(async pl => {
                    if (pl.cover) {
                        pl.cover = makeProxyUrl(pl.cover) || pl.cover;
                        return pl;
                    }
                    const coverFromApi = await fetchPlaylistImages_fromApiIfNeeded(pl.id);
                    if (coverFromApi) {
                        pl.cover = makeProxyUrl(coverFromApi) || coverFromApi;
                        return pl;
                    }
                    pl.cover = null;
                    return pl;
                });
                const resolved = await Promise.all(promises);
                return resolved;
            }

            // 2) fallback: coleta do DOM e tenta filtrar usando API ids (se possível)
            const domPls = collectPlaylistsFromDOM();
            // tentar pegar ids do usuário para filtrar (se a API voltou vazia, provavelmente não autenticou; então retornamos dom sem filtro)
            const meId = await fetchCurrentUserId();
            if (!meId) {
                // sem id: retorna DOM (não filtrado) mas com capas resolvidas
                const promises = domPls.map(async pl => {
                    if (pl.cover) {
                        pl.cover = makeProxyUrl(pl.cover) || pl.cover;
                        return pl;
                    }
                    const coverFromApi = await fetchPlaylistImages_fromApiIfNeeded(pl.id);
                    if (coverFromApi) {
                        pl.cover = makeProxyUrl(coverFromApi) || coverFromApi;
                        return pl;
                    }
                    pl.cover = null;
                    return pl;
                });
                return await Promise.all(promises);
            } else {
                // com meId: cross-check via API para manter apenas playlists do usuário
                const apiOwned = await fetchUserPlaylistsFromApi();
                if (apiOwned && apiOwned.length > 0) {
                    const ownedIds = new Set(apiOwned.map(p => p.id));
                    const filtered = domPls.filter(p => ownedIds.has(p.id));
                    const promises = filtered.map(async pl => {
                        if (pl.cover) {
                            pl.cover = makeProxyUrl(pl.cover) || pl.cover;
                            return pl;
                        }
                        const coverFromApi = await fetchPlaylistImages_fromApiIfNeeded(pl.id);
                        if (coverFromApi) {
                            pl.cover = makeProxyUrl(coverFromApi) || coverFromApi;
                            return pl;
                        }
                        pl.cover = null;
                        return pl;
                    });
                    return await Promise.all(promises);
                }
                // se nada, apenas retorna domPls resolvidas
                const promises = domPls.map(async pl => {
                    if (pl.cover) {
                        pl.cover = makeProxyUrl(pl.cover) || pl.cover;
                        return pl;
                    }
                    const coverFromApi = await fetchPlaylistImages_fromApiIfNeeded(pl.id);
                    if (coverFromApi) {
                        pl.cover = makeProxyUrl(coverFromApi) || coverFromApi;
                        return pl;
                    }
                    pl.cover = null;
                    return pl;
                });
                return await Promise.all(promises);
            }
        } catch (e) {
            console.error('Erro em collectPlaylistsWithCovers:', e);
            // fallback simples: DOM sem filtro
            const domPls = collectPlaylistsFromDOM();
            return domPls.map(pl => {
                pl.cover = pl.cover ? makeProxyUrl(pl.cover) : null;
                return pl;
            });
        }
    }

    async function sendPlaylistsIfChanged() {
        if (!ws || ws.readyState !== WebSocket.OPEN) return;
        try {
            const pls = await collectPlaylistsWithCovers();
            ws.send(JSON.stringify({ event: 'playlists_update', playlists: pls }));
            console.log('playlists_update enviada (count=' + pls.length + ')');
        } catch (e) {
            console.error('Erro ao enviar playlists:', e);
        }
    }

    const observeTargetsSelector = '#root, [data-testid="root"] , .Root__desktop, .main-root';
    function startPlaylistObserver() {
        let rootNode = document.querySelector('body');
        const el = document.querySelector(observeTargetsSelector);
        if (el) rootNode = el;
        const observer = new MutationObserver(mutations => {
            if (observer._debounce) clearTimeout(observer._debounce);
            observer._debounce = setTimeout(() => {
                sendPlaylistsIfChanged();
            }, 5000);
        });
        observer.observe(rootNode, { childList: true, subtree: true, attributes: true });
        setTimeout(() => sendPlaylistsIfChanged(), 5000);
    }

    setTimeout(startPlaylistObserver, 10000);
    // ---------- FIM: trecho de playlists substituído ----------

    // >>>>> ADIÇÃO 1: helpers para adicionar música a playlist (via CosmosAsync) e para chamar o servidor via GET <<<<<
    // Nota: essas funções são adicionais e **não** alteram suas funções de playlist existentes.

    // obtém uri da faixa atual (spotify:track:xxxx)
    // ---------- GET CURRENT TRACK (robusto) ----------
    function tryPaths(obj, paths) {
        for (const p of paths) {
            try {
                const parts = p.split('.');
                let cur = obj;
                for (const part of parts) {
                    if (cur == null) {
                        cur = null;
                        break;
                    }
                    cur = cur[part];
                }
                if (cur != null) return cur;
            } catch (e) {
                /* ignore */
            }
        }
        return null;
    }

    /**
     * getCurrentTrackUri() - Versão robusta que tenta diversos lugares comuns onde a URI pode estar.
     * Retorna: string 'spotify:track:ID' ou null
     */
    function getCurrentTrackUri() {
        try {
            const data =
                typeof Spicetify !== 'undefined' && Spicetify.Player && Spicetify.Player.data
                    ? Spicetify.Player.data
                    : null;

            // caminhos prováveis (lista baseada em variações encontradas em web player / spicetify)
            const possiblePaths = [
                'item.uri', // seu caso original
                'item.id', // às vezes só id
                'track.uri',
                'track.id',
                'track_window.current_track.uri',
                'track_window.current_track.id',
                'current_track.uri',
                'current_track.id',
                'playing.uri',
                'playing.id',
                'now_playing.uri',
                'now_playing.id'
            ];

            // tenta no objeto data
            if (data) {
                const found = tryPaths(data, possiblePaths);
                if (found) {
                    const s = String(found).trim();
                    // se for só id, normaliza para spotify:track:ID
                    if (/^[A-Za-z0-9]{10,}$/i.test(s) && !s.includes(':') && !s.startsWith('http')) {
                        return `spotify:track:${s}`;
                    }
                    // se já for forma spotify:track:...
                    if (/^spotify:track:[A-Za-z0-9]+$/i.test(s)) return s;
                    // se for open.spotify.com url
                    const m = s.match(/track\/([A-Za-z0-9]+)/);
                    if (m && m[1]) return `spotify:track:${m[1]}`;
                    // fallback: se for id com ~22 chars (spotify ids tipicamente 22) também aceitar
                    if (/^[A-Za-z0-9]{22}$/.test(s)) return `spotify:track:${s}`;
                    // caso já esteja em outro formato, devolve como string (caller já normaliza depois)
                    return s;
                }
            }

            // fallback: Spicetify exposes Player.getCurrentState() in algumas versões
            if (Spicetify && Spicetify.Player && typeof Spicetify.Player.getCurrentState === 'function') {
                try {
                    const st = Spicetify.Player.getCurrentState();
                    if (st && st.track && st.track.uri) return st.track.uri;
                    if (st && st.track && st.track.id) return `spotify:track:${st.track.id}`;
                } catch (e) {
                    /* ignore */
                }
            }

            // último recurso: tentar inspecionar global window (algumas builds colocam em window.__PLAYBACK_STATE__)
            try {
                // não confie muito nisso, é só tentativa adicional para debug
                const maybe =
                    window && (window.__PLAYBACK_STATE__ || window.__initialData__ || window.__spicetify__ || null);
                if (maybe) {
                    const found = tryPaths(maybe, ['track.uri', 'item.uri', 'track_window.current_track.uri']);
                    if (found) return String(found);
                }
            } catch (e) {
                /* ignore */
            }

            // sem resultado
            return null;
        } catch (e) {
            console.error('getCurrentTrackUri error:', e);
            return null;
        }
    }

    // ---------- WAIT FOR CURRENT TRACK (poll) ----------
    // Útil se você chama a função imediatamente após carregar o script/page e o player ainda não inicializou.
    async function waitForCurrentTrack(timeoutMs = 3000, intervalMs = 200) {
        const start = Date.now();
        while (Date.now() - start < timeoutMs) {
            const uri = getCurrentTrackUri();
            if (uri) return uri;
            // aguarda
            await new Promise(r => setTimeout(r, intervalMs));
        }
        return null;
    }

    // adiciona a faixa atual à playlist usando Spicetify.CosmosAsync (executa localmente no cliente)
    async function addCurrentTrackToPlaylistViaCosmos(playlistId) {
        try {
            if (!playlistId) throw new Error('playlistId obrigatório');
            const uri = getCurrentTrackUri();
            if (!uri) throw new Error('Nenhuma faixa atual detectada');
            const url = `https://api.spotify.com/v1/playlists/${playlistId}/tracks`;
            const body = { uris: [uri] };
            // Spicetify.CosmosAsync.post normalmente inclui headers/autenticação do cliente.
            const resp = await Spicetify.CosmosAsync.post(url, body);
            console.log('addCurrentTrackToPlaylistViaCosmos -> resposta', resp);
            return resp;
        } catch (e) {
            console.error('Falha em addCurrentTrackToPlaylistViaCosmos:', e);
            throw e;
        }
    }

    // solicita ao seu servidor (via GET) que salve a faixa atual na playlist informada.
    // Endpoint esperado: /save_to_playlist/:playlistId/:trackUri
    async function saveCurrentTrackToServer(playlistId) {
        try {
            if (!playlistId) throw new Error('playlistId obrigatório para saveCurrentTrackToServer');
            const uri = getCurrentTrackUri();
            if (!uri) throw new Error('Nenhuma faixa atual detectada');
            const endpoint = `${SERVER_BASE}/save_to_playlist/${encodeURIComponent(playlistId)}/${encodeURIComponent(uri)}`;
            console.log('saveCurrentTrackToServer -> GET', endpoint);
            const r = await fetch(endpoint);
            let json = null;
            try {
                json = await r.json();
            } catch (e) {
                json = null;
            }
            return { ok: r.ok, status: r.status, body: json };
        } catch (e) {
            console.error('saveCurrentTrackToServer erro:', e);
            return { ok: false, error: e.message };
        }
    }
    // <<<<< FIM ADIÇÃO 1 >>>>>

    // ----------------- HELPERS NOVOS/ATUALIZADOS -----------------

    // --- helper: normaliza a entrada para uma URI spotify:track:ID ---
    function normalizeToTrackUri(input) {
        try {
            if (!input) return null;
            const s = String(input).trim();
            // se já for spotify:track:...
            if (/^spotify:track:[A-Za-z0-9]+$/i.test(s)) return s;
            // se for https://open.spotify.com/track/ID or with query params
            const m = s.match(/track\/([A-Za-z0-9]+)/);
            if (m && m[1]) return `spotify:track:${m[1]}`;
            // se vier só o id (10+ chars typical) sem prefixo
            if (/^[A-Za-z0-9]{10,}$/i.test(s)) return `spotify:track:${s}`;
            // fallback: return original if looks like uri
            return s;
        } catch (e) {
            return input;
        }
    }

    // checa se uma URI (spotify:track:...) existe numa playlist (paginando) — com logs
    async function isTrackInPlaylist(playlistId, trackUri) {
        const ts = new Date().toISOString();
        console.log(`[${ts}] isTrackInPlaylist -> playlistId=${playlistId} trackUri=${trackUri}`);
        try {
            if (!playlistId || !trackUri) {
                console.warn(`[${ts}] isTrackInPlaylist -> missing params`);
                return false;
            }

            const normalized = normalizeToTrackUri(trackUri);
            const idOnlyMatch =
                normalized && normalized.startsWith('spotify:track:') ? normalized.split(':').pop() : null;
            console.log(`[${ts}] isTrackInPlaylist -> normalized=${normalized} idOnly=${idOnlyMatch}`);

            let url = `https://api.spotify.com/v1/playlists/${playlistId}/tracks?fields=items(track(uri)),next,limit&limit=100`;
            let pageIndex = 0;
            while (url) {
                pageIndex++;
                console.log(`[${ts}] isTrackInPlaylist -> fetching page #${pageIndex}: ${url}`);
                try {
                    const page = await Spicetify.CosmosAsync.get(url);
                    if (!page) {
                        console.warn(`[${ts}] isTrackInPlaylist -> page returned falsy (break)`);
                        break;
                    }
                    if (page.items && Array.isArray(page.items)) {
                        console.log(`[${ts}] isTrackInPlaylist -> page #${pageIndex} items=${page.items.length}`);
                        for (const it of page.items) {
                            const t = it && it.track && it.track.uri ? it.track.uri : null;
                            if (!t) continue;
                            // exact match
                            if (t === normalized) {
                                console.log(
                                    `[${ts}] isTrackInPlaylist -> FOUND exact match on page #${pageIndex} uri=${t}`
                                );
                                return true;
                            }
                            // compare by id suffix if possible
                            if (idOnlyMatch && t.endsWith(idOnlyMatch)) {
                                console.log(
                                    `[${ts}] isTrackInPlaylist -> FOUND suffix match on page #${pageIndex} uri=${t} (id=${idOnlyMatch})`
                                );
                                return true;
                            }
                        }
                    } else {
                        console.log(`[${ts}] isTrackInPlaylist -> page #${pageIndex} has no items`);
                    }
                    url = page.next || null;
                } catch (e) {
                    console.warn(`[${ts}] isTrackInPlaylist: falha ao consultar página #${pageIndex}:`, e);
                    break;
                }
            }
            console.log(`[${ts}] isTrackInPlaylist -> not found after paging`);
        } catch (e) {
            console.warn(`[${ts}] isTrackInPlaylist erro:`, e);
        }
        return false;
    }

    // remove a faixa indicada (ou a faixa atual se trackUriOpt não informado) da playlist via CosmosAsync.del
    async function removeCurrentTrackFromPlaylistViaCosmos(playlistId, trackUriOpt) {
        const ts = new Date().toISOString();
        console.log(
            `[${ts}] removeCurrentTrackFromPlaylistViaCosmos -> playlistId=${playlistId} trackUriOpt=${trackUriOpt}`
        );
        try {
            if (!playlistId) throw new Error('playlistId obrigatório');

            // resolve URI to remove
            let uriToRemove = null;
            if (trackUriOpt && String(trackUriOpt).trim()) {
                uriToRemove = normalizeToTrackUri(trackUriOpt);
                console.log(`[${ts}] remove -> using provided trackUriOpt -> normalized=${uriToRemove}`);
            } else {
                const current = getCurrentTrackUri();
                uriToRemove = normalizeToTrackUri(current);
                console.log(`[${ts}] remove -> using currentTrackUri -> current=${current} normalized=${uriToRemove}`);
            }

            if (!uriToRemove) throw new Error('Nenhuma URI de faixa disponível para remoção');

            // 1) verifica se existe na playlist
            console.log(`[${ts}] remove -> verificando existencia na playlist...`);
            const exists = await isTrackInPlaylist(playlistId, uriToRemove);
            console.log(`[${ts}] remove -> exists=${exists} for uri=${uriToRemove}`);

            if (!exists) {
                const r = { ok: false, reason: 'not_found', uri: uriToRemove };
                console.log(`[${ts}] remove -> NOT FOUND -> returning`, r);
                return r;
            }

            // 2) chama DELETE playlists/{playlist_id}/tracks com body { tracks: [{ uri }] }
            try {
                const url = `https://api.spotify.com/v1/playlists/${playlistId}/tracks`;
                const body = { tracks: [{ uri: uriToRemove }] };
                console.log(`[${ts}] remove -> calling CosmosAsync.del ${url} body=`, body);

                // Algumas versões do CosmosAsync expõem "del" ou "delete" ou "request".
                if (Spicetify.CosmosAsync && typeof Spicetify.CosmosAsync.del === 'function') {
                    const resp = await Spicetify.CosmosAsync.del(url, body);
                    console.log(`[${ts}] remove -> CosmosAsync.del response:`, resp);
                    return { ok: true, removed: true, result: resp, uri: uriToRemove };
                }

                if (Spicetify.CosmosAsync && typeof Spicetify.CosmosAsync.delete === 'function') {
                    const resp = await Spicetify.CosmosAsync.delete(url, body);
                    console.log(`[${ts}] remove -> CosmosAsync.delete response:`, resp);
                    return { ok: true, removed: true, result: resp, uri: uriToRemove };
                }

                if (Spicetify.CosmosAsync && typeof Spicetify.CosmosAsync.request === 'function') {
                    const resp = await Spicetify.CosmosAsync.request(url, { method: 'DELETE', body });
                    console.log(`[${ts}] remove -> CosmosAsync.request(DELETE) response:`, resp);
                    return { ok: true, removed: true, result: resp, uri: uriToRemove };
                }

                // fallback: post with override header (rare)
                if (Spicetify.CosmosAsync && typeof Spicetify.CosmosAsync.post === 'function') {
                    const resp = await Spicetify.CosmosAsync.post(url, body, {
                        headers: { 'X-HTTP-Method-Override': 'DELETE' }
                    });
                    console.log(`[${ts}] remove -> CosmosAsync.post(override) response:`, resp);
                    return { ok: true, removed: true, result: resp, uri: uriToRemove };
                }

                throw new Error(
                    'CosmosAsync não suporta DELETE diretamente nesta versão (nenhuma API compatível encontrada)'
                );
            } catch (e) {
                console.error(`[${ts}] remove -> falha ao remover via CosmosAsync.del:`, e);
                return { ok: false, removed: false, error: e && e.message ? e.message : String(e), uri: uriToRemove };
            }
        } catch (e) {
            console.error(`[${ts}] removeCurrentTrackFromPlaylistViaCosmos -> erro geral:`, e);
            return { ok: false, error: e && e.message ? e.message : String(e) };
        }
    }

    // solicita ao seu servidor (via GET) que REMOVA a faixa atual da playlist informada.
    // Endpoint esperado: /remove_from_playlist/:playlistId/:trackUri
    async function saveCurrentTrackRemovalToServer(playlistId) {
        try {
            if (!playlistId) throw new Error('playlistId obrigatório para saveCurrentTrackRemovalToServer');
            const uri = getCurrentTrackUri();
            if (!uri) throw new Error('Nenhuma faixa atual detectada');
            const endpoint = `${SERVER_BASE}/remove_from_playlist/${encodeURIComponent(playlistId)}/${encodeURIComponent(uri)}`;
            console.log('saveCurrentTrackRemovalToServer -> GET', endpoint);
            const r = await fetch(endpoint);
            let json = null;
            try {
                json = await r.json();
            } catch (e) {
                json = null;
            }
            console.log('saveCurrentTrackRemovalToServer -> response', { ok: r.ok, status: r.status, body: json });
            return { ok: r.ok, status: r.status, body: json };
        } catch (e) {
            console.error('saveCurrentTrackRemovalToServer erro:', e);
            return { ok: false, error: e.message };
        }
    }

    // CLIENT (dentro do teu arquivo de extensão onde já existe connectWebSocket / ws.onmessage)

    // --- helper: extrai id de spotify:track:id ou url ---
    function trackIdFromUriOrUrl(input) {
        if (!input) return null;
        const s = String(input).trim();
        if (/^spotify:track:([A-Za-z0-9]+)$/i.test(s)) return s.split(':').pop();
        const m = s.match(/track\/([A-Za-z0-9]+)/);
        if (m && m[1]) return m[1];
        if (/^[A-Za-z0-9]{10,}$/i.test(s)) return s;
        return null;
    }

    // --- checa se a faixa está nos "Saved Tracks" (Liked Songs) ---
    async function isTrackInLibrary(trackUriOrId) {
        try {
            const id = trackIdFromUriOrUrl(trackUriOrId || getCurrentTrackUri());
            if (!id) return false;
            const url = `https://api.spotify.com/v1/me/tracks/contains?ids=${encodeURIComponent(id)}`;
            // returns [true] or [false]
            const resp = await Spicetify.CosmosAsync.get(url);
            if (Array.isArray(resp) && resp.length > 0) return !!resp[0];
            return false;
        } catch (e) {
            console.warn('isTrackInLibrary falhou:', e);
            return false;
        }
    }

    // --- adiciona a faixa atual (ou trackUriOpt) à Liked Songs usando CosmosAsync PUT (fallbacks) ---
    async function addCurrentTrackToLibraryViaCosmos(trackUriOpt) {
        try {
            const id = trackIdFromUriOrUrl(trackUriOpt || getCurrentTrackUri());
            if (!id) throw new Error('track id não resolvível');

            const url = `https://api.spotify.com/v1/me/tracks?ids=${encodeURIComponent(id)}`;

            // 1) tentativa direta PUT
            if (Spicetify.CosmosAsync && typeof Spicetify.CosmosAsync.put === 'function') {
                const r = await Spicetify.CosmosAsync.put(url);
                return { ok: true, method: 'put', result: r };
            }

            // 2) tentativa request
            if (Spicetify.CosmosAsync && typeof Spicetify.CosmosAsync.request === 'function') {
                const r = await Spicetify.CosmosAsync.request('PUT', url);
                return { ok: true, method: 'request(PUT)', result: r };
            }

            // 3) fallback: post override (raríssimo)
            if (Spicetify.CosmosAsync && typeof Spicetify.CosmosAsync.post === 'function') {
                const r = await Spicetify.CosmosAsync.post(url, null, { headers: { 'X-HTTP-Method-Override': 'PUT' } });
                return { ok: true, method: 'post(override)', result: r };
            }

            throw new Error('CosmosAsync não expõe método PUT nesta versão');
        } catch (e) {
            console.error('addCurrentTrackToLibraryViaCosmos erro:', e);
            return { ok: false, error: e.message || String(e) };
        }
    }

    // --- remove a faixa atual (ou trackUriOpt) da Liked Songs via DELETE (fallbacks) ---
    async function removeCurrentTrackFromLibraryViaCosmos(trackUriOpt) {
        try {
            const id = trackIdFromUriOrUrl(trackUriOpt || getCurrentTrackUri());
            if (!id) throw new Error('track id não resolvível');

            const url = `https://api.spotify.com/v1/me/tracks?ids=${encodeURIComponent(id)}`;

            if (Spicetify.CosmosAsync && typeof Spicetify.CosmosAsync.del === 'function') {
                const r = await Spicetify.CosmosAsync.del(url);
                return { ok: true, method: 'del', result: r };
            }

            if (Spicetify.CosmosAsync && typeof Spicetify.CosmosAsync.delete === 'function') {
                const r = await Spicetify.CosmosAsync.delete(url);
                return { ok: true, method: 'delete', result: r };
            }

            if (Spicetify.CosmosAsync && typeof Spicetify.CosmosAsync.request === 'function') {
                const r = await Spicetify.CosmosAsync.request('DELETE', url);
                return { ok: true, method: 'request(DELETE)', result: r };
            }

            // fallback: post override
            if (Spicetify.CosmosAsync && typeof Spicetify.CosmosAsync.post === 'function') {
                const r = await Spicetify.CosmosAsync.post(url, null, {
                    headers: { 'X-HTTP-Method-Override': 'DELETE' }
                });
                return { ok: true, method: 'post(override)', result: r };
            }

            throw new Error('CosmosAsync não expõe método DELETE nesta versão');
        } catch (e) {
            console.error('removeCurrentTrackFromLibraryViaCosmos erro:', e);
            return { ok: false, error: e.message || String(e) };
        }
    }

    // --- Navega para Liked Songs (/collection/tracks) de forma SPA-friendly ---
    function openLikedSongsPage() {
        try {
            if (
                Spicetify &&
                Spicetify.Platform &&
                Spicetify.Platform.History &&
                typeof Spicetify.Platform.History.push === 'function'
            ) {
                Spicetify.Platform.History.push('/collection/tracks');
                return true;
            }
            if (window.history && typeof window.history.pushState === 'function') {
                window.history.pushState({}, '', '/collection/tracks');
                window.dispatchEvent(new PopStateEvent('popstate'));
                return true;
            }
            location.href = '/collection/tracks';
            return true;
        } catch (e) {
            console.warn('openLikedSongsPage falhou:', e);
            return false;
        }
    }

    // -- (re-aproveita ou copie se não existir) função para buscar todas as liked tracks via CosmosAsync (paginação)
    async function fetchAllLikedTracksViaCosmos(limit = 50) {
        try {
            const result = [];
            let offset = 0;
            while (true) {
                const url = `https://api.spotify.com/v1/me/tracks?limit=${limit}&offset=${offset}`;
                let page;
                try {
                    page = await Spicetify.CosmosAsync.get(url);
                } catch (e) {
                    console.warn('fetchAllLikedTracksViaCosmos -> CosmosAsync.get falhou:', e);
                    break;
                }
                if (!page || !Array.isArray(page.items) || page.items.length === 0) break;

                for (const it of page.items) {
                    try {
                        const tr = it.track || it;
                        if (!tr) continue;
                        const id = tr.id || (tr.uri && tr.uri.split(':').pop());
                        const artists =
                            Array.isArray(tr.artists) && tr.artists.length > 0
                                ? tr.artists.map(a => a.name).join(', ')
                                : tr.artist || null;
                        const albumImg =
                            tr.album && Array.isArray(tr.album.images) && tr.album.images[0] && tr.album.images[0].url
                                ? tr.album.images[0].url
                                : null;
                        result.push({
                            name: tr.name || null,
                            artist: artists,
                            uri: tr.uri || (id ? `spotify:track:${id}` : null),
                            id: id || null,
                            album: albumImg ? makeProxyUrl(albumImg) || albumImg : null
                        });
                    } catch (e) {
                        /* ignore item */
                    }
                }

                if (!page.next) break;
                offset += limit;
                if (offset > 10000) break; // proteção
            }
            return result;
        } catch (e) {
            console.error('fetchAllLikedTracksViaCosmos erro geral:', e);
            return [];
        }
    }

    // 1) navega SPA para a página Liked Songs (/collection/tracks)
    function navigateToLikedSongs() {
        try {
            if (
                Spicetify &&
                Spicetify.Platform &&
                Spicetify.Platform.History &&
                typeof Spicetify.Platform.History.push === 'function'
            ) {
                Spicetify.Platform.History.push('/collection/tracks');
                console.log('navigateToLikedSongs: usado Spicetify.Platform.History.push');
                return true;
            }
        } catch (e) {
            /* ignore */
        }

        try {
            if (window.history && typeof window.history.pushState === 'function') {
                window.history.pushState({}, '', '/collection/tracks');
                window.dispatchEvent(new PopStateEvent('popstate'));
                console.log('navigateToLikedSongs: usado history.pushState + popstate');
                return true;
            }
        } catch (e) {
            /* ignore */
        }

        try {
            location.href = '/collection/tracks';
            console.log('navigateToLikedSongs: usado location.href');
            return true;
        } catch (e) {
            console.warn('navigateToLikedSongs falhou:', e);
            return false;
        }
    }

    // 2) tenta tocar a Liked Songs via Player API (uri-based). Usa vários URIs conhecidos como fallback.
    async function playLikedSongs_viaPlayerAPI() {
        try {
            // URIs que podem representar liked songs / collection
            const candidateUris = [
                'spotify:collection:tracks', // funciona em alguns clientes (Android/desktop)
                'spotify:user:me:collection', // tentativa genérica (alguns clientes aceitam spotify:user:<user>:collection)
                'spotify:user:collection', // fallback
                'spotify:your:tracks' // tentativas variadas; incluídas por compatibilidade
            ];

            // Preferir Spicetify.Platform.PlayerAPI.play (mais moderno)
            if (
                Spicetify &&
                Spicetify.Platform &&
                Spicetify.Platform.PlayerAPI &&
                typeof Spicetify.Platform.PlayerAPI.play === 'function'
            ) {
                for (const uri of candidateUris) {
                    try {
                        await Spicetify.Platform.PlayerAPI.play({ uri }, {}, {});
                        console.log('playLikedSongs_viaPlayerAPI: play via Platform.PlayerAPI.play com uri=', uri);
                        return { ok: true, method: 'Platform.PlayerAPI.play', uri };
                    } catch (e) {
                        // tenta próximo uri
                    }
                }
            }

            // Fallback: Spicetify.Player.playUri (algumas builds)
            if (Spicetify && Spicetify.Player && typeof Spicetify.Player.playUri === 'function') {
                for (const uri of candidateUris) {
                    try {
                        const maybePromise = Spicetify.Player.playUri(uri);
                        if (maybePromise && typeof maybePromise.then === 'function') {
                            await maybePromise;
                        }
                        console.log('playLikedSongs_viaPlayerAPI: play via Spicetify.Player.playUri com uri=', uri);
                        return { ok: true, method: 'Player.playUri', uri };
                    } catch (e) {
                        // tenta próximo
                    }
                }
            }

            // Fallback: abrir collection/tracks e tentar clicar no botão Play da UI
            const playBtnSelectors = [
                '[data-testid="play-button"]',
                'button[aria-label*="Play"]',
                'button[aria-label*="Tocar"]',
                '.spoticon-play-16'
            ];

            // Se estiver na página Liked Songs, procurar o botão play e clicar
            for (const sel of playBtnSelectors) {
                try {
                    const el = document.querySelector(sel);
                    if (el && typeof el.click === 'function') {
                        el.click();
                        console.log('playLikedSongs_viaPlayerAPI: clicked UI play button selector=', sel);
                        return { ok: true, method: 'UI.click', selector: sel };
                    }
                } catch (e) {
                    /* ignore */
                }
            }

            // última tentativa: abrir a URL com :play suffix — alguns clientes interpretam spotify:collection:tracks:play
            try {
                const playUriTry = 'spotify:collection:tracks:play';
                if (
                    Spicetify &&
                    Spicetify.Platform &&
                    Spicetify.Platform.History &&
                    typeof Spicetify.Platform.History.push === 'function'
                ) {
                    // push isn't necessarily supporting uri scheme; try PlayerAPI.play above already; keep as experiment
                    await Spicetify.Platform.PlayerAPI.play({ uri: playUriTry }, {}, {});
                    return { ok: true, method: 'Platform.PlayerAPI.play(:play)', uri: playUriTry };
                }
            } catch (e) {
                /* ignore */
            }

            return { ok: false, error: 'Não foi possível iniciar Liked Songs via PlayerAPI / UI' };
        } catch (e) {
            return { ok: false, error: e && e.message ? e.message : String(e) };
        }
    }

    // 3) rotina completa: navega para liked songs e tenta tocar (com retries leves)
    async function openAndPlayLikedSongs() {
        try {
            // 1) navega para a página de Liked Songs (SPA-friendly)
            navigateToLikedSongs();

            // 2) aguarda curto delay para o DOM carregar / player inicializar
            await new Promise(r => setTimeout(r, 300)); // 300ms

            // 3) tenta acionar PlayerAPI/play com fallbacks
            const playRes = await playLikedSongs_viaPlayerAPI();
            return playRes;
        } catch (e) {
            return { ok: false, error: e && e.message ? e.message : String(e) };
        }
    }

    // ---------------- WebSocket / reconnect logic ----------------
    // variáveis de escopo (declare onde fizer sentido no arquivo)
    let ws = null;
    let reconnectTimer = null;
    let reconnectAttempts = 0;
    let keepaliveTimer = null;
    let lastPongAt = null;
    let initialConnectInterval = null;
    let hasEverConnected = false; // controla se já conectou pelo menos 1 vez

    const RECONNECT_BASE_MS = 1000;
    const RECONNECT_MAX_MS = 30000;
    const PONG_TIMEOUT_MS = 60000;
    const PING_INTERVAL_MS = 20000;

    function _clearReconnectTimer() {
        if (reconnectTimer) {
            clearTimeout(reconnectTimer);
            reconnectTimer = null;
        }
    }

    function _scheduleReconnect() {
        // após a primeira conexão, usamos exponential backoff/jitter
        if (!hasEverConnected) {
            // se ainda não conectou nunca, deixamos o loop inicial cuidar (1s)
            // fallback: schedule in 1s
            _clearReconnectTimer();
            reconnectTimer = setTimeout(() => {
                reconnectTimer = null;
                connectWebSocket();
            }, RECONNECT_BASE_MS);
            return;
        }

        _clearReconnectTimer();
        reconnectAttempts = Math.min(1000, reconnectAttempts + 1);
        const backoff = Math.min(RECONNECT_MAX_MS, RECONNECT_BASE_MS * Math.pow(1.6, reconnectAttempts));
        const jitter = Math.floor(Math.random() * Math.min(1000, Math.round(backoff * 0.2)));
        const delay = Math.max(RECONNECT_BASE_MS, Math.floor(backoff + jitter));
        console.log(`WebSocket: reconectar em ${delay}ms (tentativa ${reconnectAttempts})`);
        reconnectTimer = setTimeout(() => {
            reconnectTimer = null;
            connectWebSocket();
        }, delay);
    }

    function _startKeepalive() {
        _stopKeepalive();
        lastPongAt = Date.now();
        keepaliveTimer = setInterval(() => {
            try {
                if (!ws || ws.readyState !== WebSocket.OPEN) return;
                if (Date.now() - lastPongAt > PONG_TIMEOUT_MS) {
                    console.warn('WebSocket: pong timeout — forçando reconnect.');
                    try {
                        ws.close();
                    } catch (e) {}
                    return;
                }
                ws.send(JSON.stringify({ event: 'ping', ts: Date.now() }));
            } catch (e) {
                console.warn('Keepalive send error:', e);
            }
        }, PING_INTERVAL_MS);
    }

    function _stopKeepalive() {
        if (keepaliveTimer) {
            clearInterval(keepaliveTimer);
            keepaliveTimer = null;
        }
        lastPongAt = null;
    }

    function startInitialConnectLoop() {
        // tenta conectar a cada 1s até conectar com sucesso uma vez.
        if (initialConnectInterval || hasEverConnected) return;
        // tenta imediatamente e depois a cada 1s
        connectWebSocket();
        initialConnectInterval = setInterval(() => {
            // se já conectou, limpa o intervalo
            if (hasEverConnected) {
                clearInterval(initialConnectInterval);
                initialConnectInterval = null;
                return;
            }
            // evita criar conexões duplicadas se já CONNECTING/OPEN
            if (!ws || ws.readyState === WebSocket.CLOSED) {
                connectWebSocket();
            }
        }, 1000);
    }

    function stopInitialConnectLoop() {
        if (initialConnectInterval) {
            clearInterval(initialConnectInterval);
            initialConnectInterval = null;
        }
    }

    function connectWebSocket() {
        try {
            // evita múltiplas conexões simultâneas
            if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) {
                // já conectando/aberto
                return;
            }

            // cleanup de conexão anterior
            try {
                if (ws) {
                    ws.onopen = ws.onmessage = ws.onclose = ws.onerror = null;
                    try {
                        ws.close();
                    } catch (e) {}
                    ws = null;
                }
            } catch (e) {
                /* ignore */
            }

            // cria nova conexão
            ws = new WebSocket('ws://127.0.0.1:29713');
            ws.binaryType = 'arraybuffer';

            ws.onopen = async () => {
                // primeira vez que abre: marca hasEverConnected e pára o loop 1s
                reconnectAttempts = 0;
                _clearReconnectTimer();
                console.log('Conectado ao servidor Node.js (ws://127.0.0.1:29713)');

                if (!hasEverConnected) {
                    hasEverConnected = true;
                    stopInitialConnectLoop();
                    // reset attempts para backoff future starts
                    reconnectAttempts = 0;
                }

                // start keepalive / ping/pong
                lastPongAt = Date.now();
                _startKeepalive();

                // envia estado inicial
                try {
                    const isPlaying = getIsPlaying && typeof getIsPlaying === 'function' ? getIsPlaying() : null;
                    if (Spicetify.Player.data && Spicetify.Player.data.item) {
                        const rawCover =
                            typeof getCoverForItem === 'function'
                                ? await getCoverForItem(Spicetify.Player.data.item)
                                : null;
                        const proxiedCover = typeof makeProxyUrl === 'function' ? makeProxyUrl(rawCover) : rawCover;

                        const timing =
                            typeof getTimingInfoAsync === 'function'
                                ? await getTimingInfoAsync()
                                : { progress_ms: null, duration_ms: null };
                        const progressMs = timing.progress_ms;
                        const durationMs = timing.duration_ms;
                        const remainingMs =
                            progressMs !== null && durationMs !== null ? Math.max(0, durationMs - progressMs) : null;

                        ws.send(
                            JSON.stringify({
                                event: 'initial_state',
                                track: Spicetify.Player.data.item.name,
                                artist:
                                    Spicetify.Player.data.item.artists && Spicetify.Player.data.item.artists[0]
                                        ? Spicetify.Player.data.item.artists[0].name
                                        : 'Desconhecido',
                                isPlaying: isPlaying,
                                cover_art_url: proxiedCover,
                                progress_ms: progressMs !== null ? progressMs : undefined,
                                duration_ms: durationMs !== null ? durationMs : undefined,
                                time_remaining_ms: remainingMs !== null ? remainingMs : undefined
                            })
                        );
                    }
                } catch (e) {
                    console.warn('Erro ao enviar initial_state:', e);
                }

                // envia playlists iniciais caso função exista
                (async () => {
                    if (typeof collectPlaylistsWithCovers === 'function') {
                        try {
                            const pls = await collectPlaylistsWithCovers();
                            try {
                                ws.send(JSON.stringify({ event: 'playlists_update', playlists: pls }));
                                console.log(
                                    'Enviei playlists iniciais ao servidor (count=' + (pls ? pls.length : 0) + ')'
                                );
                            } catch (e) {
                                console.warn('Falha ao enviar playlists_update via WS:', e);
                            }
                            try {
                                ws.send(JSON.stringify({ event: 'save_playlists', playlists: pls }));
                                console.log('Solicitei salvar playlists iniciais em playlists.json no servidor');
                            } catch (e) {
                                console.warn('Falha ao solicitar salvar playlists iniciais:', e);
                            }
                        } catch (e) {
                            console.error('Erro ao coletar playlists iniciais:', e);
                        }
                    }
                })();

                // start ticks after open
                try {
                    if (typeof startTicking === 'function') startTicking();
                } catch (e) {
                    console.warn('startTicking erro:', e);
                }
            };

            ws.onmessage = event => {
                try {
                    let raw = event.data;
                    if (raw instanceof ArrayBuffer) {
                        try {
                            raw = new TextDecoder().decode(raw);
                        } catch (e) {
                            raw = null;
                        }
                    }
                    if (!raw) return;

                    // quick ping/pong handling
                    try {
                        const maybeSimple = typeof raw === 'string' ? raw.trim() : null;
                        if (maybeSimple === 'pong') {
                            lastPongAt = Date.now();
                            return;
                        }
                    } catch (e) {}

                    let command;
                    try {
                        command = JSON.parse(raw);
                    } catch (e) {
                        console.warn('ws.onmessage: JSON.parse falhou, ignorando mensagem não-JSON:', raw);
                        return;
                    }

                    if (command && (command.event === 'pong' || command.type === 'pong')) {
                        lastPongAt = Date.now();
                        return;
                    }

                    // Comando: apenas abrir a página da playlist (sem tocar)
                    if (command && command.action === 'navigate_to_playlist' && command.playlistId) {
                        (async () => {
                            const playlistId = String(command.playlistId);
                            const ts = new Date().toISOString();
                            let opened = false;
                            try {
                                // 1) SPA-friendly via Spicetify.Platform.History.push
                                try {
                                    if (
                                        typeof Spicetify !== 'undefined' &&
                                        Spicetify.Platform &&
                                        Spicetify.Platform.History &&
                                        typeof Spicetify.Platform.History.push === 'function'
                                    ) {
                                        Spicetify.Platform.History.push(`/playlist/${playlistId}`);
                                        opened = true;
                                        console.log(
                                            `[${ts}] navigate_to_playlist -> via Spicetify.Platform.History.push -> ${playlistId}`
                                        );
                                    }
                                } catch (e) {
                                    /* ignore */
                                }

                                // 2) fallback pushState
                                if (!opened) {
                                    try {
                                        if (window.history && typeof window.history.pushState === 'function') {
                                            window.history.pushState({}, '', `/playlist/${playlistId}`);
                                            window.dispatchEvent(new PopStateEvent('popstate'));
                                            opened = true;
                                            console.log(
                                                `[${ts}] navigate_to_playlist -> via history.pushState -> ${playlistId}`
                                            );
                                        }
                                    } catch (e) {
                                        /* ignore */
                                    }
                                }

                                // 3) fallback hard navigation
                                if (!opened) {
                                    try {
                                        location.href = `/playlist/${playlistId}`;
                                        opened = true;
                                        console.log(
                                            `[${ts}] navigate_to_playlist -> via location.href -> ${playlistId}`
                                        );
                                    } catch (e) {
                                        console.warn(`[${ts}] navigate_to_playlist -> falha ao usar location.href`, e);
                                        opened = false;
                                    }
                                }

                                // resposta ao servidor
                                try {
                                    ws.send(
                                        JSON.stringify({
                                            event: 'navigate_to_playlist_response',
                                            playlistId,
                                            opened: !!opened,
                                            timestamp: ts
                                        })
                                    );
                                } catch (e) {
                                    console.warn(`[${ts}] Falha ao enviar navigate_to_playlist_response:`, e);
                                }
                            } catch (e) {
                                console.error('navigate_to_playlist handler falhou:', e);
                                try {
                                    ws.send(
                                        JSON.stringify({
                                            event: 'navigate_to_playlist_response',
                                            playlistId,
                                            opened: false,
                                            error: e && e.message ? e.message : String(e),
                                            timestamp: ts
                                        })
                                    );
                                } catch (e2) {}
                            }
                        })();
                        return;
                    }

                    // >>>>> ADIÇÃO 2: handlers para adicionar à playlist via comando WS <<<<<
                    // comando vindo do servidor para o cliente executar add localmente via CosmosAsync
                    if (command.action === 'add_to_playlist' && command.playlistId) {
                        (async () => {
                            try {
                                const res = await addCurrentTrackToPlaylistViaCosmos(command.playlistId);
                                ws.send(
                                    JSON.stringify({
                                        event: 'add_to_playlist_response',
                                        playlistId: command.playlistId,
                                        ok: true,
                                        result: res
                                    })
                                );
                            } catch (e) {
                                ws.send(
                                    JSON.stringify({
                                        event: 'add_to_playlist_response',
                                        playlistId: command.playlistId,
                                        ok: false,
                                        error: e && e.message ? e.message : String(e)
                                    })
                                );
                            }
                        })();
                        return;
                    }

                    // comando vindo do servidor para o servidor HTTP fazer a adição (o cliente só encaminha)
                    if (command.action === 'save_current_to_server' && command.playlistId) {
                        (async () => {
                            try {
                                const res = await saveCurrentTrackToServer(command.playlistId);
                                ws.send(
                                    JSON.stringify({
                                        event: 'save_current_to_server_response',
                                        playlistId: command.playlistId,
                                        ok: !!res.ok,
                                        status: res.status,
                                        body: res.body || res.error
                                    })
                                );
                            } catch (e) {
                                ws.send(
                                    JSON.stringify({
                                        event: 'save_current_to_server_response',
                                        playlistId: command.playlistId,
                                        ok: false,
                                        error: e && e.message ? e.message : String(e)
                                    })
                                );
                            }
                        })();
                        return;
                    }

                    // === NOVO: comando open_and_play -> abre a página da playlist e em seguida tenta tocar ===
                    if (command.action === 'open_and_play' && command.playlistId) {
                        (async () => {
                            const playlistId = command.playlistId;
                            let navigated = false;
                            let played = false;
                            let playError = null;

                            try {
                                // 1) abrir a playlist (SPA-friendly)
                                try {
                                    if (
                                        Spicetify &&
                                        Spicetify.Platform &&
                                        Spicetify.Platform.History &&
                                        typeof Spicetify.Platform.History.push === 'function'
                                    ) {
                                        Spicetify.Platform.History.push(`/playlist/${playlistId}`);
                                        navigated = true;
                                        console.log(
                                            'open_and_play: navegado via Spicetify.Platform.History.push ->',
                                            playlistId
                                        );
                                    }
                                } catch (e) {
                                    /* ignore */
                                }

                                if (!navigated) {
                                    try {
                                        if (window.history && typeof window.history.pushState === 'function') {
                                            window.history.pushState({}, '', `/playlist/${playlistId}`);
                                            window.dispatchEvent(new PopStateEvent('popstate'));
                                            navigated = true;
                                            console.log('open_and_play: navegado via history.pushState ->', playlistId);
                                        }
                                    } catch (e) {
                                        /* ignore */
                                    }
                                }

                                if (!navigated) {
                                    try {
                                        location.href = `/playlist/${playlistId}`;
                                        navigated = true;
                                        console.log('open_and_play: navegado via location.href ->', playlistId);
                                    } catch (e) {
                                        console.error('open_and_play: falha ao navegar via location.href', e);
                                        navigated = false;
                                    }
                                }

                                // 2) tentar tocar a playlist (após abrir)
                                try {
                                    const playlistUri = `spotify:playlist:${playlistId}`;

                                    // preferir PlayerAPI.play (mais confiável em builds recentes)
                                    if (
                                        Spicetify.Platform &&
                                        Spicetify.Platform.PlayerAPI &&
                                        typeof Spicetify.Platform.PlayerAPI.play === 'function'
                                    ) {
                                        await Spicetify.Platform.PlayerAPI.play({ uri: playlistUri }, {}, {});
                                        played = true;
                                        console.log('open_and_play: usou Platform.PlayerAPI.play ->', playlistUri);
                                    } else if (Spicetify.Player && typeof Spicetify.Player.playUri === 'function') {
                                        // fallback para Player.playUri
                                        try {
                                            Spicetify.Player.playUri(playlistUri);
                                            played = true;
                                            console.log('open_and_play: usou Player.playUri ->', playlistUri);
                                        } catch (e) {
                                            // algumas versões retornam promise
                                            try {
                                                await Spicetify.Player.playUri(playlistUri);
                                                played = true;
                                                console.log(
                                                    'open_and_play: usou Player.playUri (await) ->',
                                                    playlistUri
                                                );
                                            } catch (errPlay) {
                                                playError = errPlay;
                                            }
                                        }
                                    } else {
                                        // não há API conhecida para play direto — tentar disparar clique no botão Play da UI como último recurso
                                        try {
                                            // procura botão play na página da playlist
                                            const playBtn = document.querySelector(
                                                '[data-testid="play-button"], button[aria-label*="Play"], button[aria-label*="Tocar"]'
                                            );
                                            if (playBtn && typeof playBtn.click === 'function') {
                                                playBtn.click();
                                                played = true;
                                                console.log('open_and_play: tentou clicar no botão Play da UI');
                                            }
                                        } catch (e) {
                                            playError = e;
                                        }
                                    }
                                } catch (e) {
                                    playError = e;
                                    console.warn('open_and_play: erro ao tentar tocar playlist ->', e);
                                }

                                // 3) envia resposta ao servidor com resultado combinado
                                try {
                                    ws.send(
                                        JSON.stringify({
                                            event: 'open_and_play_response',
                                            playlistId: playlistId,
                                            opened: !!navigated,
                                            played: !!played,
                                            play_error: playError ? playError.message || String(playError) : undefined
                                        })
                                    );
                                } catch (e) {
                                    /* ignore */
                                }
                            } catch (e) {
                                console.error('open_and_play handler falhou:', e);
                                try {
                                    ws.send(
                                        JSON.stringify({
                                            event: 'open_and_play_response',
                                            playlistId: playlistId,
                                            opened: !!navigated,
                                            played: !!played,
                                            error: e && e.message ? e.message : String(e)
                                        })
                                    );
                                } catch (e2) {
                                    /* ignore */
                                }
                            }
                        })();
                        return;
                    }

                    // comando vindo do servidor para o servidor HTTP fazer a remoção (o cliente só encaminha)
                    if (command.action === 'remove_current_from_server' && command.playlistId) {
                        (async () => {
                            const ts = new Date().toISOString();
                            console.log(
                                `[${ts}] Received remove_current_from_server -> playlistId=${command.playlistId}`
                            );
                            try {
                                const res = await saveCurrentTrackRemovalToServer(command.playlistId);
                                console.log(`[${ts}] remove_current_from_server -> server responded:`, res);
                                ws.send(
                                    JSON.stringify({
                                        event: 'remove_current_from_server_response',
                                        playlistId: command.playlistId,
                                        ok: !!res.ok,
                                        status: res.status,
                                        body: res.body || res.error
                                    })
                                );
                            } catch (e) {
                                console.error(`[${ts}] remove_current_from_server handler error:`, e);
                                ws.send(
                                    JSON.stringify({
                                        event: 'remove_current_from_server_response',
                                        playlistId: command.playlistId,
                                        ok: false,
                                        error: e && e.message ? e.message : String(e)
                                    })
                                );
                            }
                        })();
                        return;
                    }

                    // comando vindo do servidor para o cliente executar remoção localmente via CosmosAsync
                    if (command.action === 'remove_from_playlist' && command.playlistId) {
                        (async () => {
                            const ts = new Date().toISOString();
                            console.log(
                                `[${ts}] Received remove_from_playlist -> playlistId=${command.playlistId} trackUri=${command.trackUri}`
                            );
                            const playlistId = command.playlistId;
                            const requestedUri = command.trackUri || null; // optional
                            let navigated = false;
                            let removed = false;
                            let removeResult = null;

                            try {
                                // 1) tenta remover (local) usando helper
                                try {
                                    removeResult = await removeCurrentTrackFromPlaylistViaCosmos(
                                        playlistId,
                                        requestedUri
                                    );
                                    console.log(`[${ts}] remove_from_playlist -> removeResult:`, removeResult);
                                    removed = !!(removeResult && removeResult.ok && removeResult.removed);
                                } catch (e) {
                                    console.error(`[${ts}] remove_from_playlist -> helper threw:`, e);
                                    removeResult = { ok: false, error: e && e.message ? e.message : String(e) };
                                }

                                // 2) navega para a playlist (SPA-friendly), assim como save_to_playlist faz
                                try {
                                    if (
                                        Spicetify &&
                                        Spicetify.Platform &&
                                        Spicetify.Platform.History &&
                                        typeof Spicetify.Platform.History.push === 'function'
                                    ) {
                                        Spicetify.Platform.History.push(`/playlist/${playlistId}`);
                                        navigated = true;
                                        console.log(
                                            `[${ts}] remove_from_playlist -> navigated via Spicetify.Platform.History.push`
                                        );
                                    }
                                } catch (e) {
                                    /* ignore */
                                }

                                if (!navigated) {
                                    try {
                                        if (window.history && typeof window.history.pushState === 'function') {
                                            window.history.pushState({}, '', `/playlist/${playlistId}`);
                                            window.dispatchEvent(new PopStateEvent('popstate'));
                                            navigated = true;
                                            console.log(
                                                `[${ts}] remove_from_playlist -> navigated via history.pushState`
                                            );
                                        }
                                    } catch (e) {
                                        /* ignore */
                                    }
                                }

                                if (!navigated) {
                                    try {
                                        location.href = `/playlist/${playlistId}`;
                                        navigated = true;
                                        console.log(`[${ts}] remove_from_playlist -> navigated via location.href`);
                                    } catch (e) {
                                        navigated = false;
                                        console.error(
                                            `[${ts}] remove_from_playlist: falha ao navegar via location.href`,
                                            e
                                        );
                                    }
                                }

                                // 3) envia resposta combinada (com debug)
                                try {
                                    ws.send(
                                        JSON.stringify({
                                            event: 'open_and_remove_response',
                                            playlistId: playlistId,
                                            opened: !!navigated,
                                            removed: !!removed,
                                            removeResult: removeResult,
                                            debug: {
                                                receivedTrackUri: requestedUri,
                                                timestamp: ts
                                            }
                                        })
                                    );
                                    console.log(
                                        `[${ts}] open_and_remove_response sent -> opened=${navigated} removed=${removed}`
                                    );
                                } catch (e) {
                                    console.warn(`[${ts}] Failed to send open_and_remove_response:`, e);
                                }
                            } catch (e) {
                                console.error(`[${ts}] remove_from_playlist handler falhou:`, e);
                                try {
                                    ws.send(
                                        JSON.stringify({
                                            event: 'open_and_remove_response',
                                            playlistId: playlistId,
                                            opened: !!navigated,
                                            removed: !!removed,
                                            removeResult: removeResult,
                                            error: e && e.message ? e.message : String(e),
                                            debug: { receivedTrackUri: requestedUri, timestamp: ts }
                                        })
                                    );
                                } catch (e2) {
                                    /* ignore */
                                }
                            }
                        })();
                        return;
                    }

                    // === NOVO: comando para abrir a página da playlist E salvar a faixa atual nela ===
                    if (command.action === 'open_playlist' && command.playlistId) {
                        (async () => {
                            const playlistId = command.playlistId;
                            let addResult = null;
                            let navigated = false;

                            try {
                                // 1) tenta adicionar a faixa atual primeiro (mais confiável caso a navegação reinicie rota)
                                try {
                                    addResult = await addCurrentTrackToPlaylistViaCosmos(playlistId);
                                    // marca sucesso se não lançou erro
                                    addResult = { ok: true, result: addResult };
                                    console.log('addCurrentTrackToPlaylistViaCosmos (open_playlist) ->', addResult);
                                } catch (e) {
                                    addResult = { ok: false, error: e && e.message ? e.message : String(e) };
                                    console.warn('Falha ao adicionar faixa antes de abrir playlist:', addResult);
                                }

                                // 2) tenta navegar para a playlist (SPA friendly)
                                try {
                                    if (
                                        Spicetify &&
                                        Spicetify.Platform &&
                                        Spicetify.Platform.History &&
                                        typeof Spicetify.Platform.History.push === 'function'
                                    ) {
                                        Spicetify.Platform.History.push(`/playlist/${playlistId}`);
                                        navigated = true;
                                        console.log(
                                            'Navegando para playlist via Spicetify.Platform.History.push ->',
                                            playlistId
                                        );
                                    }
                                } catch (e) {
                                    /* ignore */
                                }

                                if (!navigated) {
                                    try {
                                        if (window.history && typeof window.history.pushState === 'function') {
                                            window.history.pushState({}, '', `/playlist/${playlistId}`);
                                            window.dispatchEvent(new PopStateEvent('popstate'));
                                            navigated = true;
                                            console.log('Navegando para playlist via history.pushState ->', playlistId);
                                        }
                                    } catch (e) {
                                        /* ignore */
                                    }
                                }

                                if (!navigated) {
                                    try {
                                        location.href = `/playlist/${playlistId}`;
                                        navigated = true;
                                        console.log('Navegando para playlist via location.href ->', playlistId);
                                    } catch (e) {
                                        console.error('Erro ao navegar via location.href:', e);
                                        navigated = false;
                                    }
                                }

                                // 3) envia resposta combinada ao servidor
                                try {
                                    ws.send(
                                        JSON.stringify({
                                            event: 'open_and_add_response',
                                            playlistId: playlistId,
                                            opened: !!navigated,
                                            add_ok: !!(addResult && addResult.ok),
                                            add_result: addResult
                                        })
                                    );
                                } catch (e) {
                                    /* ignore send error */
                                }
                            } catch (e) {
                                console.error('Erro no handler open_playlist (open+add):', e);
                                try {
                                    ws.send(
                                        JSON.stringify({
                                            event: 'open_and_add_response',
                                            playlistId: playlistId,
                                            opened: !!navigated,
                                            add_ok: !!(addResult && addResult.ok),
                                            add_result: addResult,
                                            error: e && e.message ? e.message : String(e)
                                        })
                                    );
                                } catch (e2) {
                                    /* ignore */
                                }
                            }
                        })();
                        return;
                    }
                    // === FIM novo handler open_playlist ===

                    // dentro de ws.onmessage handler (adicionar após os outros handlers)
                    if (command.action === 'like_current_track') {
                        (async () => {
                            const playlistId = command.playlistId || null; // não usado aqui, mantido por compatibilidade
                            const requestedUri = command.trackUri || null;
                            const ts = new Date().toISOString();
                            console.log(`[${ts}] Received like_current_track (uri=${requestedUri})`);

                            try {
                                // 1) checar se já está likeado
                                const already = await isTrackInLibrary(requestedUri);
                                if (already) {
                                    // ainda assim, vamos abrir a tela de Liked Songs e responder
                                    const navigated = openLikedSongsPage();
                                    ws.send(
                                        JSON.stringify({ event: 'like_response', ok: true, already: true, navigated })
                                    );
                                    return;
                                }

                                // 2) adicionar via CosmosAsync
                                const addRes = await addCurrentTrackToLibraryViaCosmos(requestedUri);
                                // 3) abrir Liked Songs
                                const navigated = openLikedSongsPage();

                                ws.send(
                                    JSON.stringify({
                                        event: 'like_response',
                                        ok: !!addRes.ok,
                                        method: addRes.method,
                                        result: addRes.result || addRes.error,
                                        navigated,
                                        timestamp: ts
                                    })
                                );
                            } catch (e) {
                                console.error('handler like_current_track erro:', e);
                                ws.send(
                                    JSON.stringify({
                                        event: 'like_response',
                                        ok: false,
                                        error: e && e.message ? e.message : String(e)
                                    })
                                );
                            }
                        })();
                        return;
                    }

                    if (command.action === 'dislike_current_track') {
                        (async () => {
                            const requestedUri = command.trackUri || null;
                            const ts = new Date().toISOString();
                            console.log(`[${ts}] Received dislike_current_track (uri=${requestedUri})`);

                            try {
                                // 1) checar se está likeado
                                const already = await isTrackInLibrary(requestedUri);
                                if (!already) {
                                    const navigated = openLikedSongsPage();
                                    ws.send(
                                        JSON.stringify({
                                            event: 'dislike_response',
                                            ok: true,
                                            already: false,
                                            navigated
                                        })
                                    );
                                    return;
                                }

                                // 2) remover via CosmosAsync
                                const remRes = await removeCurrentTrackFromLibraryViaCosmos(requestedUri);
                                // 3) abrir Liked Songs
                                const navigated = openLikedSongsPage();

                                ws.send(
                                    JSON.stringify({
                                        event: 'dislike_response',
                                        ok: !!remRes.ok,
                                        method: remRes.method,
                                        result: remRes.result || remRes.error,
                                        navigated,
                                        timestamp: ts
                                    })
                                );
                            } catch (e) {
                                console.error('handler dislike_current_track erro:', e);
                                ws.send(
                                    JSON.stringify({
                                        event: 'dislike_response',
                                        ok: false,
                                        error: e && e.message ? e.message : String(e)
                                    })
                                );
                            }
                        })();
                        return;
                    }

                    if (command && command.action === 'request_liked_songs') {
                        (async () => {
                            const reqId = command.requestId || null;
                            try {
                                const liked = await fetchAllLikedTracksViaCosmos();
                                // envia via WS para o servidor (event: 'liked_songs')
                                try {
                                    ws.send(JSON.stringify({ event: 'liked_songs', liked: liked, requestId: reqId }));
                                } catch (e) {
                                    console.error('Erro ao enviar liked_songs via WS:', e);
                                }
                            } catch (e) {
                                console.error('Erro no handler request_liked_songs:', e);
                                try {
                                    ws.send(
                                        JSON.stringify({
                                            event: 'liked_songs',
                                            liked: [],
                                            error: e && e.message ? e.message : String(e),
                                            requestId: reqId
                                        })
                                    );
                                } catch (e2) {}
                            }
                        })();
                        return;
                    }

                    if (command && command.action === 'play_liked') {
                        (async () => {
                            const requestId = command.requestId || null;
                            const ts = new Date().toISOString();
                            console.log(`[${ts}] Received play_liked (requestId=${requestId})`);

                            try {
                                const res = await openAndPlayLikedSongs();

                                // envia resposta via WS para o servidor com resultado
                                try {
                                    ws.send(
                                        JSON.stringify({
                                            event: 'play_liked_response',
                                            ok: !!res.ok,
                                            result: res,
                                            requestId,
                                            timestamp: ts
                                        })
                                    );
                                } catch (e) {
                                    /* ignore */
                                }
                            } catch (e) {
                                console.error('Handler play_liked erro:', e);
                                try {
                                    ws.send(
                                        JSON.stringify({
                                            event: 'play_liked_response',
                                            ok: false,
                                            error: e && e.message ? e.message : String(e),
                                            requestId,
                                            timestamp: ts
                                        })
                                    );
                                } catch (e2) {
                                    /* ignore */
                                }
                            }
                        })();
                        return;
                    }

                    if (command && command.action === 'navigate_to_liked_songs') {
                        (async () => {
                            const ts = new Date().toISOString();
                            console.log(`[${ts}] Received navigate_to_liked_songs`);
                            try {
                                let opened = false;
                                try {
                                    if (typeof navigateToLikedSongs === 'function') {
                                        opened = !!navigateToLikedSongs();
                                        console.log(`[${ts}] navigateToLikedSongs() called -> opened=${opened}`);
                                    } else if (typeof openLikedSongsPage === 'function') {
                                        // fallback para compatibilidade com código que usa openLikedSongsPage
                                        opened = !!openLikedSongsPage();
                                        console.log(
                                            `[${ts}] openLikedSongsPage() called (fallback) -> opened=${opened}`
                                        );
                                    } else {
                                        console.warn(
                                            `[${ts}] Nenhuma função navigateToLikedSongs/openLikedSongsPage disponível no cliente`
                                        );
                                        opened = false;
                                    }
                                } catch (eInner) {
                                    console.warn(`[${ts}] Erro ao executar função de navegação:`, eInner);
                                    opened = false;
                                }

                                // envia resposta ao servidor com resultado
                                try {
                                    ws.send(
                                        JSON.stringify({
                                            event: 'navigate_to_liked_songs_response',
                                            opened: !!opened,
                                            timestamp: ts
                                        })
                                    );
                                } catch (eSend) {
                                    console.warn(`[${ts}] Falha ao enviar navigate_to_liked_songs_response:`, eSend);
                                }
                            } catch (e) {
                                console.error('navigate_to_liked_songs handler falhou:', e);
                                try {
                                    ws.send(
                                        JSON.stringify({
                                            event: 'navigate_to_liked_songs_response',
                                            opened: false,
                                            error: e && e.message ? e.message : String(e),
                                            timestamp: ts
                                        })
                                    );
                                } catch (e2) {}
                            }
                        })();
                        return;
                    }

                    if (command && command.action === 'play_liked_track') {
                        (async () => {
                            const reqId = command.requestId || null;
                            const inUri = command.trackUri || null;
                            const ts = new Date().toISOString();

                            try {
                                const id = trackIdFromUriOrUrl(inUri);
                                const trackUri = id ? `spotify:track:${id}` : inUri;

                                let played = false;
                                let playError = null;

                                // 1) tentativa direta (PlayerAPI.play)
                                try {
                                    await Spicetify.Platform.PlayerAPI.play({ uri: trackUri }, {}, {});
                                    played = true;
                                    console.log('play_liked_track: played via Platform.PlayerAPI.play ->', trackUri);
                                } catch (e1) {
                                    // 2) fallback: Player.playUri
                                    try {
                                        if (Spicetify.Player && typeof Spicetify.Player.playUri === 'function') {
                                            const maybe = Spicetify.Player.playUri(trackUri);
                                            if (maybe && typeof maybe.then === 'function') await maybe;
                                            played = true;
                                            console.log(
                                                'play_liked_track: played via Spicetify.Player.playUri ->',
                                                trackUri
                                            );
                                        }
                                    } catch (e2) {
                                        playError = e2;
                                    }
                                }

                                // 3) sempre tente abrir a página Liked Songs (para espelhar navigate-liked-songs)
                                let navigated = false;
                                try {
                                    if (typeof navigateToLikedSongs === 'function') {
                                        navigated = !!navigateToLikedSongs();
                                        console.log('play_liked_track: navigateToLikedSongs() ->', navigated);
                                    } else if (typeof openLikedSongsPage === 'function') {
                                        navigated = !!openLikedSongsPage();
                                        console.log('play_liked_track: openLikedSongsPage() ->', navigated);
                                    }
                                } catch (eNav) {
                                    console.warn('play_liked_track: erro ao navegar para Liked Songs:', eNav);
                                    navigated = false;
                                }

                                // 4) caso não tenha conseguido tocar diretamente, tenta fallback por clique/queue
                                if (!played) {
                                    await new Promise(r => setTimeout(r, 300)); // deixa DOM atualizar após navegação
                                    try {
                                        const idOnly = id;
                                        let selectorMatch = null;
                                        if (idOnly) {
                                            selectorMatch =
                                                document.querySelector(`[data-uri="${trackUri}"]`) ||
                                                document.querySelector(`a[href*="/track/${idOnly}"]`) ||
                                                document.querySelector(`[href*="/track/${idOnly}"]`);
                                        }

                                        if (selectorMatch) {
                                            const playBtn = selectorMatch.querySelector(
                                                '[data-testid="play-button"], button[aria-label*="Play"], button[aria-label*="Tocar"]'
                                            );
                                            if (playBtn && typeof playBtn.click === 'function') {
                                                playBtn.click();
                                                played = true;
                                                console.log(
                                                    'play_liked_track: clicou no play button dentro do item na UI'
                                                );
                                            } else if (typeof selectorMatch.click === 'function') {
                                                selectorMatch.click();
                                                played = true;
                                                console.log('play_liked_track: clicou na linha do item (row) na UI');
                                            }
                                        }

                                        // fallback final: addToQueue (se disponível)
                                        if (
                                            !played &&
                                            Spicetify.Platform &&
                                            Spicetify.Platform.PlayerAPI &&
                                            typeof Spicetify.Platform.PlayerAPI.addToQueue === 'function'
                                        ) {
                                            try {
                                                await Spicetify.Platform.PlayerAPI.addToQueue([{ uri: trackUri }]);
                                                played = true;
                                                console.log(
                                                    'play_liked_track: adicionou à fila via addToQueue (fallback)'
                                                );
                                            } catch (eQ) {
                                                /* ignore */
                                            }
                                        }
                                    } catch (eDom) {
                                        console.warn('play_liked_track: fallback DOM/queue falhou:', eDom);
                                    }
                                }

                                // envia resposta pro servidor, incluindo se navegou
                                try {
                                    ws.send(
                                        JSON.stringify({
                                            event: 'play_liked_track_response',
                                            requestId: reqId,
                                            trackUri,
                                            ok: !!played,
                                            played: !!played,
                                            navigated: !!navigated,
                                            error: played
                                                ? undefined
                                                : playError
                                                  ? playError.message || String(playError)
                                                  : undefined,
                                            timestamp: ts
                                        })
                                    );
                                } catch (eSend) {
                                    /* ignore */
                                }
                            } catch (e) {
                                try {
                                    ws.send(
                                        JSON.stringify({
                                            event: 'play_liked_track_response',
                                            requestId: command.requestId || null,
                                            ok: false,
                                            error: e && e.message ? e.message : String(e),
                                            timestamp: new Date().toISOString()
                                        })
                                    );
                                } catch (e2) {}
                            }
                        })();
                        return;
                    }

                    if (command.action === 'request_state') {
                        const state = typeof getIsPlaying === 'function' ? getIsPlaying() : null;
                        const payload = {
                            event: 'state_response',
                            requestId: command.requestId,
                            isPlaying: state
                        };
                        console.log('Respondendo a request_state ->', payload);
                        try {
                            ws.send(JSON.stringify(payload));
                        } catch (e) {}
                        return;
                    }

                    if (command.action === 'repeat_status' && command.requestId) {
                        const repeatState = Spicetify.Player.getRepeat();
                        try {
                            ws.send(
                                JSON.stringify({
                                    event: 'state_response',
                                    requestId: command.requestId,
                                    state: repeatState
                                })
                            );
                        } catch (e) {}
                        return;
                    }

                    if (command.action === 'shuffle_status' && command.requestId) {
                        const shuffleState = Spicetify.Player.getShuffle();
                        try {
                            ws.send(
                                JSON.stringify({
                                    event: 'state_response',
                                    requestId: command.requestId,
                                    state: shuffleState
                                })
                            );
                        } catch (e) {}
                        return;
                    }

                    if (command.action === 'request_track_info' && command.requestId) {
                        (async () => {
                            try {
                                const timing = await getTimingInfoAsync();
                                const progressMs = timing.progress_ms !== null ? timing.progress_ms : undefined;
                                const durationMs = timing.duration_ms !== null ? timing.duration_ms : undefined;
                                const remainingMs =
                                    typeof progressMs === 'number' && typeof durationMs === 'number'
                                        ? Math.max(0, durationMs - progressMs)
                                        : undefined;
                                const item =
                                    Spicetify.Player.data && Spicetify.Player.data.item
                                        ? Spicetify.Player.data.item
                                        : null;
                                const trackName = item ? item.name : null;
                                const artistName =
                                    item && item.artists && item.artists[0] ? item.artists[0].name : null;
                                const coverRaw = await getCoverForItem(item);
                                const proxiedCover = makeProxyUrl(coverRaw);
                                const isPlaying = getIsPlaying();
                                ws.send(
                                    JSON.stringify({
                                        event: 'track_info_response',
                                        requestId: command.requestId,
                                        track: trackName,
                                        artist: artistName,
                                        isPlaying: isPlaying,
                                        progress_ms: progressMs,
                                        duration_ms: durationMs,
                                        time_remaining_ms: remainingMs,
                                        cover_art_url: proxiedCover
                                    })
                                );
                            } catch (e) {
                                // reply with null if error
                                try {
                                    ws.send(
                                        JSON.stringify({
                                            event: 'track_info_response',
                                            requestId: command.requestId
                                        })
                                    );
                                } catch (e2) {}
                            }
                        })();
                        return;
                    }

                    // --- NEW: responder pedido de volume atual (0..100) ---
                    if (
                        command.action === 'request_volume' ||
                        command.action === 'volume_info' ||
                        command.action === 'get_volume'
                    ) {
                        (async () => {
                            try {
                                async function getCurrentVolumePercent() {
                                    try {
                                        let v = null;
                                        // 1) Spicetify.Player.volume (comum)
                                        try {
                                            if (Spicetify.Player && typeof Spicetify.Player.volume === 'number') {
                                                v = Number(Spicetify.Player.volume);
                                            }
                                        } catch (e) {
                                            /* ignore */
                                        }

                                        // 2) Spicetify.Player.getVolume (async or sync)
                                        if (
                                            (v === null || v === undefined || isNaN(v)) &&
                                            Spicetify.Player &&
                                            typeof Spicetify.Player.getVolume === 'function'
                                        ) {
                                            try {
                                                const maybe = Spicetify.Player.getVolume();
                                                // may be promise
                                                if (maybe && typeof maybe.then === 'function') {
                                                    v = Number(await maybe);
                                                } else {
                                                    v = Number(maybe);
                                                }
                                            } catch (e) {
                                                /* ignore */
                                            }
                                        }

                                        // 3) Spicetify.Platform.PlayerAPI.getVolume (if exists)
                                        if (
                                            (v === null || v === undefined || isNaN(v)) &&
                                            Spicetify.Platform &&
                                            Spicetify.Platform.PlayerAPI &&
                                            typeof Spicetify.Platform.PlayerAPI.getVolume === 'function'
                                        ) {
                                            try {
                                                const maybe = Spicetify.Platform.PlayerAPI.getVolume();
                                                if (maybe && typeof maybe.then === 'function') {
                                                    v = Number(await maybe);
                                                } else {
                                                    v = Number(maybe);
                                                }
                                            } catch (e) {
                                                /* ignore */
                                            }
                                        }

                                        // 4) fallback em Player.data
                                        if (
                                            (v === null || v === undefined || isNaN(v)) &&
                                            Spicetify.Player &&
                                            Spicetify.Player.data
                                        ) {
                                            try {
                                                if (typeof Spicetify.Player.data.volume === 'number')
                                                    v = Number(Spicetify.Player.data.volume);
                                                else if (typeof Spicetify.Player.data.device_volume === 'number')
                                                    v = Number(Spicetify.Player.data.device_volume);
                                            } catch (e) {
                                                /* ignore */
                                            }
                                        }

                                        // if still invalid, return null
                                        if (v === null || v === undefined || isNaN(v)) return null;

                                        // Normalize ranges:
                                        // some APIs may return 0..100, others 0..1
                                        if (v > 1 && v <= 100) {
                                            v = v / 100;
                                        } else if (v > 100) {
                                            // clamp unusual values
                                            v = 1;
                                        } else if (v < 0) {
                                            v = 0;
                                        }

                                        // clamp to [0,1]
                                        v = Math.max(0, Math.min(1, v));

                                        // Mapping rule requested:
                                        // 0 -> 0
                                        // 0 < v < 0.1 -> 1
                                        // v >= 0.1 -> Math.round(v * 100)
                                        if (v === 0) return 0;
                                        if (v > 0 && v < 0.1) return 1;
                                        const rounded = Math.round(v * 100);
                                        return Math.max(0, Math.min(100, rounded));
                                    } catch (e) {
                                        return null;
                                    }
                                }

                                const vol = await getCurrentVolumePercent();
                                const payload = {
                                    event: 'volume_response',
                                    requestId: command.requestId,
                                    volume: typeof vol === 'number' ? vol : null
                                };
                                // if no requestId provided, still send a volume_response without it
                                if (!command.requestId) {
                                    delete payload.requestId;
                                }
                                ws.send(JSON.stringify(payload));
                            } catch (e) {
                                try {
                                    ws.send(JSON.stringify({ event: 'volume_response', requestId: command.requestId }));
                                } catch (e2) {
                                    /* ignore */
                                }
                            }
                        })();
                        return;
                    }

                    // Comandos normais (play/pause/next/etc)
                    if (command.action === 'play') {
                        Spicetify.Player.play();
                    } else if (command.action === 'pause') {
                        Spicetify.Player.pause();
                    } else if (command.action === 'next') {
                        Spicetify.Player.next();
                    } else if (command.action === 'previous') {
                        Spicetify.Player.back();
                    } else if (command.action === 'set_volume') {
                        if (typeof command.value === 'number' && command.value >= 0 && command.value <= 1) {
                            Spicetify.Player.setVolume(command.value);
                        }
                    } else if (command.action === 'toggle_shuffle') {
                        Spicetify.Player.toggleShuffle();
                    } else if (command.action === 'toggle_repeat') {
                        Spicetify.Player.toggleRepeat();
                    } else if (command.action === 'play_pause' || command.action === 'toggle') {
                        // fallback toggle local
                        const cur = getIsPlaying();
                        if (cur === true) Spicetify.Player.pause();
                        else if (cur === false) Spicetify.Player.play();
                        else {
                            if (Spicetify.Player.isPlaying) Spicetify.Player.pause();
                            else Spicetify.Player.play();
                        }
                    } else if (command.action === 'play_playlist') {
                        const playlistId = command.value;
                        if (!playlistId) return;
                        const playlistUri = `spotify:playlist:${playlistId}`;
                        (async () => {
                            try {
                                if (
                                    Spicetify.Platform &&
                                    Spicetify.Platform.PlayerAPI &&
                                    typeof Spicetify.Platform.PlayerAPI.play === 'function'
                                ) {
                                    await Spicetify.Platform.PlayerAPI.play({ uri: playlistUri }, {}, {});
                                    console.log(
                                        'Spicetify: usou Platform.PlayerAPI.play para tocar playlist',
                                        playlistUri
                                    );
                                    return;
                                }
                            } catch (e) {
                                console.warn('PlayerAPI.play falhou:', e);
                            }
                            try {
                                if (Spicetify.Player && typeof Spicetify.Player.playUri === 'function') {
                                    Spicetify.Player.playUri(playlistUri);
                                    console.log('Spicetify: usou Player.playUri para tocar playlist', playlistUri);
                                    return;
                                }
                            } catch (e) {
                                console.warn('Player.playUri falhou:', e);
                            }
                            try {
                                const urlPath = `/playlist/${playlistId}`;
                                location.href = urlPath;
                                console.log('Spicetify: fallback navegando para', urlPath);
                            } catch (e) {
                                console.error('Erro ao tentar tocar playlist (fallbacks):', e);
                            }
                        })();
                    }
                } catch (e) {
                    console.error('Erro ao processar mensagem WebSocket (extension):', e);
                }
            };

            ws.onclose = ev => {
                console.log(
                    'Conexão WebSocket com o servidor Node.js fechada.',
                    ev && ev.code ? `code=${ev.code}` : '',
                    ev && ev.reason ? `reason=${ev.reason}` : ''
                );
                try {
                    if (typeof stopTicking === 'function') stopTicking();
                } catch (e) {}
                _stopKeepalive();

                // se nunca conectou com sucesso, segue o loop inicial (1s) — caso contrário, usa backoff
                if (!hasEverConnected) {
                    // deixa o loop inicial (startInitialConnectLoop) cuidar das tentativas
                    startInitialConnectLoop();
                } else {
                    // schedule backoff reconnect
                    reconnectAttempts = Math.max(0, reconnectAttempts);
                    _scheduleReconnect();
                }
            };

            ws.onerror = error => {
                console.error('Erro no WebSocket (extension):', error);
                // não força close aqui; onclose vai cuidar da reconexão
            };

            // se aba ficar oculta, não tente reconnect imediatamente; se voltar, reconecta na visibilidadechange
            if (typeof document !== 'undefined') {
                const onVisibility = () => {
                    if (document.visibilityState === 'visible') {
                        if (!ws || ws.readyState === WebSocket.CLOSED) {
                            _clearReconnectTimer();
                            reconnectAttempts = 0;
                            connectWebSocket();
                        } else {
                            _stopKeepalive();
                            _startKeepalive();
                        }
                    } else {
                        _clearReconnectTimer();
                    }
                };
                // remove / add para evitar múltiplos listeners
                try {
                    document.removeEventListener('visibilitychange', onVisibility);
                } catch (e) {}
                document.addEventListener('visibilitychange', onVisibility);
            }
        } catch (e) {
            console.error('connectWebSocket erro inesperado:', e);
            _scheduleReconnect();
        }
    }

    // start initial loop imediatamente quando o script for carregado
    try {
        startInitialConnectLoop();
    } catch (e) {
        console.warn('falha ao iniciar initial connect loop:', e);
    }

    // Eventos que atualizam o servidor
    function sendPlayerEvent(name, extra = {}) {
        if (ws && ws.readyState === WebSocket.OPEN) {
            const payload = Object.assign(
                {
                    event: name
                },
                extra
            );
            ws.send(JSON.stringify(payload));
        }
    }

    Spicetify.Player.addEventListener('songchange', async () => {
        try {
            const timing = await getTimingInfoAsync();
            const progressMs = timing.progress_ms;
            const durationMs = timing.duration_ms;
            const remainingMs =
                progressMs !== null && durationMs !== null ? Math.max(0, durationMs - progressMs) : null;

            // reset lastSent on songchange
            lastSent = { progress_ms: null, timestamp: null, track_id: null };

            const item = Spicetify.Player.data.item;
            const coverRaw = await getCoverForItem(item);

            await sendPlayerEvent('songchange', {
                track: item ? item.name : null,
                artist: item && item.artists && item.artists[0] ? item.artists[0].name : null,
                isPlaying: getIsPlaying(),
                cover_art_url: makeProxyUrl(coverRaw),
                progress_ms: progressMs !== null ? progressMs : undefined,
                duration_ms: durationMs !== null ? durationMs : undefined,
                time_remaining_ms: remainingMs !== null ? remainingMs : undefined
            });
        } catch (e) {
            console.error('Erro no handler songchange (extension):', e);
            // fallback minimal event
            const item = Spicetify.Player.data.item;
            const coverRaw = await getCoverForItem(item);
            sendPlayerEvent('songchange', {
                track: item ? item.name : null,
                artist: item && item.artists && item.artists[0] ? item.artists[0].name : null,
                isPlaying: getIsPlaying(),
                cover_art_url: makeProxyUrl(coverRaw)
            });
        }
    });

    Spicetify.Player.addEventListener('onplaypause', async () => {
        try {
            const timing = await getTimingInfoAsync();
            const progressMs = timing.progress_ms;
            const durationMs = timing.duration_ms;
            const remainingMs =
                progressMs !== null && durationMs !== null ? Math.max(0, durationMs - progressMs) : null;

            const item = Spicetify.Player.data.item;
            const coverRaw = await getCoverForItem(item);

            await sendPlayerEvent('playpause', {
                isPlaying: getIsPlaying(),
                track: item ? item.name : null,
                cover_art_url: makeProxyUrl(coverRaw),
                progress_ms: progressMs !== null ? progressMs : undefined,
                duration_ms: durationMs !== null ? durationMs : undefined,
                time_remaining_ms: remainingMs !== null ? remainingMs : undefined,
                artist: item && item.artists && item.artists[0] ? item.artists[0].name : null
            });
        } catch (e) {
            console.error('Erro no handler onplaypause (extension):', e);
            const item = Spicetify.Player.data.item;
            const coverRaw = await getCoverForItem(item);
            sendPlayerEvent('playpause', {
                isPlaying: getIsPlaying(),
                track: item ? item.name : null,
                cover_art_url: makeProxyUrl(coverRaw),
                artist: item && item.artists && item.artists[0] ? item.artists[0].name : null
            });
        }
    });

    Spicetify.Player.addEventListener('onvolume', () => {
        sendPlayerEvent('volume_change', {
            volume: Spicetify.Player.volume
        });
    });

    connectWebSocket();
})();
