// Pure module: no gi:// imports, runs under plain gjs.

// Intensity bands: rain in mm/h, snow in cm/h (Open-Meteo units).
export const RAIN_MEDIUM_MMH = 2.5;
export const RAIN_HEAVY_MMH = 7.5;
export const SNOW_MEDIUM_CMH = 0.5;
export const SNOW_HEAVY_CMH = 2.0;
// Wind speed that maps to full strength (km/h), and the gust delta
// (km/h) above the mean that turns gusts on.
export const LIVE_WIND_MAX_KMH = 60;
export const GUST_DELTA_KMH = 10;
// Quantization steps: poll-to-poll noise below these must not trip
// the wind-model rebuild check in applySettings (which would reset
// the gust envelope visibly).
const STRENGTH_STEP = 0.05;
const DIRECTION_STEP = 5;

// WMO weather codes (open-meteo): snow and rain groups, plus the
// rate thresholds below which a reading is considered stray noise.
const SNOW_CODES = new Set([71, 72, 73, 74, 75, 76, 77, 85, 86]);
const RAIN_CODES = new Set([51, 53, 55, 56, 57, 61, 63, 65, 66, 67,
    80, 81, 82, 95, 96, 99]);
const SNOW_RATE_EPSILON = 0.05; // cm/h
const RAIN_RATE_EPSILON = 0.1; // mm/h

function finite(v, fallback = 0) {
    return Number.isFinite(v) ? v : fallback;
}

/**
 * Map a normalized Open-Meteo current-conditions report onto the
 * live weather fields. Every field may be missing, null, or NaN - a
 * malformed report degrades to a dry, calm, finite result rather
 * than NaN settings reaching the simulation.
 *
 * report: { weathercode?, precipitation? (mm/h), snowfall? (cm/h),
 *           windspeed? (km/h), windgusts? (km/h), winddirection? (deg) }
 * returns: { precipitating, type, intensity, windStrength,
 *            windDirection, gusts }
 */
export function mapReport(report) {
    const code = finite(report.weathercode);
    const precip = finite(report.precipitation);
    const snow = finite(report.snowfall);
    const wind = finite(report.windspeed);
    const gust = finite(report.windgusts);
    const dirRaw = finite(report.winddirection);

    let precipitating = true;
    let type = 'rain';
    if (snow > SNOW_RATE_EPSILON || SNOW_CODES.has(code)) {
        type = 'snow';
    } else if (precip > RAIN_RATE_EPSILON || RAIN_CODES.has(code)) {
        type = 'rain';
    } else {
        precipitating = false;
    }

    let intensity;
    if (type === 'snow') {
        intensity = snow < SNOW_MEDIUM_CMH ? 'light'
            : snow < SNOW_HEAVY_CMH ? 'medium' : 'heavy';
    } else {
        intensity = precip < RAIN_MEDIUM_MMH ? 'light'
            : precip < RAIN_HEAVY_MMH ? 'medium' : 'heavy';
    }

    const strength = Math.max(0, Math.min(1,
        Math.round((wind / LIVE_WIND_MAX_KMH) / STRENGTH_STEP) * STRENGTH_STEP));
    const direction = ((Math.round(dirRaw / DIRECTION_STEP) * DIRECTION_STEP) %
        360 + 360) % 360;

    return {
        precipitating,
        type,
        intensity,
        windStrength: strength,
        windDirection: direction,
        gusts: gust - wind >= GUST_DELTA_KMH,
    };
}

/**
 * Merge a live report with the manual settings under the master
 * switch (user ruling: the switch is the kill switch - live never
 * re-enables weather past it). Weather-defining fields come from the
 * live report; user-owned fields (collection, drape, shake-off,
 * fullscreen pause) survive from manual; the budget is the
 * watchdog-applied value, exactly like the manual settings path.
 *
 * manual: full snapshot (src/settings.js snapshot() shape);
 * live: mapReport result; masterEnabled: weather-enabled key.
 */
export function mergeLiveSnapshot({ manual, live, masterEnabled, budget }) {
    return {
        ...manual,
        enabled: !!masterEnabled && live.precipitating,
        precipitating: live.precipitating,
        type: live.type,
        intensity: live.intensity,
        windDirectionMode: 'fixed',
        windStrength: live.windStrength,
        windDirection: live.windDirection,
        gusts: live.gusts,
        budget,
    };
}

/**
 * The single router every settings re-apply site must go through:
 * in live mode with a report in hand the merged snapshot applies,
 * otherwise the manual snapshot with the given budget. Extracted so
 * no caller (settings change, watchdog budget step) can bypass the
 * live merge and resurrect manual weather on a clear day.
 */
export function effectiveSnapshot({ manual, live, source, masterEnabled, budget }) {
    if (source === 'live' && live)
        return mergeLiveSnapshot({ manual, live, masterEnabled, budget });
    // Manual mode offers only snow and rain: it always precipitates.
    // The flag exists so gnome behavior can tell a dry live day
    // from a wet one (and from a disabled master switch).
    return { ...manual, precipitating: true, budget };
}
