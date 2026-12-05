import test from 'node:test';
import assert from 'node:assert/strict';
import { optimizeRoute, buildMapsLinks } from '../src/lib/route.js';

// Bir chiziqdagi nuqtalar aralash tartibda berilgan
const pts = [5, 1, 4, 2, 3].map((k) => ({ id: k, lat: 41.3, lng: 69.2 + k * 0.01 }));

test('yaqin nuqtalar ketma-ket tartiblanadi', () => {
  const { ordered } = optimizeRoute(pts, { lat: 41.3, lng: 69.2 });
  assert.deepEqual(ordered.map((p) => p.id), [1, 2, 3, 4, 5]);
});

test('boshlanish nuqtasisiz ham chiziq bo‘yicha', () => {
  const ids = optimizeRoute(pts, null).ordered.map((p) => p.id);
  assert.ok(ids.join() === '1,2,3,4,5' || ids.join() === '5,4,3,2,1', ids.join());
});

test('ko‘p buyurtma bir nechta havolaga bo‘linadi', () => {
  const many = Array.from({ length: 23 }, (_, i) => ({ id: i + 1, lat: 41.3, lng: 69.2 + i * 0.001 }));
  const links = buildMapsLinks(many, { lat: 41.29, lng: 69.2 }, 10);
  assert.equal(links.length, 3);
  assert.deepEqual(links.map((l) => l.order_ids.length), [10, 10, 3]);
  const u = new URL(links[1].url);
  assert.equal(u.searchParams.get('origin'), '41.300000,69.209000'); // oldingi havolaning oxiri
  assert.equal(u.searchParams.get('waypoints').split('|').length, 9);
  assert.equal(new URL(links[0].url).searchParams.get('api'), '1');
});

test('boshlanish nuqtasi bo‘lmasa origin qo‘yilmaydi', () => {
  const links = buildMapsLinks(pts.slice(0, 2), null);
  assert.equal(new URL(links[0].url).searchParams.get('origin'), null);
});
