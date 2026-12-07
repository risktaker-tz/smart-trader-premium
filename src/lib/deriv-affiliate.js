// Shared by the Worker response and the browser before either signup CTA navigates.
const supportedEntry = (/** @type {URL} */ url) => (
    (url.hostname === 'track.deriv.com' && /^\/[A-Za-z0-9_-]+\/\d+\/?$/.test(url.pathname)) ||
    ((url.hostname === 'deriv.com' || url.hostname === 'www.deriv.com') && /^\/signup\/?$/.test(url.pathname)) ||
    (url.hostname === 'hub.deriv.com' && /^\/tradershub\/signup\/?$/.test(url.pathname))
);

/** @param {unknown} input @returns {string | null} */
const normalizeDerivAffiliateUrl = input => {
    if (typeof input !== 'string') return null;
    const raw = input.trim();
    if (!/^https:\/\//i.test(raw) || raw.length > 2048 || /[\u0000-\u001f\u007f\\]/.test(raw)) return null;

    try {
        const url = new URL(raw);
        if (url.protocol !== 'https:' || url.port || url.username || url.password || url.hash || !supportedEntry(url)) {
            return null;
        }

        // Keep Deriv's published signup attribution fields. Do not publish
        // arbitrary destinations or unrelated query data from admin storage.
        for (const [key, value] of url.searchParams) {
            if (!/^(?:t|sidc|affiliate_token|utm_(?:source|medium|campaign|content|term))$/.test(key) ||
                !/^[A-Za-z0-9 ._~+-]{1,256}$/.test(value)) return null;
        }

        return url.href;
    } catch {
        return null;
    }
};

module.exports = { normalizeDerivAffiliateUrl };
