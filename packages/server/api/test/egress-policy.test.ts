import test from 'node:test';
import assert from 'node:assert/strict';
import {
  blockedAddress,
  EgressDeniedError,
  EgressPolicy,
  expandIpv6,
} from '../src/app/security/egress-policy';

const DEV = new EgressPolicy({
  allowPrivate: false,
  allowedHosts: [],
  production: false,
  resolve: async () => ['93.184.216.34'],
});

test('metadata, loopback, private and link-local addresses are blocked', () => {
  for (const address of [
    '169.254.169.254',
    '169.254.170.2',
    '100.100.100.200',
    '127.0.0.1',
    '10.0.0.5',
    '172.16.4.1',
    '192.168.1.10',
    '100.64.0.1',
    '0.0.0.0',
    '224.0.0.1',
    '255.255.255.255',
    '::1',
    '::',
    'fe80::1',
    'fc00::1',
    'fd00:ec2::254',
    'ff02::1',
    '::ffff:127.0.0.1',
    '::ffff:169.254.169.254',
    '2001:db8::1',
    'not-an-ip',
  ]) {
    assert.equal(blockedAddress(address), true, address);
  }
  for (const address of [
    '8.8.8.8',
    '93.184.216.34',
    '2606:2800:220:1:248:1893:25c8:1946',
    '::ffff:8.8.8.8',
  ]) {
    assert.equal(blockedAddress(address), false, address);
  }
});

test('URL syntax is constrained to http(s) without credentials', async () => {
  await assert.rejects(() => DEV.assertDestination('file:///etc/passwd'));
  await assert.rejects(() => DEV.assertDestination('ftp://example.com'));
  await assert.rejects(() =>
    DEV.assertDestination('https://user:pass@example.com'),
  );
  const allowed = await DEV.assertDestination('https://example.com/v1');
  assert.equal(allowed.hostname, 'example.com');
});

test('IP-literal destinations are denied without DNS', async () => {
  await assert.rejects(
    () => DEV.assertDestination('http://169.254.169.254/latest/meta-data'),
    EgressDeniedError,
  );
  await assert.rejects(() => DEV.assertDestination('http://[::1]:8000'));
  await assert.rejects(() => DEV.assertDestination('http://10.0.0.5'));
});

test('resolved private addresses are denied, mixed answers too', async () => {
  const rebinding = new EgressPolicy({
    allowPrivate: false,
    allowedHosts: [],
    production: true,
    resolve: async () => ['93.184.216.34', '127.0.0.1'],
  });
  await assert.rejects(() => rebinding.assertDestination('https://evil.test'));
});

test('administrator approval is required for private self-hosted providers', async () => {
  const approved = new EgressPolicy({
    allowPrivate: true,
    allowedHosts: [],
    production: true,
    resolve: async () => ['10.0.0.5'],
  });
  const url = await approved.assertDestination('http://llm.internal:11434/v1');
  assert.equal(url.port, '11434');

  const hostApproved = new EgressPolicy({
    allowPrivate: false,
    allowedHosts: ['llm.internal'],
    production: true,
    resolve: async () => ['10.0.0.5'],
  });
  await hostApproved.assertDestination('http://llm.internal:11434/v1');

  const wildcard = new EgressPolicy({
    allowPrivate: false,
    allowedHosts: ['*.internal'],
    production: true,
    resolve: async () => ['10.0.0.5'],
  });
  await wildcard.assertDestination('http://llm.internal');
  assert.equal(wildcard.hostApproved('internal'), false);
});

test('production fails closed when a host cannot be resolved', async () => {
  const production = new EgressPolicy({
    allowPrivate: false,
    allowedHosts: [],
    production: true,
    resolve: async () => {
      throw new Error('ENOTFOUND');
    },
  });
  await assert.rejects(() => production.assertDestination('https://down.test'));
  // Development keeps the convenience of an ephemeral local stack.
  await DEV.assertDestination('https://down.test');
});

test('IPv6 expansion handles compressed and IPv4-mapped forms', () => {
  assert.deepEqual(expandIpv6('::1'), [0, 0, 0, 0, 0, 0, 0, 1]);
  assert.deepEqual(
    expandIpv6('::ffff:10.0.0.1'),
    [0, 0, 0, 0, 0, 0xffff, 0x0a00, 0x0001],
  );
  assert.equal(expandIpv6('2001:db8::1')?.length, 8);
  assert.equal(expandIpv6('192.168.1.1'), null);
  assert.equal(expandIpv6('not::an::ip'), null);
});
