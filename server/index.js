
const express = require("express");
const http = require("http");
const path = require("path");
const fs = require("fs");
const crypto = require("crypto");
const cors = require("cors");
const multer = require("multer");
const { Server } = require("socket.io");

const app = express();
const server = http.createServer(app);

const PORT = process.env.PORT || 3000;
const CLIENT_URL = (process.env.CLIENT_URL || "http://localhost:5173").replace(/\/+$/, "");

const UPLOAD_DIR = path.join(__dirname, "uploads");
const AVATAR_DIR = path.join(UPLOAD_DIR, "avatars");
const USERS_FILE = path.join(__dirname, "users.json");

if (!fs.existsSync(UPLOAD_DIR)) {
  fs.mkdirSync(UPLOAD_DIR, { recursive: true });
}

if (!fs.existsSync(AVATAR_DIR)) {
  fs.mkdirSync(AVATAR_DIR, { recursive: true });
}

app.use(cors());
app.use(express.json({ limit: "8mb" }));

app.use("/uploads", express.static(UPLOAD_DIR, {
  setHeaders: (res) => {
    res.setHeader("Access-Control-Allow-Origin", "*");
  }
}));

// --------------------------------------------------
// STORAGE
// --------------------------------------------------

const storage = multer.diskStorage({
  destination: (_req, _file, callback) => callback(null, UPLOAD_DIR),
  filename: (_req, file, callback) => {
    const extension = path.extname(file.originalname).toLowerCase().slice(0, 12);
    const safeName = `${Date.now()}-${Math.random().toString(36).slice(2, 10)}${extension}`;
    callback(null, safeName);
  }
});

const upload = multer({
  storage,
  limits: {
    fileSize: 500 * 1024 * 1024
  },
  fileFilter: (_req, file, callback) => {
    if (!file.mimetype.startsWith("video/")) {
      return callback(new Error("Only video files are allowed."));
    }

    callback(null, true);
  }
});

// --------------------------------------------------
// DATABASE / USERS
// --------------------------------------------------

let users = [];

try {
  users = JSON.parse(fs.readFileSync(USERS_FILE, "utf8"));

  if (!Array.isArray(users)) {
    users = [];
  }
} catch {
  users = [];
}

function saveUsers() {
  fs.writeFileSync(USERS_FILE, JSON.stringify(users, null, 2));
}

const OWNER_USERNAME = (process.env.WOLFIXE_OWNER_USERNAME || "Wolfixe_x2").toLowerCase();

let ownerMigration = false;

for (const user of users) {
  if (user.username?.toLowerCase() === OWNER_USERNAME && user.platformRole !== "owner") {
    user.platformRole = "owner";
    ownerMigration = true;
  }

  if (!user.displayName) {
    user.displayName = user.username;
  }
}

if (ownerMigration) {
  saveUsers();
}

// --------------------------------------------------
// ROOM DATA
// --------------------------------------------------

const rooms = new Map();
const roomInvites = new Map();

// --------------------------------------------------
// SOCKET.IO
// --------------------------------------------------

const io = new Server(server, {
  cors: {
    origin: "*",
    methods: ["GET", "POST"]
  }
});

// --------------------------------------------------
// HELPERS
// --------------------------------------------------

function cleanText(value, max = 40, fallback = "") {
  return typeof value === "string"
    ? value.trim().slice(0, max) || fallback
    : fallback;
}

function makePassword(password, salt = crypto.randomBytes(16).toString("hex")) {
  return {
    salt,
    hash: crypto.scryptSync(password, salt, 64).toString("hex")
  };
}

function safeUser(user) {
  return {
    id: user.id,
    username: user.username,
    displayName: user.displayName || user.username,
    avatarUrl: user.avatarUrl || "",
    platformRole:
      user.platformRole === "owner" ||
      user.username.toLowerCase() === OWNER_USERNAME
        ? "owner"
        : "member"
  };
}

function tokenHash(token) {
  return crypto.createHash("sha256").update(token).digest("hex");
}

function userFromToken(token) {
  if (!token || typeof token !== "string") {
    return null;
  }

  const hash = tokenHash(token);

  return users.find(
    (user) => user.sessionHash && user.sessionHash === hash
  ) || null;
}

function authMiddleware(req, res, next) {
  const token = (req.headers.authorization || "").replace(/^Bearer\s+/i, "");
  const user = userFromToken(token);

  if (!user) {
    return res.status(401).json({
      success: false,
      message: "Please sign in again."
    });
  }

  req.user = user;
  next();
}

function generateCode() {
  let code;

  do {
    code = Math.random().toString(36).substring(2, 8).toUpperCase();
  } while (rooms.has(code));

  return code;
}

function getRoomForSocket(socket) {
  const code = socket.data.roomCode;

  return code ? { code, room: rooms.get(code) } : {};
}

function findMember(room, socket) {
  if (!room) {
    return null;
  }

  return room.members.find((member) => member.id === socket.id) || null;
}

function canManage(socket, room) {
  const member = findMember(room, socket);

  return Boolean(
    member && (member.role === "owner" || member.role === "admin")
  );
}

function isOwner(socket, room) {
  const member = findMember(room, socket);

  return Boolean(member && member.role === "owner");
}

function roomSnapshot(room) {
  return {
    name: room.name,
    members: room.members.map(({
      id,
      username,
      displayName,
      avatarUrl,
      role
    }) => ({
      id,
      username,
      displayName: displayName || username,
      avatarUrl: avatarUrl || "",
      role
    }))
  };
}

function emitRoomState(code, room) {
  io.to(code).emit("room-state", roomSnapshot(room));

  // Legacy event for older clients.
  io.to(code).emit(
    "room-members",
    room.members.map((member) => member.username)
  );
}

function emitError(socket, callback, message) {
  const result = {
    success: false,
    message
  };

  if (typeof callback === "function") {
    callback(result);
  } else {
    socket.emit("action-error", message);
  }
}

// --------------------------------------------------
// SOCKET AUTHENTICATION
// --------------------------------------------------

io.use((socket, next) => {
  const guestInvite = socket.handshake.auth?.guestInvite;

  if (guestInvite) {
    const invite = roomInvites.get(String(guestInvite));

    if (!invite || invite.expiresAt < Date.now()) {
      return next(new Error("INVITE_EXPIRED"));
    }

    const guestName = cleanText(
      socket.handshake.auth?.guestName,
      24,
      "Guest"
    );

    socket.user = {
      id: `guest-${crypto.randomUUID()}`,
      username: guestName,
      displayName: guestName,
      avatarUrl: "",
      platformRole: "guest",
      isGuest: true,
      inviteRoom: invite.roomCode
    };

    return next();
  }

  const user = userFromToken(socket.handshake.auth?.token);

  if (!user) {
    return next(new Error("AUTH_REQUIRED"));
  }

  socket.user = user;
  next();
});

// --------------------------------------------------
// HEALTH CHECK
// --------------------------------------------------

app.get("/", (_req, res) => {
  res.send("🐺 Wolfixe Watch Together Server is Running!");
});

app.get("/healthz", (_req, res) => {
  res.status(200).json({
    success: true,
    status: "healthy"
  });
});

// --------------------------------------------------
// AUTH: REGISTER
// --------------------------------------------------

app.post("/auth/register", (req, res) => {
  const username = cleanText(req.body?.username, 24);
  const password = typeof req.body?.password === "string"
    ? req.body.password
    : "";

  if (!/^[a-zA-Z0-9_ ]{3,24}$/.test(username)) {
    return res.status(400).json({
      success: false,
      message: "Username must be 3–24 characters (letters, numbers, spaces or _)."
    });
  }

  if (password.length < 8 || password.length > 128) {
    return res.status(400).json({
      success: false,
      message: "Password must be at least 8 characters."
    });
  }

  const isOwnerName = username.toLowerCase() === OWNER_USERNAME;
  const remoteAddress = String(req.socket.remoteAddress || "");

  const isLocalRequest =
    remoteAddress === "127.0.0.1" ||
    remoteAddress === "::1" ||
    remoteAddress === "::ffff:127.0.0.1";

  if (isOwnerName && !isLocalRequest) {
    return res.status(403).json({
      success: false,
      message: "The Wolfixe owner account can only be created from the local server computer."
    });
  }

  if (users.some(
    (user) => user.username.toLowerCase() === username.toLowerCase()
  )) {
    return res.status(409).json({
      success: false,
      message: "That username is already taken."
    });
  }

  const credentials = makePassword(password);

  const user = {
    id: crypto.randomUUID(),
    username,
    displayName: username,
    ...credentials,
    avatarUrl: "",
    platformRole: isOwnerName ? "owner" : "member",
    sessionHash: "",
    friends: [],
    friendRequests: [],
    inbox: []
  };

  const token = crypto.randomBytes(32).toString("hex");

  user.sessionHash = tokenHash(token);

  users.push(user);
  saveUsers();

  res.json({
    success: true,
    token,
    user: safeUser(user)
  });
});

// --------------------------------------------------
// AUTH: LOGIN
// --------------------------------------------------

app.post("/auth/login", (req, res) => {
  const username = cleanText(req.body?.username, 24);
  const password = typeof req.body?.password === "string"
    ? req.body.password
    : "";

  const user = users.find(
    (item) => item.username.toLowerCase() === username.toLowerCase()
  );

  if (!user || !password) {
    return res.status(401).json({
      success: false,
      message: "Incorrect username or password."
    });
  }

  const candidate = crypto.scryptSync(password, user.salt, 64);
  const stored = Buffer.from(user.hash, "hex");

  if (
    candidate.length !== stored.length ||
    !crypto.timingSafeEqual(candidate, stored)
  ) {
    return res.status(401).json({
      success: false,
      message: "Incorrect username or password."
    });
  }

  if (user.username.toLowerCase() === OWNER_USERNAME) {
    user.platformRole = "owner";
  }

  if (!user.displayName) {
    user.displayName = user.username;
  }

  const token = crypto.randomBytes(32).toString("hex");

  user.sessionHash = tokenHash(token);
  saveUsers();

  res.json({
    success: true,
    token,
    user: safeUser(user)
  });
});

// --------------------------------------------------
// AUTH: ME / LOGOUT
// --------------------------------------------------

app.get("/auth/me", authMiddleware, (req, res) => {
  res.json({
    success: true,
    user: safeUser(req.user)
  });
});

app.post("/auth/logout", authMiddleware, (req, res) => {
  req.user.sessionHash = "";
  saveUsers();

  res.json({ success: true });
});

// --------------------------------------------------
// AUTH: PROFILE
// --------------------------------------------------

app.put("/auth/profile", authMiddleware, (req, res) => {
  const updates = req.body || {};

  if (typeof updates.displayName === "string") {
    const displayName = cleanText(updates.displayName, 32);

    if (displayName.length < 2) {
      return res.status(400).json({
        success: false,
        message: "Display name must be 2–32 characters."
      });
    }

    req.user.displayName = displayName;
  }

  if (typeof updates.username === "string") {
    const username = cleanText(updates.username, 24);

    if (!/^[a-zA-Z0-9_]{3,24}$/.test(username)) {
      return res.status(400).json({
        success: false,
        message: "Username must be 3–24 characters (letters, numbers and _)."
      });
    }

    if (
      username.toLowerCase() === OWNER_USERNAME &&
      req.user.platformRole !== "owner"
    ) {
      return res.status(403).json({
        success: false,
        message: "That username is reserved."
      });
    }

    if (users.some(
      (u) =>
        u.id !== req.user.id &&
        u.username.toLowerCase() === username.toLowerCase()
    )) {
      return res.status(409).json({
        success: false,
        message: "That username is already taken."
      });
    }

    req.user.username = username;
  }

  if (typeof updates.avatarData === "string" && updates.avatarData) {
    const match = updates.avatarData.match(
      /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/=]+)$/
    );

    if (!match) {
      return res.status(400).json({
        success: false,
        message: "Use a PNG, JPG or WEBP image."
      });
    }

    const bytes = Buffer.from(match[2], "base64");

    if (bytes.length > 5 * 1024 * 1024) {
      return res.status(413).json({
        success: false,
        message: "Profile photo must be 5 MB or smaller."
      });
    }

    const ext = match[1] === "jpeg" ? "jpg" : match[1];
    const filename = `${req.user.id}.${ext}`;

    for (const oldExt of ["png", "jpg", "webp"]) {
      const old = path.join(AVATAR_DIR, `${req.user.id}.${oldExt}`);

      if (fs.existsSync(old)) {
        fs.unlinkSync(old);
      }
    }

    fs.writeFileSync(path.join(AVATAR_DIR, filename), bytes);
    req.user.avatarUrl = `/uploads/avatars/${filename}`;
  }

  saveUsers();

  res.json({
    success: true,
    user: safeUser(req.user)
  });
});

// --------------------------------------------------
// AUTH: PASSWORD
// --------------------------------------------------

app.put("/auth/password", authMiddleware, (req, res) => {
  const currentPassword = typeof req.body?.currentPassword === "string"
    ? req.body.currentPassword
    : "";

  const newPassword = typeof req.body?.newPassword === "string"
    ? req.body.newPassword
    : "";

  if (newPassword.length < 8 || newPassword.length > 128) {
    return res.status(400).json({
      success: false,
      message: "New password must be 8–128 characters."
    });
  }

  const candidate = crypto.scryptSync(currentPassword, req.user.salt, 64);
  const stored = Buffer.from(req.user.hash, "hex");

  if (
    candidate.length !== stored.length ||
    !crypto.timingSafeEqual(candidate, stored)
  ) {
    return res.status(401).json({
      success: false,
      message: "Current password is incorrect."
    });
  }

  const credentials = makePassword(newPassword);

  req.user.salt = credentials.salt;
  req.user.hash = credentials.hash;

  saveUsers();

  res.json({
    success: true,
    message: "Password changed successfully."
  });
});

// --------------------------------------------------
// FRIENDS
// --------------------------------------------------

function findUserById(id) {
  return users.find((u) => u.id === id);
}

function friendSafe(user) {
  return safeUser(user);
}

app.get("/api/users/search", authMiddleware, (req, res) => {
  const q = cleanText(req.query.q, 24).toLowerCase();

  if (!q) {
    return res.json({
      success: true,
      users: []
    });
  }

  const matches = users
    .filter(
      (u) =>
        u.id !== req.user.id &&
        u.username.toLowerCase().includes(q)
    )
    .slice(0, 12)
    .map(friendSafe);

  res.json({
    success: true,
    users: matches
  });
});

app.get("/api/friends", authMiddleware, (req, res) => {
  const friendIds = Array.isArray(req.user.friends)
    ? req.user.friends
    : [];

  const incoming = Array.isArray(req.user.friendRequests)
    ? req.user.friendRequests
    : [];

  res.json({
    success: true,
    friends: friendIds.map(findUserById).filter(Boolean).map(friendSafe),
    requests: incoming.map(findUserById).filter(Boolean).map(friendSafe)
  });
});

app.post("/api/friends/request/:id", authMiddleware, (req, res) => {
  const target = findUserById(req.params.id);

  if (!target || target.id === req.user.id) {
    return res.status(404).json({
      success: false,
      message: "User not found."
    });
  }

  req.user.friends ||= [];
  req.user.friendRequests ||= [];
  target.friends ||= [];
  target.friendRequests ||= [];

  if (req.user.friends.includes(target.id)) {
    return res.status(409).json({
      success: false,
      message: "You are already friends."
    });
  }

  if (target.friendRequests.includes(req.user.id)) {
    return res.status(409).json({
      success: false,
      message: "Friend request already sent."
    });
  }

  if (req.user.friendRequests.includes(target.id)) {
    return res.status(409).json({
      success: false,
      message: "This user has already sent you a request. Accept it in Friends."
    });
  }

  target.friendRequests.push(req.user.id);
  saveUsers();

  io.to(`user:${target.id}`).emit("friend-request", safeUser(req.user));

  res.json({
    success: true,
    message: "Friend request sent."
  });
});

app.post("/api/friends/accept/:id", authMiddleware, (req, res) => {
  const requester = findUserById(req.params.id);

  req.user.friendRequests ||= [];
  req.user.friends ||= [];

  if (
    !requester ||
    !req.user.friendRequests.includes(requester.id)
  ) {
    return res.status(404).json({
      success: false,
      message: "Friend request not found."
    });
  }

  requester.friends ||= [];

  req.user.friendRequests = req.user.friendRequests.filter(
    (id) => id !== requester.id
  );

  if (!req.user.friends.includes(requester.id)) {
    req.user.friends.push(requester.id);
  }

  if (!requester.friends.includes(req.user.id)) {
    requester.friends.push(req.user.id);
  }

  saveUsers();

  io.to(`user:${requester.id}`).emit(
    "friend-accepted",
    safeUser(req.user)
  );

  res.json({ success: true });
});

// --------------------------------------------------
// DIRECT MESSAGES
// --------------------------------------------------

app.get("/api/messages/:id", authMiddleware, (req, res) => {
  req.user.inbox ||= [];

  const friend = findUserById(req.params.id);

  if (
    !friend ||
    !(req.user.friends || []).includes(friend.id)
  ) {
    return res.status(403).json({
      success: false,
      message: "Add this person as a friend first."
    });
  }

  const messages = req.user.inbox
    .filter((m) => m.with === friend.id)
    .map((m) => ({ ...m, from: m.from }));

  res.json({
    success: true,
    messages
  });
});

app.post("/api/messages/:id", authMiddleware, (req, res) => {
  const friend = findUserById(req.params.id);
  const body = cleanText(req.body?.message, 1000);

  if (
    !friend ||
    !(req.user.friends || []).includes(friend.id)
  ) {
    return res.status(403).json({
      success: false,
      message: "You can message friends only."
    });
  }

  if (!body) {
    return res.status(400).json({
      success: false,
      message: "Write a message first."
    });
  }

  const stamp = new Date().toISOString();

  const entry = {
    id: crypto.randomUUID(),
    with: friend.id,
    from: req.user.id,
    message: body,
    time: stamp
  };

  req.user.inbox ||= [];
  friend.inbox ||= [];

  req.user.inbox.push(entry);

  friend.inbox.push({
    ...entry,
    with: req.user.id
  });

  saveUsers();

  io.to(`user:${friend.id}`).emit(
    "direct-message",
    { ...entry, with: req.user.id }
  );

  res.json({
    success: true,
    message: entry
  });
});

// --------------------------------------------------
// VIDEO UPLOAD
// --------------------------------------------------

app.post("/upload", (req, res) => {
  const code = cleanText(
    req.headers["x-room-code"],
    12
  ).toUpperCase();

  const room = rooms.get(code);

  const uploadToken = cleanText(
    req.headers["x-upload-token"],
    200
  );

  const member = room?.members.find(
    (item) => item.uploadToken === uploadToken
  );

  if (
    !room ||
    !member ||
    !["owner", "admin"].includes(member.role)
  ) {
    return res.status(403).json({
      success: false,
      message: "Only the room owner or an admin can upload videos."
    });
  }

  upload.single("video")(req, res, (error) => {
    if (error) {
      return res.status(400).json({
        success: false,
        message:
          error.code === "LIMIT_FILE_SIZE"
            ? "Video is too large. Maximum size is 500 MB."
            : error.message
      });
    }

    if (!req.file) {
      return res.status(400).json({
        success: false,
        message: "No video file received."
      });
    }

    res.json({
      success: true,
      name: req.file.originalname,
      url: `/uploads/${req.file.filename}`
    });
  });
});

// --------------------------------------------------
// SOCKET CONNECTION
// --------------------------------------------------

io.on("connection", (socket) => {
  if (!socket.user.isGuest) {
    socket.join(`user:${socket.user.id}`);
  }

  console.log("Connected:", socket.id);

  // CREATE ROOM
  socket.on("create-room", (payload, callback) => {
    const username = socket.user.username;
    const userId = socket.user.id;

    if (socket.user.isGuest) {
      return emitError(socket, callback, "Guests cannot create rooms.");
    }

    if (socket.data.roomCode) {
      return emitError(socket, callback, "You are already in a room.");
    }

    const code = generateCode();
    const uploadToken = crypto.randomBytes(32).toString("hex");

    const room = {
      name: `${username}'s Watch Room`.slice(0, 50),
      ownerUserId: userId,
      members: [{
        id: socket.id,
        userId,
        username,
        displayName: socket.user.displayName || username,
        avatarUrl: socket.user.avatarUrl || "",
        role: "owner",
        uploadToken
      }],
      playlist: [],
      videoState: null
    };

    rooms.set(code, room);
    socket.join(code);

    socket.data.roomCode = code;
    socket.data.userId = userId;
    socket.data.uploadToken = uploadToken;

    socket.emit("room-upload-token", uploadToken);

    emitRoomState(code, room);

    if (typeof callback === "function") {
      callback({
        success: true,
        code,
        room: roomSnapshot(room)
      });
    }
  });

  // JOIN ROOM
  socket.on("join-room", (payload = {}, callback) => {
    const code = cleanText(
      payload.code || socket.user.inviteRoom,
      12
    ).toUpperCase();

    const username = socket.user.username;
    const userId = socket.user.id;
    const room = rooms.get(code);

    if (!room) {
      return emitError(socket, callback, "Room not found!");
    }

    if (socket.data.roomCode) {
      return emitError(socket, callback, "You are already in a room!");
    }

    if (room.members.some((member) => member.userId === userId)) {
      return emitError(
        socket,
        callback,
        "This browser tab is already connected to that room."
      );
    }

    const role = socket.user.isGuest
      ? "guest"
      : userId === room.ownerUserId
        ? "owner"
        : "member";

    const uploadToken = crypto.randomBytes(32).toString("hex");

    room.members.push({
      id: socket.id,
      userId,
      username,
      displayName: socket.user.displayName || username,
      avatarUrl: socket.user.avatarUrl || "",
      role,
      uploadToken
    });

    socket.join(code);

    socket.data.roomCode = code;
    socket.data.userId = userId;
    socket.data.uploadToken = uploadToken;

    socket.emit("room-upload-token", uploadToken);

    emitRoomState(code, room);

    socket.emit("room-state", roomSnapshot(room));
    socket.emit("playlist-state", room.playlist);

    if (room.videoState) {
      socket.emit("video-state", room.videoState);
    }

    if (typeof callback === "function") {
      callback({
        success: true,
        roomCode: code,
        room: roomSnapshot(room)
      });
    }
  });

  // PROFILE UPDATE
  socket.on("profile-update", () => {
    const { code, room } = getRoomForSocket(socket);

    if (!room) return;

    const member = findMember(room, socket);

    if (!member) return;

    member.username = socket.user.username;
    member.displayName = socket.user.displayName || socket.user.username;
    member.avatarUrl = socket.user.avatarUrl || "";

    emitRoomState(code, room);
  });

  // CREATE INVITE
  socket.on("create-room-invite", (callback) => {
    const { code, room } = getRoomForSocket(socket);

    if (!room || !findMember(room, socket)) {
      return emitError(socket, callback, "Join a room first.");
    }

    const invite = crypto.randomBytes(18).toString("hex");

    roomInvites.set(invite, {
      roomCode: code,
      expiresAt: Date.now() + 7 * 24 * 60 * 60 * 1000
    });

    if (typeof callback === "function") {
      callback({
        success: true,
        inviteUrl: `${CLIENT_URL}/?invite=${invite}`
      });
    }
  });

  // RENAME ROOM
  socket.on("room-rename", (newName, callback) => {
    const { code, room } = getRoomForSocket(socket);

    if (!room) {
      return emitError(socket, callback, "Join a room first.");
    }

    if (!canManage(socket, room)) {
      return emitError(
        socket,
        callback,
        "Only the owner or an admin can rename this room."
      );
    }

    const name = cleanText(newName, 50);

    if (!name) {
      return emitError(socket, callback, "Enter a room name.");
    }

    room.name = name;

    emitRoomState(code, room);

    if (typeof callback === "function") {
      callback({ success: true });
    }
  });

  // ADMIN ROLE
  socket.on("member-set-admin", (targetMemberId, callback) => {
    const { code, room } = getRoomForSocket(socket);

    if (!room) {
      return emitError(socket, callback, "Join a room first.");
    }

    if (!isOwner(socket, room)) {
      return emitError(
        socket,
        callback,
        "Only the owner can grant or remove admin access."
      );
    }

    const target = room.members.find(
      (member) => member.id === targetMemberId
    );

    if (!target) {
      return emitError(socket, callback, "Member not found.");
    }

    if (target.userId === room.ownerUserId) {
      return emitError(
        socket,
        callback,
        "The owner role cannot be changed."
      );
    }

    target.role = target.role === "admin" ? "member" : "admin";

    emitRoomState(code, room);

    if (typeof callback === "function") {
      callback({
        success: true,
        role: target.role
      });
    }
  });

  // KICK MEMBER
  socket.on("member-kick", (targetMemberId, callback) => {
    const { code, room } = getRoomForSocket(socket);

    if (!room) {
      return emitError(socket, callback, "Join a room first.");
    }

    if (!canManage(socket, room)) {
      return emitError(
        socket,
        callback,
        "Only the owner or an admin can remove members."
      );
    }

    const actor = findMember(room, socket);

    const target = room.members.find(
      (member) => member.id === targetMemberId
    );

    if (!target) {
      return emitError(socket, callback, "Member not found.");
    }

    if (target.userId === room.ownerUserId) {
      return emitError(
        socket,
        callback,
        "The room owner cannot be removed."
      );
    }

    if (actor.role === "admin" && target.role === "admin") {
      return emitError(
        socket,
        callback,
        "Admins cannot remove another admin."
      );
    }

    const targetSocketId = target.id;

    room.members = room.members.filter(
      (member) => member.id !== targetMemberId
    );

    const targetSocket = io.sockets.sockets.get(targetSocketId);

    if (targetSocket) {
      targetSocket.leave(code);
      targetSocket.data.roomCode = null;

      targetSocket.emit(
        "removed-from-room",
        "You were removed from this room by its owner/admin."
      );
    }

    emitRoomState(code, room);

    if (typeof callback === "function") {
      callback({ success: true });
    }
  });

  // PLAYLIST UPDATE
  socket.on("playlist-update", (playlist, callback) => {
    const { code, room } = getRoomForSocket(socket);

    if (!room) {
      return emitError(socket, callback, "Join a room first.");
    }

    if (!canManage(socket, room)) {
      return emitError(
        socket,
        callback,
        "Only the owner or an admin can edit the playlist."
      );
    }

    if (!Array.isArray(playlist) || playlist.length > 100) {
      return emitError(
        socket,
        callback,
        "Playlist is invalid or too large."
      );
    }

    const safePlaylist = playlist
      .filter(
        (item) =>
          item &&
          typeof item.name === "string" &&
          typeof item.url === "string" &&
          item.url.startsWith("/uploads/")
      )
      .map((item) => ({
        id: String(item.id || "").slice(0, 100),
        name: item.name.slice(0, 250),
        url: item.url.slice(0, 2000)
      }));

    room.playlist = safePlaylist;

    io.to(code).emit("playlist-state", room.playlist);

    if (typeof callback === "function") {
      callback({ success: true });
    }
  });

  // VIDEO STATE
  socket.on("video-state", (state, callback) => {
    const { code, room } = getRoomForSocket(socket);

    if (!room) {
      return emitError(socket, callback, "Join a room first.");
    }

    if (!canManage(socket, room)) {
      return emitError(
        socket,
        callback,
        "Only the owner or an admin can change the shared video."
      );
    }

    if (
      !state ||
      typeof state.src !== "string" ||
      state.src.length > 2000
    ) {
      return emitError(socket, callback, "Invalid video state.");
    }

    const isUploadedVideo = state.src.startsWith("/uploads/");
    const isExternalUrl = /^https?:\/\//i.test(state.src);

    if (!isUploadedVideo && !isExternalUrl) {
      return emitError(
        socket,
        callback,
        "Only HTTP/HTTPS video URLs are supported."
      );
    }

    room.videoState = {
      src: state.src,
      type: "url",
      currentTime: Math.max(0, Number(state.currentTime) || 0),
      paused: Boolean(state.paused)
    };

    socket.to(code).emit("video-state", room.videoState);

    if (typeof callback === "function") {
      callback({ success: true });
    }
  });

  // CHAT MESSAGE
  socket.on("chat-message", (rawMessage) => {
    const { code, room } = getRoomForSocket(socket);
    const member = findMember(room, socket);

    if (!room || !member || typeof rawMessage !== "string") {
      return;
    }

    const message = rawMessage.trim().slice(0, 500);

    if (!message) return;

    io.to(code).emit("chat-message", {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      username: member.username,
      displayName: member.displayName || member.username,
      avatarUrl: member.avatarUrl || "",
      userId: member.userId,
      role: member.role,
      message,
      time: new Date().toISOString()
    });
  });

  // DISCONNECT
  socket.on("disconnect", () => {
    const { code, room } = getRoomForSocket(socket);

    if (room) {
      room.members = room.members.filter(
        (member) => member.id !== socket.id
      );

      if (room.members.length === 0) {
        rooms.delete(code);
      } else {
        emitRoomState(code, room);
      }
    }

    console.log("Disconnected:", socket.id);
  });
});

// --------------------------------------------------
// SERVER START
// --------------------------------------------------

server.listen(PORT, () => {
  console.log(`🐺 Wolfixe server running on port ${PORT}`);
});
