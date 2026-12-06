/* ============================================================
   PUBLIC GOOGLE DRIVE CONFIG
   The API key is NOT stored in this repository. It is loaded at
   runtime from the public `site_settings` row (`main.googleApiKey`),
   which you set from Admin → Settings. Restrict the key by HTTP
   referrer in Google Cloud Console.
   ============================================================ */

const GDrivePublic = {
    apiKey: null,
    folders: {
        gallery: '17DB7TkZ9sj8kWdlKOiSXvznoTw4w979D',
        videos:  '1yQaFes32qV3bDHtHhVPBlpXXdMogpsPw'
    },

    // CDN URL — most reliable for <img> tags.
    // =s0 returns the TRUE ORIGINAL (no resize, no re-encode).
    imgUrl(fid) { return `https://lh3.googleusercontent.com/d/${fid}=s0`; },
    // Embed URL — for <iframe> video player
    embedUrl(fid) { return `https://drive.google.com/file/d/${fid}/preview`; },

    async ensureKey() {
        if (this.apiKey) return this.apiKey;

        try {
            if (window.Utils) {
                const s = Utils.getStorage(Utils.STORAGE_KEYS.SETTINGS, {}) || {};
                if (s.googleApiKey) return (this.apiKey = String(s.googleApiKey).trim());
            }
            if (typeof initSupabase === 'function') {
                const client = await initSupabase();
                const { data } = await client
                    .from('site_settings')
                    .select('value')
                    .eq('key', 'main')
                    .maybeSingle();
                const key = data && data.value && data.value.googleApiKey;
                if (key) {
                    this.apiKey = String(key).trim();
                    return this.apiKey;
                }
            }
        } catch (e) {
            console.warn('Drive API key lookup failed:', e.message || e);
        }

        throw new Error('Google Drive API key not configured');
    },

    async listPublic(folderId) {
        const key = await this.ensureKey();
        if (!folderId) throw new Error('Folder ID missing');

        const q = encodeURIComponent(`'${folderId}' in parents and trashed=false`);
        const fields = 'files(id,name,mimeType,createdTime)';
        const url = `https://www.googleapis.com/drive/v3/files?q=${q}&fields=${fields}&key=${key}&orderBy=createdTime desc&pageSize=200`;

        const res = await fetch(url);
        if (!res.ok) {
            const err = await res.text();
            console.error('Drive list error:', err);
            throw new Error(`Drive list failed: ${res.status}`);
        }
        const data = await res.json();
        return data.files || [];
    },

    async listGalleryItems() {
        const [photos, videos] = await Promise.all([
            this.listPublic(this.folders.gallery).catch(() => []),
            this.listPublic(this.folders.videos).catch(() => [])
        ]);

        const items = [];
        const parseName = (name) => {
            const clean = name.replace(/^\d+_/, '').replace(/\.[^.]+$/, '');
            const parts = clean.split('__');
            if (parts.length >= 2) {
                return {
                    title: parts[0].replace(/_/g, ' ') || 'Untitled',
                    description: parts[1] === 'no-desc' ? '' : parts[1].replace(/_/g, ' ')
                };
            }
            return { title: clean.replace(/_/g, ' '), description: '' };
        };

        photos.forEach(f => {
            if (f.mimeType?.startsWith('image/')) {
                const meta = parseName(f.name);
                items.push({
                    id: f.id,
                    type: 'image',
                    src: this.imgUrl(f.id),
                    title: meta.title,
                    description: meta.description,
                    createdAt: f.createdTime
                });
            }
        });

        videos.forEach(f => {
            if (f.mimeType?.startsWith('video/')) {
                const meta = parseName(f.name);
                items.push({
                    id: f.id,
                    type: 'video',
                    src: this.embedUrl(f.id),
                    title: meta.title,
                    description: meta.description,
                    createdAt: f.createdTime
                });
            }
        });

        return items.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
    }
};

window.GDrivePublic = GDrivePublic;
