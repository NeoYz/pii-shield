import test from 'node:test';
import assert from 'node:assert/strict';
import { loadCustomRecognizerConfig } from '../src/app/pii/recognizers/custom';
import { PiiEngine } from '../src/app/pii/engine/engine';
import { createDefaultRecognizers } from '../src/app/pii/recognizers';

function engineWithCustom() {
  const custom = loadCustomRecognizerConfig('config/custom_recognizers.yml');
  const engine = new PiiEngine(
    [...createDefaultRecognizers(), ...custom.recognizers],
    {
      globalAllowList: custom.globalAllowList,
    },
  );
  return { engine, custom };
}

test('the Cisco recognizer detects IOS version banners', () => {
  const { engine, custom } = engineWithCustom();
  assert.ok(
    custom.recognizers.some((r) => r.supportedEntity === 'CISCO_VERSION'),
  );

  const text =
    'Cisco IOS Software, C2960 Software (C2960-LANBASEK9-M), Version 15.2(2)E9, RELEASE SOFTWARE (fc1)';
  const entities = engine.detect(text);
  const cisco = entities.find(
    (entity) => entity.entityType === 'CISCO_VERSION',
  );
  assert.ok(cisco);
  assert.match(cisco.text, /15\.2\(2\)E9/);
});

test('Cisco versions respect per-entity strategies', () => {
  const { engine } = engineWithCustom();
  const result = engine.anonymize(
    'Cisco Adaptive Security Appliance Software Version 9.16(4)',
    { strategies: { CISCO_VERSION: 'hash' } },
  );
  assert.ok(!result.anonymizedText.includes('9.16(4)'));
  assert.equal(Object.keys(result.hashMapping).length, 1);
  assert.equal(Object.values(result.hashMapping)[0], 'Version 9.16(4)');
});

test('Cisco versions get reversible placeholders by default', () => {
  const { engine } = engineWithCustom();
  const result = engine.anonymize('NX-OS version 10.2(3) on the switch');
  assert.match(result.anonymizedText, /\{\{CISCO_VERSION_1\}\}/);
  assert.equal(result.entityMapping['{{CISCO_VERSION_1}}'], 'version 10.2(3)');
});

test('short versions like "cisco version is 12.1" are detected', () => {
  const { engine } = engineWithCustom();
  const result = engine.anonymize('cisco version is 12.1');
  assert.match(result.anonymizedText, /\{\{CISCO_VERSION_1\}\}/);
  assert.equal(result.entityMapping['{{CISCO_VERSION_1}}'], 'version is 12.1');
});

test('a bare number without Cisco context is not a version', () => {
  const { engine } = engineWithCustom();
  const entities = engine.detect('The amount was 12.1 rupees');
  assert.ok(!entities.some((entity) => entity.entityType === 'CISCO_VERSION'));
});

test('IP addresses are never mistaken for Cisco versions', () => {
  const { engine } = engineWithCustom();
  const entities = engine.detect('cisco host 10.20.30.40 firmware');
  assert.ok(!entities.some((entity) => entity.entityType === 'CISCO_VERSION'));
});

test('a missing custom recognizer file is not fatal', () => {
  const custom = loadCustomRecognizerConfig('/nonexistent/custom.yml');
  assert.deepEqual(custom.recognizers, []);
  assert.deepEqual(custom.globalAllowList, []);
});
