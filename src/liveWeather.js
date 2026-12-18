// Shell glue: network client for live weather. Every call is fully
// async (no synchronous IO may ever run in the shell process) and
// takes a Gio.Cancellable.

import Soup from 'gi://Soup?version=3.0';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

Gio._promisify(Soup.Session.prototype, 'send_and_read_async', 'send_and_read_finish');
Gio._promisify(Gio.DBusProxy.prototype, 'call', 'call_finish');
Gio._promisify(Gio.DBusProxy, 'new_for_bus', 'new_for_bus_finish');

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

// --- GeoClue one-shot location ---

const GEOCLUE_BUS = Gio.BusType.SYSTEM;
const GEOCLUE_NAME = 'org.freedesktop.GeoClue2';
const GEOCLUE_MANAGER_PATH = '/org/freedesktop/GeoClue2/Manager';
const GEOCLUE_MANAGER_IFACE = 'org.freedesktop.GeoClue2.Manager';
const GEOCLUE_CLIENT_IFACE = 'org.freedesktop.GeoClue2.Client';
const GEOCLUE_LOCATION_IFACE = 'org.freedesktop.GeoClue2.Location';
// DesktopId for the agent handshake. Shell extensions have no
// desktop file, so authorization will typically be refused or the
// request silently never answers; setting the id anyway gives users
// the documented escape hatch of whitelisting it in geoclue.conf.
const GEOCLUE_DESKTOP_ID = 'let-it-snow';

async function _proxy(path, iface, cancellable) {
    return Gio.DBusProxy.new_for_bus(GEOCLUE_BUS,
        Gio.DBusProxyFlags.NONE, null, GEOCLUE_NAME, path, iface,
        cancellable);
}

/**
 * One-shot geolocation via GeoClue (city-level accuracy). Resolves
 * { lat, lon }, or null on every failure mode - including the
 * silent hang where the agent never answers because extensions are
 * not whitelisted: the timeout wins over a location arriving later,
 * and a late signal after cleanup is a no-op. No continuous
 * tracking; the client is stopped on every exit path.
 */
export async function locateOnce({ timeoutMs = 15000, cancellable = null } = {}) {
    let finished = false;
    let timeoutId = 0;
    let signalId = 0;
    let client = null;

    const finish = resolve => {
        if (finished)
            return null;
        finished = true;
        if (timeoutId)
            GLib.source_remove(timeoutId);
        if (signalId && client)
            client.disconnect(signalId);
        // Best-effort stop: fire-and-forget, must never block or throw.
        if (client) {
            try {
                client.call('Stop', null, Gio.DBusCallFlags.NONE, -1, null, null);
            } catch (e) {
                // client already gone
            }
        }
        return null;
    };

    return new Promise(resolve => {
        const complete = value => {
            finish(resolve);
            resolve(value);
        };

        timeoutId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, timeoutMs, () => {
            timeoutId = 0;
            complete(null);
            return GLib.SOURCE_REMOVE;
        });

        (async () => {
            try {
                const manager = await _proxy(GEOCLUE_MANAGER_PATH,
                    GEOCLUE_MANAGER_IFACE, cancellable);
                const clientPath = (await manager.call('GetClient', null,
                    Gio.DBusCallFlags.NONE, -1, cancellable)).deepUnpack()[0];
                client = await _proxy(clientPath, GEOCLUE_CLIENT_IFACE, cancellable);
                try {
                    // Identify ourselves to the agent before starting.
                    client.call('Set', new GLib.Variant('(ssv)',
                        ['org.freedesktop.GeoClue2.Client', 'DesktopId',
                            new GLib.Variant('s', GEOCLUE_DESKTOP_ID)]),
                        Gio.DBusCallFlags.NONE, -1, cancellable, null);
                    client.call('Set', new GLib.Variant('(ssv)',
                        ['org.freedesktop.GeoClue2.Client', 'AccuracyLevel',
                            new GLib.Variant('u', 1)]), // CITY
                        Gio.DBusCallFlags.NONE, -1, cancellable, null);
                } catch (e) {
                    // property sets are best-effort too
                }
                signalId = client.connect('g-signal', (p, sender, name, params) => {
                    if (finished || name !== 'LocationUpdated')
                        return;
                    const newPath = params.deepUnpack()[1];
                    (async () => {
                        try {
                            const loc = await _proxy(newPath,
                                GEOCLUE_LOCATION_IFACE, cancellable);
                            const lat = loc.get_cached_property('Latitude')?.unpack();
                            const lon = loc.get_cached_property('Longitude')?.unpack();
                            if (Number.isFinite(lat) && Number.isFinite(lon))
                                complete({ lat, lon });
                            else
                                complete(null);
                        } catch (e) {
                            complete(null);
                        }
                    })();
                });
                await client.call('Start', null, Gio.DBusCallFlags.NONE, -1,
                    cancellable);
                // Start() answered, but the location may still never
                // arrive (agent refusal) - the timeout covers that.
            } catch (e) {
                // GeoClue absent, D-Bus error, cancelled - all the
                // same to the caller: no location.
                complete(null);
            }
        })();
    });
}
