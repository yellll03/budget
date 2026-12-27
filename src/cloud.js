// Keeps each person's records in Firestore.
//
//   users/<key>                      one document per person: which save this is
//   users/<key>/transactions/<id>    one document per record, and the same for every other table
//
// While someone uses Montra, their records are also open in memory, where budget.js applies the
// money rules. After a change, whatever is different is sent to Firestore in one all-or-nothing
// save, and only then does Montra say it was saved. If that fails, the copy in memory is dropped.

import { existsSync, renameSync } from 'node:fs';
import { InputError, TABLES, createBudget } from './budget.js';
import { VERSION, inTransaction, openDatabase } from './db.js';

const MAX_OPEN = 100;
export const MOVED = '.moved-to-firestore';
const UNREACHABLE = 'Your records can’t be reached right now. Try again in a moment.';
const NOT_SAVED = 'Your change was not saved. Try again in a moment.';
const UNSURE = 'Montra could not confirm that this was saved. Try again. It won’t be added twice.';

// ---------- Firestore's way of writing values ----------

function toFields(record) {
  return Object.fromEntries(Object.entries(record).map(([name, value]) => [name,
    value === null ? { nullValue: null } : typeof value === 'number' ? { integerValue: String(value) } : { stringValue: value }]));
}
function fromFields(fields = {}) {
  return Object.fromEntries(Object.entries(fields).map(([name, value]) => [name,
    'integerValue' in value ? Number(value.integerValue) : 'stringValue' in value ? value.stringValue : null]));
}

export function createCloud({ projectId, call, today }) {
  const root = `projects/${projectId}/databases/(default)/documents`;
  const url = `https://firestore.googleapis.com/v1/${root}`;
  const people = new Map(); // key -> { database, budget, saved, stamp, number }, least recently used first
  const queues = new Map(); // key -> the last piece of work asked for, so one person's changes never overlap

  // ---------- Reading ----------

  /** The person's own document, or null when they have nothing in Firestore yet. */
  async function readPerson(key) {
    try {
      return await call(`${url}/users/${key}`);
    } catch (error) {
      if (error.status === 404) return null;
      throw error;
    }
  }
  async function readTable(key, table) {
    const records = [];
    let page = '';
    do {
      const data = await call(`${url}/users/${key}/${table}?pageSize=300${page && `&pageToken=${encodeURIComponent(page)}`}`);
      for (const document of data.documents ?? []) records.push(fromFields(document.fields));
      page = data.nextPageToken ?? '';
    } while (page);
    return records;
  }

  const copyOf = (database) => new Map(TABLES.flatMap((table) =>
    database.prepare(`SELECT * FROM ${table}`).all().map((record) => [`${table}/${record.id}`, JSON.stringify(record)])));

  function fill(database, records) {
    inTransaction(database, () => {
      for (const table of [...TABLES].reverse()) database.exec(`DELETE FROM ${table}`);
      for (const table of TABLES) for (const record of records[table]) {
        const columns = Object.keys(record); // written by Montra itself, not taken from a request
        database.prepare(`INSERT INTO ${table} (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`).run(...Object.values(record));
      }
    });
  }

  async function open(key, oldFile) {
    for (let tries = 0; tries < 3; tries++) {
      const person = await readPerson(key);
      const database = openDatabase(':memory:', today());
      const entry = { database, budget: createBudget(database, today), saved: new Map(), stamp: person?.updateTime ?? null, number: 0 };
      try {
        if (!person) {
          await start(key, entry, oldFile);
          return entry;
        }
        const { save_number: number, version, last_change: last } = fromFields(person.fields);
        if (version > VERSION) throw new Error(`These records were saved by a newer Montra (${version}).`);
        const lists = await Promise.all(TABLES.map((table) => readTable(key, table)));
        // A save that landed while the tables were being read would leave them out of step.
        if ((await readPerson(key))?.updateTime !== entry.stamp) { database.close(); continue; }
        fill(database, Object.fromEntries(TABLES.map((table, i) => [table, lists[i]])));
        // Remembers which change was saved last, so sending it again after a lost answer adds nothing.
        if (last) database.prepare("INSERT INTO undo VALUES (?, '')").run(last);
        entry.saved = copyOf(database);
        entry.number = number;
        return entry;
      } catch (error) { if (database.isOpen) database.close(); throw error; }
    }
    throw new Error('The records kept changing while they were read.');
  }

  /** The first save. Records from before Firestore are brought along from their file. */
  async function start(key, entry, oldFile) {
    const moving = oldFile && existsSync(oldFile);
    if (moving) {
      const old = openDatabase(oldFile, today());
      try { fill(entry.database, Object.fromEntries(TABLES.map((table) => [table, old.prepare(`SELECT * FROM ${table}`).all()]))); } finally { old.close(); }
    }
    await save(key, entry);
    if (moving) renameSync(oldFile, oldFile + MOVED); // kept as a backup, never read again
  }

  // ---------- Saving ----------

  const commit = (writes) => call(`${url}:commit`, { method: 'POST', body: { writes } });
  /** Firestore refuses the whole save unless the person's document is still the one this copy came from. */
  const unchanged = (entry) => (entry.stamp ? { updateTime: entry.stamp } : { exists: false });

  async function save(key, entry) {
    const now = copyOf(entry.database);
    const writes = [];
    for (const [path, text] of now) {
      if (entry.saved.get(path) !== text) writes.push({ update: { name: `${root}/users/${key}/${path}`, fields: toFields(JSON.parse(text)) } });
    }
    for (const path of entry.saved.keys()) if (!now.has(path)) writes.push({ delete: `${root}/users/${key}/${path}` });
    const last = entry.database.prepare('SELECT token FROM undo').get()?.token ?? null;
    const person = { save_number: entry.number + 1, version: VERSION, last_change: last };
    const { writeResults } = await commit([{ update: { name: `${root}/users/${key}`, fields: toFields(person) }, currentDocument: unchanged(entry) }, ...writes]);
    entry.saved = now;
    entry.stamp = writeResults[0].updateTime;
    entry.number += 1;
  }

  // ---------- One thing at a time per person ----------

  function drop(key) {
    const entry = people.get(key);
    people.delete(key);
    if (entry?.database.isOpen) entry.database.close();
  }
  function inOrder(key, work) {
    const before = queues.get(key) ?? Promise.resolve();
    const mine = before.catch(() => {}).then(work);
    queues.set(key, mine);
    const tidy = () => {
      if (queues.get(key) === mine) queues.delete(key);
      for (const other of people.keys()) { if (people.size <= MAX_OPEN) break; if (!queues.has(other)) drop(other); }
    };
    mine.then(tidy, tidy);
    return mine;
  }
  const report = (message, error) => { console.error(message, error.message); };

  async function ready(key, oldFile) {
    let entry = people.get(key);
    if (!entry) {
      try { entry = await open(key, oldFile); } catch (error) { report('Records could not be read from Firestore.', error); throw new InputError(UNREACHABLE, 502); }
    }
    people.delete(key);
    people.set(key, entry); // now the most recently used
    return entry;
  }

  return {
    /** Runs work(budget), then saves whatever it changed before giving back its result. */
    use: (key, oldFile, work) => inOrder(key, async () => {
      const entry = await ready(key, oldFile);
      const changes = () => entry.database.prepare('SELECT total_changes() AS n').get().n;
      const before = changes();
      const result = work(entry.budget); // a refused change has already been rolled back in memory
      if (changes() === before) return result;
      try {
        await save(key, entry);
      } catch (error) {
        drop(key); // read again next time, so what is on screen is what was really saved
        report('A change was not saved to Firestore.', error);
        const unsure = error.status === 0 || error.status >= 500;
        throw new InputError(unsure ? UNSURE : NOT_SAVED, unsure ? 503 : 502);
      }
      return result;
    }),
    /** Deletes everything the person has in Firestore, together. */
    remove: (key, oldFile) => inOrder(key, async () => {
      drop(key); // start from what Firestore really holds
      const entry = await ready(key, oldFile);
      try {
        await commit([{ delete: `${root}/users/${key}`, currentDocument: unchanged(entry) }, ...[...entry.saved.keys()].map((path) => ({ delete: `${root}/users/${key}/${path}` }))]);
      } catch (error) {
        report('An account could not be deleted from Firestore.', error);
        throw new InputError('Your account could not be deleted right now. Try again in a moment.', 502);
      } finally { drop(key); }
    }),
    close() { for (const key of [...people.keys()]) drop(key); },
  };
}
