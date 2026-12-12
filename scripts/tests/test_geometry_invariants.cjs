'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { meshIndices } = require('../../viewport-geometry.js');
const { clipSegment } = require('../../route-geometry.js');

test('route clipping keeps the maximal positive-length interval in the rectangle', () => {
  const points = Array.from({ length: 49 }, (_, index) => [index % 7 - 2, Math.floor(index / 7) - 2]);
  const bounds = [0, 0, 2, 2];
  // Every boundary intersection on this lattice has denominator dividing 60.
  const scale = 60;
  for (const start of points) {
    for (const end of points) {
      const expected = [];
      for (let step = 0; step <= scale; step++) {
        const sample = start.map((coord, axis) => coord * (scale - step) + end[axis] * step);
        if (sample.every(coord => coord >= 0 && coord <= 2 * scale)) expected.push(sample);
      }
      const actual = clipSegment(start, end, bounds);
      const description = `${start} -> ${end}`;
      if (start === end || expected.length < 2) {
        assert.equal(actual, null, description);
      } else {
        assert.ok(actual, description);
        for (const [index, endpoint] of [expected[0], expected.at(-1)].entries()) {
          assert.ok(actual[index].every((coord, axis) => Math.abs(coord - endpoint[axis] / scale) < 1e-12),
            description);
        }
      }
    }
  }
});

test('each tiled full-resolution mesh has the same oriented faces as its unit cells', () => {
  for (let width = 2; width <= 9; width++) {
    for (let height = 2; height <= 9; height++) {
      const expected = [];
      for (let row = 0; row < height - 1; row++) {
        for (let col = 0; col < width - 1; col++) {
          const offset = row * width + col;
          expected.push(`${offset},${offset + width},${offset + 1}`,
            `${offset + 1},${offset + width},${offset + width + 1}`);
        }
      }
      expected.sort();
      for (let size = 1; size <= Math.max(width, height) + 1; size++) {
        const { indices } = meshIndices(width, height, size);
        const actual = [];
        for (let offset = 0; offset < indices.length; offset += 3) {
          actual.push(indices.subarray(offset, offset + 3).join(','));
        }
        assert.deepEqual(actual.sort(), expected, `${width}×${height}, tile size ${size}`);
      }
    }
  }
});
