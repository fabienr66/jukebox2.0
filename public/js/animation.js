class JukezerAnimation {
    constructor() {
        this.audio      = document.getElementById('audio');
        this.ws         = null;
        this.activated  = false;
        this.isPlaying  = false;
        this.bars       = [];
        this.BAR_COUNT  = 32;
        this.heights    = new Array(this.BAR_COUNT).fill(0);
        this.targetH    = new Array(this.BAR_COUNT).fill(0);
        this.phase      = 0;
        this._analyzer  = null;
        this._freqData  = null;
        // Karaoké
        this._lyrics       = [];
        this._lyricIdx     = -1;
        this._karaokeActive = false;
        // Égaliseur
        this._audioCtx     = null;
        this._eqConnected  = false;
        this._eqSettings   = { bass: 0, mid: 0, treble: 0 };
        this._bassFilter   = null;
        this._midFilter    = null;
        this._trebleFilter = null;
    }

    init() {
        this._buildEqualizer();
        this._animate();
        this._initAudioContext();
        this.activated = true;
        this._connect();
    }

    _initAudioContext() {
        // createMediaElementSource reroute l'audio via l'AudioContext :
        // si celui-ci est suspendu (pas de geste utilisateur), aucun son ne sort.
        // On n'utilise pas cette API — l'égaliseur fonctionne en mode synthétique.
        this.audio.addEventListener('play',       () => this._onPlay());
        this.audio.addEventListener('pause',      () => this._onPause());
        this.audio.addEventListener('ended',      () => this._onEnded());
        this.audio.addEventListener('timeupdate', () => this._onProgress());
        this.audio.addEventListener('error',      (e) => console.error('Audio error', e));
    }

    // ── WebSocket ─────────────────────────────────────────────────
    _connect() {
        const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
        this.ws = new WebSocket(`${proto}//${location.host}/ws`);

        this.ws.onopen = () => {
            this._send({ type: 'hello', role: 'player' });
        };
        this.ws.onmessage = (e) => {
            try { this._onMessage(JSON.parse(e.data)); } catch {}
        };
        this.ws.onclose = () => {
            this._setDot(false);
            if (this.activated) setTimeout(() => this._connect(), 3000);
        };
        this.ws.onerror = () => this.ws.close();
    }

    _send(msg) {
        if (this.ws && this.ws.readyState === WebSocket.OPEN) {
            this.ws.send(JSON.stringify(msg));
        }
    }

    _setDot(online) {
        const dot = document.getElementById('pc-dot');
        if (!dot) return;
        dot.className = online ? 'online' : 'offline';
        dot.title = online ? 'Tablette connectée' : 'Tablette non connectée';
    }

    // ── Messages entrants (depuis la tablette) ────────────────────
    async _onMessage(msg) {
        switch (msg.type) {
            case 'hello':
                if (msg.role === 'controller') {
                    this._setDot(true);
                    this._send({ type: 'hello', role: 'player' });
                }
                break;
            case 'ping':
                this._send({ type: 'pong' });
                this._setDot(true);
                break;
            case 'play-track':
                await this._playTrack(msg.track);
                if (this._karaokeActive) {
                    // Reset paroles en attendant les nouvelles (envoyées par la tablette)
                    this._lyrics   = [];
                    this._lyricIdx = -1;
                    document.getElementById('karaoke-lines').innerHTML = '';
                }
                break;
            case 'karaoke-show':
                this._karaokeActive = true;
                this._lyrics        = msg.lyrics || [];
                this._lyricIdx      = -1;
                this._showKaraoke();
                break;
            case 'karaoke-hide':
                this._hideKaraoke();
                break;
            case 'toggle-play':
                this._togglePlay();
                break;
            case 'restart':
                this.audio.currentTime = 0;
                break;
            case 'set-volume':
                this.audio.volume = Math.max(0, Math.min(1, msg.value));
                break;
            case 'seek':
                if (this.audio.duration) {
                    this.audio.currentTime = msg.pct * this.audio.duration;
                }
                break;
            case 'eq':
                this._eqSettings = { bass: msg.bass || 0, mid: msg.mid || 0, treble: msg.treble || 0 };
                if (this._eqConnected) this._applyEQ();
                else this._connectEQ();
                break;
        }
    }

    // ── Lecture audio ─────────────────────────────────────────────
    async _playTrack(track) {
        this._showTrack(track);
        try {
            if (track.source === 'local') {
                this._hideVideo();
                this.audio.src = `/music/${encodeURIComponent(track.file)}`;
            } else {
                const q          = `${track.title} ${track.artist}`;
                const controller = new AbortController();
                const tid        = setTimeout(() => controller.abort(), 30000);
                let res;
                try {
                    res = await fetch(`/api/resolve?q=${encodeURIComponent(q)}`, { signal: controller.signal });
                } finally {
                    clearTimeout(tid);
                }
                const data = await res.json();
                if (data.error) throw new Error(data.error);
                if (data.video_id) this._showVideo(data.video_id);
                else               this._hideVideo();
                this.audio.src = `/api/stream/${data.key}`;
            }
            try {
                await this.audio.play();
            } catch (e) {
                if (e.name === 'NotAllowedError') {
                    // Démarrage muet (toujours autorisé par Chrome) puis unmute immédiat
                    this.audio.muted = true;
                    await this.audio.play();
                    this.audio.muted = false;
                } else {
                    throw e;
                }
            }
            this._connectEQ(); // connexion différée après play réussi
        } catch (e) {
            console.error('playTrack:', e);
            this._send({ type: 'error', message: e.message });
        }
    }

    // ── Égaliseur audio (Web Audio API) ──────────────────────────
    async _connectEQ() {
        if (this._eqConnected) return;
        try {
            this._audioCtx = new AudioContext();
            if (this._audioCtx.state === 'suspended') {
                await Promise.race([
                    this._audioCtx.resume(),
                    new Promise(r => setTimeout(r, 2000))
                ]);
            }
            if (this._audioCtx.state !== 'running') {
                await this._audioCtx.close().catch(() => {});
                this._audioCtx = null;
                return; // dégradation silencieuse : audio passe par <audio> normalement
            }

            const src = this._audioCtx.createMediaElementSource(this.audio);
            this._bassFilter = this._audioCtx.createBiquadFilter();
            this._bassFilter.type = 'lowshelf';
            this._bassFilter.frequency.value = 200;

            this._midFilter = this._audioCtx.createBiquadFilter();
            this._midFilter.type = 'peaking';
            this._midFilter.frequency.value = 1000;
            this._midFilter.Q.value = 0.5;

            this._trebleFilter = this._audioCtx.createBiquadFilter();
            this._trebleFilter.type = 'highshelf';
            this._trebleFilter.frequency.value = 5000;

            src.connect(this._bassFilter);
            this._bassFilter.connect(this._midFilter);
            this._midFilter.connect(this._trebleFilter);
            this._trebleFilter.connect(this._audioCtx.destination);

            // Auto-reprise si le contexte se suspend (fermeture d'onglet, etc.)
            this._audioCtx.addEventListener('statechange', () => {
                if (this._audioCtx?.state === 'suspended') {
                    this._audioCtx.resume().catch(() => {});
                }
            });

            this._eqConnected = true;
            this._applyEQ();
        } catch (e) {
            console.error('EQ setup failed:', e);
            if (this._audioCtx) { this._audioCtx.close().catch(() => {}); this._audioCtx = null; }
        }
    }

    _applyEQ() {
        if (!this._eqConnected) return;
        this._bassFilter.gain.value   = this._eqSettings.bass;
        this._midFilter.gain.value    = this._eqSettings.mid;
        this._trebleFilter.gain.value = this._eqSettings.treble;
    }


    _unlockAudio() {
        return new Promise(resolve => {
            const overlay = document.getElementById('unlock-overlay');
            overlay.classList.remove('hidden');
            overlay.addEventListener('click', async () => {
                overlay.classList.add('hidden');
                if (this._audioCtx?.state === 'suspended') {
                    await Promise.race([
                        this._audioCtx.resume(),
                        new Promise(r => setTimeout(r, 1500))
                    ]).catch(() => {});
                }
                resolve();
            }, { once: true });
        });
    }

    // ── Clip YouTube ──────────────────────────────────────────────
    _showVideo(videoId) {
        const col   = document.getElementById('video-col');
        const frame = document.getElementById('yt-frame');
        const ps    = document.getElementById('player-screen');
        // Paramètres : autoplay, muet, sans contrôles, loop, sans suggestions
        frame.src = `https://www.youtube.com/embed/${videoId}`
                  + `?autoplay=1&mute=1&controls=0&loop=1&playlist=${videoId}&rel=0&iv_load_policy=3`;
        col.classList.remove('hidden');
        ps.classList.add('has-video');
    }

    _hideVideo() {
        const col   = document.getElementById('video-col');
        const frame = document.getElementById('yt-frame');
        const ps    = document.getElementById('player-screen');
        frame.src = '';
        col.classList.add('hidden');
        ps.classList.remove('has-video');
    }

    _togglePlay() {
        if (this.isPlaying) {
            this.audio.pause();
        } else if (this.audio.src) {
            this.audio.play().catch(console.error);
        }
    }

    // ── Événements audio → vers tablette ─────────────────────────
    _onPlay() {
        this.isPlaying = true;
        document.querySelector('.cover-container')?.classList.add('playing');
        this._send({ type: 'play' });
    }

    _onPause() {
        this.isPlaying = false;
        document.querySelector('.cover-container')?.classList.remove('playing');
        this._send({ type: 'pause' });
    }

    _onEnded() {
        this.isPlaying = false;
        document.querySelector('.cover-container')?.classList.remove('playing');
        this._send({ type: 'ended' });
    }

    _onProgress() {
        const cur = this.audio.currentTime, tot = this.audio.duration;
        if (!tot) return;
        const pct = (cur / tot) * 100;
        document.getElementById('anim-progress').style.width = pct + '%';
        document.getElementById('anim-current').textContent  = this._fmt(cur);
        document.getElementById('anim-total').textContent    = this._fmt(tot);
        this._syncLyric(cur);
        this._send({ type: 'position', current: cur, total: tot, pct });
    }

    // ── Affichage piste ───────────────────────────────────────────
    _showTrack(track) {
        document.getElementById('idle-screen').classList.add('hidden');
        document.getElementById('player-screen').classList.remove('hidden');

        document.getElementById('anim-title').textContent  = track.title  || '—';
        document.getElementById('anim-artist').textContent = track.artist || '—';
        document.getElementById('anim-progress').style.width = '0%';
        document.getElementById('anim-current').textContent  = '0:00';
        document.getElementById('anim-total').textContent    = '0:00';
        document.getElementById('no-lyrics-badge').classList.add('hidden');

        const coverUrl = track.cover || '';
        if (coverUrl) {
            document.getElementById('bg-blur').style.backgroundImage = `url('${coverUrl}')`;
            document.getElementById('album-cover').src = coverUrl;
        }

        ['anim-title', 'anim-artist'].forEach(id => {
            const el = document.getElementById(id);
            el.style.animation = 'none';
            el.offsetHeight;
            el.style.animation = '';
        });
    }

    // ── Égaliseur ─────────────────────────────────────────────────
    _buildEqualizer() {
        const eq = document.getElementById('equalizer');
        for (let i = 0; i < this.BAR_COUNT; i++) {
            const bar = document.createElement('div');
            bar.className = 'eq-bar';
            eq.appendChild(bar);
            this.bars.push(bar);
        }
    }

    _animate() {
        this.phase += 0.03;

        if (this._analyzer && this.isPlaying) {
            this._analyzer.getByteFrequencyData(this._freqData);
            const step = this._freqData.length / this.BAR_COUNT;
            for (let i = 0; i < this.BAR_COUNT; i++) {
                this.targetH[i] = (this._freqData[Math.floor(i * step)] || 0) / 255;
            }
        } else {
            for (let i = 0; i < this.BAR_COUNT; i++) {
                this.targetH[i] = this.isPlaying
                    ? Math.max(0.04, 0.3 + Math.sin(this.phase * 1.2 + i * 0.35) * 0.25
                                         + Math.sin(this.phase * 2.5 + i * 0.6) * 0.15
                                         + (Math.random() - 0.5) * 0.1)
                    : 0.03;
            }
        }

        const speed = this.isPlaying ? 0.22 : 0.06;
        for (let i = 0; i < this.BAR_COUNT; i++) {
            this.heights[i] += (this.targetH[i] - this.heights[i]) * speed;
            this.bars[i].style.height = Math.max(2, this.heights[i] * 100) + '%';
        }

        requestAnimationFrame(() => this._animate());
    }

    // ── Karaoké ───────────────────────────────────────────────────
    _showKaraoke() {
        const ps  = document.getElementById('player-screen');
        const col = document.getElementById('karaoke-col');

        if (!this._lyrics.length) {
            // Pas de paroles : repasse en mode normal, garde _karaokeActive pour la suite
            ps.classList.remove('has-karaoke');
            col.classList.add('hidden');
            document.getElementById('karaoke-lines').innerHTML = '';
            document.getElementById('no-lyrics-badge').classList.remove('hidden');
            return;
        }
        document.getElementById('no-lyrics-badge').classList.add('hidden');
        ps.classList.add('has-karaoke');
        col.classList.remove('hidden');
        this._drawLyricWindow();
    }

    _hideKaraoke() {
        this._karaokeActive = false;
        this._lyrics        = [];
        this._lyricIdx      = -1;
        document.getElementById('player-screen').classList.remove('has-karaoke');
        document.getElementById('karaoke-col').classList.add('hidden');
        document.getElementById('no-lyrics-badge').classList.add('hidden');
    }

    _drawLyricWindow() {
        const container = document.getElementById('karaoke-lines');
        container.innerHTML = '';
        if (!this._lyrics.length) return;

        const synced = this._lyrics[0].time >= 0;

        if (!synced) {
            this._lyrics.forEach(({ text }) => {
                const d = document.createElement('div');
                d.className = 'lyric-line next-1';
                d.textContent = text;
                container.appendChild(d);
            });
            return;
        }

        const idx = this._lyricIdx;

        if (idx < 0) {
            for (let i = 0; i < Math.min(3, this._lyrics.length); i++) {
                const d = document.createElement('div');
                d.className = `lyric-line ${i === 0 ? 'next-1' : 'next-2'}`;
                d.textContent = this._lyrics[i].text;
                container.appendChild(d);
            }
            return;
        }

        for (const [offset, cls] of [[-2,'past-2'],[-1,'past'],[0,'active'],[1,'next-1'],[2,'next-2']]) {
            const i = idx + offset;
            if (i < 0 || i >= this._lyrics.length) continue;
            const d = document.createElement('div');
            d.className = `lyric-line ${cls}`;
            d.textContent = this._lyrics[i].text;
            container.appendChild(d);
        }
    }

    _syncLyric(currentTime) {
        if (!this._karaokeActive || !this._lyrics.length || this._lyrics[0].time < 0) return;

        let idx = -1;
        for (let i = 0; i < this._lyrics.length; i++) {
            if (this._lyrics[i].time <= currentTime) idx = i;
            else break;
        }
        if (idx === this._lyricIdx) return;
        this._lyricIdx = idx;
        this._drawLyricWindow();
    }

    _fmt(s) {
        if (!s || isNaN(s)) return '0:00';
        const m = Math.floor(s / 60), sec = Math.floor(s % 60);
        return `${m}:${sec.toString().padStart(2, '0')}`;
    }
}
