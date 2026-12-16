const express = require("express");
const { Pool } = require("pg");

const app = express();
// Images arrive as base64 text, so the body limit is bigger than before
app.use(express.json({ limit: "4mb" }));

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: { rejectUnauthorized: false },
});

const CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const UUID_RE = /^[0-9a-f-]{36}$/i;
const MAX_IMAGE_BYTES = 1.5 * 1024 * 1024;
const ALLOWED_TYPES = ["image/jpeg", "image/png", "image/webp"];

function makeCode() {
  let code = "";
  for (let i = 0; i < 6; i++) {
    code += CHARS[Math.floor(Math.random() * CHARS.length)];
  }
  return code;
}

async function isMember(code, deviceId) {
  if (!deviceId) return false;
  const r = await pool.query(
    "SELECT 1 FROM members WHERE room_code = $1 AND device_id = $2",
    [code, deviceId]
  );
  return r.rowCount === 1;
}

app.get("/", (req, res) => res.send("LoveDraw server is running"));

// ---------- Rooms ----------

// Create a room
app.post("/rooms", async (req, res) => {
  const { deviceId } = req.body || {};
  if (!deviceId) return res.status(400).json({ error: "deviceId required" });

  try {
    for (let i = 0; i < 5; i++) {
      const code = makeCode();
      const r = await pool.query(
        "INSERT INTO rooms (code) VALUES ($1) ON CONFLICT DO NOTHING RETURNING code",
        [code]
      );
      if (r.rowCount === 1) {
        await pool.query(
          "INSERT INTO members (room_code, device_id) VALUES ($1, $2)",
          [code, deviceId]
        );
        return res.json({ code });
      }
    }
    res.status(500).json({ error: "Could not create room, try again" });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Server error" });
  }
});

// Join a room
app.post("/rooms/:code/join", async (req, res) => {
  const { deviceId } = req.body || {};
  const code = req.params.code.toUpperCase();
  if (!deviceId) return res.status(400).json({ error: "deviceId required" });

  try {
    const room = await pool.query("SELECT 1 FROM rooms WHERE code = $1", [code]);
    if (room.rowCount === 0) {
      return res.status(404).json({ error: "Room not found" });
    }

    const members = await pool.query(
      "SELECT device_id FROM members WHERE room_code = $1",
      [code]
    );
    const ids = members.rows.map((m) => m.device_id);

    if (!ids.includes(deviceId)) {
      if (ids.length >= 2) {
        return res.status(403).json({ error: "Room is already full" });
      }
      await pool.query(
        "INSERT INTO members (room_code, device_id) VALUES ($1, $2)",
        [code, deviceId]
      );
      ids.push(deviceId);
    }
    res.json({ ok: true, memberCount: ids.length });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Server error" });
  }
});

// Room status
app.get("/rooms/:code", async (req, res) => {
  const code = req.params.code.toUpperCase();
  const deviceId = req.query.deviceId;

  try {
    const members = await pool.query(
      "SELECT device_id FROM members WHERE room_code = $1",
      [code]
    );
    const ids = members.rows.map((m) => m.device_id);
    if (!ids.includes(deviceId)) {
      return res.status(404).json({ error: "Room not found" });
    }
    res.json({ memberCount: ids.length });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Server error" });
  }
});

// ---------- Snaps ----------

// Upload a snap (image sent as base64 text)
app.post("/rooms/:code/snaps", async (req, res) => {
  const code = req.params.code.toUpperCase();
  const { deviceId, image, mimeType = "image/jpeg" } = req.body || {};

  try {
    if (!(await isMember(code, deviceId))) {
      return res.status(404).json({ error: "Room not found" });
    }
    if (typeof image !== "string" || image.length === 0) {
      return res.status(400).json({ error: "image required" });
    }
    if (!ALLOWED_TYPES.includes(mimeType)) {
      return res.status(400).json({ error: "Unsupported image type" });
    }

    const buf = Buffer.from(image, "base64");
    if (buf.length === 0) {
      return res.status(400).json({ error: "Invalid image" });
    }
    if (buf.length > MAX_IMAGE_BYTES) {
      return res.status(413).json({ error: "Image too large" });
    }

    const r = await pool.query(
      `INSERT INTO snaps (room_code, sender_device_id, image, mime_type)
       VALUES ($1, $2, $3, $4) RETURNING id, created_at`,
      [code, deviceId, buf, mimeType]
    );
    res.json({ id: r.rows[0].id, createdAt: r.rows[0].created_at });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Server error" });
  }
});

// List snaps (newest first). "mine" tells who sent it.
app.get("/rooms/:code/snaps", async (req, res) => {
  const code = req.params.code.toUpperCase();
  const deviceId = req.query.deviceId;

  try {
    if (!(await isMember(code, deviceId))) {
      return res.status(404).json({ error: "Room not found" });
    }
    const r = await pool.query(
      `SELECT id, sender_device_id, created_at
       FROM snaps WHERE room_code = $1
       ORDER BY created_at DESC LIMIT 200`,
      [code]
    );
    res.json({
      snaps: r.rows.map((s) => ({
        id: s.id,
        mine: s.sender_device_id === deviceId,
        createdAt: s.created_at,
      })),
    });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Server error" });
  }
});

// Get the actual image
app.get("/rooms/:code/snaps/:id/image", async (req, res) => {
  const code = req.params.code.toUpperCase();
  const deviceId = req.query.deviceId;
  const id = req.params.id;

  try {
    if (!UUID_RE.test(id)) {
      return res.status(400).json({ error: "Invalid id" });
    }
    if (!(await isMember(code, deviceId))) {
      return res.status(404).json({ error: "Room not found" });
    }
    const r = await pool.query(
      "SELECT image, mime_type FROM snaps WHERE id = $1 AND room_code = $2",
      [id, code]
    );
    if (r.rowCount === 0) {
      return res.status(404).json({ error: "Snap not found" });
    }
    res.set("Content-Type", r.rows[0].mime_type);
    res.set("Cache-Control", "private, max-age=86400");
    res.send(r.rows[0].image);
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Server error" });
  }
});

// Errors (for example a body that is too big) are returned as JSON
app.use((err, req, res, next) => {
  if (err.type === "entity.too.large") {
    return res.status(413).json({ error: "Image too large" });
  }
  console.error(err);
  res.status(500).json({ error: "Server error" });
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log("Listening on " + PORT));
