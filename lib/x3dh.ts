import { KeyHelper } from "@privacyresearch/libsignal-protocol-typescript";
import { AsyncCurve25519Wrapper } from "@privacyresearch/curve25519-typescript";

// ============================================================
// TYPES
// ============================================================

export interface X3DHKeyPair {
  pubKey: ArrayBuffer;
  privKey: ArrayBuffer;
}

export interface X3DHOneTimePreKey {
  keyId: number;
  keyPair: X3DHKeyPair;
}

export interface X3DHKeyBundle {
  identityKeyPair: X3DHKeyPair;

  signedPreKey: {
    keyId: number;
    keyPair: X3DHKeyPair;
    signature: ArrayBuffer;
  };

  oneTimePreKeys: X3DHOneTimePreKey[];
}

export interface PublicKeyBundle {
  identityPublicKey: ArrayBuffer;
  signedPreKeyId: number;
  signedPreKeyPublicKey: ArrayBuffer;
  signedPreKeySignature: ArrayBuffer;

  oneTimePreKey: {
    keyId: number;
    publicKey: ArrayBuffer;
  } | null;
}

// This is the information Alice sends to Bob.
// The public keys are Base64 encoded so they can be
// transported through JSON/WebSocket messages.
export interface X3DHInitialMessage {
  aliceIdentityPublicKey: string;
  aliceEphemeralPublicKey: string;
  signedPreKeyId: number;
  oneTimePreKeyId: number | null;
}

export interface X3DHInitiationResult {
  sharedSecret: ArrayBuffer;
  associatedData: ArrayBuffer;
  initialMessage: X3DHInitialMessage;
}

export interface X3DHResponseResult {
  sharedSecret: ArrayBuffer;
  associatedData: ArrayBuffer;
  oneTimePreKeyConsumed: boolean;
}

// ============================================================
// KEY GENERATION
// ============================================================

function generatePreKeyId(existingIds: number[]): number {
  let id: number;

  do {
    const values = crypto.getRandomValues(new Uint32Array(1));
    id = values[0] & 0x7fffffff || 1;
  } while (existingIds.includes(id));

  return id;
}

export async function generateX3DHKeys(): Promise<X3DHKeyBundle> {
  const identityKeyPair = await KeyHelper.generateIdentityKeyPair();

  const signedPreKey = await KeyHelper.generateSignedPreKey(identityKeyPair, 1);

  const oneTimePreKeys: X3DHOneTimePreKey[] = [];

  for (let i = 0; i < 20; i++) {
    const keyId = generatePreKeyId(oneTimePreKeys.map((key) => key.keyId));

    const preKey = await KeyHelper.generatePreKey(keyId);

    oneTimePreKeys.push({
      keyId: preKey.keyId,
      keyPair: preKey.keyPair,
    });
  }

  return {
    identityKeyPair,
    signedPreKey,
    oneTimePreKeys,
  };
}

// ============================================================
// LOCAL STORAGE
// ============================================================

const DATABASE_NAME = "JotalkX3DH";
const DATABASE_VERSION = 1;
const STORAGE_PREFIX = "jotalk_x3dh_keys_";

function normaliseKeyBundle(stored: any): X3DHKeyBundle {
  // Support users who still have the old single-OPK format.
  const oneTimePreKeys: X3DHOneTimePreKey[] = Array.isArray(
    stored.oneTimePreKeys,
  )
    ? stored.oneTimePreKeys
    : stored.oneTimePreKey
      ? [stored.oneTimePreKey]
      : [];

  return {
    identityKeyPair: stored.identityKeyPair,
    signedPreKey: stored.signedPreKey,
    oneTimePreKeys,
  };
}

function openX3DHDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE_NAME, DATABASE_VERSION);

    request.onupgradeneeded = () => {
      const db = request.result;

      if (!db.objectStoreNames.contains("keys")) {
        db.createObjectStore("keys");
      }
    };

    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export async function saveX3DHKeys(
  userId: string,
  keys: X3DHKeyBundle,
): Promise<void> {
  const db = await openX3DHDatabase();

  return new Promise((resolve, reject) => {
    const transaction = db.transaction("keys", "readwrite");

    transaction.objectStore("keys").put(keys, `${STORAGE_PREFIX}${userId}`);

    transaction.oncomplete = () => {
      db.close();
      resolve();
    };

    transaction.onerror = () => {
      db.close();
      reject(transaction.error);
    };

    transaction.onabort = () => {
      db.close();
      reject(transaction.error);
    };
  });
}

export async function loadX3DHKeys(
  userId: string,
): Promise<X3DHKeyBundle | null> {
  const db = await openX3DHDatabase();

  return new Promise((resolve, reject) => {
    const transaction = db.transaction("keys", "readonly");

    const request = transaction
      .objectStore("keys")
      .get(`${STORAGE_PREFIX}${userId}`);

    request.onsuccess = () => {
      resolve(request.result ? normaliseKeyBundle(request.result) : null);
    };

    request.onerror = () => reject(request.error);

    transaction.oncomplete = () => db.close();
    transaction.onerror = () => {
      db.close();
      reject(transaction.error);
    };
  });
}

// Atomically retrieve and remove an OPK from local storage.
// This prevents the same private OPK from being consumed twice.
export async function consumeOneTimePreKey(
  userId: string,
  keyId: number,
): Promise<X3DHOneTimePreKey> {
  const db = await openX3DHDatabase();

  return new Promise((resolve, reject) => {
    const transaction = db.transaction("keys", "readwrite");
    const store = transaction.objectStore("keys");

    const request = store.get(`${STORAGE_PREFIX}${userId}`);

    let consumedKey: X3DHOneTimePreKey | null = null;
    let failure: Error | null = null;

    request.onsuccess = () => {
      if (!request.result) {
        failure = new Error("Bob's X3DH keys were not found.");
        transaction.abort();
        return;
      }

      const keys = normaliseKeyBundle(request.result);

      const index = keys.oneTimePreKeys.findIndex((key) => key.keyId === keyId);

      if (index === -1) {
        failure = new Error(
          "The requested one-time prekey does not exist or was already consumed.",
        );

        transaction.abort();
        return;
      }

      consumedKey = keys.oneTimePreKeys.splice(index, 1)[0];

      store.put(keys, `${STORAGE_PREFIX}${userId}`);
    };

    transaction.oncomplete = () => {
      db.close();

      if (consumedKey) {
        resolve(consumedKey);
      } else {
        reject(new Error("Could not consume the one-time prekey."));
      }
    };

    transaction.onerror = () => {
      db.close();
      reject(failure || transaction.error);
    };

    transaction.onabort = () => {
      db.close();
      reject(failure || transaction.error);
    };
  });
}

// ============================================================
// ONE-TIME PREKEY MANAGEMENT
// ============================================================

export async function replenishOneTimePreKeys(
  userId: string,
  targetCount = 20,
): Promise<void> {
  const keys = await loadX3DHKeys(userId);

  if (!keys) {
    throw new Error("No X3DH keys found.");
  }

  if (!Number.isInteger(targetCount) || targetCount < 1 || targetCount > 100) {
    throw new Error("Invalid one-time prekey target.");
  }

  const existingIds = keys.oneTimePreKeys.map((key) => key.keyId);

  while (keys.oneTimePreKeys.length < targetCount) {
    const keyId = generatePreKeyId(existingIds);

    const preKey = await KeyHelper.generatePreKey(keyId);

    keys.oneTimePreKeys.push({
      keyId: preKey.keyId,
      keyPair: preKey.keyPair,
    });

    existingIds.push(preKey.keyId);
  }

  await saveX3DHKeys(userId, keys);
}

// ============================================================
// BASE64 CONVERSION
// ============================================================

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = "";

  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }

  return btoa(binary);
}

function base64ToArrayBuffer(base64: string): ArrayBuffer {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);

  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }

  return bytes.buffer;
}

// ============================================================
// PUBLISH PUBLIC KEYS
// ============================================================

export async function publishX3DHKeys(userId: string): Promise<void> {
  const keys = await loadX3DHKeys(userId);

  if (!keys) {
    throw new Error("X3DH keys not found.");
  }

  const apiUrl = process.env.NEXT_PUBLIC_API_URL || "http://localhost:3001";

  const response = await fetch(`${apiUrl}/api/keys`, {
    method: "POST",
    credentials: "include",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      identityPublicKey: arrayBufferToBase64(keys.identityKeyPair.pubKey),
      signedPreKeyId: keys.signedPreKey.keyId,
      signedPreKeyPublicKey: arrayBufferToBase64(
        keys.signedPreKey.keyPair.pubKey,
      ),
      signedPreKeySignature: arrayBufferToBase64(keys.signedPreKey.signature),
      oneTimePreKeys: keys.oneTimePreKeys.map((key) => ({
        keyId: key.keyId,
        publicKey: arrayBufferToBase64(key.keyPair.pubKey),
      })),
    }),
  });

  const result = await response.json();

  if (!response.ok) {
    throw new Error(result.error || "Could not publish X3DH keys.");
  }

  // The server may reject previously claimed public OPKs.
  // Keep their private keys locally until they are actually consumed.
}

// ============================================================
// INITIALISE X3DH
// ============================================================

export async function initialiseX3DH(userId: string): Promise<void> {
  let keys = await loadX3DHKeys(userId);

  if (!keys) {
    keys = await generateX3DHKeys();
    await saveX3DHKeys(userId, keys);
  }

  await replenishOneTimePreKeys(userId);
  await publishX3DHKeys(userId);
}

// ============================================================
// RETRIEVE PUBLIC KEY BUNDLE
// ============================================================

export async function fetchPublicKeyBundle(
  username: string,
): Promise<PublicKeyBundle> {
  const apiUrl = process.env.NEXT_PUBLIC_API_URL || "http://localhost:3001";

  const response = await fetch(
    `${apiUrl}/api/keys/${encodeURIComponent(username)}`,
    {
      method: "GET",
      credentials: "include",
    },
  );

  const result = await response.json();

  if (!response.ok) {
    throw new Error(result.error || "Could not retrieve public keys.");
  }

  const bundle = result.bundle;

  if (!bundle) {
    throw new Error("The server returned an invalid key bundle.");
  }

  return {
    identityPublicKey: base64ToArrayBuffer(bundle.identityPublicKey),

    signedPreKeyId: bundle.signedPreKeyId,

    signedPreKeyPublicKey: base64ToArrayBuffer(bundle.signedPreKeyPublicKey),

    signedPreKeySignature: base64ToArrayBuffer(bundle.signedPreKeySignature),

    oneTimePreKey: bundle.oneTimePreKey
      ? {
          keyId: bundle.oneTimePreKey.keyId,
          publicKey: base64ToArrayBuffer(bundle.oneTimePreKey.publicKey),
        }
      : null,
  };
}

// ============================================================
// SIGNED PREKEY VERIFICATION
// ============================================================

export async function verifySignedPreKey(
  identityPublicKey: ArrayBuffer,
  signedPreKeyPublicKey: ArrayBuffer,
  signature: ArrayBuffer,
): Promise<boolean> {
  const curve = new AsyncCurve25519Wrapper();

  const rawIdentityPublicKey = identityPublicKey.slice(1);

  const result = await curve.verify(
    rawIdentityPublicKey,
    signedPreKeyPublicKey,
    signature,
  );

  // Confirmed behaviour of the library used in this project.
  return result === false;
}

// ============================================================
// EPHEMERAL KEY GENERATION
// ============================================================

export async function generateEphemeralKeyPair(): Promise<X3DHKeyPair> {
  const keyPair = await KeyHelper.generateIdentityKeyPair();

  return {
    pubKey: keyPair.pubKey,
    privKey: keyPair.privKey,
  };
}

// ============================================================
// ALICE: THREE OR FOUR DH CALCULATIONS
// ============================================================

export async function calculateAliceDH(
  aliceIdentityPrivateKey: ArrayBuffer,
  aliceEphemeralPrivateKey: ArrayBuffer,
  bobIdentityPublicKey: ArrayBuffer,
  bobSignedPreKeyPublicKey: ArrayBuffer,
  bobOneTimePreKeyPublicKey?: ArrayBuffer,
): Promise<ArrayBuffer[]> {
  const curve = new AsyncCurve25519Wrapper();

  const dh1 = await curve.sharedSecret(
    bobSignedPreKeyPublicKey.slice(1),
    aliceIdentityPrivateKey,
  );

  const dh2 = await curve.sharedSecret(
    bobIdentityPublicKey.slice(1),
    aliceEphemeralPrivateKey,
  );

  const dh3 = await curve.sharedSecret(
    bobSignedPreKeyPublicKey.slice(1),
    aliceEphemeralPrivateKey,
  );

  const results = [dh1, dh2, dh3];

  if (bobOneTimePreKeyPublicKey) {
    const dh4 = await curve.sharedSecret(
      bobOneTimePreKeyPublicKey.slice(1),
      aliceEphemeralPrivateKey,
    );

    results.push(dh4);
  }

  return results;
}

// ============================================================
// BOB: THREE OR FOUR DH CALCULATIONS
// ============================================================

export async function calculateBobDH(
  bobIdentityPrivateKey: ArrayBuffer,
  bobSignedPreKeyPrivateKey: ArrayBuffer,
  aliceIdentityPublicKey: ArrayBuffer,
  aliceEphemeralPublicKey: ArrayBuffer,
  bobOneTimePreKeyPrivateKey?: ArrayBuffer,
): Promise<ArrayBuffer[]> {
  const curve = new AsyncCurve25519Wrapper();

  const dh1 = await curve.sharedSecret(
    aliceIdentityPublicKey.slice(1),
    bobSignedPreKeyPrivateKey,
  );

  const dh2 = await curve.sharedSecret(
    aliceEphemeralPublicKey.slice(1),
    bobIdentityPrivateKey,
  );

  const dh3 = await curve.sharedSecret(
    aliceEphemeralPublicKey.slice(1),
    bobSignedPreKeyPrivateKey,
  );

  const results = [dh1, dh2, dh3];

  if (bobOneTimePreKeyPrivateKey) {
    const dh4 = await curve.sharedSecret(
      aliceEphemeralPublicKey.slice(1),
      bobOneTimePreKeyPrivateKey,
    );

    results.push(dh4);
  }

  return results;
}

// ============================================================
// SHARED SECRET DERIVATION
// ============================================================

export async function deriveX3DHSecret(
  dhResults: ArrayBuffer[],
): Promise<ArrayBuffer> {
  if (dhResults.length !== 3 && dhResults.length !== 4) {
    throw new Error("X3DH requires exactly three or four DH results.");
  }

  for (const dh of dhResults) {
    if (dh.byteLength !== 32) {
      throw new Error("Invalid Diffie-Hellman result length.");
    }
  }

  // X25519 uses a 32-byte prefix of 0xff.
  const f = new Uint8Array(32).fill(0xff);

  const input = new Uint8Array(
    f.length + dhResults.reduce((total, dh) => total + dh.byteLength, 0),
  );

  input.set(f, 0);

  let offset = f.length;

  for (const dh of dhResults) {
    input.set(new Uint8Array(dh), offset);
    offset += dh.byteLength;
  }

  const keyMaterial = await crypto.subtle.importKey(
    "raw",
    input,
    "HKDF",
    false,
    ["deriveBits"],
  );

  return crypto.subtle.deriveBits(
    {
      name: "HKDF",
      hash: "SHA-256",
      salt: new Uint8Array(32),
      info: new TextEncoder().encode("Jotalk_X3DH_v1"),
    },
    keyMaterial,
    256,
  );
}

// ============================================================
// ASSOCIATED DATA
// ============================================================

function createX3DHAssociatedData(
  aliceIdentityPublicKey: ArrayBuffer,
  bobIdentityPublicKey: ArrayBuffer,
): ArrayBuffer {
  const associatedData = new Uint8Array(
    aliceIdentityPublicKey.byteLength + bobIdentityPublicKey.byteLength,
  );

  associatedData.set(new Uint8Array(aliceIdentityPublicKey), 0);

  associatedData.set(
    new Uint8Array(bobIdentityPublicKey),
    aliceIdentityPublicKey.byteLength,
  );

  return associatedData.buffer;
}

// ============================================================
// ALICE: INITIATE X3DH
// ============================================================

export async function initiateX3DH(
  aliceUserId: string,
  bobUsername: string,
): Promise<X3DHInitiationResult> {
  const aliceKeys = await loadX3DHKeys(aliceUserId);

  if (!aliceKeys) {
    throw new Error("Alice's X3DH keys could not be found.");
  }

  const bobBundle = await fetchPublicKeyBundle(bobUsername);

  const signatureValid = await verifySignedPreKey(
    bobBundle.identityPublicKey,
    bobBundle.signedPreKeyPublicKey,
    bobBundle.signedPreKeySignature,
  );

  if (!signatureValid) {
    throw new Error("Bob's signed prekey signature is invalid.");
  }

  const ephemeralKeyPair = await generateEphemeralKeyPair();

  const dhResults = await calculateAliceDH(
    aliceKeys.identityKeyPair.privKey,
    ephemeralKeyPair.privKey,
    bobBundle.identityPublicKey,
    bobBundle.signedPreKeyPublicKey,
    bobBundle.oneTimePreKey?.publicKey,
  );

  const sharedSecret = await deriveX3DHSecret(dhResults);

  const associatedData = createX3DHAssociatedData(
    aliceKeys.identityKeyPair.pubKey,
    bobBundle.identityPublicKey,
  );

  const initialMessage: X3DHInitialMessage = {
    aliceIdentityPublicKey: arrayBufferToBase64(
      aliceKeys.identityKeyPair.pubKey,
    ),

    aliceEphemeralPublicKey: arrayBufferToBase64(ephemeralKeyPair.pubKey),

    signedPreKeyId: bobBundle.signedPreKeyId,

    oneTimePreKeyId: bobBundle.oneTimePreKey?.keyId ?? null,
  };

  return {
    sharedSecret,
    associatedData,
    initialMessage,
  };
}

// ============================================================
// BOB: RESPOND TO X3DH
// ============================================================

export async function respondX3DH(
  bobUserId: string,
  initialMessage: X3DHInitialMessage,
): Promise<X3DHResponseResult> {
  const bobKeys = await loadX3DHKeys(bobUserId);

  if (!bobKeys) {
    throw new Error("Bob's X3DH keys could not be found.");
  }

  if (
    typeof initialMessage.aliceIdentityPublicKey !== "string" ||
    typeof initialMessage.aliceEphemeralPublicKey !== "string" ||
    !Number.isInteger(initialMessage.signedPreKeyId)
  ) {
    throw new Error("Invalid X3DH initial message.");
  }

  if (initialMessage.signedPreKeyId !== bobKeys.signedPreKey.keyId) {
    throw new Error("The signed prekey ID does not match Bob's stored key.");
  }

  const aliceIdentityPublicKey = base64ToArrayBuffer(
    initialMessage.aliceIdentityPublicKey,
  );

  const aliceEphemeralPublicKey = base64ToArrayBuffer(
    initialMessage.aliceEphemeralPublicKey,
  );

  if (
    aliceIdentityPublicKey.byteLength !== 33 ||
    aliceEphemeralPublicKey.byteLength !== 33
  ) {
    throw new Error("Invalid serialized public key length.");
  }

  let consumedOneTimePreKey: X3DHOneTimePreKey | null = null;

  if (initialMessage.oneTimePreKeyId !== null) {
    if (
      !Number.isInteger(initialMessage.oneTimePreKeyId) ||
      initialMessage.oneTimePreKeyId < 1
    ) {
      throw new Error("Invalid one-time prekey ID.");
    }

    const localKeys = await loadX3DHKeys(bobUserId);

    consumedOneTimePreKey = await consumeOneTimePreKey(
      bobUserId,
      initialMessage.oneTimePreKeyId,
    );
  }

  const dhResults = await calculateBobDH(
    bobKeys.identityKeyPair.privKey,
    bobKeys.signedPreKey.keyPair.privKey,
    aliceIdentityPublicKey,
    aliceEphemeralPublicKey,
    consumedOneTimePreKey?.keyPair.privKey,
  );

  const sharedSecret = await deriveX3DHSecret(dhResults);

  const associatedData = createX3DHAssociatedData(
    aliceIdentityPublicKey,
    bobKeys.identityKeyPair.pubKey,
  );

  return {
    sharedSecret,
    associatedData,
    oneTimePreKeyConsumed: consumedOneTimePreKey !== null,
  };
}
