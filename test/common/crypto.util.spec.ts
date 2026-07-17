describe('content encryption key configuration', () => {
  const originalEnv = process.env.NODE_ENV;
  const originalKey = process.env.CONTENT_ENCRYPTION_KEY;

  afterEach(() => {
    process.env.NODE_ENV = originalEnv;
    if (originalKey === undefined) delete process.env.CONTENT_ENCRYPTION_KEY;
    else process.env.CONTENT_ENCRYPTION_KEY = originalKey;
    jest.resetModules();
  });

  it('fails closed in production when no encryption key is configured', () => {
    process.env.NODE_ENV = 'production';
    delete process.env.CONTENT_ENCRYPTION_KEY;
    expect(() => require('../../src/common/crypto.util')).toThrow('CONTENT_ENCRYPTION_KEY');
  });

  it('encrypts and decrypts with a valid production key', () => {
    process.env.NODE_ENV = 'production';
    process.env.CONTENT_ENCRYPTION_KEY = 'a'.repeat(64);
    const { encrypt, decrypt } = require('../../src/common/crypto.util');
    expect(decrypt(encrypt('secret prompt'))).toBe('secret prompt');
  });
});
