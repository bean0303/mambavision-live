// Called after the outer request handler checks authorization, origin and body size.
type JsonObject = Record<string, unknown>;
type NoteRow = { note_key: string; base: string; text: string; revision: string };
type ScreenRow = { state: string; updated_at: number };

const latest = "SELECT note_key, base, text, revision FROM mv_notes";
const lifetime = 12 * 60 * 60 * 1000;
const reply = (data: unknown, status = 200) =>
  Response.json(data, { status, headers: { "Cache-Control": "private, no-store" } });
const invalid = () => reply({ error: "invalid_request" }, 400);
const isObject = (x: unknown): x is JsonObject =>
  x !== null && typeof x === "object" && !Array.isArray(x);
const isRoom = (room: unknown): room is string =>
  typeof room === "string" && /^[a-f0-9]{16,32}$/.test(room);
const validText = (s: unknown): s is string =>
  typeof s === "string" && s.length <= 8000 && !!s.trim() &&
  !/[\u0000-\u0008\u000a-\u001f\u2028\u2029]/.test(s);
const asNotes = (rows: NoteRow[]) =>
  Object.fromEntries(rows.map(({ note_key, ...value }) => [note_key, value]));

async function saveNote(db: D1Database, data: JsonObject): Promise<Response> {
  const { key, base, text, revision } = data;
  if (typeof key !== "string" || !/^(?:[0-9]|1[0-8]):0:(zh|en)$/.test(key) ||
      !validText(base) || !validText(text) ||
      typeof revision !== "string" || revision.length > 128) return invalid();

  const next = crypto.randomUUID();
  // One SQL statement compares and swaps the revision, even on first insert.
  // A reset keeps a new revision at text=base so a previously opened draft
  // with an empty revision cannot overwrite it.
  const write = db.prepare(`
    INSERT INTO mv_notes (note_key, base, text, revision, saved_at)
    SELECT ?, ?, ?, ?, ?
    WHERE COALESCE((SELECT revision FROM mv_notes WHERE note_key = ?), '') = ?
    ON CONFLICT(note_key) DO UPDATE SET
      base = excluded.base, text = excluded.text, revision = excluded.revision,
      saved_at = excluded.saved_at
    WHERE mv_notes.base <> excluded.base OR mv_notes.text <> excluded.text
  `).bind(key, base, text, next, Date.now(), key, revision);

  // The history row is created only for the winning operation. The write,
  // archive, pruning and consistent response snapshot share one transaction.
  const archive = db.prepare(`
    INSERT INTO mv_note_history (note_key, base, text, revision, saved_at)
    SELECT note_key, base, text, revision, saved_at FROM mv_notes
    WHERE note_key = ? AND revision = ?
  `).bind(key, next);
  const prune = db.prepare(`
    DELETE FROM mv_note_history WHERE note_key = ? AND id < (
      SELECT id FROM mv_note_history WHERE note_key = ? ORDER BY id DESC LIMIT 1 OFFSET 19
    )
  `).bind(key, key);
  const results = await db.batch<NoteRow>([write, archive, prune, db.prepare(latest)]);
  const all = asNotes(results[3].results);
  const current = all[key];
  // An identical retry is successful even if its first response got lost.
  const ok = current?.base === base && current.text === text;
  return reply(all, ok ? 200 : 409);
}

async function readScreen(db: D1Database, room: string | null): Promise<Response> {
  if (!isRoom(room)) return invalid();
  const row = await db.prepare(
    "SELECT state, updated_at FROM mv_screens WHERE room = ? AND updated_at >= ?"
  ).bind(room, Date.now() - lifetime).first<ScreenRow>();
  if (!row) return reply({ state: null, ageMs: 0 });
  return reply({ state: JSON.parse(row.state), ageMs: Math.max(0, Date.now() - row.updated_at) });
}

async function saveScreen(db: D1Database, data: JsonObject): Promise<Response> {
  const { room, state } = data;
  if (!isRoom(room)) return invalid();
  if (state === null) {
    await db.prepare("DELETE FROM mv_screens WHERE room = ?").bind(room).run();
    return reply({ state: null, ageMs: 0 });
  }
  if (!isObject(state) || Object.keys(state).length !== 5) return invalid();
  const { k, p, play, lang, seq } = state;
  if (typeof k !== "number" || !Number.isInteger(k) || k < 0 || k > 18 ||
      typeof p !== "number" || !Number.isFinite(p) || p < 0 || p > 1 ||
      typeof play !== "boolean" || (lang !== "zh" && lang !== "en") ||
      typeof seq !== "number" || !Number.isSafeInteger(seq) || seq < 0) return invalid();
  const clean = { k, p, play, lang, seq };
  const now = Date.now();
  await db.batch([
    db.prepare("DELETE FROM mv_screens WHERE updated_at < ?").bind(now - lifetime),
    db.prepare(`
      INSERT INTO mv_screens (room, state, seq, updated_at) VALUES (?, ?, ?, ?)
      ON CONFLICT(room) DO UPDATE SET
        state = excluded.state, seq = excluded.seq, updated_at = excluded.updated_at
      WHERE mv_screens.seq < excluded.seq
    `).bind(room, JSON.stringify(clean), seq, now),
  ]);
  return reply({ ok: true });
}

export async function handleData(request: Request, db: D1Database): Promise<Response> {
  const url = new URL(request.url);
  const notes = url.pathname === "/api/notes";
  if (!notes && url.pathname !== "/api/screen") return reply({ error: "not_found" }, 404);
  if (request.method === "GET") {
    return notes ? reply(asNotes((await db.prepare(latest).all<NoteRow>()).results))
                 : readScreen(db, url.searchParams.get("room"));
  }
  if (request.method !== "POST") return reply({ error: "method_not_allowed" }, 405);
  const data: unknown = await request.json().catch(() => null);
  if (!isObject(data)) return invalid();
  return notes ? saveNote(db, data) : saveScreen(db, data);
}
