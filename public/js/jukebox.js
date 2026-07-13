class Jukezer {
    constructor() {
        this.ws              = null;
        this.queue           = [];
        this.queueIndex      = -1;
        this.isPlaying       = false;
        this._kbMode         = 'search';   // 'search' | 'playlist'
        this._kbPlaylistTrack = null;
        this._btActive       = false;
        this._screenSleeping = false;
        this._currentTime    = 0;
        this._pingTimer      = null;
        this._pongTimer      = null;
        this._localLib       = [];
        this._playlists      = [];
        this._currentPl      = null;
        // Karaoké
        this._lyrics         = [];
        this._lyricIdx       = -1;
        this._karaokeOpen    = false;
        // Navigation résultats
        this._lastSearchQuery  = '';
        this._currentAlbumTracks = [];
        this._searchTrackOffset  = 0;
        this._searchAlbumOffset  = 0;
    }

    // ── Init ──────────────────────────────────────────────────────
    init() {
        this._bindUI();
        this._buildKeyboard();
        this._bindKaraoke();
        this._bindPlaylists();
        this._loadHome();
        this._loadLibrary();
        this._loadQueue();
        this._connectWS();
    }

    // ── WebSocket ─────────────────────────────────────────────────
    _connectWS() {
        const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
        this.ws = new WebSocket(`${proto}//${location.host}/ws`);

        this.ws.onopen = () => {
            this._send({ type: 'hello', role: 'controller' });
            this._startPing();
        };
        this.ws.onmessage = (e) => {
            try { this._onWsMessage(JSON.parse(e.data)); } catch {}
        };
        this.ws.onclose = () => {
            clearInterval(this._pingTimer);
            clearTimeout(this._pongTimer);
            this._updateStatus(false);
            setTimeout(() => this._connectWS(), 3000);
        };
        this.ws.onerror = () => this.ws.close();
    }

    _send(msg) {
        if (this.ws && this.ws.readyState === WebSocket.OPEN) {
            this.ws.send(JSON.stringify(msg));
        }
    }

    _startPing() {
        clearInterval(this._pingTimer);
        this._pingTimer = setInterval(() => {
            this._send({ type: 'ping' });
            clearTimeout(this._pongTimer);
            this._pongTimer = setTimeout(() => this._updateStatus(false), 5000);
        }, 10000);
    }

    _onWsMessage(msg) {
        switch (msg.type) {
            case 'hello':
                if (msg.role === 'player') this._updateStatus(true);
                break;
            case 'pong':
                clearTimeout(this._pongTimer);
                this._updateStatus(true);
                break;
            case 'play':
                this.isPlaying = true;
                this._setPlayBtnLoading(false);
                document.getElementById('play-btn').textContent = '⏸';
                break;
            case 'pause':
                this.isPlaying = false;
                document.getElementById('play-btn').textContent = '▶';
                break;
            case 'position':
                this._currentTime = msg.current || 0;
                this._onProgress(msg.current, msg.total, msg.pct);
                break;
            case 'ended':
                this.isPlaying = false;
                document.getElementById('play-btn').textContent = '▶';
                this.playNext();
                break;
            case 'error':
                this._flash(`Erreur : ${msg.message}`);
                this._setPlayBtnLoading(false);
                break;
        }
    }

    _updateStatus(connected) {
        const dot = document.getElementById('pc-status');
        if (!dot) return;
        dot.className    = 'pc-status ' + (connected ? 'online' : 'offline');
        dot.title        = connected ? 'PC connecté' : 'PC non connecté';
    }

    // ── Liaison UI ────────────────────────────────────────────────
    _bindUI() {
        document.getElementById('search-field').addEventListener('click', () => this._openKeyboard());
        document.getElementById('search-clear').addEventListener('click', e => {
            e.stopPropagation();
            document.getElementById('kb-text').value = '';
            this._updateSearchDisplay();
        });

        document.getElementById('play-btn').addEventListener('click', () => {
            this._send({ type: 'toggle-play' });
        });
        document.getElementById('prev-btn').addEventListener('click', () => this.playPrev());
        document.getElementById('next-btn').addEventListener('click', () => this.playNext());

        document.getElementById('volume-slider').addEventListener('input', e => {
            this._send({ type: 'set-volume', value: e.target.value / 100 });
        });

        document.getElementById('progress-bar').addEventListener('click', e => {
            const pct = e.offsetX / e.currentTarget.offsetWidth;
            this._send({ type: 'seek', pct });
        });

        document.querySelectorAll('.tab').forEach(btn => {
            btn.addEventListener('click', () => this.showTab(btn.dataset.tab, btn));
        });

        document.getElementById('results-back-btn').addEventListener('click', () => {
            if (this._lastSearchQuery) this.search(this._lastSearchQuery);
        });

        document.getElementById('bluetooth-btn').addEventListener('click', () => {
            this._btActive = !this._btActive;
            document.getElementById('bluetooth-btn').classList.toggle('active', this._btActive);
            this._send({ type: this._btActive ? 'bluetooth-on' : 'bluetooth-off', gain: 1.5 });
        });

        document.getElementById('sleep-btn').addEventListener('click', () => {
            this._screenSleeping = !this._screenSleeping;
            document.getElementById('sleep-btn').classList.toggle('active', this._screenSleeping);
            this._send({ type: this._screenSleeping ? 'screen-sleep' : 'screen-wake' });
        });

        document.getElementById('album-add-all-btn').addEventListener('click', () => {
            if (this._currentAlbumTracks.length) this._showAlbumAddModal(this._currentAlbumTracks);
        });

        document.getElementById('more-tracks-btn').addEventListener('click', () => this._loadMoreTracks());
        document.getElementById('more-albums-btn').addEventListener('click', () => this._loadMoreAlbums());
    }

    // ── Clavier tactile ───────────────────────────────────────────
    _buildKeyboard() {
        const rows = [
            ['A','Z','E','R','T','Y','U','I','O','P'],
            ['Q','S','D','F','G','H','J','K','L','M'],
            ['W','X','C','V','B','N','1','2','3','0'],
        ];
        const container = document.getElementById('kb-rows');
        rows.forEach(row => {
            const rowEl = document.createElement('div');
            rowEl.className = 'kb-row';
            row.forEach(key => {
                const btn = document.createElement('button');
                btn.className   = 'kb-key';
                btn.textContent = key;
                btn.addEventListener('click', () => {
                    const inp = document.getElementById('kb-text');
                    inp.setRangeText(key, inp.selectionStart, inp.selectionEnd, 'end');
                    inp.focus();
                    this._updateKbPreview();
                });
                rowEl.appendChild(btn);
            });
            container.appendChild(rowEl);
        });

        document.getElementById('kb-backspace').addEventListener('click', () => {
            const inp = document.getElementById('kb-text');
            const s = inp.selectionStart, e = inp.selectionEnd;
            if (s === e && s > 0) inp.setRangeText('', s - 1, s, 'end');
            else if (s !== e)     inp.setRangeText('', s, e, 'end');
            inp.focus();
            this._updateKbPreview();
        });
        document.getElementById('kb-clear').addEventListener('click', () => {
            document.getElementById('kb-text').value = '';
            this._updateKbPreview();
        });
        document.getElementById('kb-space').addEventListener('click', () => {
            const inp = document.getElementById('kb-text');
            inp.setRangeText(' ', inp.selectionStart, inp.selectionEnd, 'end');
            inp.focus();
            this._updateKbPreview();
        });
        document.getElementById('kb-search').addEventListener('click', () => {
            const text = document.getElementById('kb-text').value.trim();
            if (!text) { this._closeKeyboard(); return; }
            if (this._kbMode === 'playlist') {
                this._doCreatePlaylist(text);
            } else {
                this.search(text);
            }
            this._closeKeyboard();
        });
        document.getElementById('kb-text').addEventListener('input', () => this._updateSearchDisplay());
        document.getElementById('keyboard-overlay').addEventListener('click', e => {
            if (e.target === e.currentTarget) this._closeKeyboard();
        });
    }

    _openKeyboard() {
        this._kbMode = 'search';
        document.getElementById('kb-search').textContent = 'Rechercher 🔍';
        document.getElementById('keyboard-overlay').classList.remove('hidden');
        const inp = document.getElementById('kb-text');
        inp.focus();
        inp.selectionStart = inp.selectionEnd = inp.value.length;
        this._updateKbPreview();
    }
    _closeKeyboard() {
        this._kbMode = 'search';
        document.getElementById('kb-search').textContent = 'Rechercher 🔍';
        document.getElementById('keyboard-overlay').classList.add('hidden');
    }

    _updateKbPreview() {
        this._updateSearchDisplay();
    }

    _updateSearchDisplay() {
        const val     = document.getElementById('kb-text')?.value || '';
        const display = document.getElementById('search-display');
        const clear   = document.getElementById('search-clear');
        if (val) {
            display.textContent = val;
            display.classList.add('has-text');
            clear.classList.remove('hidden');
        } else {
            display.textContent = 'Rechercher...';
            display.classList.remove('has-text');
            clear.classList.add('hidden');
        }
    }

    // ── API ───────────────────────────────────────────────────────
    async _api(path) {
        const r = await fetch(`/api/${path}`);
        if (!r.ok) throw new Error(`API ${r.status}`);
        return r.json();
    }

    // ── Home ──────────────────────────────────────────────────────
    async _loadHome() {
        this._showLoading();
        try {
            const res = await this._api('chart/0/tracks?limit=128');
            this._renderTracks(res.data, document.getElementById('home-grid'), 'youtube');
        } catch {
            document.getElementById('home-grid').innerHTML =
                '<p class="empty-msg">Impossible de charger les hits</p>';
        }
        this._hideLoading();
    }

    // ── Bibliothèque locale ───────────────────────────────────────
    async _loadLibrary() {
        try {
            this._localLib = await fetch('/api/library').then(r => r.json());
            this._renderLocalLib();
        } catch {
            this._localLib = [];
        }
    }

    _renderLocalLib() {
        const grid = document.getElementById('library-grid');
        if (!this._localLib?.length) {
            grid.innerHTML = '<p class="empty-msg">Aucun MP3 dans la bibliothèque.<br>Ajoutez-en depuis <a href="/admin" style="color:#ff2244">/admin</a></p>';
            return;
        }
        this._renderTracks(this._localLib, grid, 'local');
    }

    // ── Recherche ─────────────────────────────────────────────────
    async search(q) {
        this._lastSearchQuery   = q;
        this._searchTrackOffset = 0;
        this._searchAlbumOffset = 0;
        this._currentAlbumTracks = [];
        document.getElementById('results-back').classList.add('hidden');
        document.getElementById('album-add-all-btn').classList.add('hidden');
        document.getElementById('more-tracks-btn').classList.add('hidden');
        document.getElementById('more-albums-btn').classList.add('hidden');
        this._showLoading();
        this.showTab('results', document.querySelector('[data-tab="results"]'));
        try {
            const [tracks, albums, artists] = await Promise.all([
                this._api(`search/track?q=${encodeURIComponent(q)}&limit=20`),
                this._api(`search/album?q=${encodeURIComponent(q)}&limit=10`),
                this._api(`search/artist?q=${encodeURIComponent(q)}&limit=6`),
            ]);

            const artistsEl = document.getElementById('results-artists');
            if (artists.data.length) {
                this._renderArtists(artists.data, document.getElementById('artists-grid'));
                artistsEl.classList.remove('hidden');
            } else {
                artistsEl.classList.add('hidden');
            }

            const albumsEl = document.getElementById('results-albums');
            if (albums.data.length) {
                this._renderAlbums(albums.data, document.getElementById('albums-grid'));
                albumsEl.classList.remove('hidden');
                this._searchAlbumOffset = albums.data.length;
                if (albums.next) document.getElementById('more-albums-btn').classList.remove('hidden');
            } else {
                albumsEl.classList.add('hidden');
            }

            this._renderTracks(tracks.data, document.getElementById('tracks-list'), 'youtube');
            this._searchTrackOffset = tracks.data.length;
            if (tracks.next) document.getElementById('more-tracks-btn').classList.remove('hidden');
        } catch {
            document.getElementById('tracks-list').innerHTML =
                '<p class="empty-msg">Erreur de recherche</p>';
        }
        this._hideLoading();
    }

    async _loadMoreTracks() {
        if (!this._lastSearchQuery) return;
        const btn = document.getElementById('more-tracks-btn');
        btn.textContent = '…';
        btn.disabled = true;
        try {
            const res = await this._api(
                `search/track?q=${encodeURIComponent(this._lastSearchQuery)}&limit=20&index=${this._searchTrackOffset}`
            );
            const list = document.getElementById('tracks-list');
            res.data.forEach(t => list.appendChild(this._buildCard(t, 'youtube')));
            this._searchTrackOffset += res.data.length;
            btn.textContent = 'Charger plus de titres';
            btn.disabled = false;
            if (!res.next) btn.classList.add('hidden');
        } catch { btn.textContent = 'Charger plus de titres'; btn.disabled = false; }
    }

    async _loadMoreAlbums() {
        if (!this._lastSearchQuery) return;
        const btn = document.getElementById('more-albums-btn');
        btn.textContent = '…';
        btn.disabled = true;
        try {
            const res = await this._api(
                `search/album?q=${encodeURIComponent(this._lastSearchQuery)}&limit=10&index=${this._searchAlbumOffset}`
            );
            this._renderAlbums(res.data, document.getElementById('albums-grid'), true);
            this._searchAlbumOffset += res.data.length;
            btn.textContent = 'Charger plus d\'albums';
            btn.disabled = false;
            if (!res.next) btn.classList.add('hidden');
        } catch { btn.textContent = 'Charger plus d\'albums'; btn.disabled = false; }
    }

    // ── Rendu pistes ──────────────────────────────────────────────
    _renderTracks(tracks, container, source) {
        container.innerHTML = '';
        if (!tracks?.length) {
            container.innerHTML = '<p class="empty-msg">Aucun résultat</p>';
            return;
        }
        tracks.forEach(t => container.appendChild(this._buildCard(t, source)));
    }

    _buildCard(t, source) {
        const isLocal = source === 'local';
        const cover   = isLocal ? (t.cover || '') : (t.album?.cover_medium || '');
        const title   = t.title  || '';
        const artist  = isLocal  ? (t.artist || '') : (t.artist?.name || '');
        const file    = t.file   || '';

        const card = document.createElement('div');
        card.className = 'track-card';

        const img = document.createElement('img');
        img.className = 'tc-cover';
        img.src       = cover || 'data:image/svg+xml,%3Csvg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"%3E%3C/svg%3E';
        img.alt       = '';
        img.loading   = 'lazy';
        img.onerror   = () => { img.src = 'data:image/svg+xml,%3Csvg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"%3E%3C/svg%3E'; };

        const overlay = document.createElement('div');
        overlay.className = 'tc-overlay';

        const info = document.createElement('div');
        info.className = 'tc-info';
        info.innerHTML = `<div class="tc-title">${this._esc(title)}</div><div class="tc-artist">${this._esc(artist)}</div>`;

        const addBtn = document.createElement('button');
        addBtn.className   = 'tc-add';
        addBtn.textContent = '+';
        addBtn.title       = 'Ajouter à la file';

        if (isLocal) {
            const badge = document.createElement('div');
            badge.className   = 'badge-local';
            badge.textContent = 'local';
            card.appendChild(badge);
        }

        card.append(img, overlay, info, addBtn);

        card.addEventListener('click', () => this.playTrack({ title, artist, cover, file, source }));
        addBtn.addEventListener('click', e => {
            e.stopPropagation();
            this._showAddModal({ title, artist, cover, file, source });
        });

        return card;
    }

    _renderArtists(artists, container) {
        container.innerHTML = '';
        artists.forEach(a => {
            const chip = document.createElement('div');
            chip.className = 'artist-chip';
            chip.innerHTML = `<img src="${a.picture_medium || ''}" alt="" loading="lazy"><span>${this._esc(a.name)}</span>`;
            chip.addEventListener('click', () => this._loadArtistTop(a.id));
            container.appendChild(chip);
        });
    }

    _renderAlbums(albums, container, append = false) {
        if (!append) container.innerHTML = '';
        albums.forEach(a => {
            const card = document.createElement('div');
            card.className = 'album-card';
            card.innerHTML = `<img src="${a.cover_medium || ''}" alt="" loading="lazy">
                <div class="al-title">${this._esc(a.title)}</div>
                <div class="al-artist">${this._esc(a.artist?.name || '')}</div>`;
            card.addEventListener('click', () => this._loadAlbum(a.id));
            container.appendChild(card);
        });
    }

    async _loadAlbum(id) {
        this._showLoading();
        try {
            const [tracks, album] = await Promise.all([
                this._api(`album/${id}/tracks`),
                this._api(`album/${id}`)
            ]);
            const enriched = tracks.data.map(t => ({
                ...t,
                album: { cover_medium: album.cover_medium, cover_xl: album.cover_xl }
            }));
            this._currentAlbumTracks = enriched;
            this.showTab('results', document.querySelector('[data-tab="results"]'));
            document.getElementById('results-artists').classList.add('hidden');
            document.getElementById('results-albums').classList.add('hidden');
            document.getElementById('more-tracks-btn').classList.add('hidden');
            this._renderTracks(enriched, document.getElementById('tracks-list'), 'youtube');
            document.getElementById('results-back-label').textContent = album.title || '';
            document.getElementById('results-back').classList.remove('hidden');
            document.getElementById('album-add-all-btn').classList.remove('hidden');
        } catch (e) { console.error(e); }
        this._hideLoading();
    }

    async _loadArtistTop(id) {
        this._showLoading();
        this.showTab('results', document.querySelector('[data-tab="results"]'));
        document.getElementById('results-artists').classList.add('hidden');
        document.getElementById('results-albums').classList.add('hidden');
        try {
            const res = await this._api(`artist/${id}/top?limit=20`);
            this._renderTracks(res.data, document.getElementById('tracks-list'), 'youtube');
            const artist = res.data[0]?.artist?.name || '';
            document.getElementById('results-back-label').textContent = artist;
            document.getElementById('results-back').classList.remove('hidden');
        } catch (e) { console.error(e); }
        this._hideLoading();
    }

    // ── Lecture ───────────────────────────────────────────────────
    playTrack(track) {
        const obj = {
            title:  track.title  || '',
            artist: track.artist || '',
            cover:  track.cover  || '',
            file:   track.file   || '',
            source: track.source || 'youtube',
        };

        const existing = this.queue.findIndex(q => q.title === obj.title && q.artist === obj.artist);
        if (existing !== -1) {
            this.queueIndex = existing;
        } else {
            this.queueIndex = this.queue.length;
            this.queue.push(obj);
        }

        this._updateNowPlaying(obj);
        this._setPlayBtnLoading(true);
        this._renderQueue();
        this._saveQueue();
        this._send({ type: 'play-track', track: obj });
        this._prefetchNext();
        this._fetchLyrics(obj);
    }

    addToQueue(track) {
        const obj = {
            title:  track.title  || '',
            artist: track.artist || '',
            cover:  track.cover  || '',
            file:   track.file   || '',
            source: track.source || 'youtube',
        };
        if (this.queue.find(q => q.title === obj.title && q.artist === obj.artist)) return;
        this.queue.push(obj);
        this._renderQueue();
        this._saveQueue();
        document.getElementById('queue-count').textContent = this.queue.length;
        this._flash(`"${obj.title}" ajouté`);
    }

    _prefetchNext() {
        const next = this.queue[this.queueIndex + 1];
        if (!next || next.source === 'local') return;
        fetch(`/api/prefetch?q=${encodeURIComponent(`${next.title} ${next.artist}`)}`).catch(() => {});
    }

    // ── Contrôles ─────────────────────────────────────────────────
    playNext() {
        if (this.queueIndex < this.queue.length - 1) {
            this.playTrack(this.queue[this.queueIndex + 1]);
        } else {
            this._startRadio();
        }
    }

    async _startRadio() {
        const current = this.queue[this.queueIndex];
        if (!current || current.source === 'local') return;
        this._flash('📻 Autoradio...');
        try {
            const search = await this._api(
                `search/track?q=${encodeURIComponent(`${current.title} ${current.artist}`)}&limit=3`
            );
            const found = search.data?.[0];
            if (!found) return;
            const radio = await this._api(`track/${found.id}/radio?limit=15`);
            const candidates = (radio.data || []).filter(t =>
                !this.queue.some(q => q.title === t.title)
            );
            if (!candidates.length) return;
            const pick  = candidates[Math.floor(Math.random() * Math.min(5, candidates.length))];
            const track = {
                title:  pick.title,
                artist: pick.artist?.name || '',
                cover:  pick.album?.cover_medium || '',
                source: 'youtube',
            };
            this.addToQueue(track);
            this.playTrack(track);
        } catch (e) {
            console.error('autoradio:', e);
        }
    }

    playPrev() {
        if (this._currentTime > 3) {
            this._send({ type: 'restart' });
        } else if (this.queueIndex > 0) {
            this.playTrack(this.queue[this.queueIndex - 1]);
        }
    }

    // ── Mises à jour UI depuis WS ─────────────────────────────────
    _onProgress(current, total, pct) {
        document.getElementById('progress-fill').style.width = pct + '%';
        document.getElementById('current-time').textContent  = this._fmt(current);
        document.getElementById('total-time').textContent    = this._fmt(total);
    }

    // ── Navigation ────────────────────────────────────────────────
    showTab(name, btn) {
        document.querySelectorAll('.tab-pane').forEach(p => p.classList.add('hidden'));
        document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
        document.getElementById(`tab-${name}`)?.classList.remove('hidden');
        btn?.classList.add('active');
        if (name === 'library')   this._renderLocalLib();
        if (name === 'playlists') this._loadPlaylists();
    }

    // ── File d'attente ────────────────────────────────────────────
    _renderQueue() {
        const container = document.getElementById('queue-list');
        document.getElementById('queue-count').textContent = this.queue.length;
        if (!this.queue.length) {
            container.innerHTML = '<p class="empty-msg">La file est vide</p>';
            return;
        }
        container.innerHTML = '';
        this.queue.forEach((t, i) => {
            const item = document.createElement('div');
            item.className = 'queue-item' + (i === this.queueIndex ? ' active' : '');
            item.innerHTML = `
                <span class="qi-num">${i + 1}</span>
                <img src="${t.cover || ''}" alt="" onerror="this.src=''">
                <div class="qi-info">
                    <div class="qi-title">${this._esc(t.title)}</div>
                    <div class="qi-artist">${this._esc(t.artist)}</div>
                </div>
                <button class="qi-del">✕</button>`;
            item.querySelector('.qi-del').addEventListener('click', e => {
                e.stopPropagation();
                this.queue.splice(i, 1);
                if (i < this.queueIndex) this.queueIndex--;
                this._renderQueue();
                this._saveQueue();
            });
            item.addEventListener('click', () => this.playTrack(this.queue[i]));
            container.appendChild(item);
        });
    }

    // ── Karaoké ───────────────────────────────────────────────────
    _bindKaraoke() {
        document.getElementById('karaoke-btn').addEventListener('click', () => {
            const btn = document.getElementById('karaoke-btn');
            if (btn.classList.contains('loading')) return;
            this._karaokeOpen = !this._karaokeOpen;
            btn.classList.toggle('active', this._karaokeOpen);
            if (this._karaokeOpen) {
                this._send({ type: 'karaoke-show', lyrics: this._lyrics });
            } else {
                this._send({ type: 'karaoke-hide' });
            }
        });
    }

    async _fetchLyrics(track) {
        this._lyrics   = [];
        this._lyricIdx = -1;
        const btn = document.getElementById('karaoke-btn');
        btn.classList.remove('has-lyrics', 'active');
        btn.classList.add('loading');

        try {
            const r = await fetch(
                `/api/lyrics?title=${encodeURIComponent(track.title)}&artist=${encodeURIComponent(track.artist)}`
            );
            if (!r.ok) throw new Error('not found');
            const data = await r.json();

            if (data.synced) {
                this._lyrics = this._parseLRC(data.synced);
            } else if (data.plain) {
                this._lyrics = data.plain.split('\n')
                    .map(l => l.trim()).filter(Boolean)
                    .map(text => ({ time: -1, text }));
            }

            if (this._lyrics.length) btn.classList.add('has-lyrics');
        } catch { /* Pas de paroles */ } finally {
            btn.classList.remove('loading');
        }

        // Si le karaoké était actif, envoie les nouvelles paroles au PC automatiquement
        if (this._karaokeOpen) {
            btn.classList.add('active');
            this._send({ type: 'karaoke-show', lyrics: this._lyrics });
        }
    }

    _parseLRC(lrc) {
        const RE = /\[(\d{2}):(\d{2})\.(\d{2,3})\](.*)/;
        return lrc.split('\n')
            .map(line => {
                const m = line.match(RE);
                if (!m) return null;
                const time = parseInt(m[1]) * 60 + parseInt(m[2])
                           + parseInt(m[3].padEnd(3, '0')) / 1000;
                return { time, text: m[4].trim() };
            })
            .filter(l => l && l.text)
            .sort((a, b) => a.time - b.time);
    }

    // ── Helpers ───────────────────────────────────────────────────
    _updateNowPlaying(obj) {
        document.getElementById('np-title').textContent  = obj.title;
        document.getElementById('np-artist').textContent = obj.artist;
        document.getElementById('np-cover').src          = obj.cover || '';
        document.getElementById('progress-fill').style.width = '0%';
        document.getElementById('current-time').textContent  = '0:00';
        document.getElementById('total-time').textContent    = '...';
    }

    _setPlayBtnLoading(v) {
        const btn = document.getElementById('play-btn');
        btn.textContent = v ? '⏳' : (this.isPlaying ? '⏸' : '▶');
        btn.disabled    = v;
    }

    _fmt(s) {
        if (!s || isNaN(s)) return '0:00';
        const m = Math.floor(s / 60), sec = Math.floor(s % 60);
        return `${m}:${sec.toString().padStart(2, '0')}`;
    }

    _esc(s) {
        return String(s || '')
            .replace(/&/g, '&amp;').replace(/</g, '&lt;')
            .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    }

    // ── Persistance de la file (localStorage) ────────────────────
    _saveQueue() {
        try { localStorage.setItem('jkzr_q', JSON.stringify(this.queue.slice(-50))); } catch {}
    }
    _loadQueue() {
        try {
            const s = localStorage.getItem('jkzr_q');
            if (s) { this.queue = JSON.parse(s); this._renderQueue(); }
        } catch {}
    }

    // ── Playlists ─────────────────────────────────────────────────
    _bindPlaylists() {
        document.getElementById('new-pl-btn').addEventListener('click', () => this._openKeyboardForPlaylist());
        document.getElementById('pl-back-btn').addEventListener('click', () => this._renderPlaylists());
        document.getElementById('pl-play-all-btn').addEventListener('click', () => this._playAllPlaylist());
        document.getElementById('add-modal-bg').addEventListener('click', () => {
            document.getElementById('add-modal').classList.add('hidden');
        });
    }

    async _loadPlaylists() {
        try { this._playlists = await fetch('/api/playlists').then(r => r.json()); }
        catch { this._playlists = []; }
        this._renderPlaylists();
    }

    _renderPlaylists() {
        document.getElementById('pl-list-view').classList.remove('hidden');
        document.getElementById('pl-detail-view').classList.add('hidden');
        const grid = document.getElementById('playlists-grid');
        grid.innerHTML = '';
        if (!this._playlists.length) {
            grid.innerHTML = '<p class="empty-msg">Aucune playlist.<br>Créez-en une !</p>';
            return;
        }
        this._playlists.forEach(pl => {
            const card = document.createElement('div');
            card.className = 'pl-card';
            card.innerHTML = `
                <div class="pl-card-name">${this._esc(pl.name)}</div>
                <div class="pl-card-count">${pl.tracks.length} titre${pl.tracks.length !== 1 ? 's' : ''}</div>
                <button class="pl-card-del">✕</button>`;
            card.querySelector('.pl-card-del').addEventListener('click', e => {
                e.stopPropagation();
                this._deletePlaylist(pl.id);
            });
            card.addEventListener('click', () => this._openPlaylist(pl));
            grid.appendChild(card);
        });
    }

    _openPlaylist(pl) {
        this._currentPl = pl;
        document.getElementById('pl-list-view').classList.add('hidden');
        document.getElementById('pl-detail-view').classList.remove('hidden');
        document.getElementById('pl-detail-name').textContent = pl.name;
        this._renderPlaylistTracks(pl);
    }

    _renderPlaylistTracks(pl) {
        const container = document.getElementById('pl-detail-tracks');
        container.innerHTML = '';
        if (!pl.tracks.length) {
            container.innerHTML = '<p class="empty-msg">Playlist vide. Utilisez le "+" sur un titre.</p>';
            return;
        }
        pl.tracks.forEach((t, i) => {
            const item = document.createElement('div');
            item.className = 'queue-item';
            item.innerHTML = `
                <span class="qi-num">${i + 1}</span>
                <img src="${t.cover || ''}" alt="" onerror="this.src=''">
                <div class="qi-info">
                    <div class="qi-title">${this._esc(t.title)}</div>
                    <div class="qi-artist">${this._esc(t.artist)}</div>
                </div>
                <button class="qi-del">✕</button>`;
            item.querySelector('.qi-del').addEventListener('click', e => {
                e.stopPropagation();
                this._removeFromPlaylist(pl.id, i);
            });
            item.addEventListener('click', () => this.playTrack(t));
            container.appendChild(item);
        });
    }

    async _deletePlaylist(id) {
        await fetch(`/api/playlists/${id}`, { method: 'DELETE' });
        this._playlists = this._playlists.filter(p => p.id !== id);
        this._renderPlaylists();
    }

    async _removeFromPlaylist(plId, idx) {
        await fetch(`/api/playlists/${plId}/tracks/${idx}`, { method: 'DELETE' });
        const pl = this._playlists.find(p => p.id === plId);
        if (pl) { pl.tracks.splice(idx, 1); this._renderPlaylistTracks(pl); }
    }

    _playAllPlaylist() {
        const tracks = this._currentPl?.tracks;
        if (!tracks?.length) return;
        this.playTrack(tracks[0]);
        tracks.slice(1).forEach(t => this.addToQueue(t));
        this.showTab('queue', document.querySelector('[data-tab="queue"]'));
    }

    _openKeyboardForPlaylist(trackToAdd = null) {
        this._kbMode = 'playlist';
        this._kbPlaylistTrack = trackToAdd;
        const inp = document.getElementById('kb-text');
        inp.value = '';
        document.getElementById('kb-search').textContent = 'Créer ✓';
        document.getElementById('keyboard-overlay').classList.remove('hidden');
        inp.focus();
        this._updateKbPreview();
    }

    async _doCreatePlaylist(name) {
        try {
            const pl = await fetch('/api/playlists', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ name })
            }).then(r => r.json());
            if (this._kbPlaylistTrack) {
                await fetch(`/api/playlists/${pl.id}/tracks`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(this._kbPlaylistTrack)
                });
                this._flash(`Ajouté à "${name}"`);
            } else {
                this._flash(`Playlist "${name}" créée`);
            }
            this._kbPlaylistTrack = null;
            await this._loadPlaylists();
        } catch { this._flash('Erreur création playlist'); }
    }

    async _showAddModal(track) {
        const pls = await fetch('/api/playlists').then(r => r.json()).catch(() => []);
        const modal = document.getElementById('add-modal');
        document.getElementById('add-modal-track-title').textContent =
            `${track.title}${track.artist ? ' — ' + track.artist : ''}`;
        const opts = document.getElementById('add-modal-opts');
        opts.innerHTML = '';

        const qBtn = document.createElement('button');
        qBtn.className = 'add-opt';
        qBtn.innerHTML = '▶&ensp;File d\'attente';
        qBtn.addEventListener('click', () => { this.addToQueue(track); modal.classList.add('hidden'); });
        opts.appendChild(qBtn);

        if (pls.length) {
            const sep = document.createElement('span');
            sep.className = 'add-sep';
            sep.textContent = 'Ajouter à une playlist';
            opts.appendChild(sep);
            pls.forEach(pl => {
                const btn = document.createElement('button');
                btn.className = 'add-opt';
                btn.textContent = `♡  ${pl.name}`;
                btn.addEventListener('click', async () => {
                    await fetch(`/api/playlists/${pl.id}/tracks`, {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify(track)
                    });
                    this._flash(`Ajouté à "${pl.name}"`);
                    modal.classList.add('hidden');
                });
                opts.appendChild(btn);
            });
        }

        const newBtn = document.createElement('button');
        newBtn.className = 'add-opt add-new-pl';
        newBtn.textContent = '+ Nouvelle playlist';
        newBtn.addEventListener('click', () => {
            modal.classList.add('hidden');
            this._openKeyboardForPlaylist(track);
        });
        opts.appendChild(newBtn);
        modal.classList.remove('hidden');
    }

    async _showAlbumAddModal(tracks) {
        const pls  = await fetch('/api/playlists').then(r => r.json()).catch(() => []);
        const modal = document.getElementById('add-modal');
        document.getElementById('add-modal-track-title').textContent =
            `${tracks.length} titres — ${tracks[0]?.artist?.name || ''}`;
        const opts = document.getElementById('add-modal-opts');
        opts.innerHTML = '';

        const qBtn = document.createElement('button');
        qBtn.className = 'add-opt';
        qBtn.innerHTML = '▶&ensp;Ajouter à la file d\'attente';
        qBtn.addEventListener('click', () => {
            tracks.forEach(t => this.addToQueue(t));
            this._flash(`${tracks.length} titres ajoutés`);
            modal.classList.add('hidden');
        });
        opts.appendChild(qBtn);

        if (pls.length) {
            const sep = document.createElement('span');
            sep.className = 'add-sep';
            sep.textContent = 'Ajouter à une playlist';
            opts.appendChild(sep);
            pls.forEach(pl => {
                const btn = document.createElement('button');
                btn.className = 'add-opt';
                btn.textContent = `♡  ${pl.name}`;
                btn.addEventListener('click', async () => {
                    for (const t of tracks) {
                        await fetch(`/api/playlists/${pl.id}/tracks`, {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify(t)
                        });
                    }
                    this._flash(`${tracks.length} titres ajoutés à "${pl.name}"`);
                    modal.classList.add('hidden');
                });
                opts.appendChild(btn);
            });
        }
        modal.classList.remove('hidden');
    }

    _showLoading() { document.getElementById('loading').classList.remove('hidden'); }
    _hideLoading() { document.getElementById('loading').classList.add('hidden'); }

    _flash(text) {
        let el = document.getElementById('flash-msg');
        if (!el) {
            el = Object.assign(document.createElement('div'), { id: 'flash-msg' });
            el.style.cssText = 'position:fixed;bottom:96px;left:50%;transform:translateX(-50%);'
                + 'background:#ff2244;color:#fff;padding:8px 20px;border-radius:50px;'
                + 'font-weight:700;font-size:0.85rem;z-index:999;pointer-events:none;transition:opacity 0.4s;';
            document.body.appendChild(el);
        }
        el.textContent   = text;
        el.style.opacity = '1';
        clearTimeout(this._ft);
        this._ft = setTimeout(() => el.style.opacity = '0', 2800);
    }
}
