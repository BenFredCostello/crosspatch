import { defineConfig } from 'vitest/config';

// The security rules tests talk to the local Firestore emulator.
export default defineConfig({ test: { env: { FIRESTORE_EMULATOR_HOST: '127.0.0.1:8080' } } });
