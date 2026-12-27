// Stands in for Firestore and the notification service, so tests never reach Google.
// It follows the rules Montra depends on: saves are all-or-nothing and check their conditions first.

import assert from 'node:assert/strict';

export function fakeGoogle() {
  const documents = new Map(); // full name -> { fields, updateTime }
  const sent = [];
  let clock = 0;
  const refuse = (status, reason) => { throw Object.assign(new Error(reason), { status, reason }); };
  const fake = {
    documents, sent, commits: 0, reads: 0, gone: new Set(),
    fail: null, // 'refuse', 'lose-answer' or 'read' for the next call of that kind
    paths: () => [...documents.keys()].map((name) => name.split('/documents/')[1]),
    async call(url, { method = 'GET', body } = {}) {
      await new Promise((done) => setImmediate(done));
      if (url.includes('fcm.googleapis.com')) {
        const { message } = body;
        for (const value of Object.values(message.data)) assert.equal(typeof value, 'string'); // FCM refuses anything else
        if (fake.fail === 'push') refuse(503, 'UNAVAILABLE');
        if (fake.gone.has(message.token)) refuse(404, 'UNREGISTERED');
        sent.push({ token: message.token, ...message.data });
        return {};
      }
      const { pathname, searchParams } = new URL(url);
      if (pathname.endsWith('documents:commit')) {
        assert.equal(method, 'POST');
        fake.commits += 1;
        const mode = fake.fail; fake.fail = null;
        if (mode === 'refuse') refuse(429, 'RESOURCE_EXHAUSTED');
        for (const { update, delete: gone, currentDocument: rule } of body.writes) {
          const old = documents.get(update?.name ?? gone);
          if (rule?.exists === false && old) refuse(409, 'ALREADY_EXISTS');
          if (rule?.updateTime && old?.updateTime !== rule.updateTime) refuse(400, 'FAILED_PRECONDITION');
        }
        const updateTime = `2026-01-14T00:00:00.${String(++clock).padStart(6, '0')}Z`;
        for (const { update, delete: gone } of body.writes) {
          if (gone) { documents.delete(gone); continue; }
          for (const value of Object.values(update.fields)) assert.equal(Object.keys(value).length, 1);
          documents.set(update.name, { name: update.name, fields: structuredClone(update.fields), updateTime });
        }
        if (mode === 'lose-answer') refuse(0, 'no answer');
        return { writeResults: body.writes.map((w) => (w.delete ? {} : { updateTime })), commitTime: updateTime };
      }
      if (fake.fail === 'read') refuse(503, 'UNAVAILABLE');
      fake.reads += 1;
      const name = pathname.replace('/v1/', '');
      if (name.split('/documents/')[1].split('/').length % 2 === 0) return documents.get(name) ?? refuse(404, 'NOT_FOUND');
      const all = [...documents.values()].filter((d) => d.name.startsWith(`${name}/`) && !d.name.slice(name.length + 1).includes('/')).sort((a, b) => (a.name < b.name ? -1 : 1));
      if (!all.length) return {};
      const from = Number(searchParams.get('pageToken') ?? 0);
      const to = from + Number(searchParams.get('pageSize'));
      return { documents: all.slice(from, to), ...(to < all.length ? { nextPageToken: String(to) } : {}) };
    },
  };
  return fake;
}
