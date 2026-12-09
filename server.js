const express = require("express");

const app = express();
app.use(express.json({ limit: "1mb" }));

// Temporary storage: lost when the server restarts or sleeps
const rooms = new Map(); // code -> { members: [deviceId, ...] }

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
app.post("/rooms", (req, res) => {
  const { deviceId } = req.body || {};
  if (!deviceId) return res.status(400).json({ error: "deviceId required" });

  let code;
  do {
    code = makeCode();
  } while (rooms.has(code));

  rooms.set(code, { members: [deviceId] });
  res.json({ code });
});

// Join a room
app.post("/rooms/:code/join", (req, res) => {
  const { deviceId } = req.body || {};
  const room = rooms.get(req.params.code.toUpperCase());
  if (!deviceId) return res.status(400).json({ error: "deviceId required" });
  if (!room) return res.status(404).json({ error: "Room not found" });

  if (!room.members.includes(deviceId)) {
    if (room.members.length >= 2) {
      return res.status(403).json({ error: "Room is already full" });
    }
    room.members.push(deviceId);
  }
  res.json({ ok: true, memberCount: room.members.length });
});

// Room status
app.get("/rooms/:code", (req, res) => {
  const room = rooms.get(req.params.code.toUpperCase());
  const deviceId = req.query.deviceId;
  if (!room || !room.members.includes(deviceId)) {
    return res.status(404).json({ error: "Room not found" });
  }
  res.json({ memberCount: room.members.length });
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log("Listening on " + PORT));