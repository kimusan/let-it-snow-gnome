import System from 'system';
import { runAll, exitCode } from './harness.js';

import './testHarness.js';
import './testWind.js';
import './testParticles.js';
import './testSurfaceModel.js';
import './testAccumulation.js';
import './testWater.js';
import './testShakeoff.js';
import './testController.js';
import './testRenderer.js';
import './testWeatherMap.js';
import './testDisplay.js';
import './testGnomeBrain.js';
import './testSnowball.js';
import './testGnomePacks.js';
import './testWatchdog.js';

const result = runAll();
console.log(`PASS ${result.passed}/${result.total}`);
System.exit(exitCode());
