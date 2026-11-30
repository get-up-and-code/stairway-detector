import { storageHandler } from "@/lib/storage/runtime.mjs";
import { assertLocalPaperRequest } from '@/lib/alpaca-paper.mjs';
import { databaseStatus, postgresConfigured } from '@/lib/storage/postgres.mjs';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
async function handleGET(request) {
  try {
    assertLocalPaperRequest(request);
    if (!postgresConfigured()) return Response.json({
      configured: false,
      connected: false,
      currentExecutionStorage: 'sqlite'
    }, {
      headers: {
        'Cache-Control': 'no-store'
      }
    });
    return Response.json({
      configured: true,
      ...(await databaseStatus())
    }, {
      headers: {
        'Cache-Control': 'no-store'
      }
    });
  } catch (error) {
    return Response.json({
      error: error.status === 403 ? error.message : 'Unable to verify the Postgres connection. Existing SQLite execution is unchanged.'
    }, {
      status: error.status ?? 503,
      headers: {
        'Cache-Control': 'no-store'
      }
    });
  }
}
export const GET = storageHandler(handleGET);
