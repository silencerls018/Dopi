/** In-memory Electron double for tests using isolated settings directories. */
export const testSafeStorage = {
  isAsyncEncryptionAvailable: async () => true,
  getSelectedStorageBackend: () => "test-keyring",
  encryptStringAsync: async (value: string) => Buffer.from(value, "utf8"),
  decryptStringAsync: async (encoded: Buffer) => ({ result: encoded.toString("utf8"), shouldReEncrypt: false }),
};
