// A battle built in a thread of its own on a town handed to it (battle.js
// useTown), as the game server's later battles are: posts back the world's
// fingerprint and whether its ground is the shared copy.
import { parentPort, workerData } from 'node:worker_threads';
import { makeBattle, useTown } from '../../src/server/battle.js';
import { worldFingerprint } from './worldFingerprint.js';

useTown(workerData.town);
const g = await makeBattle({ perSide: 30, vehicles: true, seed: 3 });
parentPort.postMessage({ fp: worldFingerprint(g), shared: g.world.hf.heights.buffer instanceof SharedArrayBuffer && g.world.hf.surface.buffer instanceof SharedArrayBuffer });
