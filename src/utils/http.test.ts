import test from 'node:test';
import assert from 'node:assert/strict';
import { parseApiJsonResponse, tryReadOptionalJson } from './http.ts';

test('parseApiJsonResponse throws actionable error on empty body instead of Unexpected end of JSON input', async () => {
  const emptyRes = new Response('', { status: 404 });
  await assert.rejects(
    () => parseApiJsonResponse(emptyRes, 'Could not place your order.'),
    (err: unknown) => {
      assert.ok(err instanceof Error);
      assert.match(err.message, /Could not place your order\./);
      assert.match(err.message, /empty response \(HTTP 404\)/);
      assert.match(err.message, /restart 'npm run dev'/);
      return true;
    }
  );
});

test('parseApiJsonResponse throws descriptive error with cause on HTML/non-JSON response', async () => {
  const htmlRes = new Response('<!doctype html><html><body>502 Bad Gateway</body></html>', {
    status: 502,
    headers: { 'Content-Type': 'text/html' },
  });
  await assert.rejects(
    () => parseApiJsonResponse(htmlRes, 'Payment verification failed.'),
    (err: unknown) => {
      assert.ok(err instanceof Error);
      assert.match(err.message, /unexpected response \(HTTP 502\)/i);
      assert.ok(err.cause instanceof SyntaxError);
      return true;
    }
  );
});

test('parseApiJsonResponse parses valid JSON payloads and tryReadOptionalJson handles errors safely', async () => {
  const validRes = new Response(JSON.stringify({ ok: true, id: 'ord-1' }), { status: 201 });
  const parsed = await parseApiJsonResponse<{ ok: boolean; id: string }>(validRes, 'Failed');
  assert.equal(parsed.ok, true);
  assert.equal(parsed.id, 'ord-1');

  const emptyOkRes = new Response('', { status: 200 });
  assert.equal(await tryReadOptionalJson(emptyOkRes), null);

  const errRes = new Response(JSON.stringify({ ok: false }), { status: 500 });
  assert.equal(await tryReadOptionalJson(errRes), null);
});
