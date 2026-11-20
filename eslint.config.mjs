import eslint from '@eslint/js'
import tseslint from 'typescript-eslint'

export default [
  { ignores: ['out/**', 'dist/**', 'release/**', 'coverage/**'] },
  eslint.configs.recommended,
  ...tseslint.configs.recommended,
]
