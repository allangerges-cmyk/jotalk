export async function diffieHellman(
  privateKey: CryptoKey,
  publicKey: CryptoKey,
): Promise<ArrayBuffer> {
  const sharedSecret = await window.crypto.subtle.deriveBits(
    {
      name: "X25519",
      public: publicKey,
    },
    privateKey,
    256,
  );

  return sharedSecret;
}

export async function generateIdentityKeyPair(): Promise<CryptoKeyPair> {
  const keyPair = await window.crypto.subtle.generateKey(
    {
      name: "X25519",
    },
    false,
    ["deriveBits"],
  );

  return keyPair as CryptoKeyPair;
}

function openKeyDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open("JotalkCrypto", 1);

    request.onupgradeneeded = () => {
      const database = request.result;

      if (!database.objectStoreNames.contains("keys")) {
        database.createObjectStore("keys");
      }
    };

    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export async function saveIdentityKeyPair(
  keyPair: CryptoKeyPair,
): Promise<void> {
  const database = await openKeyDatabase();

  return new Promise((resolve, reject) => {
    const transaction = database.transaction("keys", "readwrite");

    transaction.objectStore("keys").put(keyPair, "identity");

    transaction.oncomplete = () => {
      database.close();
      resolve();
    };

    transaction.onerror = () => {
      database.close();
      reject(transaction.error);
    };
  });
}

export async function loadIdentityKeyPair(): Promise<CryptoKeyPair | null> {
  const database = await openKeyDatabase();

  return new Promise((resolve, reject) => {
    const transaction = database.transaction("keys", "readonly");
    const request = transaction.objectStore("keys").get("identity");

    request.onsuccess = () => {
      database.close();
      resolve(request.result ?? null);
    };

    request.onerror = () => {
      database.close();
      reject(request.error);
    };
  });
}

export async function getOrCreateIdentityKeyPair(): Promise<CryptoKeyPair> {
  const existingKeyPair = await loadIdentityKeyPair();

  if (existingKeyPair) {
    return existingKeyPair;
  }

  const newKeyPair = await generateIdentityKeyPair();

  await saveIdentityKeyPair(newKeyPair);

  return newKeyPair;
}
