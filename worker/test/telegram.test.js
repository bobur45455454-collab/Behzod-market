import test from 'node:test';
import assert from 'node:assert/strict';
import { verifyInitData, signInitData } from '../src/lib/telegram.js';

const TOKEN = '123456:TEST-token';
const now = 1_800_000_000;
const fields = { auth_date: String(now - 60), query_id: 'AAE', user: JSON.stringify({ id: 5001, first_name: 'Ali', username: 'ali' }) };

test('to‘g‘ri imzo qabul qilinadi', async () => {
  const init = await signInitData(fields, TOKEN);
  const r = await verifyInitData(init, TOKEN, 86400, now);
  assert.equal(r.user.id, 5001);
});

test('o‘zgartirilgan ma’lumot rad etiladi', async () => {
  const init = await signInitData(fields, TOKEN);
  const tampered = init.replace('5001', '9001');
  assert.equal(await verifyInitData(tampered, TOKEN, 86400, now), null);
});

test('boshqa bot tokeni bilan rad etiladi', async () => {
  const init = await signInitData(fields, TOKEN);
  assert.equal(await verifyInitData(init, '999:other', 86400, now), null);
});

test('eskirgan initData rad etiladi', async () => {
  const init = await signInitData({ ...fields, auth_date: String(now - 90000) }, TOKEN);
  assert.equal(await verifyInitData(init, TOKEN, 86400, now), null);
});

test('hash yo‘q bo‘lsa rad etiladi', async () => {
  assert.equal(await verifyInitData('auth_date=1&user=%7B%7D', TOKEN, 86400, now), null);
});
