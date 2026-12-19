import test from 'node:test';
import assert from 'node:assert/strict';
import { PiiEngine } from '@pii-shield/core';
import { createDefaultRecognizers } from '../src/app/pii/recognizers';

const engine = new PiiEngine(createDefaultRecognizers());

function detect(text: string, entityType: string) {
  return engine
    .detect(text)
    .filter((entity) => entity.entityType === entityType);
}

test('Persian and Arabic city names are LOCATION entities', () => {
  assert.equal(
    detect('کاربر در تهران زندگی می‌کند', 'LOCATION')[0]?.text,
    'تهران',
  );
  assert.equal(detect('سافر إلى دبي أمس', 'LOCATION')[0]?.text, 'دبي');
});

test('Gulf and Iranian international phone formats are detected', () => {
  for (const phone of [
    '+971 55 123 4567',
    '+966-50-123-4567',
    '+98 912 345 6789',
  ]) {
    const found = detect(`اتصل على ${phone} الآن`, 'PHONE_NUMBER');
    assert.ok(found.length >= 1, phone);
    assert.equal(found[0].text, phone);
  }
});

test('Persian and Arabic full names are PERSON entities', () => {
  const persian = detect('کاربر سارا احمدی وارد شد', 'PERSON');
  assert.ok(persian.some((entity) => entity.text.includes('سارا احمدی')));
  const arabic = detect('المستخدم أحمد المصري سجل الدخول', 'PERSON');
  assert.ok(arabic.some((entity) => entity.text.includes('أحمد المصري')));
});

test('ordinary prose without names or places stays clean', () => {
  assert.equal(detect('این یک متن ساده است', 'PERSON').length, 0);
  assert.equal(detect('هذا نص عادي فقط', 'PERSON').length, 0);
  assert.equal(detect('هذا نص عادي فقط', 'LOCATION').length, 0);
});

test('a checksum-valid national id outranks a bare 10-digit phone', () => {
  const entities = engine.detect('کد ملی 7373909744 ثبت شد');
  const national = entities.filter(
    (entity) => entity.entityType === 'IR_NATIONAL_ID',
  );
  assert.equal(national.length, 1);
  assert.equal(national[0].text, '7373909744');
  assert.ok(
    !entities.some(
      (entity) =>
        entity.entityType === 'PHONE_NUMBER' &&
        entity.start === national[0].start,
    ),
  );
});
