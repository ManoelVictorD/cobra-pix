import eslint from '@eslint/js';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  eslint.configs.recommended,
  ...tseslint.configs.recommended,
  {
    rules: {
      // ignoreRestSiblings: omitir campo por destructuring
      // (const { portalTokenHash: _hash, ...resto }) é o padrão de
      // remoção intencional, não variável esquecida (CI 14/12).
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', ignoreRestSiblings: true },
      ],
      'no-console': ['warn', { allow: ['warn', 'error'] }],
    },
  },
  // Pontos de entrada CLI e provedor de log: console.log é o canal de saída.
  {
    files: ['src/index.ts', 'src/scripts/**/*.ts', 'src/services/whatsapp/**/*.ts'],
    rules: { 'no-console': 'off' },
  },
);
