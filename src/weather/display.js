// Pure module: no gi:// imports, runs under plain gjs.
// Maps conditions to what the panel indicator shows: a symbolic icon
// name and the menu's title-row text.

// WMO weather code groups (same table family as weatherMap.js).
const SNOW_CODES = new Set([71, 72, 73, 74, 75, 76, 77, 85, 86]);
const RAIN_CODES = new Set([51, 53, 55, 56, 57, 61, 63, 65, 66, 67,
    80, 81, 82, 95, 96, 99]);
const FOG_CODES = new Set([45, 48]);

/**
 * The symbolic icon for the panel. Manual mode shows the configured
 * weather (a stale live code must not leak through); live mode shows
 * the real condition - including cloudy or fog days the desktop does
 * not simulate - with clear as the fallback for unknown or missing
 * codes.
 */
export function iconName({ source, liveCode = -1, type = 'snow' }) {
    if (source === 'live') {
        if (SNOW_CODES.has(liveCode))
            return 'weather-snow-symbolic';
        if (RAIN_CODES.has(liveCode))
            return 'weather-showers-symbolic';
        if (FOG_CODES.has(liveCode))
            return 'weather-fog-symbolic';
        if (liveCode >= 1 && liveCode <= 3)
            return 'weather-overcast-symbolic';
        return 'weather-clear-symbolic';
    }
    return type === 'rain' ? 'weather-showers-symbolic' : 'weather-snow-symbolic';
}

function manualLabel(type) {
    return type === 'rain' ? 'Rain' : 'Snow';
}

/**
 * The menu's non-selectable title row. Live mode renders the
 * extension-written status text (minus its 'Live: ' prefix),
 * explaining dry non-clear days; an empty status means the first
 * poll has not landed yet.
 */
export function titleText({ source, liveStatus = '', type = 'snow', intensity = 'light' }) {
    if (source !== 'live')
        return `${manualLabel(type)} — ${intensity} (manual settings)`;
    if (liveStatus === '')
        return 'Connecting…';
    const text = liveStatus.replace(/^Live: /, '');
    const cased = text.charAt(0).toUpperCase() + text.slice(1);
    if (text === 'clear outside')
        return 'Clear sky — desktop dry';
    return cased;
}

/**
 * The prefs Status row. Gated on the source: a live-status string
 * survives leaving live mode (nothing clears it), so in manual mode
 * the row must not render it - it would be stale weather with a
 * ticking age next to a Manual combo. In live mode the status shows
 * with its age in minutes when a poll has succeeded.
 */
export function statusRowText({ source, status = '', lastSuccess = 0, nowSec }) {
    if (source !== 'live' || status === '')
        return 'Not in live mode';
    const text = status.replace(/^Live: /, '');
    if (lastSuccess > 0) {
        const min = Math.max(0, Math.round((nowSec - lastSuccess) / 60));
        return `${text} - updated ${min} min ago`;
    }
    return text;
}
