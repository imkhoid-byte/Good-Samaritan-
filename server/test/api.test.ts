import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { api, signUp, startApi, stopApi, uniqueEmail } from './helpers';

beforeAll(startApi);
afterAll(stopApi);

async function createItem(token: string, body: Record<string, unknown> = {}) {
  const res = await api('POST', '/api/items', { token, body: { name: 'Blue backpack', category: 'bag', ...body } });
  expect(res.status).toBe(201);
  return res.body.id as string;
}

async function points(token: string): Promise<number> {
  return (await api('GET', '/api/auth/me', { token })).body.points;
}

describe('accounts', () => {
  it('signs up with 50 welcome points', async () => {
    const { token } = await signUp();
    expect(await points(token)).toBe(50);
  });

  it('rejects duplicate emails, short passwords and wrong passwords', async () => {
    const email = uniqueEmail();
    const register = (password: string) => api('POST', '/api/auth/register', { body: { name: 'Sam', email, password } });

    expect((await register('short')).status).toBe(400);
    expect((await register('long-enough')).status).toBe(201);
    expect((await register('long-enough')).status).toBe(409);
    expect((await api('POST', '/api/auth/login', { body: { email, password: 'wrong-password' } })).status).toBe(401);
    expect((await api('POST', '/api/auth/login', { body: { email, password: 'long-enough' } })).status).toBe(200);
  });

  it('requires a token for private routes', async () => {
    expect((await api('GET', '/api/items')).status).toBe(401);
    expect((await api('GET', '/api/items', { token: 'not-a-real-token' })).status).toBe(401);
  });
});

describe('finding an item', () => {
  it('shows finders only the owner’s first name', async () => {
    const { token } = await signUp('Ada Lovelace');
    const id = await createItem(token);
    const res = await api('GET', `/api/items/public/${id}`);
    expect(res.body.ownerName).toBe('Ada');
    expect(JSON.stringify(res.body)).not.toContain('@');
  });

  it('donates to the finder’s charity once per finder per item', async () => {
    const { token } = await signUp();
    const id = await createItem(token);
    const report = (charityId?: string) => api('POST', `/api/messages/found/${id}`, {
      body: { senderName: 'Sam Finder', senderEmail: 'sam@example.com', content: 'Found it on the bus', charityId }
    });

    const first = await report('trees');
    expect(first.status).toBe(201);
    expect(first.body.donation).toEqual({ cents: 100, charity: 'Reforest Together' });

    const repeat = await report('trees');
    expect(repeat.status).toBe(201);
    expect(repeat.body.donation).toBeNull();

    expect((await report('not-a-charity')).status).toBe(400);

    const detail = await api('GET', `/api/items/${id}`, { token });
    expect(detail.body.messages).toHaveLength(2);
  });

  it('stops accepting reports once the item is returned', async () => {
    const { token } = await signUp();
    const id = await createItem(token);
    await api('PATCH', `/api/items/${id}/status`, { token, body: { status: 'returned' } });
    const res = await api('POST', `/api/messages/found/${id}`, {
      body: { senderName: 'Sam', senderEmail: 'sam@example.com', content: 'Found it' }
    });
    expect(res.status).toBe(400);
  });
});

describe('Premium and privacy', () => {
  it('gates anonymous mode behind Premium and clears it on cancel', async () => {
    const { token } = await signUp('Grace Hopper');
    const id = await createItem(token);
    const setAnon = (on: boolean) => api('PATCH', '/api/account/settings', { token, body: { anonymousMode: on } });

    expect((await setAnon(true)).status).toBe(403);

    await api('POST', '/api/account/premium', { token });
    expect((await setAnon(true)).status).toBe(200);
    expect((await api('GET', `/api/items/public/${id}`)).body.ownerName).toBeNull();

    await api('DELETE', '/api/account/premium', { token });
    expect((await api('GET', `/api/items/public/${id}`)).body.ownerName).toBe('Grace');
  });

  it('unlocks tips matched to the owner’s items', async () => {
    const { token } = await signUp();
    await createItem(token, { category: 'keys' });

    const free = (await api('GET', '/api/account/tips', { token })).body;
    expect(free.personal).toHaveLength(0);
    expect(free.lockedCount).toBeGreaterThan(0);

    await api('POST', '/api/account/premium', { token });
    const premium = (await api('GET', '/api/account/tips', { token })).body;
    expect(premium.personal.length).toBe(free.lockedCount);
    expect(premium.personal.every((t: { category: string }) => t.category === 'keys')).toBe(true);
  });
});

describe('tag shop', () => {
  const ship = { shipName: 'Ada', shipAddress: '1 Main St' };

  it('prices orders on the server, ignoring prices sent by the client', async () => {
    const { token } = await signUp();
    const res = await api('POST', '/api/shop/orders', {
      token,
      body: { items: [{ productId: 'stickers-12', qty: 1, priceCents: 1 }], ...ship }
    });
    expect(res.status).toBe(201);
    expect(res.body.subtotalCents).toBe(799);
    expect(res.body.shippingCents).toBe(399); // under the free-shipping threshold
    expect(res.body.totalCents).toBe(1198);
  });

  it('applies the Premium discount and free shipping', async () => {
    const { token } = await signUp();
    await api('POST', '/api/account/premium', { token });
    const res = await api('POST', '/api/shop/orders', { token, body: { items: [{ productId: 'keychain-6', qty: 2 }], ...ship } });
    expect(res.body).toMatchObject({ subtotalCents: 2998, discountCents: 450, shippingCents: 0, totalCents: 2548 });
  });

  it('rejects unknown products and silly quantities', async () => {
    const { token } = await signUp();
    for (const items of [[{ productId: 'nope', qty: 1 }], [{ productId: 'pet-1', qty: 0 }], [{ productId: 'pet-1', qty: 500 }], []]) {
      expect((await api('POST', '/api/shop/orders', { token, body: { items, ...ship } })).status).toBe(400);
    }
  });
});

describe('donating points', () => {
  it('refuses to spend more points than the member has', async () => {
    const { token } = await signUp();
    const res = await api('POST', '/api/community/donate', { token, body: { charityId: 'meals', points: 10_000 } });
    expect(res.status).toBe(400);
    expect(await points(token)).toBe(50);
  });

  it('cannot be double-spent by simultaneous requests', async () => {
    const { token } = await signUp();
    await createItem(token); // +10
    for (let i = 0; i < 2; i++) {
      await api('POST', '/api/shop/orders', { token, body: { items: [{ productId: 'pet-1', qty: 1 }], shipName: 'A', shipAddress: 'B' } }); // +20 each
    }
    expect(await points(token)).toBe(100);

    const attempts = await Promise.all(
      Array.from({ length: 5 }, () => api('POST', '/api/community/donate', { token, body: { charityId: 'oceans', points: 100 } }))
    );
    expect(attempts.filter(r => r.status === 201)).toHaveLength(1);
    expect(await points(token)).toBe(0);
  });
});

describe('community stories', () => {
  it('awards points for the first story about an item only', async () => {
    const { token } = await signUp();
    const id = await createItem(token);
    const before = await points(token);
    const post = () => api('POST', '/api/community/stories', { token, body: { title: 'It came home', body: 'Thank you!', itemId: id } });

    expect((await post()).body.pointsEarned).toBe(20);
    expect((await post()).body.pointsEarned).toBe(0);
    expect(await points(token)).toBe(before + 20);
  });

  it('will not attach a story to someone else’s item', async () => {
    const owner = await signUp();
    const other = await signUp();
    const id = await createItem(owner.token);
    const res = await api('POST', '/api/community/stories', { token: other.token, body: { title: 'Mine?', body: 'No', itemId: id } });
    expect(res.status).toBe(404);
  });
});

describe('venue tags', () => {
  it('lets exactly one guest claim a tag, then logs scans and finder reports', async () => {
    const { token } = await signUp('Vera Venue');
    const org = await api('POST', '/api/orgs', { token, body: { name: 'Grand Hall', venueType: 'coat_check' } });
    const batch = await api('POST', `/api/orgs/${org.body.id}/batches`, { token, body: { count: 2, label: 'Friday' } });
    const sheet = await api('GET', `/api/orgs/${org.body.id}/batches/${batch.body.id}/print`, { token });
    const { code, claimKey } = sheet.body.tags[0];

    const claim = () => api('POST', `/api/tags/${code}/claim`, { body: { claimKey, label: 'Black coat', ownerName: 'Gus', email: 'gus@example.com' } });
    const [a, b] = await Promise.all([claim(), claim()]);
    expect([a.status, b.status].sort()).toEqual([201, 409]);
    const ownerToken = (a.status === 201 ? a : b).body.ownerToken;

    // Two public scans in a row are logged once.
    await api('GET', `/api/tags/${code}`);
    await api('GET', `/api/tags/${code}`);
    await api('POST', `/api/tags/${code}/report`, { body: { handoff: 'owner', message: 'Found by the bar' } });

    const ownerView = await api('GET', `/api/tags/${code}`, { headers: { 'x-owner-token': ownerToken } });
    expect(ownerView.body.events.map((e: { type: string }) => e.type)).toEqual(['found_message', 'scanned', 'claimed']);

    // Staff search finds it by its sequence number.
    const search = await api('GET', `/api/orgs/${org.body.id}/tags?q=1`, { token });
    expect(search.body.map((t: { code: string }) => t.code)).toContain(code);
  });
});
