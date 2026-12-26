import { Agent } from 'undici';
import { pinnedLookup } from '../utils/security.js';

// Pin connections to the validated answers while preserving the URL hostname for TLS.
export function guardedAgent(approved) { return new Agent({connect:{lookup:pinnedLookup(approved)}}); }
