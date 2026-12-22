import GLib from 'gi://GLib';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import { Extension } from 'resource:///org/gnome/shell/extensions/extension.js';
import { Stage } from './src/stage.js';
import { getSettings, snapshot } from './src/settings.js';
import { buildSurfaces, pausedMonitors, spawnRectsForMonitors } from './src/weather/surfaceModel.js';
import { WindowTracker } from './src/windows.js';
import { WeatherController } from './src/weather/controller.js';
import { ClutterRenderer } from './src/render/clutterRenderer.js';
import { BudgetController, SafeTicker } from './src/watchdog.js';
import { LiveWeatherService } from './src/liveWeather.js';
import { PanelIndicator } from './src/indicator.js';
import { GnomeLayer } from './src/creatures/gnomeLayer.js';
import { makePeakTracker } from './src/creatures/gnomeBrain.js';
import { effectiveSnapshot } from './src/weather/weatherMap.js';

const TICK_MS = 33; // ~30 fps

export default class LetItSnowExtension extends Extension {
    enable() {
        console.log(`[let-it-snow] enabled (${this.uuid})`);
        this._stage = new Stage();
        this._stage.enable();
        this._renderer = new ClutterRenderer(this._stage);
        this._settings = getSettings();
        const monitors = Main.layoutManager.monitors;
        const spawnRects = spawnRectsForMonitors(monitors);
        const initialSnapshot = snapshot(this._settings);
        this._renderer.setCornerDrape(initialSnapshot.cornerDrape);
        this._controller = new WeatherController({
            renderer: this._renderer,
            settings: initialSnapshot,
            spawnRects,
        });
        this._appliedBudget = initialSnapshot.budget;
        // Live weather: the service reports mapped conditions; the
        // extension owns the merge (manual snapshot + master switch +
        // applied budget). Null until the first successful poll, and
        // manual settings keep running until then.
        this._lastLiveFields = null;
        this._liveService = null;
        if (initialSnapshot.weatherSource === 'live')
            this._startLiveService();

        this._indicator = new PanelIndicator({
            settings: this._settings,
            onToggleEnabled: state => this._settings.set_boolean('weather-enabled', state),
            onOpenPreferences: () => this.openPreferences(),
        });
        this._indicator.setActive(initialSnapshot.enabled);

        // Gnomes: the layer reads the master switch and creatures
        // setting via the world provider each tick; presence is
        // master-switch-gated (they appear on live-dry days too),
        // snowing comes from the applied snapshot.
        this._appliedSnapshot = initialSnapshot;
        // GNOME 46 removed Main.layoutManager.idleMonitor; the core
        // idle monitor now lives on the backend. Resolve once.
        this._idleMonitor = Main.layoutManager.idleMonitor ??
            global.backend.get_core_idle_monitor();
        // Surface/velocity snapshot the gnome layer reads at 8fps
        // (alive: false until the first weather tick and after a
        // tick self-disable - gnomes never ride stale rects).
        this._peakVelocities = makePeakTracker();
        this._surfaceSnapshot = {
            alive: false,
            surfaces: [],
            // True while the last weather sample saw the overview:
            // those rects are THUMBNAILS, not real window geometry,
            // and the gnome layer must not ride them (review I2).
            overviewVisible: false,
            velocityOf: id => this._peakVelocities.peakOf(id),
            consumed: () => this._peakVelocities.consumed(),
            profileFor: id => this._controller ? this._controller.profileFor(id) : null,
        };
        this._gnomeLayer = new GnomeLayer({
            stage: this._stage,
            monitor: Main.layoutManager.primaryIndex,
            dir: this.path,
            snapshot: this._surfaceSnapshot,
            // Shovel tosses enter the weather's particle system as
            // real flakes and land as real snow.
            spawnFlake: (x, y, vx, vy, mass) =>
                this._controller.spawnEventFlake(x, y, vx, vy, mass),
            shellProxy: {
                idleMonitor: this._idleMonitor,
                overview: Main.overview,
                layoutManager: Main.layoutManager,
            },
            // Gnome behavior knobs, read live each gnome tick; the
            // only exception is gnome-size, which rebuilds the art
            // via the settings router below.
            gnomeParams: () => ({
                firstArrivalMs:
                    this._settings.get_int('gnome-idle-delay') * 1000,
                arrivalStepMs:
                    this._settings.get_int('gnome-arrival-spacing') * 1000,
                maxConcurrent:
                    this._settings.get_int('gnome-max-concurrent'),
                sizePercent: this._settings.get_int('gnome-size'),
            }),
            worldProvider: () => {
                const s = this._appliedSnapshot;
                // enabled is masterSwitch && precipitating, so a dry
                // live day has enabled === false - the mood signals
                // gate on the master switch and precipitating
                // directly, not on enabled.
                const masterOn =
                    this._settings.get_boolean('weather-enabled');
                const precip = s.precipitating !== false;
                const wind = this._controller
                    ? this._controller.windVelocity : null;
                return {
                    // In always mode the idle gate is dropped: the
                    // brain still receives active:false (so nobody
                    // leaves when you type), and the gnome layer
                    // feeds it a synthetic ever-growing idle clock
                    // so arrivals cadence off wall time - a user
                    // who keeps working still gets visits.
                    always: this._settings.get_string('gnome-show-mode') ===
                        'always',
                    active: this._settings.get_string('gnome-show-mode') ===
                        'always' ? false
                        : this._idleMonitor.get_idletime() < 10000,
                    snowing: masterOn && precip && s.type === 'snow',
                    // v1.4 weather bundle: sunny is weather on and
                    // nothing precipitating (live dry days only -
                    // manual mode has no dry option); rain is a
                    // precipitating rain report.
                    sunny: masterOn && !precip,
                    rain: masterOn && precip && s.type === 'rain',
                    windStrength: s.windStrength,
                    windSpeedPx: wind ? Math.hypot(wind.vx, wind.vy) : 0,
                    windVx: wind ? wind.vx : 0,
                    masterEnabled: masterOn,
                    creaturesEnabled: this._settings.get_boolean('creatures-enabled'),
                };
            },
        });
        this._gnomeLayer.enable();

        this._tracker = new WindowTracker();
        this._tracker.start();
        this._lastSurfaceIds = new Set();
        this._fullscreenPauseMode = initialSnapshot.fullscreenPause;
        this._loggedFirstSample = false;
        this._loggedFirstWindows = false;
        this._costN = 0;
        this._costSum = 0;
        this._costMax = 0;
        this._simSum = 0;
        this._renderSum = 0;
        this._sampleSum = 0;
        // Every settings change reaches the running controller
        // immediately; the watchdog-owned budget key is the only
        // exception (prefs just displays it).
        this._settingsChangedId = this._settings.connect('changed', (settings, key) => {
            if (key === 'fullscreen-pause')
                this._fullscreenPauseMode = settings.get_string('fullscreen-pause');
            if (key === 'corner-drape') {
                this._renderer?.setCornerDrape(settings.get_boolean('corner-drape'));
                return;
            }
            // Status keys are written by the live service itself; the
            // indicator owns its own visibility.
            if (key === 'live-status' || key === 'live-last-success' ||
                key === 'live-weather-code' || key === 'show-panel-icon')
                return;
            // The gnome layer reads this next tick; no re-apply.
            if (key === 'creatures-enabled')
                return;
            // Gnome art rebuilds in place; the other gnome keys are
            // read by the providers on the next gnome tick.
            if (key === 'gnome-size') {
                this._gnomeLayer?.reloadArt();
                return;
            }
            if (key.startsWith('gnome-'))
                return;
            // Budget ownership: manual mode applies the user's
            // value at once; auto mode re-anchors the watchdog at
            // the schema default. The tick writes the key back
            // only in auto mode.
            if (key === 'auto-performance') {
                const auto = settings.get_boolean('auto-performance');
                this._budgetController.setAuto(auto);
                if (!auto)
                    this._budgetController.budget =
                        settings.get_int('watchdog-budget');
                this._appliedBudget = this._budgetController.budget;
                this._applyCurrent();
                return;
            }
            if (key === 'watchdog-budget') {
                if (!settings.get_boolean('auto-performance')) {
                    this._budgetController.budget =
                        settings.get_int('watchdog-budget');
                    this._appliedBudget = this._budgetController.budget;
                    this._applyCurrent();
                }
                return;
            }
            if (key === 'weather-source') {
                if (settings.get_string('weather-source') === 'live') {
                    this._startLiveService();
                    // The first poll applies live settings; until
                    // then the manual ones keep running.
                    return;
                }
                this._stopLiveService();
                // Fall through: leaving live mode applies the manual
                // snapshot immediately.
            } else if (key.startsWith('location-')) {
                // A new city or mode change must re-resolve; restart
                // the poller if live mode is active.
                if (settings.get_string('weather-source') === 'live')
                    this._startLiveService();
                return;
            }
            // One router for every re-apply: live mode with a report
            // in hand gets the merged snapshot (user-owned edits and
            // the master switch never revert the weather to manual
            // fields); everything else applies the manual snapshot.
            this._applyCurrent();
        });

        // Monitor hotplug: a plugged-in monitor gets no overlay and an
        // unplugged one keeps a phantom spawn rect unless we rebuild.
        // The renderer clears first (its actors are children of the
        // stage actors, so they must die while still parented to avoid
        // a destroy-storm of warnings); piles live in the controller
        // and re-render onto the new stage.
        this._monitorsChangedId = Main.layoutManager.connect('monitors-changed', () => {
            if (!this._controller)
                return;
            console.log(`[let-it-snow] monitors changed: ${Main.layoutManager.monitors.length} monitor(s); rebuilding stage`);
            // Gnome actors are stage children too: they die before the
            // stage does, same ordering as renderer.clear().
            this._gnomeLayer?.disable();
            this._renderer?.clear();
            this._stage.enable(); // disable() + rebuild for the new set
            this._controller.setSpawnRects(spawnRectsForMonitors(Main.layoutManager.monitors));
            // A hotplug can move the primary index; the layer must
            // not stay keyed to the old monitor (review M6).
            this._gnomeLayer?.setMonitor(Main.layoutManager.primaryIndex);
            this._gnomeLayer?.enable();
        });

        // Watchdog: measure each tick's cost, feed the budget controller,
        // apply to the particle system, persist for the prefs display.
        // Recovery is anchored at the schema default, not the persisted
        // value: the watchdog may have cut that itself, and a cut value
        // must not become a permanent ratchet across sessions.
        const defaultBudget = this._settings
            .get_default_value('watchdog-budget').get_int32();
        this._budgetController = new BudgetController({
            initial: defaultBudget,
            min: 50,
            max: 8000,
        });
        // A manual budget applies from the first tick when auto
        // performance is off (default-on keeps shipped behavior).
        if (!this._settings.get_boolean('auto-performance')) {
            this._budgetController.setAuto(false);
            this._budgetController.budget =
                this._settings.get_int('watchdog-budget');
        }
        this._safeTicker = new SafeTicker({
            onTick: dtMs => this._tick(dtMs),
            onDisabled: () => this._renderer.clear(),
            maxFailures: 3,
        });

        this._timer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, TICK_MS, () => {
            if (this._controller.failed) {
                console.warn('[let-it-snow] controller self-disabled; stopping tick');
                this._timer = null;
                return GLib.SOURCE_REMOVE;
            }
            const start = GLib.get_monotonic_time();
            const alive = this._safeTicker.tick(TICK_MS);
            const costMs = (GLib.get_monotonic_time() - start) / 1000;
            this._costN++;
            this._costSum += costMs;
            this._sampleSum += this._lastSampleMs ?? 0;
            this._simSum += this._controller.lastSimMs;
            this._renderSum += this._controller.lastRenderMs;
            if (costMs > this._costMax)
                this._costMax = costMs;
            if (this._costN >= 300) {
                // One line per ~10 s: the real tick-cost evidence for
                // performance notes and watchdog tuning, split by phase
                // (window sampling / simulation / rendering).
                const n = this._costN;
                console.log(`[let-it-snow] perf: ${n} ticks ` +
                    `mean=${(this._costSum / n).toFixed(2)}ms ` +
                    `max=${this._costMax.toFixed(2)}ms ` +
                    `sample=${(this._sampleSum / n).toFixed(2)} ` +
                    `sim=${(this._simSum / n).toFixed(2)} ` +
                    `render=${(this._renderSum / n).toFixed(2)} ` +
                    `budget=${this._appliedBudget}`);
                this._costN = 0;
                this._costSum = 0;
                this._costMax = 0;
                this._simSum = 0;
                this._renderSum = 0;
                this._sampleSum = 0;
            }
            const newBudget = this._budgetController.reportCost(costMs);
            if (newBudget !== this._appliedBudget) {
                this._appliedBudget = newBudget;
                this._applyCurrent();
                // Auto mode only: in manual mode the key is the
                // user's word and never gets written behind their
                // back.
                if (this._settings.get_boolean('auto-performance'))
                    this._settings.set_int('watchdog-budget', newBudget);
            }
            if (!alive) {
                console.warn('[let-it-snow] watchdog: effect self-disabled after repeated failures');
                this._timer = null;
                // Gnomes must not ride stale window rects forever.
                if (this._surfaceSnapshot)
                    this._surfaceSnapshot.alive = false;
                return GLib.SOURCE_REMOVE;
            }
            return GLib.SOURCE_CONTINUE;
        });
    }

    _tick(dtMs) {
        const sampleStart = GLib.get_monotonic_time();
        const { rects, velocities } = this._tracker.sample();
        const surfaces = buildSurfaces(rects);

        // Fullscreen and maximized windows pause their monitor's snow
        // (per-monitor default; global/never via settings).
        this._applyPause(rects);

        // Pile profiles keep their geometry while windows are thumbnails,
        // and the pile overlays hide for the duration: thumbnails get no
        // snow ledges; everything reappears when the overview fully closes.
        this._controller.setOverviewVisible(Main.overview.visible);
        this._renderer.setPilesVisible(!Main.overview.visible);

        // Surface set changes: drop piles of vanished windows as flakes.
        const nextIds = new Set(surfaces.map(s => s.id));
        for (const id of this._lastSurfaceIds) {
            if (!nextIds.has(id))
                this._controller.onSurfaceRemoved(id);
        }
        this._lastSurfaceIds = nextIds;
        this._controller.onSurfacesChanged(surfaces);
        if (!this._loggedFirstSample) {
            this._loggedFirstSample = true;
            console.log(`[let-it-snow] first sample: ${rects.length} rects, ${surfaces.length} surfaces`);
        }
        if (!this._loggedFirstWindows && rects.length > 0) {
            this._loggedFirstWindows = true;
            console.log('[let-it-snow] windows: ' + rects.map(r =>
                `${r.kind} ${r.w}x${r.h}@${r.x},${r.y}` +
                (r.maximized ? ' maximized' : '') +
                (r.desktop ? ' desktop' : '') +
                (r.fullscreen ? ' fullscreen' : '') +
                ` monitor=${r.monitor}`
            ).join(' | '));
        }

        // Shake-off: fast window motion sheds its snow.
        for (const [id, v] of velocities)
            this._controller.applyWindowMotion(id, v);

        // Surface/velocity snapshot for the gnome layer: refreshed
        // every weather tick, peaks held between gnome ticks so
        // short shake spikes are not aliased away at 8fps. The
        // overview flag travels with the rects: during the overview
        // the sample sees thumbnail geometry, and the gnome layer
        // must keep hiding until the first post-close sample.
        for (const [id, v] of velocities)
            this._peakVelocities.observe(id, v.speed);
        this._surfaceSnapshot.alive = true;
        this._surfaceSnapshot.surfaces = surfaces;
        this._surfaceSnapshot.overviewVisible = Main.overview.visible;

        this._lastSampleMs = (GLib.get_monotonic_time() - sampleStart) / 1000;
        this._controller.tick(dtMs ?? TICK_MS);
    }

    _applyPause(rects) {
        const paused = pausedMonitors(rects, this._fullscreenPauseMode, Main.layoutManager.monitors.length);
        for (let i = 0; i < paused.length; i++)
            this._controller.setPaused(i, paused[i]);
    }

    _startLiveService() {
        this._stopLiveService();
        this._liveService = new LiveWeatherService({
            settings: this._settings,
            onLiveReport: liveFields => {
                this._lastLiveFields = liveFields;
                this._applyCurrent();
            },
        });
        this._liveService.start();
    }

    _stopLiveService() {
        this._liveService?.stop();
        this._liveService = null;
        this._lastLiveFields = null;
    }

    /**
     * The single apply path for every re-apply site (settings change,
     * live poll, watchdog budget step). Routes through
     * effectiveSnapshot: live mode with a report in hand gets the
     * merged snapshot - the master switch stays the kill switch
     * (enabled = masterSwitch && live-precipitating) - and everything
     * else applies the manual snapshot with the applied budget.
     */
    _applyCurrent() {
        const effective = effectiveSnapshot({
            manual: snapshot(this._settings),
            live: this._lastLiveFields,
            source: this._settings.get_string('weather-source'),
            masterEnabled: this._settings.get_boolean('weather-enabled'),
            budget: this._appliedBudget,
        });
        this._controller.applySettings(effective);
        this._indicator?.setActive(effective.enabled);
        this._appliedSnapshot = effective;
    }

    disable() {
        if (this._timer) {
            GLib.source_remove(this._timer);
            this._timer = null;
        }
        if (this._settingsChangedId) {
            this._settings.disconnect(this._settingsChangedId);
            this._settingsChangedId = 0;
        }
        if (this._monitorsChangedId) {
            Main.layoutManager.disconnect(this._monitorsChangedId);
            this._monitorsChangedId = 0;
        }
        this._safeTicker = null;
        this._budgetController = null;
        this._stopLiveService();
        this._gnomeLayer?.disable();
        this._gnomeLayer = null;
        this._indicator?.destroy();
        this._indicator = null;
        this._tracker?.stop();
        this._tracker = null;
        this._controller = null;
        if (this._renderer) {
            this._renderer.clear();
            this._renderer = null;
        }
        if (this._stage) {
            this._stage.disable();
            this._stage = null;
        }
        console.log('[let-it-snow] disabled');
    }
}
