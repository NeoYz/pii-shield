import { initTelemetry } from './telemetry';

// Imported first by main.ts so auto-instrumentation patches modules before
// Nest (and the database driver) are loaded.
initTelemetry();
