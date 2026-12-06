/* ============================================================
   NETWORK TOOLS — all client-side
   ============================================================ */
(function () {
    'use strict';

    const $ = id => document.getElementById(id);
    const esc = s => (window.Utils && Utils.esc) ? Utils.esc(String(s)) : String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

    // ── Shared helpers ──────────────────────────────────────
    function setMsg(el, text, type) {
        if (!el) return;
        el.textContent = text || '';
        el.className = 'tool-msg' + (type ? ' ' + type : '');
    }

    function busy(btn, isBusy, busyHtml) {
        if (!btn) return;
        if (isBusy) {
            btn.dataset.html = btn.innerHTML;
            btn.disabled = true;
            btn.innerHTML = '<i class="fas fa-circle-notch fa-spin"></i> Working…';
            if (busyHtml) btn.innerHTML = busyHtml;
        } else {
            btn.disabled = false;
            if (btn.dataset.html) { btn.innerHTML = btn.dataset.html; delete btn.dataset.html; }
        }
    }

    function kv(el, rows) {
        if (!el) return;
        el.innerHTML = rows
            .filter(r => r && r[1] !== undefined && r[1] !== null && r[1] !== '')
            .map(r => `<div class="kv-item${r[2] ? ' wide' : ''}"><dt>${esc(r[0])}</dt><dd>${esc(r[1])}</dd></div>`)
            .join('');
    }

    function copyText(text, label) {
        if (!text) return;
        if (window.Utils && Utils.copyToClipboard) return Utils.copyToClipboard(text);
        navigator.clipboard.writeText(text).catch(() => {});
    }

    function httpError(res) {
        return new Error('HTTP ' + res.status);
    }

    async function fetchWithTimeout(url, opts, ms) {
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), ms || 12000);
        try {
            return await fetch(url, Object.assign({ cache: 'no-store' }, opts, { signal: ctrl.signal }));
        } finally {
            clearTimeout(timer);
        }
    }

    async function fetchJSON(url, ms) {
        const res = await fetchWithTimeout(url, { headers: { 'Accept': 'application/json' } }, ms);
        if (!res.ok) throw httpError(res);
        return res.json();
    }

    function hostOnly(raw) {
        let v = String(raw || '').trim();
        if (!v) return '';
        v = v.replace(/^[a-z]+:\/\//i, '').split('/')[0].split('?')[0].split('#')[0];
        try { v = new URL('https://' + v).hostname; } catch (e) { /* keep */ }
        return v.replace(/^\[|\]$/g, '');
    }

    function fmt(n, d) {
        return Number(n).toFixed(d === undefined ? 1 : d);
    }

    // ── Sidebar router ──────────────────────────────────────
    (function initRouter() {
        const links = Array.from(document.querySelectorAll('.tools-nav-link'));
        const views = Array.from(document.querySelectorAll('.tool-view'));
        if (!links.length || !views.length) return;

        const hashId = () => location.hash.replace(/^#\/?/, '');

        function show(id) {
            const target = views.some(v => v.id === id) ? id : views[0].id;
            views.forEach(v => v.classList.toggle('active', v.id === target));
            links.forEach(l => l.classList.toggle('active', l.dataset.tool === target));
            // "#/tool" never matches an element id, so the browser won't jump to it
            if (location.hash !== '#/' + target) history.replaceState(null, '', '#/' + target);
            const activeLink = links.find(l => l.dataset.tool === target);
            const navScroller = activeLink && activeLink.closest('.tools-nav');
            if (navScroller) {
                const left = activeLink.offsetLeft - navScroller.clientWidth / 2 + activeLink.clientWidth / 2;
                navScroller.scrollTo({ left: Math.max(0, left), behavior: 'auto' });
            }
            window.scrollTo({ top: 0, behavior: 'auto' });
        }

        links.forEach(l => l.addEventListener('click', e => {
            e.preventDefault();
            show(l.dataset.tool);
        }));
        window.addEventListener('hashchange', () => show(hashId()));
        show(hashId() || 'speed');
    })();

    // ── Speed test ──────────────────────────────────────────
    (function initSpeed() {
        const start = $('speedStart'), stop = $('speedStop'), copy = $('speedCopy');
        if (!start) return;

        const valEl = $('speedValue'), phaseEl = $('speedPhase'), barEl = $('speedBar');
        const statEls = { ping: $('statPing'), jitter: $('statJitter'), down: $('statDown'), up: $('statUp') };
        const msgEl = $('speedMsg');
        const DOWN_URL = 'https://speed.cloudflare.com/__down?bytes=';
        const UP_URL = 'https://speed.cloudflare.com/__up';
        let running = false;
        let ctrl = null;
        let lastResult = '';

        function stat(name, text, cls) {
            const el = statEls[name];
            if (!el) return;
            el.textContent = text;
            const box = el.closest('.speed-stat');
            if (!box) return;
            box.classList.remove('active', 'done');
            if (cls) box.classList.add(cls);
        }

        function resetStats() {
            ['ping', 'jitter', 'down', 'up'].forEach(n => stat(n, '–'));
        }

        function setPhase(text) { if (phaseEl) phaseEl.textContent = text; }
        function setBar(pct) { if (barEl) barEl.style.width = Math.max(0, Math.min(100, pct)) + '%'; }
        function setValue(mbps) { if (valEl) valEl.textContent = mbps >= 100 ? Math.round(mbps) : fmt(mbps); }

        async function measureLatency() {
            setPhase('Latency');
            stat('ping', '…', 'active');
            const samples = [];
            for (let i = 0; i < 5; i++) {
                const t0 = performance.now();
                const res = await fetch(DOWN_URL + '0&t=' + Date.now(), { cache: 'no-store', signal: ctrl.signal });
                await res.arrayBuffer();
                samples.push(performance.now() - t0);
                setBar(2 + (i + 1) * 1.6);
            }
            const ping = samples.reduce((a, b) => a + b, 0) / samples.length;
            let jitter = 0;
            for (let i = 1; i < samples.length; i++) jitter += Math.abs(samples[i] - samples[i - 1]);
            jitter = jitter / (samples.length - 1);
            stat('ping', fmt(ping) + ' ms', 'done');
            stat('jitter', fmt(jitter) + ' ms', 'done');
            return { ping, jitter };
        }

        async function measureDownload() {
            setPhase('Download');
            stat('down', '…', 'active');
            const t0 = performance.now();
            const res = await fetch(DOWN_URL + '25000000&t=' + Date.now(), { cache: 'no-store', signal: ctrl.signal });
            if (!res.ok) throw httpError(res);

            let received = 0;
            if (res.body && res.body.getReader) {
                const reader = res.body.getReader();
                for (;;) {
                    const chunk = await reader.read();
                    if (chunk.done) break;
                    received += chunk.value ? chunk.value.length : 0;
                    const secs = (performance.now() - t0) / 1000;
                    if (secs > 0.15) {
                        const mbps = (received * 8) / secs / 1e6;
                        setValue(mbps);
                        setBar(10 + Math.min(55, (received / 25000000) * 55));
                    }
                }
            } else {
                const buf = await res.arrayBuffer();
                received = buf.byteLength;
            }
            const secs = Math.max((performance.now() - t0) / 1000, 0.001);
            const mbps = (received * 8) / secs / 1e6;
            setValue(mbps);
            setBar(65);
            stat('down', fmt(mbps, mbps >= 100 ? 0 : 1) + ' Mbps', 'done');
            return mbps;
        }

        async function measureUpload() {
            setPhase('Upload');
            stat('up', '…', 'active');
            const bytes = 10 * 1024 * 1024;
            const payload = new Uint8Array(bytes);
            crypto.getRandomValues(payload.subarray(0, 65536));
            const t0 = performance.now();
            const res = await fetch(UP_URL + '?t=' + Date.now(), {
                method: 'POST',
                body: payload,
                cache: 'no-store',
                signal: ctrl.signal
            });
            await res.arrayBuffer().catch(() => {});
            const secs = Math.max((performance.now() - t0) / 1000, 0.001);
            const mbps = (bytes * 8) / secs / 1e6;
            setValue(mbps);
            setBar(100);
            stat('up', fmt(mbps) + ' Mbps', 'done');
            return mbps;
        }

        async function run() {
            if (running) return;
            running = true;
            ctrl = new AbortController();
            lastResult = '';
            resetStats();
            setValue(0);
            setBar(0);
            start.disabled = true;
            stop.disabled = false;
            setMsg(msgEl, 'Testing against Cloudflare edge…');
            const t0 = performance.now();

            try {
                const { ping, jitter } = await measureLatency();
                const down = await measureDownload();
                const up = await measureUpload();
                const secs = ((performance.now() - t0) / 1000).toFixed(1);
                setPhase('Done');
                setMsg(msgEl, `Complete in ${secs}s · ${fmt(ping)} ms ping · ${fmt(down)} ↓ · ${fmt(up)} ↑ Mbps`, 'ok');
                lastResult = [
                    'Shadat Hossain — Network Tools speed test',
                    `Ping: ${fmt(ping)} ms`,
                    `Jitter: ${fmt(jitter)} ms`,
                    `Download: ${fmt(down)} Mbps`,
                    `Upload: ${fmt(up)} Mbps`,
                    `Tested: ${new Date().toISOString()}`
                ].join('\n');
            } catch (err) {
                if (err && err.name === 'AbortError') {
                    setPhase('Stopped');
                    setMsg(msgEl, 'Test stopped.', '');
                } else {
                    console.error(err);
                    setPhase('Error');
                    setMsg(msgEl, 'Speed test failed: ' + (err.message || err), 'err');
                }
            } finally {
                running = false;
                start.disabled = false;
                stop.disabled = true;
                if (barEl && !lastResult) setBar(0);
            }
        }

        start.addEventListener('click', run);
        stop.addEventListener('click', () => { if (ctrl) ctrl.abort(); });
        copy.addEventListener('click', () => {
            if (!lastResult) return setMsg(msgEl, 'Run a test first.', 'err');
            copyText(lastResult);
        });
    })();

    // ── Public IP ───────────────────────────────────────────
    (function initPublicIp() {
        const valEl = $('ipValue'), details = $('ipDetails');
        if (!valEl) return;
        const refresh = $('ipRefresh'), copyBtn = $('ipCopy'), msg = $('ipMsg');
        let current = '';

        async function load() {
            busy(refresh, true);
            valEl.textContent = '…';
            details.innerHTML = '';
            setMsg(msg, '');
            try {
                const d = await fetchJSON('https://ipwho.is/', 12000);
                if (!d || d.success === false) throw new Error(d && d.message ? d.message : 'Lookup failed');
                current = d.ip || '';
                valEl.textContent = current || 'Unknown';
                const tz = d.timezone || {};
                kv(details, [
                    ['Type', d.type || ''],
                    ['ISP', d.connection && d.connection.isp],
                    ['Organization', d.connection && d.connection.org],
                    ['ASN', d.connection && d.connection.asn],
                    ['City', d.city],
                    ['Region', d.region],
                    ['Country', d.country],
                    ['Timezone', tz.id ? tz.id + (tz.utc ? ' (' + tz.utc + ')' : '') : ''],
                    ['Coordinates', (d.latitude != null && d.longitude != null) ? d.latitude + ', ' + d.longitude : '']
                ]);
            } catch (err) {
                try {
                    const d = await fetchJSON('https://api.ipify.org?format=json', 10000);
                    current = d.ip || '';
                    valEl.textContent = current || 'Unknown';
                    setMsg(msg, 'Provider details unavailable — showing IP only.', 'err');
                } catch (e2) {
                    valEl.textContent = '—';
                    setMsg(msg, 'Could not detect your IP: ' + (err.message || err), 'err');
                }
            } finally {
                busy(refresh, false);
            }
        }

        if (refresh) refresh.addEventListener('click', load);
        if (copyBtn) copyBtn.addEventListener('click', () => copyText(current));
        load();
    })();

    // ── Subnet calculator ───────────────────────────────────
    (function initSubnet() {
        const input = $('subnetInput'), btn = $('subnetBtn'), out = $('subnetOut'), msg = $('subnetMsg');
        if (!input) return;

        const ipToLong = ip => {
            const p = ip.split('.');
            if (p.length !== 4) return null;
            let n = 0;
            for (const part of p) {
                if (!/^\d{1,3}$/.test(part)) return null;
                const v = Number(part);
                if (v > 255) return null;
                n = n * 256 + v;
            }
            return n;
        };
        const longToIp = n => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join('.');
        const maskFromPrefix = p => (p === 0 ? 0 : (0xFFFFFFFF << (32 - p)) >>> 0);
        const prefixFromMask = m => {
            let p = 0;
            for (let i = 31; i >= 0; i--) {
                if ((m >>> i) & 1) p++;
                else break;
            }
            return p;
        };

        function calc() {
            const raw = input.value.trim();
            if (!raw) return setMsg(msg, 'Enter an IPv4 address with a prefix or mask.', 'err');

            let ipPart, maskPart;
            const slash = raw.match(/^([\d.]+)\/(\d{1,2})$/);
            if (slash) {
                ipPart = slash[1];
                maskPart = slash[2];
            } else {
                const two = raw.split(/\s+/);
                if (two.length === 2) { ipPart = two[0]; maskPart = two[1]; }
                else return setMsg(msg, 'Use 192.168.1.10/24 or 192.168.1.10 255.255.255.0', 'err');
            }

            const ipInt = ipToLong(ipPart);
            if (ipInt === null) return setMsg(msg, 'That is not a valid IPv4 address.', 'err');

            let prefix;
            if (/^\d{1,2}$/.test(maskPart)) {
                prefix = Number(maskPart);
                if (prefix > 32) return setMsg(msg, 'Prefix must be 0–32.', 'err');
            } else {
                const m = ipToLong(maskPart);
                if (m === null) return setMsg(msg, 'That is not a valid subnet mask.', 'err');
                prefix = prefixFromMask(m);
                if (maskFromPrefix(prefix) !== m) return setMsg(msg, 'Subnet mask is not contiguous.', 'err');
            }

            const mask = maskFromPrefix(prefix);
            const wildcard = (~mask) >>> 0;
            const network = (ipInt & mask) >>> 0;
            const broadcast = (network | wildcard) >>> 0;
            const total = Math.pow(2, 32 - prefix);
            const usable = prefix >= 31 ? total : total - 2;
            const first = prefix >= 31 ? network : network + 1;
            const last = prefix >= 31 ? broadcast : broadcast - 1;

            let cls;
            const firstOctet = (ipInt >>> 24) & 255;
            if (firstOctet < 128) cls = firstOctet === 127 ? 'A (loopback range)' : 'A';
            else if (firstOctet < 192) cls = 'B';
            else if (firstOctet < 224) cls = 'C';
            else if (firstOctet < 240) cls = 'D (multicast)';
            else cls = 'E (reserved)';

            const isIn = (net, bits) => ((ipInt & maskFromPrefix(bits)) >>> 0) === ipToLong(net);
            let scope = 'Public';
            if (isIn('10.0.0.0', 8) || isIn('172.16.0.0', 12) || isIn('192.168.0.0', 16)) scope = 'Private (RFC 1918)';
            else if (isIn('127.0.0.0', 8)) scope = 'Loopback';
            else if (isIn('169.254.0.0', 16)) scope = 'Link-local (APIPA)';
            else if (isIn('100.64.0.0', 10)) scope = 'CGNAT (RFC 6598)';
            else if (firstOctet >= 224) scope = 'Multicast / Reserved';
            else if (isIn('0.0.0.0', 8)) scope = 'This network';

            kv(out, [
                ['Address', ipPart],
                ['CIDR', longToIp(ipInt) + '/' + prefix],
                ['Network', longToIp(network) + '/' + prefix],
                ['Broadcast', prefix >= 31 ? '—' : longToIp(broadcast)],
                ['First host', longToIp(first)],
                ['Last host', longToIp(last)],
                ['Usable hosts', usable.toLocaleString()],
                ['Subnet mask', longToIp(mask)],
                ['Wildcard mask', longToIp(wildcard)],
                ['Prefix', '/' + prefix],
                ['Class', cls],
                ['Scope', scope]
            ]);
            setMsg(msg, 'Calculated.', 'ok');
        }

        btn.addEventListener('click', calc);
        input.addEventListener('keydown', e => { if (e.key === 'Enter') calc(); });
    })();

    // ── DNS lookup ──────────────────────────────────────────
    (function initDns() {
        const input = $('dnsInput'), type = $('dnsType'), btn = $('dnsBtn'), out = $('dnsOut'), msg = $('dnsMsg');
        if (!input) return;
        const TYPE_NAMES = { 1: 'A', 2: 'NS', 5: 'CNAME', 6: 'SOA', 12: 'PTR', 15: 'MX', 16: 'TXT', 28: 'AAAA', 257: 'CAA' };

        async function lookup() {
            let name = input.value.trim();
            if (!name) return setMsg(msg, 'Enter a domain or IP.', 'err');
            const qtype = type.value;
            if (qtype === 'PTR' && /^\d{1,3}(\.\d{1,3}){3}$/.test(name)) {
                name = name.split('.').reverse().join('.') + '.in-addr.arpa';
            }

            busy(btn, true);
            out.innerHTML = '';
            setMsg(msg, 'Querying Google DNS over HTTPS…');
            try {
                const url = `https://dns.google/resolve?name=${encodeURIComponent(name)}&type=${qtype}`;
                const d = await fetchJSON(url, 12000);
                const answers = Array.isArray(d.Answer) ? d.Answer : [];
                if (!answers.length) {
                    const codes = { 0: 'No records of this type', 3: 'NXDOMAIN — domain does not exist', 2: 'Server failure' };
                    setMsg(msg, codes[d.Status] || ('No answer (status ' + d.Status + ')'), 'err');
                    return;
                }
                out.innerHTML = '<table class="dns-table"><thead><tr><th>Name</th><th>TTL</th><th>Type</th><th>Data</th></tr></thead><tbody>' +
                    answers.map(a => `<tr><td>${esc(a.name || '')}</td><td>${esc(a.TTL || '')}</td><td class="type">${esc(TYPE_NAMES[a.type] || a.type)}</td><td>${esc(a.data || '')}</td></tr>`).join('') +
                    '</tbody></table>';
                setMsg(msg, answers.length + ' record' + (answers.length === 1 ? '' : 's') + ' found.', 'ok');
            } catch (err) {
                setMsg(msg, 'Lookup failed: ' + (err.message || err), 'err');
            } finally {
                busy(btn, false);
            }
        }

        btn.addEventListener('click', lookup);
        input.addEventListener('keydown', e => { if (e.key === 'Enter') lookup(); });
    })();

    // ── WHOIS / RDAP ────────────────────────────────────────
    (function initWhois() {
        const input = $('whoisInput'), btn = $('whoisBtn'), out = $('whoisOut'), msg = $('whoisMsg');
        if (!input) return;
        const isIp = s => /^\d{1,3}(\.\d{1,3}){3}$/.test(s) || s.includes(':');

        function vcardName(entity) {
            const v = entity && entity.vcardArray && entity.vcardArray[1];
            if (!Array.isArray(v)) return '';
            const fn = v.find(x => x[0] === 'fn');
            return fn ? String(fn[3]).replace(/\\,/g, ',') : '';
        }
        function eventMap(events) {
            const map = {};
            (events || []).forEach(e => {
                const a = (e.eventAction || '').toLowerCase();
                if (a === 'registration') map.registered = e.eventDate;
                else if (a === 'expiration') map.expires = e.eventDate;
                else if (a === 'last changed' || a === 'last update of rdap database') map.updated = e.eventDate;
            });
            return map;
        }
        const date = d => { try { return new Date(d).toISOString().slice(0, 10); } catch (e) { return d || ''; } };

        async function go() {
            let q = input.value.trim().replace(/^[a-z]+:\/\//i, '').replace(/\/.*$/, '').toLowerCase();
            if (!q) return setMsg(msg, 'Enter a domain or IP address.', 'err');

            busy(btn, true);
            out.innerHTML = '';
            setMsg(msg, 'Querying RDAP…');
            try {
                const res = await fetchWithTimeout(`https://rdap.org/${isIp(q) ? 'ip' : 'domain'}/${encodeURIComponent(q)}`, { headers: { Accept: 'application/rdap+json' } }, 15000);
                if (res.status === 404) {
                    setMsg(msg, 'No RDAP record found — the domain may be available.', '');
                    return;
                }
                if (!res.ok) throw httpError(res);
                const d = await res.json();

                if (isIp(q)) {
                    const org = (d.entities || []).map(vcardName).filter(Boolean)[0] || '';
                    kv(out, [
                        ['Handle', d.handle],
                        ['Name', d.name],
                        ['Range', d.startAddress && d.endAddress ? d.startAddress + ' – ' + d.endAddress : ''],
                        ['Type', d.type],
                        ['Country', d.country],
                        ['Organization', org],
                        ['Status', (d.status || []).join(', ')],
                        ['Last changed', date(d.events && d.events[0] && d.events[0].eventDate)]
                    ]);
                } else {
                    const registrar = (d.entities || []).find(e => (e.roles || []).includes('registrar')) || (d.entities || [])[0];
                    const ev = eventMap(d.events);
                    kv(out, [
                        ['Domain', d.unicodeName || d.ldhName || q],
                        ['Registrar', vcardName(registrar)],
                        ['Registered', date(ev.registered)],
                        ['Expires', date(ev.expires)],
                        ['Updated', date(ev.updated)],
                        ['Status', (d.status || []).join(', ')],
                        ['Name servers', (d.nameservers || []).map(n => n.ldhName).filter(Boolean).slice(0, 6).join(', '), true],
                        ['DNSSEC', d.secureDNS && d.secureDNS.delegationSigned ? 'Signed' : 'Unsigned']
                    ]);
                }
                setMsg(msg, 'RDAP record loaded.', 'ok');
            } catch (err) {
                console.error(err);
                setMsg(msg, 'RDAP lookup failed (CORS, rate-limit or unknown host). ' + (err.message || ''), 'err');
            } finally {
                busy(btn, false);
            }
        }

        btn.addEventListener('click', go);
        input.addEventListener('keydown', e => { if (e.key === 'Enter') go(); });
    })();

    // ── Domain to IP ────────────────────────────────────────
    (function initDomainIp() {
        const input = $('domainIpInput'), btn = $('domainIpBtn'), out = $('domainIpOut'), msg = $('domainIpMsg');
        if (!input) return;

        async function resolve() {
            const host = hostOnly(input.value);
            if (!host) return setMsg(msg, 'Enter a domain name.', 'err');
            busy(btn, true);
            out.innerHTML = '';
            setMsg(msg, 'Resolving via Google DoH…');
            try {
                const q = t => fetchJSON(`https://dns.google/resolve?name=${encodeURIComponent(host)}&type=${t}`, 12000);
                const [a, aaaa] = await Promise.all([q('A'), q('AAAA')]);
                const v4 = (a.Answer || []).filter(r => r.type === 1).map(r => r.data);
                const v6 = (aaaa.Answer || []).filter(r => r.type === 28).map(r => r.data);
                if (!v4.length && !v6.length) {
                    setMsg(msg, 'No A or AAAA records found for ' + host + '.', 'err');
                    return;
                }
                kv(out, [
                    ['Hostname', host],
                    ['IPv4', v4.join(', ') || 'None', !v6.length],
                    ['IPv6', v6.join(', ') || 'None', !v4.length]
                ]);
                setMsg(msg, (v4.length + v6.length) + ' address(es) found.', 'ok');
            } catch (err) {
                setMsg(msg, 'Resolution failed: ' + (err.message || err), 'err');
            } finally {
                busy(btn, false);
            }
        }

        btn.addEventListener('click', resolve);
        input.addEventListener('keydown', e => { if (e.key === 'Enter') resolve(); });
    })();

    // ── Domain availability ─────────────────────────────────
    (function initAvailability() {
        const input = $('availInput'), btn = $('availBtn'), out = $('availOut'), msg = $('availMsg');
        if (!input) return;
        const EXTS = ['com', 'net', 'org', 'io', 'co', 'dev', 'app', 'info'];
        let running = false;

        function chip(domain, state) {
            const label = { free: 'Free', taken: 'Taken', unknown: 'Unknown' }[state];
            const el = document.createElement('span');
            el.className = 'avail-chip ' + state;
            el.textContent = domain + ' — ' + label;
            out.appendChild(el);
        }

        async function check(domain) {
            try {
                const res = await fetchWithTimeout('https://rdap.org/domain/' + encodeURIComponent(domain), { method: 'GET' }, 10000);
                if (res.status === 404) return 'free';
                if (res.ok) return 'taken';
                return 'unknown';
            } catch (e) {
                return 'unknown';
            }
        }

        async function go() {
            if (running) return;
            let raw = input.value.trim().toLowerCase().replace(/^[a-z]+:\/\//i, '').replace(/^(www\.)/, '').replace(/\/.*$/, '');
            if (!raw) return setMsg(msg, 'Enter a name or domain.', 'err');

            const domains = raw.includes('.')
                ? [raw]
                : EXTS.map(ext => raw.replace(/[^a-z0-9-]/g, '') + '.' + ext);

            if (!domains[0] || domains[0].startsWith('.')) return setMsg(msg, 'Invalid domain name.', 'err');

            running = true;
            out.innerHTML = '';
            busy(btn, true);
            setMsg(msg, 'Checking ' + domains.length + ' domain(s) via RDAP…');
            let free = 0, taken = 0;

            try {
                for (const domain of domains) {
                    const state = await check(domain);
                    if (state === 'free') free++;
                    if (state === 'taken') taken++;
                    chip(domain, state);
                    setMsg(msg, 'Checked ' + (free + taken) + ' of ' + domains.length + '…');
                    await new Promise(r => setTimeout(r, 120));
                }
                setMsg(msg, `${free} available · ${taken} taken · ${domains.length - free - taken} unknown. RDAP is indicative, not a purchase guarantee.`, 'ok');
            } finally {
                running = false;
                busy(btn, false);
            }
        }

        btn.addEventListener('click', go);
        input.addEventListener('keydown', e => { if (e.key === 'Enter') go(); });
    })();

    // ── HTTPS ping ──────────────────────────────────────────
    (function initPing() {
        const input = $('pingInput'), countSel = $('pingCount'), btn = $('pingBtn'), stats = $('pingStats'), log = $('pingLog'), msg = $('pingMsg');
        if (!input) return;
        let running = false;

        function baseUrl(raw) {
            let v = raw.trim();
            if (!v) return null;
            if (!/^https?:\/\//i.test(v)) v = 'https://' + v;
            try {
                const u = new URL(v);
                if (!u.hostname) return null;
                return u;
            } catch (e) { return null; }
        }

        async function onePing(base) {
            const u = new URL(base.toString());
            u.searchParams.set('sh_ping', Date.now() + '-' + Math.random().toString(36).slice(2, 7));
            u.hash = '';
            const ctrl = new AbortController();
            const timer = setTimeout(() => ctrl.abort(), 5000);
            const t0 = performance.now();
            try {
                await fetch(u.toString(), { mode: 'no-cors', cache: 'no-store', signal: ctrl.signal, redirect: 'follow' });
                return performance.now() - t0;
            } finally {
                clearTimeout(timer);
            }
        }

        async function go() {
            if (running) return;
            const base = baseUrl(input.value);
            if (!base) return setMsg(msg, 'Enter a host like dns.google or https://example.com', 'err');
            const count = Number(countSel.value) || 10;

            running = true;
            busy(btn, true);
            stats.innerHTML = '';
            log.hidden = false;
            log.textContent = 'PING ' + base.hostname + ' (HTTPS, ' + count + ' requests)\n';
            setMsg(msg, 'Running…');

            const rtts = [];
            let lost = 0;
            for (let i = 1; i <= count; i++) {
                try {
                    const ms = await onePing(base);
                    rtts.push(ms);
                    log.innerHTML += `<span class="ok">seq ${i}: ${fmt(ms)} ms</span>\n`;
                } catch (err) {
                    lost++;
                    log.innerHTML += `<span class="bad">seq ${i}: timeout / unreachable</span>\n`;
                }
                log.scrollTop = log.scrollHeight;
                await new Promise(r => setTimeout(r, 150));
            }

            const ok = rtts.length;
            if (ok) {
                const min = Math.min(...rtts), max = Math.max(...rtts);
                const avg = rtts.reduce((a, b) => a + b, 0) / ok;
                let jitter = 0;
                for (let i = 1; i < rtts.length; i++) jitter += Math.abs(rtts[i] - rtts[i - 1]);
                jitter = rtts.length > 1 ? jitter / (rtts.length - 1) : 0;
                const stat = (label, value) => `<div class="speed-stat"><b>${esc(value)}</b><small>${esc(label)}</small></div>`;
                stats.innerHTML =
                    stat('Sent', String(count)) + stat('Received', String(ok)) +
                    stat('Loss', Math.round((lost / count) * 100) + '%') +
                    stat('Min / Avg / Max', fmt(min) + ' / ' + fmt(avg) + ' / ' + fmt(max)) +
                    stat('Jitter', fmt(jitter) + ' ms');
                log.innerHTML += `\n--- ${base.hostname} stats ---\n` +
                    `${count} sent, ${ok} received, ${Math.round((lost / count) * 100)}% loss\n` +
                    `rtt min/avg/max = ${fmt(min)}/${fmt(avg)}/${fmt(max)} ms, jitter ${fmt(jitter)} ms\n`;
                setMsg(msg, 'Done. Requests are HTTPS (no-cors), so timing includes TLS and HTTP, not ICMP.', 'ok');
            } else {
                stats.innerHTML = `<div class="speed-stat"><b>${lost}</b><small>Lost</small></div>`;
                setMsg(msg, 'No replies. The host may block requests, offer no HTTPS, or CORS/network policy blocked it.', 'err');
            }

            running = false;
            busy(btn, false);
        }

        btn.addEventListener('click', go);
        input.addEventListener('keydown', e => { if (e.key === 'Enter') go(); });
    })();

    // ── Password generator ──────────────────────────────────
    (function initPassword() {
        const out = $('pwValue'), copyBtn = $('pwCopy'), meter = $('pwMeter'), strength = $('pwStrength');
        if (!out) return;
        const generate = $('pwGenerate'), lenInput = $('pwLength'), lenVal = $('pwLenVal');
        const sets = {
            upper: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ',
            lower: 'abcdefghijklmnopqrstuvwxyz',
            digits: '0123456789',
            symbols: '!@#$%^&*()-_=+[]{};:,.?/'
        };
        const AMBIGUOUS = /[O0Il1o|`]/g;
        const boxes = {
            upper: $('pwUpper'), lower: $('pwLower'), digits: $('pwDigits'),
            symbols: $('pwSymbols'), noAmbiguous: $('pwNoAmbiguous')
        };

        function randInt(max) {
            const buf = new Uint32Array(1);
            const limit = Math.floor(4294967296 / max) * max;
            let v;
            do { crypto.getRandomValues(buf); v = buf[0]; } while (v >= limit);
            return v % max;
        }

        function make() {
            const length = Math.max(8, Math.min(64, Number(lenInput.value) || 20));
            const noAmbiguous = boxes.noAmbiguous.checked;
            const pools = [];
            const names = ['upper', 'lower', 'digits', 'symbols'];
            names.forEach(name => {
                if (!boxes[name].checked) return;
                let pool = sets[name];
                if (noAmbiguous) pool = pool.replace(AMBIGUOUS, '');
                if (pool) pools.push(pool);
            });

            if (!pools.length) {
                out.value = '';
                meter.style.width = '0%';
                strength.textContent = 'Select at least one character set.';
                return;
            }

            const all = pools.join('');
            const chars = [];
            pools.forEach(pool => { if (chars.length < length) chars.push(pool[randInt(pool.length)]); });
            while (chars.length < length) chars.push(all[randInt(all.length)]);
            for (let i = chars.length - 1; i > 0; i--) {
                const j = randInt(i + 1);
                [chars[i], chars[j]] = [chars[j], chars[i]];
            }

            out.value = chars.join('');
            const entropy = length * Math.log2(all.length);
            let label, color, pct;
            if (entropy < 36) { label = 'Weak'; color = 'var(--accent-danger)'; }
            else if (entropy < 60) { label = 'Fair'; color = 'var(--accent-warning)'; }
            else if (entropy < 80) { label = 'Good'; color = 'var(--accent-primary)'; }
            else if (entropy < 110) { label = 'Strong'; color = 'var(--accent-success)'; }
            else { label = 'Very strong'; color = 'var(--accent-success)'; }
            pct = Math.max(6, Math.min(100, (entropy / 128) * 100));
            meter.style.width = pct + '%';
            meter.style.background = color;
            strength.textContent = label + ' · ~' + Math.round(entropy) + ' bits';
        }

        lenInput.addEventListener('input', () => { lenVal.textContent = lenInput.value; make(); });
        Object.keys(boxes).forEach(k => { if (boxes[k]) boxes[k].addEventListener('change', make); });
        generate.addEventListener('click', make);
        copyBtn.addEventListener('click', () => copyText(out.value));

        make();
    })();

    // ── Hash generator ──────────────────────────────────────
    (function initHash() {
        const text = $('hashInput'), file = $('hashFile'), algo = $('hashAlgo'), btn = $('hashBtn'), out = $('hashOut'), msg = $('hashMsg');
        if (!text) return;

        function toHex(buf) {
            return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('');
        }

        async function go() {
            const hasFile = file.files && file.files[0];
            const source = hasFile ? file.files[0] : text.value;
            if (!hasFile && !String(source).length) return setMsg(msg, 'Enter text or choose a file.', 'err');

            busy(btn, true);
            out.innerHTML = '';
            setMsg(msg, hasFile ? 'Hashing file…' : 'Hashing text…');
            try {
                const data = hasFile ? await file.files[0].arrayBuffer() : new TextEncoder().encode(source);
                const digest = await crypto.subtle.digest(algo.value, data);
                const hex = toHex(digest);
                out.innerHTML = `<div class="hash-line"><span class="hash-label">${esc(algo.value)}</span><code>${esc(hex)}</code>
                    <button class="btn btn-outline btn-sm" data-hash-copy="${esc(hex)}" title="Copy"><i class="fas fa-copy"></i></button></div>`;
                setMsg(msg, hasFile ? `Hashed ${file.files[0].name} (${(data.byteLength / 1024).toFixed(1)} KB).` : 'Hash computed.', 'ok');
                const copyBtn = out.querySelector('[data-hash-copy]');
                if (copyBtn) copyBtn.addEventListener('click', () => copyText(copyBtn.dataset.hashCopy));
            } catch (err) {
                setMsg(msg, 'Hashing failed: ' + (err.message || err), 'err');
            } finally {
                busy(btn, false);
            }
        }

        btn.addEventListener('click', go);
    })();

    // ── Encoders & decoders ─────────────────────────────────
    (function initCodec() {
        const input = $('codecInput'), out = $('codecOut'), msg = $('codecMsg'), copyBtn = $('codecCopy');
        const mode = $('codecMode'), shift = $('codecShift');
        const encBtn = $('codecEncode'), decBtn = $('codecDecode');
        if (!input || !mode) return;

        const toBytes = s => new TextEncoder().encode(s);
        const fromBytes = b => new TextDecoder().decode(b);
        const bytesToHex = b => Array.from(b).map(x => x.toString(16).padStart(2, '0')).join('');
        const bytesToBin = b => Array.from(b).map(x => x.toString(2).padStart(8, '0')).join(' ');
        const b64encode = s => {
            let bin = '';
            for (const b of toBytes(s)) bin += String.fromCharCode(b);
            return btoa(bin);
        };
        const b64decode = s => fromBytes(Uint8Array.from(atob(s.replace(/\s/g, '')), c => c.charCodeAt(0)));

        function hexDecode(s) {
            const clean = s.replace(/\s/g, '');
            if (!/^[0-9a-f]*$/i.test(clean) || clean.length % 2) throw new Error('Invalid hex');
            const bytes = new Uint8Array(clean.length / 2);
            for (let i = 0; i < bytes.length; i++) bytes[i] = parseInt(clean.substr(i * 2, 2), 16);
            return fromBytes(bytes);
        }
        function binDecode(s) {
            const clean = s.replace(/[^01]/g, '');
            if (!clean.length || clean.length % 8) throw new Error('Invalid binary');
            const bytes = new Uint8Array(clean.length / 8);
            for (let i = 0; i < bytes.length; i++) bytes[i] = parseInt(clean.substr(i * 8, 8), 2);
            return fromBytes(bytes);
        }
        const htmlEncode = s => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
        const htmlDecode = s => {
            const t = document.createElement('textarea');
            t.innerHTML = s;
            return t.value;
        };
        const rot13 = s => s.replace(/[a-z]/gi, c => {
            const base = c <= 'Z' ? 65 : 97;
            return String.fromCharCode((c.charCodeAt(0) - base + 13) % 26 + base);
        });
        const caesar = (s, n) => s.replace(/[a-z]/gi, c => {
            const base = c <= 'Z' ? 65 : 97;
            return String.fromCharCode((c.charCodeAt(0) - base + n % 26 + 26) % 26 + base);
        });

        const table = {
            base64: { enc: b64encode, dec: b64decode },
            url: { enc: encodeURIComponent, dec: decodeURIComponent },
            hex: { enc: s => bytesToHex(toBytes(s)), dec: hexDecode },
            binary: { enc: s => bytesToBin(toBytes(s)), dec: binDecode },
            html: { enc: htmlEncode, dec: htmlDecode },
            rot13: { enc: rot13, dec: rot13 },
            caesar: {
                enc: s => caesar(s, Number(shift && shift.value) || 3),
                dec: s => caesar(s, -(Number(shift && shift.value) || 3))
            }
        };

        function run(kind) {
            out.value = '';
            try {
                const spec = table[mode.value] || table.base64;
                out.value = spec[kind](input.value);
                setMsg(msg, 'Done.', 'ok');
            } catch (err) {
                setMsg(msg, 'Invalid input for this format.', 'err');
            }
        }

        if (encBtn) encBtn.addEventListener('click', () => run('enc'));
        if (decBtn) decBtn.addEventListener('click', () => run('dec'));
        if (copyBtn) copyBtn.addEventListener('click', () => copyText(out.value));
    })();

    // ── QR generator ────────────────────────────────────────
    (function initQr() {
        const input = $('qrInput'), size = $('qrSize'), btn = $('qrBtn'), box = $('qrBox'), dl = $('qrDownload'), msg = $('qrMsg');
        if (!input) return;
        let libPromise = null;

        function loadLib() {
            if (window.QRCode) return Promise.resolve();
            if (libPromise) return libPromise;
            libPromise = new Promise((resolve, reject) => {
                const s = document.createElement('script');
                s.src = 'https://cdn.jsdelivr.net/npm/qrcodejs@1.0.0/qrcode.min.js';
                s.onload = () => resolve();
                s.onerror = () => reject(new Error('QR library could not be loaded'));
                document.head.appendChild(s);
            });
            return libPromise;
        }

        async function go() {
            const textValue = input.value.trim();
            if (!textValue) {
                if (msg) setMsg(msg, 'Enter text or a URL first.', 'err');
                return;
            }
            if (msg) setMsg(msg, 'Generating…');
            try {
                await loadLib();
                const px = Number(size.value) || 360;
                box.innerHTML = '';
                dl.style.display = 'none';
                new window.QRCode(box, {
                    text: textValue,
                    width: px,
                    height: px,
                    colorDark: '#0b0f17',
                    colorLight: '#ffffff',
                    correctLevel: window.QRCode.CorrectLevel.M
                });
                const canvas = box.querySelector('canvas');
                if (canvas) {
                    dl.href = canvas.toDataURL('image/png');
                    dl.style.display = 'inline-flex';
                }
                if (msg) setMsg(msg, '', '');
            } catch (err) {
                if (msg) setMsg(msg, err.message || 'QR generation failed', 'err');
            }
        }

        btn.addEventListener('click', go);
    })();

    // ── Timestamp converter ─────────────────────────────────
    (function initTimestamp() {
        const input = $('tsInput'), btn = $('tsBtn'), nowBtn = $('tsNow'), out = $('tsOut');
        if (!input) return;

        function relative(d) {
            const diff = d.getTime() - Date.now();
            const abs = Math.abs(diff);
            const units = [[31536e6, 'year'], [2592e6, 'month'], [6048e5, 'week'], [864e5, 'day'], [36e5, 'hour'], [6e4, 'minute'], [1e3, 'second']];
            for (const [ms, name] of units) {
                if (abs >= ms) {
                    const n = Math.round(abs / ms);
                    return (diff < 0 ? n + ' ' + name + (n > 1 ? 's' : '') + ' ago' : 'in ' + n + ' ' + name + (n > 1 ? 's' : ''));
                }
            }
            return 'just now';
        }

        function convert(raw) {
            const val = String(raw).trim();
            if (!val) return;
            let d;
            if (/^-?\d+$/.test(val)) {
                const n = Number(val);
                d = new Date(Math.abs(n) >= 1e12 ? n : n * 1000);
            } else {
                d = new Date(val);
                if (isNaN(d.getTime())) d = new Date(val.replace(' ', 'T'));
            }
            if (isNaN(d.getTime())) {
                out.innerHTML = '<div class="kv-item wide"><dt>Error</dt><dd>Could not parse that value.</dd></div>';
                return;
            }
            kv(out, [
                ['Input', val],
                ['Unix (seconds)', Math.floor(d.getTime() / 1000)],
                ['Unix (milliseconds)', d.getTime()],
                ['ISO 8601 (UTC)', d.toISOString()],
                ['Local time', d.toLocaleString(undefined, { dateStyle: 'full', timeStyle: 'medium' })],
                ['UTC time', d.toUTCString()],
                ['Day of week', d.toLocaleDateString(undefined, { weekday: 'long' })],
                ['Relative', relative(d)]
            ]);
        }

        btn.addEventListener('click', () => convert(input.value));
        input.addEventListener('keydown', e => { if (e.key === 'Enter') convert(input.value); });
        nowBtn.addEventListener('click', () => {
            input.value = Math.floor(Date.now() / 1000);
            convert(input.value);
        });

        input.value = Math.floor(Date.now() / 1000);
        convert(input.value);
    })();

    // ── Tech stack detector ─────────────────────────────────
    (function initTech() {
        const input = $('techInput'), btn = $('techBtn'), out = $('techOut'), msg = $('techMsg');
        if (!input) return;

        const SIGNATURES = [
            ['Next.js', 'Frontend', /__NEXT_DATA__|\/_next\//i],
            ['Nuxt', 'Frontend', /__NUXT__|\/_nuxt\//i],
            ['Gatsby', 'Frontend', /___gatsby|gatsby-/i],
            ['React', 'Frontend', /data-reactroot|react-dom|react\.production/i],
            ['Vue.js', 'Frontend', /vue(\.global|\.min)?\.js|__vue__|v-cloak/i],
            ['Angular', 'Frontend', /ng-version|angular(\.min)?\.js/i],
            ['Svelte', 'Frontend', /svelte/i],
            ['Alpine.js', 'Frontend', /x-data=|alpinejs/i],
            ['htmx', 'Frontend', /htmx(\.min)?\.js/i],
            ['jQuery', 'Frontend', /jquery(-\d|\.min)?\.js/i],
            ['Bootstrap', 'Frontend', /bootstrap(\.min)?\.(css|js)/i],
            ['Tailwind CSS', 'Frontend', /tailwindcss|tailwind\.min\.css/i],
            ['Font Awesome', 'Frontend', /font-?awesome/i],
            ['Google Fonts', 'Frontend', /fonts\.googleapis\.com/i],
            ['WordPress', 'CMS / Platform', /wp-content|wp-includes|wp-json/i],
            ['WooCommerce', 'CMS / Platform', /woocommerce/i],
            ['Shopify', 'CMS / Platform', /cdn\.shopify\.com|shopify\.theme/i],
            ['Wix', 'CMS / Platform', /wixstatic|parastorage/i],
            ['Squarespace', 'CMS / Platform', /squarespace/i],
            ['Webflow', 'CMS / Platform', /webflow/i],
            ['Drupal', 'CMS / Platform', /drupal/i],
            ['Joomla', 'CMS / Platform', /joomla/i],
            ['Magento', 'CMS / Platform', /magento|mage\/cookies/i],
            ['PrestaShop', 'CMS / Platform', /prestashop/i],
            ['Ghost', 'CMS / Platform', /ghost(\.min)?\.js|ghost\.org/i],
            ['PHP', 'Backend', /\.php/i],
            ['Laravel', 'Backend', /csrf-token|laravel/i],
            ['ASP.NET', 'Backend', /__viewstate|aspnet/i],
            ['Django', 'Backend', /csrfmiddlewaretoken|django/i],
            ['Ruby on Rails', 'Backend', /authenticity_token|rails/i],
            ['Cloudflare', 'CDN / Hosting', /cdnjs\.cloudflare\.com|cloudflareinsights|cloudflare\.com/i],
            ['jsDelivr', 'CDN / Hosting', /cdn\.jsdelivr\.net/i],
            ['unpkg', 'CDN / Hosting', /unpkg\.com/i],
            ['Netlify', 'CDN / Hosting', /netlify/i],
            ['Vercel', 'CDN / Hosting', /vercel|_vercel/i],
            ['Amazon S3', 'CDN / Hosting', /s3\.amazonaws\.com/i],
            ['CloudFront', 'CDN / Hosting', /cloudfront\.net/i],
            ['Google Analytics', 'Analytics', /googletagmanager|gtag\(|google-analytics\.com/i],
            ['Facebook Pixel', 'Analytics', /fbevents\.js|fbq\(/i],
            ['Hotjar', 'Analytics', /hotjar/i],
            ['Microsoft Clarity', 'Analytics', /clarity\.ms/i],
            ['Plausible', 'Analytics', /plausible\.io/i],
            ['Matomo', 'Analytics', /matomo|piwik/i],
            ['Google reCAPTCHA', 'Security', /recaptcha/i],
            ['hCaptcha', 'Security', /hcaptcha/i],
            ['Cloudflare Turnstile', 'Security', /turnstile/i],
            ['Sentry', 'Security', /sentry/i],
            ['Stripe', 'Payments', /js\.stripe\.com/i],
            ['PayPal', 'Payments', /paypal/i]
        ];

        function add(map, cat, name) {
            if (!map[cat]) map[cat] = [];
            if (!map[cat].includes(name)) map[cat].push(name);
        }

        function render(map) {
            const order = ['Frontend', 'CMS / Platform', 'Backend', 'CDN / Hosting', 'Email & DNS', 'Analytics', 'Security', 'Payments'];
            out.innerHTML = order.filter(cat => map[cat] && map[cat].length).map(cat =>
                `<div class="tech-group"><h4>${esc(cat)}</h4><div class="tech-chips">` +
                map[cat].map(n => `<span class="tech-chip">${esc(n)}</span>`).join('') +
                '</div></div>'
            ).join('');
        }

        function dnsFindings(host, dns, map) {
            const ns = (dns.ns || []).join(' ').toLowerCase();
            const mx = (dns.mx || []).join(' ').toLowerCase();
            const txt = (dns.txt || []).join(' ').toLowerCase();

            if (/cloudflare/.test(ns)) add(map, 'CDN / Hosting', 'Cloudflare DNS');
            else if (/awsdns/.test(ns)) add(map, 'CDN / Hosting', 'AWS Route 53');
            else if (/googledomains|google\.com/.test(ns)) add(map, 'CDN / Hosting', 'Google Cloud DNS');
            else if (/azure-dns/.test(ns)) add(map, 'CDN / Hosting', 'Azure DNS');
            else if (/nsone/.test(ns)) add(map, 'CDN / Hosting', 'NS1');
            else if (/domaincontrol\.com/.test(ns)) add(map, 'CDN / Hosting', 'GoDaddy DNS');

            if (/google\.com|googlemail/.test(mx)) add(map, 'Email & DNS', 'Google Workspace');
            else if (/outlook\.com|microsoft/.test(mx)) add(map, 'Email & DNS', 'Microsoft 365');
            else if (/zoho/.test(mx)) add(map, 'Email & DNS', 'Zoho Mail');
            else if (/yandex/.test(mx)) add(map, 'Email & DNS', 'Yandex Mail');
            else if (/pphosted|proofpoint/.test(mx)) add(map, 'Email & DNS', 'Proofpoint');
            else if (/mimecast/.test(mx)) add(map, 'Email & DNS', 'Mimecast');

            if (/google-site-verification/.test(txt)) add(map, 'Email & DNS', 'Google Search Console');
            if (/ms=ms\d+/.test(txt)) add(map, 'Email & DNS', 'Microsoft 365 verification');
            if (/v=spf1/.test(txt)) add(map, 'Email & DNS', 'SPF configured');
            if (/amazonses/.test(txt)) add(map, 'Email & DNS', 'Amazon SES');
            if (/sendgrid/.test(txt)) add(map, 'Email & DNS', 'SendGrid');
            if (/mailchimp/.test(txt)) add(map, 'Email & DNS', 'Mailchimp');
            if (dns.ns && dns.ns.length) add(map, 'Email & DNS', dns.ns.length + ' name servers');

            const h = host.toLowerCase();
            if (/\.github\.io$/.test(h)) add(map, 'CDN / Hosting', 'GitHub Pages');
            else if (/\.netlify\.app$/.test(h)) add(map, 'CDN / Hosting', 'Netlify');
            else if (/\.vercel\.app$/.test(h)) add(map, 'CDN / Hosting', 'Vercel');
            else if (/\.pages\.dev$/.test(h)) add(map, 'CDN / Hosting', 'Cloudflare Pages');
        }

        async function dnsRecords(host) {
            const q = type => fetchJSON(`https://dns.google/resolve?name=${encodeURIComponent(host)}&type=${type}`, 10000)
                .catch(() => ({ Answer: [] }));
            const [ns, mx, txt] = await Promise.all([q('NS'), q('MX'), q('TXT')]);
            return {
                ns: (ns.Answer || []).map(r => r.data),
                mx: (mx.Answer || []).map(r => r.data.replace(/^\d+\s+/, '')),
                txt: (txt.Answer || []).map(r => r.data)
            };
        }

        async function fetchHtml(url) {
            const attempts = [
                url,
                'https://api.codetabs.com/v1/proxy?quest=' + encodeURIComponent(url),
                'https://api.allorigins.win/raw?url=' + encodeURIComponent(url),
                'https://corsproxy.io/?url=' + encodeURIComponent(url)
            ].map(src => fetchWithTimeout(src, {}, 12000).then(async res => {
                if (!res.ok) throw new Error('status ' + res.status);
                const text = await res.text();
                if (text && text.length > 200 && /<[a-z]/i.test(text)) return text;
                throw new Error('empty');
            }));
            try { return await Promise.any(attempts); } catch (e) { return ''; }
        }

        async function scan() {
            let raw = input.value.trim();
            if (!raw) return setMsg(msg, 'Enter a site URL.', 'err');
            if (!/^https?:\/\//i.test(raw)) raw = 'https://' + raw;
            let url;
            try { url = new URL(raw); } catch (e) { return setMsg(msg, 'That URL is not valid.', 'err'); }
            const host = url.hostname;

            busy(btn, true);
            out.innerHTML = '';
            setMsg(msg, 'Fetching page source and DNS records…');

            const map = {};
            try {
                const [html, dns] = await Promise.all([fetchHtml(url.toString()), dnsRecords(host)]);
                dnsFindings(host, dns, map);

                if (html) {
                    const generator = html.match(/<meta[^>]+name=["']generator["'][^>]+content=["']([^"']+)/i);
                    if (generator) add(map, 'CMS / Platform', generator[1].slice(0, 40));
                    SIGNATURES.forEach(([name, cat, re]) => { if (re.test(html)) add(map, cat, name); });
                }

                const count = Object.values(map).reduce((n, arr) => n + arr.length, 0);
                render(map);
                if (!count) {
                    setMsg(msg, 'No signatures matched. The site may be a custom stack or behind a strict proxy.', '');
                } else if (!html) {
                    setMsg(msg, 'Page source could not be fetched (proxy blocked); showing DNS-only findings.', '');
                } else {
                    setMsg(msg, count + ' technology signal(s) detected. Results are indicative.', 'ok');
                }
            } catch (err) {
                setMsg(msg, 'Scan failed: ' + (err.message || err), 'err');
            } finally {
                busy(btn, false);
            }
        }

        btn.addEventListener('click', scan);
        input.addEventListener('keydown', e => { if (e.key === 'Enter') scan(); });
    })();

    // ── Subdomain finder ────────────────────────────────────
    (function initSubdomains() {
        const input = $('subInput'), btn = $('subBtn'), out = $('subOut'), msg = $('subMsg'), bar = $('subBar');
        if (!input) return;
        const WORDS = [
            'www', 'mail', 'webmail', 'smtp', 'imap', 'pop', 'ftp', 'cpanel', 'whm', 'webdisk',
            'autodiscover', 'autoconfig', 'ns1', 'ns2', 'dns', 'vpn', 'remote', 'portal', 'admin',
            'administrator', 'api', 'app', 'apps', 'dev', 'development', 'staging', 'stage', 'test',
            'testing', 'beta', 'demo', 'blog', 'shop', 'store', 'cdn', 'static', 'assets', 'img',
            'images', 'media', 'video', 'download', 'files', 'docs', 'wiki', 'support', 'help',
            'status', 'git', 'gitlab', 'jenkins', 'ci', 'build', 'db', 'sql', 'mysql', 'mongo',
            'redis', 'backup', 'old', 'new', 'm', 'mobile', 'secure', 'login', 'sso', 'auth', 'mx'
        ];

        async function resolve(host, type) {
            try {
                const d = await fetchJSON(`https://dns.google/resolve?name=${encodeURIComponent(host)}&type=${type}`, 8000);
                return (d.Answer || []).filter(r => r.type === 1).map(r => r.data);
            } catch (e) {
                return [];
            }
        }

        async function go() {
            const domain = hostOnly(input.value);
            if (!domain || !domain.includes('.')) return setMsg(msg, 'Enter a root domain like example.com.', 'err');

            busy(btn, true);
            out.innerHTML = '';
            if (bar) bar.style.width = '0';
            setMsg(msg, 'Checking for wildcard DNS…');

            try {
                const wildcard = await resolve('x9f3k2q.' + domain, 'A');
                const found = [];
                let done = 0;
                const queue = WORDS.slice();

                async function worker() {
                    while (queue.length) {
                        const word = queue.shift();
                        const ips = await resolve(word + '.' + domain, 'A');
                        if (ips.length) found.push({ host: word + '.' + domain, ips });
                        done++;
                        if (bar) bar.style.width = Math.round((done / WORDS.length) * 100) + '%';
                        setMsg(msg, `Resolved ${done}/${WORDS.length} hostnames…`);
                        await new Promise(r => setTimeout(r, 40));
                    }
                }

                await Promise.all([worker(), worker(), worker(), worker()]);
                found.sort((a, b) => a.host.localeCompare(b.host));

                if (found.length) {
                    out.innerHTML = '<table class="dns-table"><thead><tr><th>Host</th><th>IPv4</th></tr></thead><tbody>' +
                        found.map(f => `<tr><td>${esc(f.host)}</td><td>${esc(f.ips.join(', '))}</td></tr>`).join('') +
                        '</tbody></table>';
                }

                if (wildcard.length) {
                    setMsg(msg, `Wildcard DNS detected (*.${domain} → ${wildcard[0]}). Results may include wildcard answers and need verification.`, 'err');
                } else if (found.length) {
                    setMsg(msg, `${found.length} hostname(s) responded. Passive sources such as certificate transparency can reveal more.`, 'ok');
                } else {
                    setMsg(msg, 'No common subdomains resolved. Try a passive source for deeper coverage.', '');
                }
            } finally {
                busy(btn, false);
            }
        }

        btn.addEventListener('click', go);
        input.addEventListener('keydown', e => { if (e.key === 'Enter') go(); });
    })();

    // ── JWT decoder ─────────────────────────────────────────
    (function initJwt() {
        const input = $('jwtInput'), btn = $('jwtBtn'), clear = $('jwtClear'), out = $('jwtOut'), msg = $('jwtMsg');
        if (!input) return;

        function b64url(s) {
            let v = s.replace(/-/g, '+').replace(/_/g, '/');
            while (v.length % 4) v += '=';
            const bin = atob(v);
            return new TextDecoder().decode(Uint8Array.from(bin, c => c.charCodeAt(0)));
        }

        function block(title, obj) {
            return `<div class="jwt-block"><h4>${esc(title)}</h4><pre>${esc(JSON.stringify(obj, null, 2))}</pre></div>`;
        }

        function decode() {
            const token = input.value.trim();
            out.innerHTML = '';
            if (!token) return setMsg(msg, 'Paste a JWT first.', 'err');
            const parts = token.split('.');
            if (parts.length < 2) return setMsg(msg, 'This does not look like a JWT.', 'err');

            try {
                const header = JSON.parse(b64url(parts[0]));
                const payload = JSON.parse(b64url(parts[1]));
                let status = '';
                if (payload.exp) {
                    const exp = new Date(payload.exp * 1000);
                    const expired = Date.now() >= payload.exp * 1000;
                    status = `<span class="jwt-status ${expired ? 'expired' : 'valid'}">${expired ? 'Expired' : 'Valid until'} ${esc(exp.toLocaleString())}</span>`;
                }
                out.innerHTML = status + block('Header', header) + block('Payload', payload) +
                    (parts[2] ? `<p class="tool-note">Signature present (${esc(parts[2].slice(0, 12))}…). It has not been verified.</p>` : '<p class="tool-note">No signature segment.</p>');
                setMsg(msg, 'Decoded locally. Never treat an unverified token as trusted.', 'ok');
            } catch (err) {
                setMsg(msg, 'Could not decode this token: invalid base64url or JSON.', 'err');
            }
        }

        btn.addEventListener('click', decode);
        if (clear) clear.addEventListener('click', () => { input.value = ''; out.innerHTML = ''; setMsg(msg, ''); });
    })();

    // ── AES encrypt / decrypt ───────────────────────────────
    (function initAes() {
        const input = $('aesInput'), output = $('aesOutput'), pw = $('aesPassword'), msg = $('aesMsg');
        const encBtn = $('aesEncrypt'), decBtn = $('aesDecrypt'), copyBtn = $('aesCopy');
        if (!input) return;

        const enc = new TextEncoder();
        const dec = new TextDecoder();
        const ITER = 150000;

        const toB64 = bytes => {
            let bin = '';
            for (const b of bytes) bin += String.fromCharCode(b);
            return btoa(bin);
        };
        const fromB64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));

        async function deriveKey(password, salt) {
            const base = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveKey']);
            return crypto.subtle.deriveKey(
                { name: 'PBKDF2', salt, iterations: ITER, hash: 'SHA-256' },
                base,
                { name: 'AES-GCM', length: 256 },
                false,
                ['encrypt', 'decrypt']
            );
        }

        async function encrypt() {
            const text = input.value;
            const password = pw.value;
            if (!text) return setMsg(msg, 'Enter text to encrypt.', 'err');
            if (!password) return setMsg(msg, 'Enter a password.', 'err');
            if (!crypto.subtle) return setMsg(msg, 'Web Crypto is unavailable in this context.', 'err');
            try {
                const salt = crypto.getRandomValues(new Uint8Array(16));
                const iv = crypto.getRandomValues(new Uint8Array(12));
                const key = await deriveKey(password, salt);
                const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, enc.encode(text));
                output.value = `v1:${toB64(salt)}:${toB64(iv)}:${toB64(new Uint8Array(ct))}`;
                setMsg(msg, 'Encrypted. Store the payload and password separately.', 'ok');
            } catch (err) {
                setMsg(msg, 'Encryption failed: ' + (err.message || err), 'err');
            }
        }

        async function decrypt() {
            const payload = input.value.trim();
            const password = pw.value;
            if (!payload) return setMsg(msg, 'Paste a v1:… payload to decrypt.', 'err');
            if (!password) return setMsg(msg, 'Enter the password used to encrypt.', 'err');
            try {
                const parts = payload.split(':');
                if (parts.length !== 4 || parts[0] !== 'v1') throw new Error('Unrecognized payload format');
                const salt = fromB64(parts[1]);
                const iv = fromB64(parts[2]);
                const ct = fromB64(parts[3]);
                const key = await deriveKey(password, salt);
                const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ct);
                output.value = dec.decode(plain);
                setMsg(msg, 'Decrypted successfully.', 'ok');
            } catch (err) {
                setMsg(msg, 'Decryption failed — wrong password or corrupted payload.', 'err');
            }
        }

        encBtn.addEventListener('click', encrypt);
        decBtn.addEventListener('click', decrypt);
        if (copyBtn) copyBtn.addEventListener('click', () => copyText(output.value));
    })();

    console.log('[OK] tools.js loaded');
})();
