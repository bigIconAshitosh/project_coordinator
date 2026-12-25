import test from 'node:test';
import assert from 'node:assert/strict';
import { runDemo } from './demo.mjs';

test('local HTTP coordination and persistence', () => runDemo(assert));
