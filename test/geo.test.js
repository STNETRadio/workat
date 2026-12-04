import { test } from 'node:test';
import assert from 'node:assert/strict';
import { geoCountry } from '../src/util.js';

const req = (country, header) => ({ cf: country === undefined ? undefined : { country }, headers: new Headers(header ? { 'CF-IPCountry': header } : {}) });

test('geoCountry reads the Cloudflare country', () => {
  assert.equal(geoCountry(req('TH')), 'TH');
  assert.equal(geoCountry(req('us')), 'US');
});
test('geoCountry falls back to the CF-IPCountry header', () => {
  assert.equal(geoCountry(req(undefined, 'JP')), 'JP');
});
test('geoCountry returns null for unknown, Tor or malformed values', () => {
  assert.equal(geoCountry(req('XX')), null);
  assert.equal(geoCountry(req('T1')), null);
  assert.equal(geoCountry(req('Thailand')), null);
  assert.equal(geoCountry(req(undefined)), null);
});
