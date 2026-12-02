import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { SubscriptionExpiryReminder } from '../src/components/SubscriptionExpiryReminder';
import { mapSubscriptionExpiryReminder } from '../src/lib/subscriptionReminder';

test('subscription reminder maps its message and IST expiry context with a fixed route', () => {
  const reminder = mapSubscriptionExpiryReminder({
    message: 'Maple Hostel paid subscription expires 02 Dec 2026. View plans to renew.',
    expiry_kind: 'paid subscription',
    expiry_at: '2026-12-01T20:00:00.000Z',
    path: 'https://attacker.example/',
  });

  assert.equal(reminder.message, 'Maple Hostel paid subscription expires 02 Dec 2026. View plans to renew.');
  assert.equal(reminder.expiryContext, 'Subscription expires on 2 Dec 2026.');
  assert.equal(reminder.path, '/subscription');
});

test('missing or malformed reminder metadata produces safe fallback content', () => {
  for (const metadata of [null, [], 'bad', { message: 123, expiry_kind: {}, expiry_at: 'not-a-date', path: '//attacker' }]) {
    const reminder = mapSubscriptionExpiryReminder(metadata);
    assert.equal(reminder.message, 'Your subscription expiry is approaching.');
    assert.equal(reminder.expiryContext, '');
    assert.equal(reminder.path, '/subscription');
  }

  const fallback = mapSubscriptionExpiryReminder({ expiry_kind: 'trial', expiry_at: '2026-12-02T00:00:00+05:30' });
  assert.equal(fallback.message, 'Trial expires on 2 Dec 2026.');
});

test('owner activity reminder renders its message, expiry context, and subscription action', () => {
  const reminder = mapSubscriptionExpiryReminder({
    message: 'Maple Hostel trial expires 02 Dec 2026. View plans to renew.',
    expiry_kind: 'trial',
    expiry_at: '2026-12-01T20:00:00.000Z',
    path: 'javascript:alert(1)',
  });
  const html = renderToStaticMarkup(
    React.createElement(MemoryRouter, null,
      React.createElement(SubscriptionExpiryReminder, { reminder })),
  );

  assert.match(html, /Maple Hostel trial expires 02 Dec 2026/);
  assert.match(html, /Trial expires on 2 Dec 2026/);
  assert.match(html, /href="\/subscription"/);
  assert.match(html, /View subscription/);
  assert.doesNotMatch(html, /javascript:/);
});
