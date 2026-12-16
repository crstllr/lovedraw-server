const express = require("express");
const { Pool } = require("pg");

const app = express();
app.use(express.json({ limit: "1mb" }));

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: { rejectUnauthorized: false },
});

const CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
function makeCode() {
  let code = "";
  for (let i = 0; i < 6; i++) {
    code += CHARS[Math.floor(Math.random() * CHARS.length)];
  }
  return code;
}

app.get("/", (req, res) => res.send("LoveDraw server is running"));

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

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log("Listening on " + PORT));
