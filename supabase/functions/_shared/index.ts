// Re-export all shared utilities
export {
  corsHeaders,
  handleCors,
  withCors,
  jsonResponse,
  errorResponse,
} from "./cors.ts";
export {
  verifyGptAuth,
  createServiceClient,
  createSchemaClient,
} from "./auth.ts";
export { generateEmbedding, generateEmbeddings } from "./embeddings.ts";
