"""
Jukezer — serveur Flask + yt-dlp + bibliothèque locale
Lance avec : python server.py
"""
import os, io, json, time, hashlib, threading, subprocess, ctypes
from pathlib import Path

# SoundVolumeView.exe (NirSoft) à placer dans le dossier du projet
_SVV      = Path(__file__).parent / 'SoundVolumeView.exe'
_MIC_GUID  = '3f8044e8-11b1-4e68-b6f8-580820bc56bd'
_MIC_NAME  = None   # mis en cache au premier appel

def _get_capture_name() -> str:
    """Trouve le nom du périphérique en interrogeant SoundVolumeView."""
    global _MIC_NAME
    if _MIC_NAME:
        return _MIC_NAME
    if not _SVV.exists():
        return ''
    tmp = Path(__file__).parent / '_mic_list.csv'
    try:
        subprocess.run([str(_SVV), '/scomma', str(tmp)],
                      creationflags=subprocess.CREATE_NO_WINDOW, timeout=5)
        with open(tmp, 'r', encoding='utf-8-sig', errors='replace') as f:
            for line in f:
                if _MIC_GUID in line.lower():
                    name = line.split(',')[0].strip()
                    if name:
                        print(f'[mic] périphérique trouvé : {name}')
                        _MIC_NAME = name
                        tmp.unlink(missing_ok=True)
                        return name
        print(f'[mic] GUID {_MIC_GUID} non trouvé dans la liste SoundVolumeView')
        tmp.unlink(missing_ok=True)
    except Exception as e:
        print(f'[mic] SVV list: {e}')
    return ''

def _set_listen(enabled: bool):
    """Active/désactive 'Écouter ce périphérique' via SoundVolumeView.exe."""
    if not _SVV.exists():
        print(f'[mic] SoundVolumeView.exe introuvable dans {_SVV.parent}')
        return
    device = _get_capture_name()
    if not device:
        print('[mic] aucun périphérique d\'entrée actif trouvé')
        return
    try:
        subprocess.Popen(
            [str(_SVV), '/SetListenToThisDevice', device, '1' if enabled else '0'],
            creationflags=subprocess.CREATE_NO_WINDOW
        )
        print(f'[mic] listen={enabled} → {device}')
    except Exception as e:
        print(f'[mic] listen error: {e}')

from werkzeug.utils import secure_filename

import requests as req
import yt_dlp
import mutagen
from mutagen.mp3 import MP3
from mutagen.id3 import ID3, APIC, TIT2, TPE1, TALB, TRCK

from flask import Flask, jsonify, send_from_directory, request, Response
from flask_sock import Sock
from dotenv import load_dotenv

load_dotenv()

app = Flask(__name__, static_folder='public', static_url_path='')
app.config['MAX_CONTENT_LENGTH'] = 500 * 1024 * 1024  # 500 Mo max upload
sock = Sock(app)

ws_clients = set()
ws_lock    = threading.Lock()

DEEZER     = 'https://api.deezer.com'
MUSIC_DIR    = Path('music')
COVERS_DIR   = Path('public/covers')
LIBRARY_F    = Path('library.json')
PLAYLISTS_F  = Path('playlists.json')
APK_DIR      = Path('android')

MUSIC_DIR.mkdir(exist_ok=True)
COVERS_DIR.mkdir(exist_ok=True)

CACHE      = {}
CACHE_TTL  = 4 * 3600
CACHE_LOCK = threading.Lock()


# ── Helpers bibliothèque ────────────────────────────────────────────
def load_library():
    if LIBRARY_F.exists():
        return json.loads(LIBRARY_F.read_text(encoding='utf-8'))
    return []

def save_library(lib):
    LIBRARY_F.write_text(json.dumps(lib, ensure_ascii=False, indent=2), encoding='utf-8')

def extract_metadata(filepath: Path, filename: str) -> dict:
    track_id = hashlib.md5(filename.encode()).hexdigest()
    track = {
        'id':       track_id,
        'file':     filename,
        'title':    filepath.stem,
        'artist':   'Inconnu',
        'album':    '',
        'duration': 0,
        'cover':    None,
        'source':   'local',
    }
    try:
        audio = MP3(str(filepath))
        track['duration'] = int(audio.info.length)
    except Exception:
        pass
    try:
        tags = ID3(str(filepath))
        if 'TIT2' in tags: track['title']  = str(tags['TIT2']).strip()
        if 'TPE1' in tags: track['artist'] = str(tags['TPE1']).strip()
        if 'TALB' in tags: track['album']  = str(tags['TALB']).strip()
        # Pochette embarquée
        for key in tags.keys():
            if key.startswith('APIC'):
                cover_file = COVERS_DIR / f'{track_id}.jpg'
                cover_file.write_bytes(tags[key].data)
                track['cover'] = f'/covers/{track_id}.jpg'
                break
    except Exception:
        pass
    return track

def load_playlists():
    if PLAYLISTS_F.exists():
        return json.loads(PLAYLISTS_F.read_text(encoding='utf-8'))
    return []

def save_playlists(pls):
    PLAYLISTS_F.write_text(json.dumps(pls, ensure_ascii=False, indent=2), encoding='utf-8')

def auto_cover(title: str, artist: str, track_id: str) -> str | None:
    """Cherche automatiquement une pochette sur Deezer puis iTunes."""
    q = f'{title} {artist}'
    # Deezer
    try:
        r = req.get(f'{DEEZER}/search', params={'q': q, 'limit': 1}, timeout=5)
        data = r.json().get('data', [])
        if data:
            url = data[0].get('album', {}).get('cover_xl') or data[0].get('album', {}).get('cover_medium')
            if url:
                return _download_cover(url, track_id)
    except Exception:
        pass
    # iTunes
    try:
        r = req.get('https://itunes.apple.com/search',
                    params={'term': q, 'entity': 'album', 'limit': 1}, timeout=5)
        results = r.json().get('results', [])
        if results:
            url = results[0].get('artworkUrl100', '').replace('100x100bb', '600x600bb')
            if url:
                return _download_cover(url, track_id)
    except Exception:
        pass
    return None

def _download_cover(url: str, track_id: str) -> str | None:
    try:
        r = req.get(url, timeout=8)
        if r.status_code == 200:
            path = COVERS_DIR / f'{track_id}.jpg'
            path.write_bytes(r.content)
            return f'/covers/{track_id}.jpg'
    except Exception:
        pass
    return None


# ── WebSocket relay ────────────────────────────────────────────────
@sock.route('/ws')
def websocket_relay(ws):
    with ws_lock:
        ws_clients.add(ws)
    try:
        while True:
            data = ws.receive()
            if data is None:
                break
            # Mute/unmute entrée micro Windows selon état bouton tablette
            if isinstance(data, str):
                try:
                    msg = json.loads(data)
                    if msg.get('type') == 'screen-sleep':
                        threading.Thread(target=lambda: ctypes.windll.user32.SendMessageW(
                            -1, 0x0112, 0xF170, 2), daemon=True).start()
                    elif msg.get('type') == 'screen-wake':
                        def _wake():
                            ctypes.windll.user32.mouse_event(0x0001, 0, 1, 0, 0)
                            ctypes.windll.user32.mouse_event(0x0001, 0, -1, 0, 0)
                        threading.Thread(target=_wake, daemon=True).start()
                    elif msg.get('type') == 'bluetooth-on':
                        threading.Thread(target=_set_listen, args=(True,), daemon=True).start()
                    elif msg.get('type') == 'bluetooth-off':
                        threading.Thread(target=_set_listen, args=(False,), daemon=True).start()
                except Exception:
                    pass
            with ws_lock:
                targets = ws_clients - {ws}
            dead = set()
            for client in targets:
                try:
                    client.send(data)
                except Exception:
                    dead.add(client)
            if dead:
                with ws_lock:
                    ws_clients.difference_update(dead)
    except Exception:
        pass
    finally:
        with ws_lock:
            ws_clients.discard(ws)


# ── Pages ───────────────────────────────────────────────────────────
@app.route('/')
def index():
    return send_from_directory('public', 'jukebox.html')

@app.route('/admin')
def admin():
    return send_from_directory('public', 'admin.html')

@app.route('/config')
def config():
    return jsonify({'appId': ''})


# ── Proxy API Deezer ────────────────────────────────────────────────
@app.route('/api/<path:endpoint>')
def deezer_proxy(endpoint):
    if endpoint.startswith(('upload', 'library', 'cover', 'resolve', 'stream', 'prefetch', 'music', 'lyrics', 'playlists')):
        return jsonify({'error': 'route réservée'}), 400
    params = request.args.to_dict()
    params['output'] = 'json'
    try:
        r = req.get(f'{DEEZER}/{endpoint}', params=params, timeout=6)
        return jsonify(r.json())
    except Exception as e:
        return jsonify({'error': str(e)}), 502


# ── Bibliothèque locale ─────────────────────────────────────────────
@app.route('/api/library', methods=['GET'])
def get_library():
    return jsonify(load_library())

@app.route('/api/library/<track_id>', methods=['PUT'])
def update_track(track_id):
    data = request.json
    lib  = load_library()
    for t in lib:
        if t['id'] == track_id:
            for field in ('title', 'artist', 'album'):
                if field in data:
                    t[field] = data[field]
            break
    save_library(lib)
    return jsonify({'ok': True})

@app.route('/api/library/<track_id>', methods=['DELETE'])
def delete_track(track_id):
    lib = load_library()
    track = next((t for t in lib if t['id'] == track_id), None)
    if track:
        (MUSIC_DIR / track['file']).unlink(missing_ok=True)
        (COVERS_DIR / f"{track_id}.jpg").unlink(missing_ok=True)
    lib = [t for t in lib if t['id'] != track_id]
    save_library(lib)
    return jsonify({'ok': True})


# ── Upload MP3 ──────────────────────────────────────────────────────
@app.route('/api/upload', methods=['POST'])
def upload():
    files  = request.files.getlist('files')
    added  = []
    lib    = load_library()
    ids    = {t['id'] for t in lib}

    for f in files:
        if not f.filename.lower().endswith('.mp3'):
            continue
        filename = secure_filename(f.filename)
        filepath = MUSIC_DIR / filename
        # Évite les doublons de nom
        stem, suffix = filepath.stem, filepath.suffix
        counter = 1
        while filepath.exists():
            filepath = MUSIC_DIR / f'{stem}_{counter}{suffix}'
            filename = filepath.name
            counter += 1

        f.save(str(filepath))
        track = extract_metadata(filepath, filename)

        if track['id'] in ids:
            continue  # déjà dans la lib

        # Cherche une pochette automatiquement si absente
        if not track['cover']:
            track['cover'] = auto_cover(track['title'], track['artist'], track['id'])

        lib.append(track)
        ids.add(track['id'])
        added.append(track)

    save_library(lib)
    return jsonify({'added': len(added), 'tracks': added})


# ── Recherche de pochette en ligne ──────────────────────────────────
@app.route('/api/cover-search')
def cover_search():
    title  = request.args.get('title', '').strip()
    artist = request.args.get('artist', '').strip()
    q      = f'{title} {artist}'
    results = []

    # Deezer
    try:
        r = req.get(f'{DEEZER}/search', params={'q': q, 'limit': 6}, timeout=5)
        for item in r.json().get('data', []):
            url = item.get('album', {}).get('cover_xl') or item.get('album', {}).get('cover_medium')
            if url:
                results.append({'url': url, 'source': 'Deezer',
                                'label': f"{item.get('title','')} — {item.get('artist',{}).get('name','')}"})
    except Exception:
        pass

    # iTunes
    try:
        r = req.get('https://itunes.apple.com/search',
                    params={'term': q, 'entity': 'album', 'limit': 4}, timeout=5)
        for item in r.json().get('results', []):
            url = item.get('artworkUrl100', '').replace('100x100bb', '600x600bb')
            if url:
                results.append({'url': url, 'source': 'iTunes',
                                'label': f"{item.get('collectionName','')} — {item.get('artistName','')}"})
    except Exception:
        pass

    return jsonify({'results': results[:8]})


@app.route('/api/set-cover', methods=['POST'])
def set_cover():
    data     = request.json
    track_id = data.get('id')
    cover_url = data.get('url')

    cover_path = _download_cover(cover_url, track_id)
    if not cover_path:
        return jsonify({'error': 'Téléchargement échoué'}), 502

    lib = load_library()
    for t in lib:
        if t['id'] == track_id:
            t['cover'] = cover_path
            break
    save_library(lib)
    return jsonify({'cover': cover_path})


# ── Lecture de musique locale ───────────────────────────────────────
@app.route('/music/<path:filename>')
def serve_music(filename):
    return send_from_directory('music', filename)


# ── Paroles synchronisées (LRCLIB) ─────────────────────────────────
@app.route('/api/lyrics')
def get_lyrics():
    import re
    title  = request.args.get('title', '').strip()
    artist = request.args.get('artist', '').strip()
    if not title:
        return jsonify({'error': 'title manquant'}), 400

    # Variantes du titre : retire parenthèses/crochets (feat., with, live, remaster…)
    clean = re.sub(r'\s*[\(\[].*?[\)\]]\s*', ' ', title).strip() or title
    # Retire aussi les tirets de version longue : "Titre - Version Live" → "Titre"
    short = re.sub(r'\s*[-–—].*$', '', clean).strip() or clean

    HEADERS = {'User-Agent': 'Jukezer/1.0'}

    def _get(track, art=''):
        """Correspondance exacte lrclib /api/get."""
        params = {'track_name': track}
        if art:
            params['artist_name'] = art
        try:
            r = req.get('https://lrclib.net/api/get', params=params,
                        timeout=8, headers=HEADERS)
            if r.status_code == 200:
                d = r.json()
                if d.get('syncedLyrics') or d.get('plainLyrics'):
                    return d
        except Exception:
            pass
        return None

    def _search(q):
        """Recherche floue lrclib /api/search, préfère les paroles synchronisées."""
        try:
            r = req.get('https://lrclib.net/api/search', params={'q': q},
                        timeout=8, headers=HEADERS)
            if r.status_code == 200:
                results = r.json()
                for item in results:
                    if item.get('syncedLyrics'):
                        return item
                for item in results:
                    if item.get('plainLyrics'):
                        return item
        except Exception:
            pass
        return None

    try:
        data = (
            _get(clean, artist)             # titre nettoyé + artiste
            or _get(title, artist)          # titre original + artiste
            or _get(short, artist)          # titre court + artiste
            or _get(clean)                  # titre nettoyé sans artiste
            or _search(f'{clean} {artist}') # recherche floue titre + artiste
            or _search(clean)               # recherche floue titre seul
        )
        if not data:
            return jsonify({'synced': None, 'plain': None}), 404
        return jsonify({'synced': data.get('syncedLyrics'), 'plain': data.get('plainLyrics')})
    except Exception as e:
        return jsonify({'error': str(e)}), 502


# ── Téléchargement APK tablette ─────────────────────────────────────
@app.route('/download/apk')
def download_apk():
    apk = APK_DIR / 'jukezer-tablet.apk'
    if not apk.exists():
        return jsonify({'error': 'APK non disponible'}), 404
    return send_from_directory('android', 'jukezer-tablet.apk',
                               as_attachment=True,
                               download_name='jukezer-tablet.apk',
                               mimetype='application/vnd.android.package-archive')


# ── Playlists ──────────────────────────────────────────────────
@app.route('/api/playlists', methods=['GET'])
def get_playlists():
    return jsonify(load_playlists())

@app.route('/api/playlists', methods=['POST'])
def create_playlist():
    name = (request.json or {}).get('name', '').strip()
    if not name:
        return jsonify({'error': 'Nom requis'}), 400
    pl = {'id': hashlib.md5(f'{name}{time.time()}'.encode()).hexdigest()[:10],
          'name': name, 'tracks': []}
    pls = load_playlists()
    pls.append(pl)
    save_playlists(pls)
    return jsonify(pl), 201

@app.route('/api/playlists/<pl_id>', methods=['DELETE'])
def delete_playlist(pl_id):
    save_playlists([p for p in load_playlists() if p['id'] != pl_id])
    return jsonify({'ok': True})

@app.route('/api/playlists/<pl_id>/tracks', methods=['POST'])
def add_playlist_track(pl_id):
    track = request.json or {}
    pls = load_playlists()
    for pl in pls:
        if pl['id'] == pl_id:
            if not any(t['title'] == track.get('title') and t['artist'] == track.get('artist')
                       for t in pl['tracks']):
                pl['tracks'].append({k: track.get(k, '') for k in ('title','artist','cover','file','source')})
            break
    save_playlists(pls)
    return jsonify({'ok': True})

@app.route('/api/playlists/<pl_id>/tracks/<int:idx>', methods=['DELETE'])
def remove_playlist_track(pl_id, idx):
    pls = load_playlists()
    for pl in pls:
        if pl['id'] == pl_id:
            if 0 <= idx < len(pl['tracks']):
                pl['tracks'].pop(idx)
            break
    save_playlists(pls)
    return jsonify({'ok': True})


# ── yt-dlp : résolution + stream YouTube ───────────────────────────
def _ytdlp_resolve(query):
    ydl_opts = {
        'format':         'bestaudio[ext=m4a]/bestaudio[ext=webm]/bestaudio/best',
        'quiet':          True,
        'no_warnings':    True,
        'noplaylist':     True,
        'ignoreerrors':   True,
        'socket_timeout': 10,
    }
    with yt_dlp.YoutubeDL(ydl_opts) as ydl:
        info = ydl.extract_info(f'ytsearch3:{query}', download=False)
        if not info or not info.get('entries'):
            return None
        for entry in info['entries']:
            if not entry:
                continue
            try:
                formats = entry.get('formats', [])
                audio   = [f for f in formats if f.get('vcodec') == 'none' and f.get('url')]
                if not audio:
                    audio = [f for f in formats if f.get('url')]
                if not audio:
                    continue
                best = sorted(audio, key=lambda f: f.get('abr', 0) or 0, reverse=True)[0]
                return {'url': best['url'], 'mime': best.get('audio_codec', 'audio/webm'),
                        'title': entry.get('title', ''), 'duration': entry.get('duration', 0),
                        'thumbnail': entry.get('thumbnail', ''),
                        'video_id': entry.get('id', '')}
            except Exception:
                continue
        return None

def _resolve_and_cache(q):
    key = hashlib.md5(q.lower().encode()).hexdigest()
    with CACHE_LOCK:
        if key in CACHE and CACHE[key]['expires'] > time.time():
            return
    try:
        meta = _ytdlp_resolve(q)
        if meta:
            with CACHE_LOCK:
                CACHE[key] = {'url': meta['url'], 'mime': meta['mime'],
                              'meta': meta, 'expires': time.time() + CACHE_TTL}
    except Exception:
        pass

@app.route('/api/resolve')
def resolve():
    q   = request.args.get('q', '').strip()
    if not q:
        return jsonify({'error': 'Paramètre q manquant'}), 400
    key = hashlib.md5(q.lower().encode()).hexdigest()
    now = time.time()
    with CACHE_LOCK:
        if key in CACHE and CACHE[key]['expires'] > now:
            m = CACHE[key]['meta']
            return jsonify({'key': key, 'title': m['title'], 'duration': m['duration'],
                            'thumbnail': m['thumbnail'], 'video_id': m.get('video_id', '')})
    try:
        meta = _ytdlp_resolve(q)
        if not meta:
            return jsonify({'error': 'Introuvable sur YouTube'}), 404
        with CACHE_LOCK:
            CACHE[key] = {'url': meta['url'], 'mime': meta['mime'],
                          'meta': meta, 'expires': now + CACHE_TTL}
        return jsonify({'key': key, 'title': meta['title'], 'duration': meta['duration'],
                        'thumbnail': meta['thumbnail'], 'video_id': meta.get('video_id', '')})
    except Exception as e:
        return jsonify({'error': str(e)}), 500

@app.route('/api/prefetch')
def prefetch():
    q = request.args.get('q', '').strip()
    if q:
        threading.Thread(target=_resolve_and_cache, args=(q,), daemon=True).start()
    return ('', 204)

@app.route('/api/stream/<key>')
def stream(key):
    with CACHE_LOCK:
        entry = CACHE.get(key)
    if not entry or entry['expires'] < time.time():
        return jsonify({'error': 'Clé expirée'}), 404
    headers = {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 '
                      '(KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36',
    }
    if 'Range' in request.headers:
        headers['Range'] = request.headers['Range']
    try:
        r = req.get(entry['url'], headers=headers, stream=True, timeout=(5, None))
        resp_headers = {
            'Content-Type':  r.headers.get('Content-Type', 'audio/webm'),
            'Accept-Ranges': 'bytes',
            'Cache-Control': 'no-cache',
        }
        for h in ('Content-Length', 'Content-Range'):
            if h in r.headers:
                resp_headers[h] = r.headers[h]
        return Response((c for c in r.iter_content(8192) if c),
                        headers=resp_headers, status=r.status_code)
    except Exception as e:
        return jsonify({'error': str(e)}), 502


if __name__ == '__main__':
    port = int(os.getenv('PORT', 3000))
    print(f'\n  Jukezer démarré !')
    print(f'  Jukebox  : http://localhost:{port}')
    print(f'  Admin    : http://localhost:{port}/admin')
    print(f'  Animation: http://localhost:{port}/animation.html\n')
    app.run(host='0.0.0.0', port=port, debug=False, threaded=True)
