import assert from 'node:assert/strict';
import { runDemo } from './demo.mjs';

await runDemo(assert);
console.log('Live HTTP demo passed: two AI identities, audience filtering, independent unread state after restart, and credential revocation.');
