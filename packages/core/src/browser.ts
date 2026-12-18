// Bundlers pick this file for browser builds ("browser" export condition): the SDK holds
// provider keys, so it must never end up in client code.
throw new Error(
  "@sendkora/core runs on the server only: import it from server code (API routes, server functions, jobs).",
);

export {};
