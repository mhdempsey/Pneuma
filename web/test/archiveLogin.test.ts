import assert from 'node:assert/strict';
import test from 'node:test';
import { NextRequest } from 'next/server';

process.env.ADMIN_PASSWORD = 'test-only-admin-password';
process.env.SERVER_AUTH_TOKEN = 'test-only-server-token';
const archiveRoute = import('../src/app/api/archive/route');

function request(body: unknown) {
  return new NextRequest('https://example.com/api/archive', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
}

test('archive login gives the browser a scoped session without exposing the server credential', async () => {
  const { POST } = await archiveRoute;
  const response = await POST(request({ password: 'test-only-admin-password' }));
  assert.equal(response.status, 200);
  const cookie = response.cookies.get('pneuma-admin')!;
  assert.match(cookie.value, /^[a-f0-9]{64}$/);
  assert.notEqual(cookie.value, process.env.SERVER_AUTH_TOKEN);
  assert.equal(cookie.httpOnly, true);
  assert.equal(cookie.secure, true);
  assert.equal(cookie.sameSite, 'strict');
  assert.equal(response.headers.get('cache-control'), 'no-store');
});

test('archive login rejects a wrong password without setting a session', async () => {
  const { POST } = await archiveRoute;
  const response = await POST(request({ password: 'wrong' }));
  assert.equal(response.status, 401);
  assert.equal(response.cookies.get('pneuma-admin'), undefined);
});

test('malformed archive login bodies are rejected without throwing or setting a session', async () => {
  const { POST } = await archiveRoute;
  for (const body of [null, {}, { password: 123 }, { password: {} }]) {
    const response = await POST(request(body));
    assert.equal(response.status, 400);
    assert.equal(response.cookies.get('pneuma-admin'), undefined);
  }
});
