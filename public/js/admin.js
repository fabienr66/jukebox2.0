class JukezerAdmin {
    constructor() {
        this.library      = [];
        this.sortCol      = 'artist';
        this.sortAsc      = true;
        this.filterText   = '';
        this.modalTrackId = null;
        this._ws          = null;
        this._eqSettings  = { bass: 0, mid: 0, treble: 0 };
    }

    async init() {
        this._bindDrop();
        this._bindFilter();
        this._bindModal();
        this._bindEQ();
        this._connectWS();
        await this._loadLibrary();
    }

    // ── WebSocket (pour envoyer EQ à la page animation) ──────────
    _connectWS() {
        const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
        this._ws = new WebSocket(`${proto}//${location.host}/ws`);
        this._ws.onopen  = () => this._eqStatus('Connecté au PC');
        this._ws.onclose = () => {
            this._eqStatus('Déconnecté');
            setTimeout(() => this._connectWS(), 3000);
        };
        this._ws.onerror = () => this._ws.close();
    }

    _wsSend(msg) {
        if (this._ws?.readyState === WebSocket.OPEN) this._ws.send(JSON.stringify(msg));
    }

    _eqStatus(txt) {
        const el = document.getElementById('eq-status');
        if (el) el.textContent = txt;
    }

    // ── Égaliseur ─────────────────────────────────────────────────
    _bindEQ() {
        const bands = [
            { id: 'eq-bass',   valId: 'eq-bass-val',   key: 'bass' },
            { id: 'eq-mid',    valId: 'eq-mid-val',    key: 'mid'  },
            { id: 'eq-treble', valId: 'eq-treble-val', key: 'treble' },
        ];
        bands.forEach(({ id, valId, key }) => {
            const slider = document.getElementById(id);
            const valEl  = document.getElementById(valId);
            slider.addEventListener('input', () => {
                const v = parseInt(slider.value);
                valEl.textContent = (v >= 0 ? '+' : '') + v + ' dB';
                this._eqSettings[key] = v;
                this._sendEQ();
            });
        });
        document.getElementById('eq-reset').addEventListener('click', () => {
            bands.forEach(({ id, valId, key }) => {
                document.getElementById(id).value = 0;
                document.getElementById(valId).textContent = '0 dB';
                this._eqSettings[key] = 0;
            });
            this._sendEQ();
        });
    }

    _sendEQ() {
        this._wsSend({ type: 'eq', ...this._eqSettings });
    }

    // ── Chargement de la bibliothèque ─────────────────────────────
    async _loadLibrary() {
        const r   = await fetch('/api/library');
        this.library = await r.json();
        this._renderTable();
        this._updateStats();
    }

    _updateStats() {
        const el  = document.getElementById('header-stats');
        const dur = this.library.reduce((a, t) => a + (t.duration || 0), 0);
        el.textContent = `${this.library.length} titre${this.library.length !== 1 ? 's' : ''} · ${this._fmtDur(dur)}`;
    }

    // ── Drag & drop + sélecteur fichiers ─────────────────────────
    _bindDrop() {
        const zone  = document.getElementById('drop-zone');
        const input = document.getElementById('file-input');

        zone.addEventListener('dragover',  e => { e.preventDefault(); zone.classList.add('drag-over'); });
        zone.addEventListener('dragleave', () => zone.classList.remove('drag-over'));
        zone.addEventListener('drop', e => {
            e.preventDefault();
            zone.classList.remove('drag-over');
            this._uploadFiles([...e.dataTransfer.files]);
        });

        zone.addEventListener('click', e => {
            if (e.target.tagName !== 'LABEL' && e.target.tagName !== 'INPUT') input.click();
        });

        input.addEventListener('change', () => this._uploadFiles([...input.files]));
    }

    async _uploadFiles(files) {
        const mp3s = files.filter(f => f.name.toLowerCase().endsWith('.mp3'));
        if (!mp3s.length) return;

        const progress = document.getElementById('upload-progress');
        const bar      = document.getElementById('upload-bar');
        const status   = document.getElementById('upload-status');
        progress.classList.remove('hidden');
        bar.style.width = '0%';

        status.textContent = `Envoi de ${mp3s.length} fichier${mp3s.length !== 1 ? 's' : ''}…`;

        const form = new FormData();
        mp3s.forEach(f => form.append('files', f));

        let done = 0;
        try {
            bar.style.width = '50%';
            const r    = await fetch('/api/upload', { method: 'POST', body: form });
            const data = await r.json();
            this.library.push(...data.tracks);
            done = data.added;
        } catch (e) {
            console.error('Upload error', e);
        }

        status.textContent = `✓ ${done} titre${done !== 1 ? 's' : ''} ajouté${done !== 1 ? 's' : ''}`;
        bar.style.width    = '100%';
        setTimeout(() => progress.classList.add('hidden'), 3000);

        this._renderTable();
        this._updateStats();
    }

    // ── Rendu de la table ─────────────────────────────────────────
    _renderTable() {
        const body  = document.getElementById('library-body');
        const count = document.getElementById('track-count');

        let tracks = [...this.library];

        // Filtre
        if (this.filterText) {
            const q = this.filterText.toLowerCase();
            tracks = tracks.filter(t =>
                (t.title  || '').toLowerCase().includes(q) ||
                (t.artist || '').toLowerCase().includes(q) ||
                (t.album  || '').toLowerCase().includes(q)
            );
        }

        // Tri
        tracks.sort((a, b) => {
            const va = (a[this.sortCol] || '').toLowerCase();
            const vb = (b[this.sortCol] || '').toLowerCase();
            return this.sortAsc ? va.localeCompare(vb) : vb.localeCompare(va);
        });

        count.textContent = `(${tracks.length})`;

        if (!tracks.length) {
            body.innerHTML = '<tr><td colspan="6" class="empty-cell">Aucun titre trouvé</td></tr>';
            return;
        }

        body.innerHTML = '';
        tracks.forEach(t => body.appendChild(this._buildRow(t)));
    }

    _buildRow(t) {
        const tr = document.createElement('tr');
        tr.dataset.id = t.id;

        // Pochette
        const tdCover = document.createElement('td');
        tdCover.className = 'col-cover';
        if (t.cover) {
            const img = document.createElement('img');
            img.src = t.cover;
            img.className = 'cover-thumb';
            img.alt = '';
            img.addEventListener('click', () => this._openCoverModal(t));
            tdCover.appendChild(img);
        } else {
            const ph = document.createElement('div');
            ph.className = 'cover-thumb missing';
            ph.textContent = '🎵';
            ph.title = 'Cliquer pour chercher une pochette';
            ph.addEventListener('click', () => this._openCoverModal(t));
            tdCover.appendChild(ph);
        }

        // Titre
        const tdTitle = document.createElement('td');
        tdTitle.className = 'col-title';
        const inpTitle = document.createElement('input');
        inpTitle.type = 'text';
        inpTitle.className = 'editable';
        inpTitle.value = t.title || '';
        inpTitle.dataset.field = 'title';
        tdTitle.appendChild(inpTitle);

        // Artiste
        const tdArtist = document.createElement('td');
        tdArtist.className = 'col-artist';
        const inpArtist = document.createElement('input');
        inpArtist.type = 'text';
        inpArtist.className = 'editable';
        inpArtist.value = t.artist || '';
        inpArtist.dataset.field = 'artist';
        tdArtist.appendChild(inpArtist);

        // Album
        const tdAlbum = document.createElement('td');
        tdAlbum.className = 'col-album';
        const inpAlbum = document.createElement('input');
        inpAlbum.type = 'text';
        inpAlbum.className = 'editable';
        inpAlbum.value = t.album || '';
        inpAlbum.dataset.field = 'album';
        tdAlbum.appendChild(inpAlbum);

        // Durée
        const tdDur = document.createElement('td');
        tdDur.className = 'col-dur';
        tdDur.textContent = this._fmt(t.duration || 0);

        // Actions
        const tdAct = document.createElement('td');
        tdAct.className = 'col-actions';
        const actDiv = document.createElement('div');
        actDiv.className = 'action-btns';

        const btnCover = document.createElement('button');
        btnCover.className = 'btn-cover';
        btnCover.textContent = '🖼 Pochette';
        btnCover.addEventListener('click', () => this._openCoverModal(t));

        const btnSave = document.createElement('button');
        btnSave.className = 'btn-save';
        btnSave.textContent = '💾';
        btnSave.title = 'Enregistrer les modifications';
        btnSave.addEventListener('click', () => this._saveRow(t.id, tr));

        const btnDel = document.createElement('button');
        btnDel.className = 'btn-delete';
        btnDel.textContent = '🗑';
        btnDel.title = 'Supprimer';
        btnDel.addEventListener('click', () => this._deleteTrack(t.id, tr));

        actDiv.append(btnCover, btnSave, btnDel);
        tdAct.appendChild(actDiv);

        tr.append(tdCover, tdTitle, tdArtist, tdAlbum, tdDur, tdAct);
        return tr;
    }

    async _saveRow(id, tr) {
        const inputs = tr.querySelectorAll('.editable');
        const data   = {};
        inputs.forEach(inp => { data[inp.dataset.field] = inp.value.trim(); });

        try {
            await fetch(`/api/library/${id}`, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(data)
            });
            const t = this.library.find(x => x.id === id);
            if (t) Object.assign(t, data);
            tr.style.outline = '1px solid #22cc66';
            setTimeout(() => { tr.style.outline = ''; }, 1500);
        } catch (e) {
            console.error(e);
        }
    }

    async _deleteTrack(id, tr) {
        if (!confirm('Supprimer ce titre de la bibliothèque ?')) return;
        await fetch(`/api/library/${id}`, { method: 'DELETE' });
        this.library = this.library.filter(t => t.id !== id);
        tr.remove();
        this._updateStats();
    }

    // ── Filtre & tri ──────────────────────────────────────────────
    _bindFilter() {
        document.getElementById('filter-input').addEventListener('input', e => {
            this.filterText = e.target.value;
            this._renderTable();
        });

        document.querySelectorAll('th.sortable').forEach(th => {
            th.addEventListener('click', () => {
                const col = th.dataset.col;
                if (this.sortCol === col) this.sortAsc = !this.sortAsc;
                else { this.sortCol = col; this.sortAsc = true; }
                this._renderTable();
            });
        });
    }

    // ── Modale pochette ───────────────────────────────────────────
    _bindModal() {
        document.getElementById('modal-close').addEventListener('click', () => this._closeModal());
        document.getElementById('cover-modal').addEventListener('click', e => {
            if (e.target === e.currentTarget) this._closeModal();
        });
        document.getElementById('use-custom-url').addEventListener('click', () => {
            const url = document.getElementById('custom-url').value.trim();
            if (url) this._selectCover(url);
        });
    }

    async _openCoverModal(track) {
        this.modalTrackId = track.id;
        const modal = document.getElementById('cover-modal');
        const grid  = document.getElementById('cover-grid');
        document.getElementById('modal-title').textContent =
            `Pochette — ${track.title} · ${track.artist}`;
        document.getElementById('custom-url').value = '';
        grid.innerHTML = '<div class="spinner-sm"></div>';
        modal.classList.remove('hidden');

        try {
            const r = await fetch(
                `/api/cover-search?title=${encodeURIComponent(track.title)}&artist=${encodeURIComponent(track.artist)}`
            );
            const { results } = await r.json();
            grid.innerHTML = '';
            if (!results.length) {
                grid.textContent = 'Aucune pochette trouvée';
                return;
            }
            results.forEach(item => {
                const opt   = document.createElement('div');
                opt.className = 'cover-option';
                const img   = document.createElement('img');
                img.src     = item.url;
                img.alt     = '';
                img.loading = 'lazy';
                const lbl   = document.createElement('div');
                lbl.className = 'cover-label';
                lbl.textContent = `${item.source} · ${item.label}`;
                opt.append(img, lbl);
                opt.addEventListener('click', () => this._selectCover(item.url));
                grid.appendChild(opt);
            });
        } catch (e) {
            grid.textContent = 'Erreur lors de la recherche';
        }
    }

    async _selectCover(url) {
        try {
            const r    = await fetch('/api/set-cover', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ id: this.modalTrackId, url })
            });
            const data = await r.json();
            if (data.cover) {
                const t = this.library.find(x => x.id === this.modalTrackId);
                if (t) t.cover = data.cover;
                this._renderTable();
            }
        } catch (e) {
            console.error(e);
        }
        this._closeModal();
    }

    _closeModal() {
        document.getElementById('cover-modal').classList.add('hidden');
        this.modalTrackId = null;
    }

    // ── Helpers ───────────────────────────────────────────────────
    _fmt(s) {
        const m = Math.floor(s / 60), sec = s % 60;
        return `${m}:${sec.toString().padStart(2, '0')}`;
    }
    _fmtDur(s) {
        const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60);
        return h > 0 ? `${h}h${m.toString().padStart(2,'0')}` : `${m} min`;
    }
}
