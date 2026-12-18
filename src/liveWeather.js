// Shell glue: network client for live weather. Every call is fully
// async (no synchronous IO may ever run in the shell process) and
// takes a Gio.Cancellable.

import Soup from 'gi://Soup?version=3.0';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

Gio._promisify(Soup.Session.prototype, 'send_and_read_async', 'send_and_read_finish');

const FORECAST_URL = 'https://api.open-meteo.com/v1/forecast';
const GEOCODE_URL = 'https://geocoding-api.open-meteo.com/v1/search';

// One shared session: libsoup pools connections internally.
const _session = new Soup.Session();

async function _getJson(url, cancellable) {
    const msg = Soup.Message.new('GET', url);
    const bytes = await _session.send_and_read_async(
        msg, GLib.PRIORITY_DEFAULT, cancellable);
    if (msg.status_code !== Soup.Status.OK)
        throw new Error(`HTTP ${msg.status_code} from ${url.split('?')[0]}`);
    const text = new TextDecoder().decode(bytes.get_data());
    try {
        return JSON.parse(text);
    } catch (e) {
        throw new Error(`unparseable response from ${url.split('?')[0]}`);
    }
}

/**
 * Current conditions for a location, normalized to the report shape
 * the pure weatherMap module consumes: Open-Meteo's snake_case
 * current-block keys become the compact names with units
 * precipitation mm/h, snowfall cm/h, windspeed/windgusts km/h,
 * winddirection degrees.
 */
export async function fetchCurrentConditions({ lat, lon, cancellable = null }) {
    const url = `${FORECAST_URL}?latitude=${lat}&longitude=${lon}` +
        `&current=weather_code,precipitation,snowfall,wind_speed_10m,wind_direction_10m,wind_gusts_10m`;
    const json = await _getJson(url, cancellable);
    if (!json || !json.current)
        throw new Error('forecast response has no current block');
    const c = json.current;
    return {
        weathercode: c.weather_code,
        precipitation: c.precipitation,
        snowfall: c.snowfall,
        windspeed: c.wind_speed_10m,
        winddirection: c.wind_direction_10m,
        windgusts: c.wind_gusts_10m,
    };
}

/**
 * City search via Open-Meteo geocoding. Returns up to five results
 * as { name: "City, Country", lat, lon }. An empty result set is a
 * resolved empty array, not a rejection - "no such city" is a
 * successful search that found nothing.
 */
export async function geocodeCity(query, cancellable = null) {
    const url = `${GEOCODE_URL}?name=${encodeURIComponent(query)}&count=5`;
    const json = await _getJson(url, cancellable);
    const results = json?.results;
    if (!Array.isArray(results))
        return [];
    return results.map(r => ({
        name: r.country ? `${r.name}, ${r.country}` : r.name,
        lat: r.latitude,
        lon: r.longitude,
    }));
}
