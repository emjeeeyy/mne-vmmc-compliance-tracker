import { apiDocsEnabled } from './api-docs';

describe('apiDocsEnabled', () => {
  it('publishes the API documentation in development and test', () => {
    expect(apiDocsEnabled('development')).toBe(true);
    expect(apiDocsEnabled('test')).toBe(true);
    expect(apiDocsEnabled(undefined)).toBe(true);
  });

  it('hides it in production, however the host spelled the value', () => {
    expect(apiDocsEnabled('production')).toBe(false);
    expect(apiDocsEnabled(' Production\n')).toBe(false);
  });
});
