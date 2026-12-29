require("dotenv").config();

const express = require("express");
const cors = require("cors");
const http = require("http");
const argon2 = require("argon2");
const { randomBytes, randomInt, createHash } = require("crypto");
const nodemailer = require("nodemailer");

const { WebSocketServer, WebSocket } = require("ws");
const pool = require("./db");
const mailer = nodemailer.createTransport({
  service: "gmail",
  auth: {
    user: process.env.GMAIL_USER,
    pass: process.env.GMAIL_APP_PASSWORD,
  },
});

// Generate and send a six-digit email verification code
async function sendVerificationCode(email) {
  const code = randomInt(100000, 1000000).toString();

  await mailer.sendMail({
    from: {
      name: "Jotalk",
      address: process.env.GMAIL_USER,
    },
    to: email,
    subject: "Your Jotalk verification code",
    html: `
      <div style="font-family: Arial, sans-serif; max-width: 500px; margin: auto;">
        <h2>Welcome to Jotalk!</h2>
        <p>Use the following code to verify your email address:</p>
        <h1 style="letter-spacing: 8px;">${code}</h1>
        <p>This code expires in 10 minutes.</p>
        <p>If you did not request this code, you can ignore this email.</p>
      </div>
    `,
  });

  return code;
}

const PORT = process.env.PORT || 3001;

const app = express();
const server = http.createServer(app);

app.use(express.json());

const allowedOrigins = ["http://localhost:3000", "https://jotalk.onrender.com"];

app.use(
  cors({
    origin: (origin, callback) => {
      if (!origin || allowedOrigins.includes(origin)) {
        callback(null, true);
      } else {
        callback(new Error("Not allowed by CORS"));
      }
    },
    credentials: true,
  }),
);

// Store currently connected users
const activeUsers = new Map();

// Store registrations temporarily until email verification
const pendingRegistrations = new Map();

// Start WebSocket server on the same HTTP server
const wss = new WebSocketServer({ noServer: true });

server.listen(PORT, "0.0.0.0", () => {
  console.log(`HTTP and WebSocket server running on port ${PORT}`);
});

pool
  .query("SELECT NOW()")
  .then((result) => {
    console.log("Connected to Neon PostgreSQL!");
    console.log("Database time:", result.rows[0].now);
  })
  .catch((error) => {
    console.error("Database connection failed:", error.message);
  });

// Register a new account
app.post("/api/register", async (req, res) => {
  try {
    const { username, email, password } = req.body;

    // Validate input
    if (
      typeof username !== "string" ||
      typeof email !== "string" ||
      typeof password !== "string"
    ) {
      return res.status(400).json({
        success: false,
        error: "Please provide a username, email and password.",
      });
    }

    const cleanUsername = username.trim();
    const cleanEmail = email.trim().toLowerCase();

    // Validate username
    if (!/^[a-zA-Z0-9_]{3,30}$/.test(cleanUsername)) {
      return res.status(400).json({
        success: false,
        error:
          "Username must be 3–30 characters and contain only letters, numbers and underscores.",
      });
    }

    // Allowed email providers
    const allowedEmailDomains = [
      "gmail.com",
      "googlemail.com",
      "yahoo.com",
      "yahoo.co.uk",
      "outlook.com",
      "outlook.de",
      "hotmail.com",
      "hotmail.de",
      "live.com",
      "icloud.com",
      "me.com",
      "proton.me",
      "protonmail.com",
      "gmx.de",
      "gmx.com",
      "web.de",
      "t-online.de",
      "aol.com",
      "mail.com",
    ];

    const emailDomain = cleanEmail.split("@")[1];

    if (
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail) ||
      cleanEmail.length > 255 ||
      !allowedEmailDomains.includes(emailDomain)
    ) {
      return res.status(400).json({
        success: false,
        error:
          "Please use a supported email provider, such as Gmail, Yahoo or Outlook.",
      });
    }

    // Validate password
    if (
      password.length < 8 ||
      password.length > 128 ||
      !/[A-Za-z]/.test(password) ||
      !/[0-9]/.test(password) ||
      !/[^A-Za-z0-9\s]/.test(password)
    ) {
      return res.status(400).json({
        success: false,
        error:
          "Password must be 8–128 characters and contain at least one letter, one number and one symbol.",
      });
    }

    // Prevent duplicate pending usernames
    for (const [pendingEmail, registration] of pendingRegistrations) {
      if (Date.now() > registration.expiresAt) {
        pendingRegistrations.delete(pendingEmail);
        continue;
      }
      if (
        pendingEmail !== cleanEmail &&
        registration.username.toLowerCase() === cleanUsername.toLowerCase()
      ) {
        return res.status(409).json({
          success: false,
          error: "This username is already being registered.",
        });
      }
    }

    // Hash password
    const passwordHash = await argon2.hash(password, {
      type: argon2.argon2id,
    });

    // Generate verification code
    const code = await sendVerificationCode(cleanEmail);

    // Hash verification code
    const codeSalt = randomBytes(16).toString("hex");
    const codeHash = createHash("sha256")
      .update(`${codeSalt}:${code}`)
      .digest("hex");

    // Store registration temporarily in memory
    pendingRegistrations.set(cleanEmail, {
      username: cleanUsername,
      email: cleanEmail,
      passwordHash,
      codeSalt,
      codeHash,
      expiresAt: Date.now() + 10 * 60 * 1000,
      attempts: 0,
    });

    return res.status(200).json({
      success: true,
      message: "Verification code sent to your email.",
      email: cleanEmail,
    });
  } catch (error) {
    console.error("Registration error:", error);

    return res.status(500).json({
      success: false,
      error: "Could not start registration. Please try again.",
    });
  }
});

// Verify email and complete registration
app.post("/api/verify-email", async (req, res) => {
  try {
    const { email, code } = req.body;

    // Validate input
    if (
      typeof email !== "string" ||
      typeof code !== "string" ||
      !/^\d{6}$/.test(code)
    ) {
      return res.status(400).json({
        success: false,
        error: "Please enter a valid six-digit verification code.",
      });
    }

    const cleanEmail = email.trim().toLowerCase();

    // Find pending registration
    const registration = pendingRegistrations.get(cleanEmail);

    if (!registration) {
      return res.status(400).json({
        success: false,
        error: "No pending registration found. Please register again.",
      });
    }

    // Check expiration
    if (Date.now() > registration.expiresAt) {
      pendingRegistrations.delete(cleanEmail);

      return res.status(400).json({
        success: false,
        error: "Verification code expired. Please register again.",
      });
    }

    // Hash submitted code
    const submittedHash = createHash("sha256")
      .update(`${registration.codeSalt}:${code}`)
      .digest("hex");

    // Check verification code
    if (
      !require("crypto").timingSafeEqual(
        Buffer.from(submittedHash, "hex"),
        Buffer.from(registration.codeHash, "hex"),
      )
    ) {
      registration.attempts++;

      if (registration.attempts >= 3) {
        pendingRegistrations.delete(cleanEmail);

        return res.status(403).json({
          success: false,
          error: "Too many incorrect attempts. Please register again.",
        });
      }

      return res.status(400).json({
        success: false,
        error: `Incorrect code. ${3 - registration.attempts} attempts remaining.`,
      });
    }

    // Create account only after successful verification
    const result = await pool.query(
      `INSERT INTO users (username, email, password_hash)
       VALUES ($1, $2, $3)
       RETURNING id, username, email, created_at`,
      [registration.username, registration.email, registration.passwordHash],
    );

    // Remove pending registration
    pendingRegistrations.delete(cleanEmail);

    return res.status(201).json({
      success: true,
      message: "Email verified and account created successfully!",
      user: result.rows[0],
    });
  } catch (error) {
    if (error.code === "23505") {
      return res.status(409).json({
        success: false,
        error: "Username or email is already taken.",
      });
    }

    console.error("Email verification error:", error);

    return res.status(500).json({
      success: false,
      error: "Something went wrong while verifying your email.",
    });
  }
});

// Log in an existing user
app.post("/api/login", async (req, res) => {
  try {
    const { email, password } = req.body;

    // Validate input
    if (
      typeof email !== "string" ||
      typeof password !== "string" ||
      !email.trim() ||
      !password
    ) {
      return res.status(400).json({
        success: false,
        error: "Please provide your email and password.",
      });
    }

    const cleanEmail = email.trim().toLowerCase();

    // Find user
    const result = await pool.query(
      `SELECT id, username, email, password_hash
       FROM users
       WHERE LOWER(email) = $1`,
      [cleanEmail],
    );

    if (result.rows.length === 0) {
      return res.status(401).json({
        success: false,
        error: "Incorrect email or password.",
      });
    }

    const user = result.rows[0];

    // Verify password
    const passwordMatches = await argon2.verify(user.password_hash, password);

    if (!passwordMatches) {
      return res.status(401).json({
        success: false,
        error: "Incorrect email or password.",
      });
    }

    // Generate a secure session token
    const sessionToken = randomBytes(32).toString("hex");

    // Store only its SHA-256 hash
    const tokenHash = createHash("sha256").update(sessionToken).digest("hex");

    // Session expires after 7 days
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);

    await pool.query(
      `INSERT INTO user_sessions (user_id, token_hash, expires_at)
       VALUES ($1, $2, $3)`,
      [user.id, tokenHash, expiresAt],
    );

    // Send session token as an HTTP-only cookie
    res.cookie("jotalk_session", sessionToken, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      maxAge: 7 * 24 * 60 * 60 * 1000,
      path: "/",
    });

    return res.status(200).json({
      success: true,
      message: "Logged in successfully!",
      user: {
        id: user.id,
        username: user.username,
        email: user.email,
      },
    });
  } catch (error) {
    console.error("Login error:", error);

    return res.status(500).json({
      success: false,
      error: "Something went wrong while logging in.",
    });
  }
});

// Read a cookie from the request
function getCookie(request, name) {
  const cookies = request.headers.cookie || "";

  const cookie = cookies
    .split(";")
    .map((item) => item.trim())
    .find((item) => item.startsWith(`${name}=`));

  if (!cookie) return null;

  const value = decodeURIComponent(cookie.substring(name.length + 1));

  return /^[a-f0-9]{64}$/.test(value) ? value : null;
}

async function authenticateUser(req, res, next) {
  try {
    const sessionToken = getCookie(req, "jotalk_session");

    if (!sessionToken) {
      return res.status(401).json({
        success: false,
        error: "Not authenticated.",
      });
    }

    const tokenHash = createHash("sha256").update(sessionToken).digest("hex");

    const result = await pool.query(
      `SELECT u.id, u.username
       FROM user_sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = $1
         AND s.expires_at > NOW()
         AND s.revoked_at IS NULL`,
      [tokenHash],
    );

    if (result.rows.length === 0) {
      return res.status(401).json({
        success: false,
        error: "Session expired. Please log in again.",
      });
    }

    req.user = result.rows[0];
    next();
  } catch (error) {
    console.error("Authentication error:", error);

    return res.status(500).json({
      success: false,
      error: "Authentication failed.",
    });
  }
}

// Authenticate WebSocket connections using the session cookie
server.on("upgrade", async (request, socket, head) => {
  try {
    const origin = request.headers.origin;

    if (!origin || !allowedOrigins.includes(origin)) {
      socket.write("HTTP/1.1 403 Forbidden\r\n\r\n");
      socket.destroy();
      return;
    }

    const sessionToken = getCookie(request, "jotalk_session");

    if (!sessionToken) {
      socket.write("HTTP/1.1 401 Unauthorized\r\n\r\n");
      socket.destroy();
      return;
    }

    const tokenHash = createHash("sha256").update(sessionToken).digest("hex");

    const result = await pool.query(
      `SELECT u.id, u.username
       FROM user_sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = $1
         AND s.expires_at > NOW()
         AND s.revoked_at IS NULL`,
      [tokenHash],
    );

    if (result.rows.length === 0) {
      socket.write("HTTP/1.1 401 Unauthorized\r\n\r\n");
      socket.destroy();
      return;
    }

    const user = result.rows[0];

    wss.handleUpgrade(request, socket, head, (ws) => {
      ws.userId = user.id;
      ws.username = user.username.toLowerCase();

      wss.emit("connection", ws, request);
    });
  } catch (error) {
    console.error("WebSocket authentication error:", error);
    socket.destroy();
  }
});

// Check whether the current user has a valid session
app.get("/api/me", async (req, res) => {
  try {
    const sessionToken = getCookie(req, "jotalk_session");

    if (!sessionToken) {
      return res.status(401).json({
        success: false,
        error: "Not logged in.",
      });
    }

    const tokenHash = createHash("sha256").update(sessionToken).digest("hex");

    const result = await pool.query(
      `SELECT u.id, u.username, u.email
       FROM user_sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = $1
         AND s.expires_at > NOW()
         AND s.revoked_at IS NULL`,
      [tokenHash],
    );

    if (result.rows.length === 0) {
      return res.status(401).json({
        success: false,
        error: "Session expired. Please log in again.",
      });
    }

    return res.json({
      success: true,
      user: result.rows[0],
    });
  } catch (error) {
    console.error("Session check error:", error);

    return res.status(500).json({
      success: false,
      error: "Could not check your session.",
    });
  }
});

app.post("/api/keys", authenticateUser, async (req, res) => {
  const client = await pool.connect();

  try {
    const {
      identityPublicKey,
      signedPreKeyId,
      signedPreKeyPublicKey,
      signedPreKeySignature,
      oneTimePreKeys,
    } = req.body;

    if (
      typeof identityPublicKey !== "string" ||
      typeof signedPreKeyPublicKey !== "string" ||
      typeof signedPreKeySignature !== "string" ||
      !Number.isInteger(signedPreKeyId) ||
      !Array.isArray(oneTimePreKeys) ||
      oneTimePreKeys.length > 100
    ) {
      return res.status(400).json({
        success: false,
        error: "Invalid prekey bundle.",
      });
    }

    const decodeKey = (value, expectedLength) => {
      if (typeof value !== "string" || !/^[A-Za-z0-9+/]+={0,2}$/.test(value)) {
        throw new Error("Invalid key encoding.");
      }

      const decoded = Buffer.from(value, "base64");

      if (
        decoded.length !== expectedLength ||
        decoded.toString("base64") !== value
      ) {
        throw new Error("Invalid key length or encoding.");
      }

      return decoded;
    };

    const identityKey = decodeKey(identityPublicKey, 33);
    const signedKey = decodeKey(signedPreKeyPublicKey, 33);
    const signature = decodeKey(signedPreKeySignature, 64);

    const seenIds = new Set();

    const decodedOneTimePreKeys = oneTimePreKeys.map((key) => {
      if (
        !Number.isInteger(key.keyId) ||
        key.keyId < 1 ||
        key.keyId > 2147483647 ||
        seenIds.has(key.keyId)
      ) {
        throw new Error("Invalid or duplicate one-time prekey ID.");
      }

      seenIds.add(key.keyId);

      return {
        keyId: key.keyId,
        publicKey: decodeKey(key.publicKey, 33),
      };
    });

    await client.query("BEGIN");

    await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [
      String(req.user.id),
    ]);

    await client.query(
      `INSERT INTO user_signed_prekeys (
        user_id,
        identity_public_key,
        signed_prekey_id,
        signed_prekey_public_key,
        signed_prekey_signature,
        updated_at
      )
      VALUES ($1, $2, $3, $4, $5, NOW())
      ON CONFLICT (user_id)
      DO UPDATE SET
        identity_public_key = EXCLUDED.identity_public_key,
        signed_prekey_id = EXCLUDED.signed_prekey_id,
        signed_prekey_public_key = EXCLUDED.signed_prekey_public_key,
        signed_prekey_signature = EXCLUDED.signed_prekey_signature,
        updated_at = NOW()`,
      [req.user.id, identityKey, signedPreKeyId, signedKey, signature],
    );

    for (const key of decodedOneTimePreKeys) {
      await client.query(
        `INSERT INTO user_one_time_prekeys (
          user_id,
          key_id,
          public_key
        )
        VALUES ($1, $2, $3)
        ON CONFLICT (user_id, key_id) DO NOTHING`,
        [req.user.id, key.keyId, key.publicKey],
      );
    }

    await client.query("COMMIT");

    return res.json({
      success: true,
      message: "Public prekeys published successfully.",
      publishedOneTimePreKeys: decodedOneTimePreKeys.length,
    });
  } catch (error) {
    await client.query("ROLLBACK");

    if (
      [
        "Invalid key encoding.",
        "Invalid key length or encoding.",
        "Invalid or duplicate one-time prekey ID.",
      ].includes(error.message)
    ) {
      return res.status(400).json({
        success: false,
        error: error.message,
      });
    }

    console.error("Prekey publishing error:", error);

    return res.status(500).json({
      success: false,
      error: "Could not publish public prekeys.",
    });
  } finally {
    client.release();
  }
});

// Log out the current user
app.post("/api/logout", async (req, res) => {
  try {
    const sessionToken = getCookie(req, "jotalk_session");

    if (sessionToken) {
      const tokenHash = createHash("sha256").update(sessionToken).digest("hex");

      await pool.query(
        `UPDATE user_sessions
         SET revoked_at = NOW()
         WHERE token_hash = $1`,
        [tokenHash],
      );
    }

    res.clearCookie("jotalk_session", {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/",
    });

    return res.json({
      success: true,
      message: "Logged out successfully.",
    });
  } catch (error) {
    console.error("Logout error:", error);

    return res.status(500).json({
      success: false,
      error: "Something went wrong while logging out.",
    });
  }
});

app.get("/api/keys/:username", authenticateUser, async (req, res) => {
  const client = await pool.connect();

  try {
    const username = req.params.username.trim();

    await client.query("BEGIN");

    const userResult = await client.query(
      `SELECT id
       FROM users
       WHERE LOWER(username) = LOWER($1)`,
      [username],
    );

    if (userResult.rows.length === 0) {
      await client.query("ROLLBACK");

      return res.status(404).json({
        success: false,
        error: "User not found.",
      });
    }

    const bobUserId = userResult.rows[0].id;

    // Use the same lock as the publication endpoint.
    await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [
      String(bobUserId),
    ]);

    const signedResult = await client.query(
      `SELECT
        identity_public_key,
        signed_prekey_id,
        signed_prekey_public_key,
        signed_prekey_signature
       FROM user_signed_prekeys
       WHERE user_id = $1`,
      [bobUserId],
    );

    if (signedResult.rows.length === 0) {
      await client.query("ROLLBACK");

      return res.status(404).json({
        success: false,
        error: "User has not published a prekey bundle.",
      });
    }

    const opkResult = await client.query(
      `DELETE FROM user_one_time_prekeys
       WHERE (user_id, key_id) = (
         SELECT user_id, key_id
         FROM user_one_time_prekeys
         WHERE user_id = $1
         ORDER BY created_at, key_id
         FOR UPDATE SKIP LOCKED
         LIMIT 1
       )
       RETURNING key_id, public_key`,
      [bobUserId],
    );

    const oneTimePreKey = opkResult.rows[0] || null;

    const bundle = signedResult.rows[0];

    await client.query("COMMIT");

    return res.json({
      success: true,
      bundle: {
        identityPublicKey: bundle.identity_public_key.toString("base64"),
        signedPreKeyId: bundle.signed_prekey_id,
        signedPreKeyPublicKey:
          bundle.signed_prekey_public_key.toString("base64"),
        signedPreKeySignature:
          bundle.signed_prekey_signature.toString("base64"),
        oneTimePreKey: oneTimePreKey
          ? {
              keyId: oneTimePreKey.key_id,
              publicKey: oneTimePreKey.public_key.toString("base64"),
            }
          : null,
      },
    });
  } catch (error) {
    await client.query("ROLLBACK");

    console.error("Prekey retrieval error:", error);

    return res.status(500).json({
      success: false,
      error: "Could not retrieve public prekeys.",
    });
  } finally {
    client.release();
  }
});

wss.on("connection", (socket) => {
  const username = socket.username;

  // Prevent multiple active connections for the same username
  if (activeUsers.has(username)) {
    socket.close(1008, "This account is already connected.");
    return;
  }

  activeUsers.set(username, socket);

  console.log(`${username} connected and authenticated.`);

  socket.on("message", async (data) => {
    try {
      const message = JSON.parse(data.toString());

      // Search for registered users, whether online or offline
      if (message.type === "search") {
        const query =
          typeof message.query === "string"
            ? message.query.trim().toLowerCase()
            : "";

        const users = [];

        if (query) {
          const result = await pool.query(
            `SELECT username
       FROM users
       WHERE id <> $1
         AND LOWER(username) LIKE $2
       ORDER BY username
       LIMIT 10`,
            [socket.userId, `%${query}%`],
          );

          users.push(...result.rows.map((row) => row.username));
        }

        socket.send(
          JSON.stringify({
            type: "search",
            success: true,
            query,
            users,
          }),
        );

        return;
      }

      // Handle private messages
      if (message.type === "message") {
        const recipient =
          typeof message.to === "string" ? message.to.trim().toLowerCase() : "";

        const recipientSocket = activeUsers.get(recipient);

        if (!recipientSocket || recipientSocket.readyState !== WebSocket.OPEN) {
          socket.send(
            JSON.stringify({
              type: "message_error",
              error: "This user is no longer online.",
            }),
          );
          return;
        }

        if (
          typeof message.text !== "string" ||
          !message.text.trim() ||
          typeof message.iv !== "string" ||
          !message.iv.trim() ||
          typeof message.id !== "string" ||
          typeof message.time !== "string"
        ) {
          return;
        }

        recipientSocket.send(
          JSON.stringify({
            type: "message",
            from: socket.username,
            id: message.id,
            text: message.text,
            iv: message.iv,
            time: message.time,
          }),
        );

        console.log(`${socket.username} sent a message to ${recipient}.`);
      }
    } catch (error) {
      console.error("Invalid message received:", error);
    }
  });

  socket.on("close", () => {
    if (activeUsers.get(socket.username) === socket) {
      activeUsers.delete(socket.username);
      console.log(`${socket.username} disconnected.`);
    }
  });

  socket.on("error", (error) => {
    console.error("WebSocket error:", error);
  });
});
